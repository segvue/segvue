# SegVue architecture

How the code is laid out, for contributors. The [README](../README.md) has the commands to build and test.

```
packages/core/      DOM-free TypeScript: metric collectors, stream diagnosis rules, HLS playlist and DASH MPD parsers and checks, export (runs in a Web Worker)
apps/extension/     WXT + Preact extension: popup, player page, DevTools panel, page watch, hls.js / dash.js adapters
```

Imports point one way: the core imports only its own files and no package or browser API, and everything else reaches it through `@segvue/core` alone. `pnpm lint` (`scripts/check-deps.mjs`, run in CI) fails on an import that breaks this.

The UI thread only drives playback, timestamps player and `<video>` events, and sends them in batches to a Web Worker running `@segvue/core`. The worker keeps history in fixed-size ring buffers and sends back only the parts that changed, at most every 0.5 s: the summary, new log entries and chart data as ready-to-draw columns. Once the page holds a chart's columns, the worker sends only the new points and how many old ones to drop (`samplesDelta`, `segmentsDelta`), and the page applies them in place; after a reset, or when the page is too far behind, it sends the whole series again. hls.js transmuxing runs in its own bundled worker (`hls.worker.js`), because MV3 extension pages cannot start `blob:` workers.

- The page keeps state in Preact signals, one per part of the view, so a chart redraws only when its data changes. While the tab is hidden, chart deltas are still applied and the rest is merged, then drawn when the tab shows again.
- If the worker crashes, it is restarted (up to three times) and the session's events are replayed into it. After that it stays stopped: the page says so, and every request fails at once instead of waiting for an answer.
- Playback recovery retries network and media errors within a budget instead of giving up at the first fatal error.
- Manifest checks fetch with a timeout and a size cap, and a new check cancels the previous one.
- The DevTools panel tells the player tab it is open with a BroadcastChannel message and holds a Web Lock while open, so the player learns of a close at once, with no timers. While the panel is open on SegVue's own player tab, the player hides its segment chart and sends its segment columns to the panel over the same channel.
- The DevTools panel sends captured requests to its worker in batches. A Clear, a page change or a worker restart starts a new round, and rows still being read from an earlier round are dropped (`devtools/capture-queue.ts`).
- Messages to the worker are answered in order. An export carries its purpose (download or save) back with the file; a manifest check that a reset or a newer check drops is answered with `inspectCancelled`.
- A DASH player sends each MPD it loads to the worker, which follows a live one's adaptation sets like HLS media playlists (`dash-live.ts`, `live-tracker.ts`); the DevTools model does the same with the MPDs the page loaded.
- The segment timeline comes the same way: the worker keeps up to 3,000 segment requests with their media position, sequence number, address and status (`metrics/timeline.ts`) and sends the new ones as `timelineDelta`, with the stalls and the start-up steps whole. Problems and the CSV of a visible range are built on the page from what it holds (`timeline-view.ts`).
- Memory stays bounded in long sessions: 3,000 chart points, 3,000 timeline entries, 500 log entries, 5,000 values per percentile, 2,000 DevTools requests, and manifest texts up to 50 or 16 million characters (`metrics/context.ts`, `network.ts`).
- Settings are signals bound to `chrome.storage.local` (`lib/stored.ts`). A save shows the new value at once; if it fails, the value goes back to what storage is known to hold and a note shows on the page.
- Each section of the page is wrapped in an error boundary, so one failing part doesn't blank the page.

## The page watch (popup)

The popup reads the tab it opens on; the background keeps nothing of it but open connections.

- `page-scan.ts`: one function, run in the page by `scripting.executeScript` (isolated world), lists the page's videos and the stream addresses in its resource timing list. Its helpers are how the popup talks to the page's watch: `tabs.sendMessage` to the top frame, with a 2 s timeout.
- `entrypoints/page-watch.ts` is injected the same way. `PageWatcher` (`page-watch.ts`) watches the page's main video with `VideoWatch` and the core's collectors, by the same rules as the player. `PageControl` (`page-control.ts`) holds everything SegVue watches in that document: whether the person stopped it, the person's ask to watch the network, and the network watch. The popup asks it for its status every second.
- The page opens one port per document (`segvue:page`) to the background, lazily, and opens it again after a drop for the video watch only. `WatchService` (`watch-service.ts`) keeps one connection per tab, acts only on the current one's messages, in the order sent, and keeps of a reading only what the toolbar mark needs. The messages are in `net-watch.ts`.
- A network watch starts on a port as one transaction in two phases: the page begins it (`net`), the background checks Chrome's grant (again if a permission changed meanwhile) and answers `netReady` without acting, and the page commits it (`netCommit`) only if the person's ask still stands, or aborts it (`netStop`). The background passes requests on and fetches copies only for a committed watch, keeps the requests of an open start until then, and checks Chrome again at the commit if it took sites back since. Every end of the ask (a no, its 10 minutes running out unanswered, a stop, the port dropping) aborts the open start. However a start or a watch ends (committed elsewhere, aborted, refused, revoked, the port gone), it ends in one place, `end()`, which drops everything it holds: its requests on their way (by watch id), the requests it kept for its commit, and for a running watch the copies being fetched; a closing port also clears its tab's tracker. The background keeps each open start until it ends, never evicting one to make room. Every Chrome check a port makes, the commit's re-check included, takes one of its 4 slots until it returns, and a start beyond 4 open or 4 checks is refused. A start carries the playlists the page loaded before (`loadedManifests`, up to 8); once committed, the background fetches those on the watch's granted sites once and passes them on as seeds, which the network model reads for renditions and segment lengths without counting them. A refusal of a start that a yes came after is tried once more. The port ends it too: a navigation, the back-forward cache, an update or the worker stopping end it, and only the person starts one again. Nothing is stored or restored. While some tab watches the network, the background calls an extension API every 20 s so Chrome doesn't stop it for being idle (page timers can't do this: Chrome runs a background tab's timers once a minute).
- `web-requests.ts` turns webRequest events into the core's `NetRequest`, the same input the DevTools panel builds from HAR, and passes on only stream requests of the tab's current watch. `manifest-bodies.ts` fetches playlists again (webRequest has no body), at most 4 at once and once a second per address and tab, and `TabOrder` keeps each tab's requests in the order they ended.
- `test/watch-service.test.ts` wires the real `PageControl` and `WatchService` through fake ports that follow Chrome's rules (`test/ports.ts`: in order, later, nothing after a disconnect, the side that disconnects not told), and runs seeded random sequences against invariants: the background watches a tab's network exactly when its page does, a stopped page has none, and the mark follows the page's reading. `test/start-model.test.ts` is a bounded model check of the start: every order of up to 7 events (the person's ask and answers, Chrome's grants and revokes, each message and each Chrome check delivered on its own, timeouts, a stop, a dropped port), checked against four rules: nothing is passed on or fetched before the page commits, a watch runs only from a committed start on both sides alike, the outcome follows the person's last word, no start is left half begun nor anything kept for it (requests on their way, Chrome checks), and a request after everything settled is passed on and fetched exactly once while a watch runs and never otherwise. A request can begin and end at any step, and a playlist from before the watch is read again only after the commit.

## Inside the core

- `metrics/`: one collector per group of figures (downloads, playback, quality, samples, playlists, timeline). The aggregator routes events to them and assembles the summary. A new figure goes in the collector it belongs to.
- `metrics/segment-stats.ts`: throughput, first byte and headroom, shared by the player page and the DevTools panel so both compute them the same way.
- `diagnosis.ts`: the stream diagnosis as a table of rules, each with its figure, direction and limits per goal. Tune limits there.
- `verdict.ts`: reads the summary as a whole into findings: what happened, where it most likely comes from (packager, origin, CDN, network, player, device, DRM, the address, a token, site access), what is ruled out, the evidence and what to try. It reuses the rule table's limits; the player page shows it first. `networkVerdictOf` does the same for the DevTools panel from its network summary and request rows (cache misses against hits, failures by status, live manifests).
- `checks.ts`: every manifest check with its severity, message and the values its message shows. A new check is one row there plus its message.

The core returns codes and numbers only; all text is translated in the UI from `_locales`. Each language's text is its own chunk, loaded only when picked; with Auto, pages use Chrome's own copy.

## Theme

Every colour, font size and weight comes from `apps/extension/src/tokens.css`, in three layers: base values (`--sv-c-*`, the type and space scales), meanings that pages use (`--sv-text-muted`, `--sv-bad`, `--sv-series-1`) and a few component values. Colours are `light-dark()` pairs; `src/lib/theme.ts` sets `data-theme` on `<html>` from the stored choice, the system or DevTools' theme, and charts rebuild in the new colours. Shared components (buttons, cards, figures, pills, tables, empty states, charts) are in `src/styles.css`; page CSS only lays them out. `pnpm lint` (`scripts/check-tokens.mjs`, run in CI) fails on a colour value, a px font size or an off-scale weight anywhere else.

The tone: colour only for a judgment (warn and bad; good only where a check found nothing), the brand cyan only for what you press, pick or focus, flat 1px lines.

## Logo and UI text

The logo is drawn by `apps/extension/scripts/gen-icons.mjs`, which writes the SVG sources in `assets/brand/` and the PNG icons in `apps/extension/public/icon/` (`pnpm --filter @segvue/extension gen:icons`).

UI text lives in `apps/extension/scripts/gen-locales.py`, one table grouped by key prefix. Edit the table there, then run `python3 apps/extension/scripts/gen-locales.py`. Tests check that all three languages have the same keys and that every diagnosis note and manifest check has a message.
