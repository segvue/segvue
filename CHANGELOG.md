# Changelog

## 1.3.1 (unreleased)

- **The timeline no longer marks holes that aren't there:** on MPEG-TS streams, segment timestamps round to audio frames, so one segment can end 50 ms after the next begins and the next overlap by as much; the timeline counted these as problems while the verdict said the stream plays well. A hole is now marked only when more than 0.1 s is missing, the amount players still treat as continuous media (SegVue's player sets hls.js to the same), and the verdict notes the same holes ("holes in the media timeline", with the largest), so the timeline's count and the notes agree.
- Saved sessions and exports keep their format; files from 1.3.1 add two optional figures. Going back means 1.3.0's code as 1.3.2.

## 1.3.0 (2026-12-31)

- **The popup lists the streams of the page you are on:** HLS and DASH playlists that the page's video plays or that the page loaded, newest first. Playlists that may be ones a multivariant playlist lists are folded under "more playlists" rather than hidden, since a separate stream (an ad before the feature) can share a folder. One click opens a stream in the SegVue player. New permissions: `activeTab` and `scripting`, used only when the popup opens.
- **The popup shows how the page's own player plays:** opening it starts watching the page's main video (stalls, dropped frames, picture size) by the same rules as the SegVue player (a player in a shadow root too, when none of the page's own videos plays), until the page closes, loads another page or you press "Stop watching this page"; a stopped page stays stopped until you press "Watch this page". The watch in the page holds all of it: the popup asks it and tells it directly, a stop counts once it says it stopped (otherwise the popup says the stop didn't take and offers the button again), it keeps the stop for as long as the page is open, and nothing of the watch is written to storage. The reading holds the page address without its query, the verdict's headlines and rounded figures, and no request address. The toolbar button shows a mark on that tab when the verdict warns. Without the network, a page without stalls reads "can't tell" rather than healthy. No new permission.
- **The popup can watch the page's stream requests too:** "Watch the network too" asks Chrome to let SegVue see the page's site and the sites its playlists and segments came from (found in the page's own list of loaded addresses), then reads the stream requests made from then on with the DevTools panel's rules: failed requests, first-byte wait, CDN cache hits. The toolbar mark follows the worse of the playback and the network. The network is watched only once you press the button, also on sites granted before, and a grant taken back ends it: its reading and its mark go, the video watch goes on, and the button asks again. Nothing of a tab's requests is kept before that (while SegVue's background is starting, no address and no headers, only a request's timings, status and cache flag, until it knows whether the tab is watched), and a request that began earlier is left out even if it ends later. Requests still on their way when the tab loads another page never reach the new page's reading. On a site that changes address without loading, the pages are split when the browser says the address changed, so the new page's first playlist isn't lost. A Chrome answer that comes after you stopped the watch never starts it again. A network watch lives on the page's own connection to SegVue's background and ends with it: when the page goes, or the background is stopped (by Chrome, or an update), the network watch ends, the video watch goes on, and the popup says so and offers the button again; nothing starts again by itself. While the network is watched, the background keeps itself running (an extension call every 20 s), so Chrome doesn't stop it for being idle, also when the tab sits in the background, where Chrome runs the page's timers only once a minute; it lets itself stop again when no tab watches the network. A permission Chrome takes back while a watch starts is checked again before it starts, and a grant for other sites leaves the popup's ask open until its own sites are granted, you say no, or 10 minutes pass. Starting the network watch is one transaction: SegVue's background checks Chrome's grant and then waits, doing nothing, until the page confirms that your ask still stands. After a no, a stop, or an unanswered ask's 10 minutes, a start on its way is dropped whatever stage it is at, with the requests it had begun to note, and nothing is fetched or counted for it; a refusal from a check made before your yes is checked again. If the sites are granted another way (another tab's prompt) while the popup's prompt is still open, the watch starts, and your no to that prompt then ends it. The background acts only on the connection of the tab's page now, so a reading or a request of a page that went, or of a watch that ended, is never shown or counted. A grant taken back ends every tab's watch at once; when SegVue can't check Chrome's grant, the network isn't watched; when it can't read the setting, playlists aren't fetched again. webRequest gives no response body, no byte count and no DNS, connection or TLS split, so a request without Content-Length is left out of throughput. New permission: `webRequest`. A site's own player and SegVue's player are read by one shared analysis session in the core, so they give the same answer for the same stream; an export made while a new manifest check is running no longer carries the check of the stream before. **Copy evidence is now Copy report**, on the player page, in the DevTools panel and in the popup's page watch alike: where it was observed, the address without its query, when and over how long, each verdict with the goal it was read against and how much it rests on, and the manifest check, with no overall score. The report never carries a query or fragment, even with full addresses turned on. A report says when the observation began and how long it covers as SegVue measured it from what came in, so a report copied after the watch ended no longer grows with the time since. Each reading in a report gives its own window (with two, also the time from the first start to the last end, gaps between them included), and the requests' window runs from the earliest start to the latest end whichever finishes first, so requests made side by side give the same report in any order; the request list, chart and CSV show each request from the window's start, never before it. **Open in a window** shows the popup's page watch in a window beside the page: the same verdict, figures, charts and event log as the player page, read from the site's own player, and the stream requests with the DevTools panel's verdict and list once the network watch is on, every address without its query or fragment (the DevTools panel shows them whole).
- **The page's playlists are read too:** webRequest gives no body, so SegVue fetches each playlist and MPD the watched page loads once more (with the site's own permission and cookies) and reads the copy: segment lengths for headroom, live playlist progress, and which rendition each segment came from. The popup names the quality received and how often it changed, by the segments received (not what the player showed). Settings can turn this off ("Fetch a watched page's playlists again"). Stopping the watch, leaving the page or taking back a site's grant in Chrome cancels the copies being fetched and drops those waiting. When the watch starts after playback began, the playlists the page loaded before (up to 8, chosen from the page's own list of loaded addresses among the sites you granted, so others can't crowd them out) are fetched once too, and their addresses are kept nowhere after, since the player won't load a VOD playlist or a live stream's multivariant one again; they are read only for quality and segment lengths. The copy's own answer isn't counted, an address fetched again within a second for the same tab gets no second copy, at most 4 copies are fetched at once, a copy is cut off past 16 M characters, and one that can't be had (a one-time signed address, a header only the player sends) leaves the request as it was.

## 1.2.1 (2026-12-29)

- **Notes sit under the finding they belong to** in the reading guide of the player and the DevTools panel, so a warning beside the verdict reads as part of it; notes no finding takes up are listed as other notes.
- **The event log marks lines of a segment that arrived on retry** ("Arrived on retry"), as the error count leaves them out. The log and the export format are unchanged.
- **A live HLS stream that starts far back by its own setting** (EXT-X-START) is named as such: the verdict says the playlist asks players to start there, points to the packager and clears the network, instead of blaming the player's live sync.
- **The DevTools guide's auto option names the goal it picks**, live for a live stream.
- Saved sessions and exports keep their format; files from 1.2.1 add one optional figure. Going back means 1.1.2's code as 1.2.2.

## 1.2.0 (2026-12-29)

The way SegVue reads a session was rebuilt so that each judgment is made once, in one place. What changes for you:

- **Healthy means no warnings:** the verdict is never "healthy" beside a note that warns. A note no finding explains becomes a finding of its own.
- **"Can't tell" instead of "healthy"** when there is nothing to judge by: the player started but reported no segment, or the DevTools panel saw segment answers but none brought media. A panel that has only seen manifests so far says it is measuring.
- **One table for HTTP answers** in the player and the DevTools panel. 204, 302 and 304 no longer count as segments or in throughput. A request the page cancelled is no longer a failure. A status outside 0–599 is unknown rather than failed. 204 and cancelled requests show in amber.
- **425 (Too Early) that the player gives up on** is counted as too early, not as an abandoned download. The timeline shows it in amber.
- **A segment that fails and then arrives on a retry** is no longer also counted as an error. A segment that never arrives still is, from the first.
- **The timeline ties a retry to the failed attempt** only by the player's own segment number and position, by the same rule as the error count, so a retry the timeline shows as recovered is never still counted as an error. A Low-Latency HLS part is tied only to a retry of the same part.
- **The timeline's problem count leaves out stalls too short to notice and attempts a retry brought**, as the summary does, for the whole session, the visible range and the tab badge alike; they stay listed, dimmed. 425 marks show in amber on the overview strip.
- **The compare page counts what the player's verdict found**, for the goal you picked, instead of figure by figure: a session with three quality drops no longer shows no issues.
- **The DevTools panel judges a live stream by live limits** on the auto goal once it has read a live manifest (first byte 500 ms, cache hits 90%); other streams keep the general limits.
- **The DevTools verdict's button opens rows that show the problem:** when only a manifest failed it opens the manifest table, and when the rows behind a finding are no longer kept it says so instead of opening an empty list.
- **Live DASH costs less:** an MPD that comes back unchanged reuses its parse, about 5 to 24 times less work per reload, while each reload is still recorded.
- **Explanations in one place:** one table says which finding explains which, such as a stalled live manifest explaining the stalls, which explain the quality drops.
- Saved sessions and exports keep their format: 1.1.2 opens files from 1.2.0, and 1.2.0 opens files from 1.1.x.

## 1.1.2 (2026-12-29)

- **Only 425 (Too Early) answers so far no longer read as all well** in the DevTools panel: the verdict waits for the first segment, and turns healthy once one arrives.
- **425 that keeps coming** (three in a row with no segment between) gets its own note: the player asks for segments before they're ready, with its live sync and clock to check. On a stream that isn't live, 425 is read as the CDN refusing TLS early data.
- **The slowest-request evidence** is picked from the same requests the first-byte figures count, so it no longer names a 425 left out of them; nor is a 425 listed as slow.
- **425 shows in amber** in the request and status columns, not green.

## 1.1.1 (2026-12-29)

- **Failed requests in the DevTools panel are counted by status over the whole session**, not only from the newest 2,000 rows, so an early 403 or 404 no longer turns into "no answer" with the network as the suspect. When no status holds most failures, the verdict says the statuses are mixed and names the places each points to; a tie no longer depends on the order requests came in.
- **425 (Too Early) from a live DASH edge isn't a failure:** the player asked ahead of the edge and asks again.
- **One or two stalls too short to notice** (under 250 ms in all) no longer raise a verdict or a note.
- **Singular wording in English:** "Playback stalled once", "1 request failed" and the like, instead of "1 times" and "1 requests".
- **Live DASH with `$Time$` segments of mixed lengths** no longer logs a restart when the typical length changes: a segment keeps its number from one MPD load to the next, found by its start time.
- **Timeline headroom for low-latency DASH** matches the summary: a segment read while being made shows no headroom, so the visible-range average and a segment's record no longer read about 1.05× from the encoder's wait.
- **After the analysis worker stops**, Save, Export and the panel's CSV button are greyed out instead of failing when pressed; the timeline and Compare still open.
- **dash.js audio switches are timed:** dash.js reports a change twice, and the second report no longer logs an untimed switch.
- **A 425 (Too Early) stays out of the segment count and speed** in the DevTools panel too, as it brought no segment.
- **When most failures got no answer**, the panel says how many of them did ("3 requests failed, 2 of them without an answer") and lists what the others got back.
- **A stall too short to notice at an ad break or DASH period edge** no longer raises the ad-edge note while the verdict says all is well.
- **Three quality drops still raise a verdict** when the only stall was too short to notice.
- **hls.js cancelling its own load** (a quality switch or a seek) is no longer logged as an error.

## 1.1.0 (2026-12-28)

- **Verdict first:** the player page now opens on a verdict that reads the figures together: what is wrong and what it means for viewers, where it most likely comes from and what is ruled out, the figures behind it and what to try, with **Copy evidence** for a ticket. Four viewer figures follow (first frame, stalls with their share of watching, quality seen, live delay or buffer); every other figure is folded. A failed start is told apart by HTTP status, so a 404 no longer offers site access as the fix; a session that failed before any segment hides its empty figures and charts. The start-up time shows the time from opening when the stream was loaded before Play, the "low-latency live" goal is now just "live", and the page no longer runs wider than a phone screen.
- **DevTools panel, verdict first:** the panel opens on the same kind of verdict as the player page, read from the tab's requests: slow first bytes tied to cache misses when misses wait far longer than hits, failed requests by status, live manifests that stop or are cached too long, slow segments, each with where it likely comes from and what to try, and Copy evidence. Four figures follow (first byte P95, edge cache hits, headroom, throughput), two to a row when docked narrow, and every other figure is folded. The request list filters to failed, slow or missed requests, also from the verdict's button. In a narrow panel the header keeps its buttons as icons.
- **Segment timeline:** a Timeline tab beside the player's charts places each segment request on the media timeline, by quality, with failed and abandoned requests, holes between segments, stalls, quality changes and the playhead marked. It zooms to 30 s, 2 min or the whole session and follows live or playback; a strip of the whole session lists the problems with previous and next buttons. A segment's record shows its timing, status, whether the manifest check sampled it, the buffer and bandwidth estimate at that moment and its address, with a link to the event log. The visible range exports as CSV.
- **Steps to the first frame:** the startup figure opens the manifest, playlists, key, license and first segments up to the first frame, as bars in the order they started.
- **DASH on a par with HLS:**
  - Live MPDs are followed from load to load in the player and the DevTools panel: no new segment, segments that left unseen, a restart, and reloads later than `minimumUpdatePeriod`. Log lines now say manifest, for both.
  - The MPD is timed in the steps to the first frame, which leave out playlist steps for DASH.
  - Low-latency DASH segments read while being made are left out of throughput and headroom, so headroom no longer reads low; the live group shows LL-DASH.
  - Subtitle changes are timed until the text has its cues; CEA-608 captions dash.js lists are marked as captions.
  - Period changes go to the log, and stalls at them are flagged like ad edges.
  - Errors without an address name the request that just failed, so its host is offered for access.
  - The segment check follows a hierarchical `sidx` and fills `$SubNumber$`; the DevTools panel gives `SegmentList` segments their length.
  - The manifest check no longer warns about two audio languages (or codecs) that share a bandwidth; only a tie within one adaptation set counts.
  - New e2e tests: a live MPD that stops, the DASH timeline, and a stream with two audio sets and WebVTT subtitles.

- **Theme:** light, dark or the system's, picked in settings and followed by every open page; the DevTools panel can follow DevTools' theme. All pages now share one set of theme tokens: colour marks only warnings and problems (a plain figure of 0 is no longer green, section titles lose the cyan bar), and type uses one scale. Charts redraw when the theme changes.
- **Polish:** the compare page names each figure's best and worst instead of painting the worst of healthy runs red, and colours only changes of 10% or more. Before playback, the chart panel says charts come once the stream plays instead of drawing empty axes. The bitrate chart's log axis keeps to the data, so a 250 kb/s rendition under a 150 Mb/s estimate no longer sits flat on a 1 kb/s to 1 Gb/s axis, and axes no longer repeat a rounded label ("1 ms, 1 ms"). A manifest with no bitrate shows a dash instead of 0 kb/s, and a first frame in a few milliseconds says the picture was already buffered before Play.
- Fixes: the popup's two links no longer run together; **Show steps** no longer overlaps the start-up figure; long figure names wrap instead of being cut off; live stall and late-reload figures say manifest, like the log.

## 1.0.1 (2026-12-24)

- **AES-128 keys:** key download time, key count and failed key requests in the summary, log and diagnosis; the manifest check downloads the keys, checks size, https, IV and rotation, and decrypts sampled segments to read them; a CORS check for key files.
- **Signed addresses:** 401 and 403 reported as refused requests, or as an expired token when the address carries an expiry; the manifest check shows when the token expires; an option adds the address's query to every request to the same origin (scheme, host and port).
- **DevTools panel:** counts key requests, failed keys and 401/403 refusals.
- **Live playlist changes (HLS):** the player logs and counts, and the DevTools panel counts, a live playlist that reloads with no new segment for more than 1.5 target durations, segments that left it before a reload saw them, and numbering restarts; shown in the summary and the diagnosis.
- **Privacy:** exported files, saved sessions and request CSVs leave out each address's query and fragment unless you turn on "Keep tokens in exported files"; a key written inline in a playlist is shown and exported as hidden; the recent list can be turned off in Settings.
- **Captions inside the video (HLS):** CEA-608/708 captions carried in the video are listed in the subtitle menu after the subtitles; Off turns them off too, and only one text track shows at a time. Before, they stayed on after Off (Apple's bipbop stream).
- **Lighter long sessions:** the player page receives only the new chart points every half second instead of the whole series (about 150 KB down to about 150 bytes per update once the charts are full); the DevTools panel keeps captured manifest texts within 16 MB in total, not only 50 of them; AES-128 key timing and key counting stay bounded when a live stream rotates its keys.
- **Docs:** the README is short now; every feature and its limits are in docs/FEATURES.md, and the code layout in docs/ARCHITECTURE.md. The privacy policy's wording is clearer.
- **Fixes from an outside review:**
  - Relative addresses resolve against where a playlist came from after a redirect, not the address first asked for.
  - DASH: a negative @r repeats up to the next S or the period end; a timeline of hundreds of thousands of segments no longer stops the check; a short VOD isn't asked for segments it doesn't have; a short sidx box is rejected cleanly.
  - A path token with broken percent escapes no longer stops the check or the player's summary.
  - The token option copies a query only to the same origin, never from https to http.
  - The keys of the sampled segments are downloaded first; a sample whose key wasn't downloaded shows as not checked, not unreadable.
  - A token expiry is compared with a VOD's length in seconds.
  - A segment download stops at its size limit even without a Content-Length.
  - 401/403 with an expired token is worded as the likely cause, not a proven one.
- **Fixes from the second and third outside reviews:**
  - Address fields of the exported inspection lose their query and fragment too when relative (a variant's URI as the master wrote it).
  - MPD address attributes and BaseURL lose a fragment as well as a query.
  - A live DASH period that has ended is asked only for the segments it holds.
  - Exported files take tokens off by format: HLS URI lines and URI="…", MPD attributes in either quote and element text, absolute addresses anywhere; the XML declaration stays intact.
  - An inline key on an indented key tag is hidden too.
  - Session files opened on the compare page lose their address's token unless "Keep tokens in exported files" is on.
  - The DevTools panel tells live playlists apart by path and the query parameters that pick them (such as a track), not by path alone.
  - A live DASH stream with fixed-length segments is no longer asked for segments that don't exist yet.
- **Token removal rebuilt by structure (fourth outside review):** exported files no longer clean addresses with patterns over the whole text. An HLS playlist is read by its lines and tag attributes, the way the parser reads it, so a URI line with spaces and every URI-like attribute lose their query and fragment. An MPD is read by its XML tokens: only address attributes and the text of address elements change, character references are read as XML reads them, and declarations, comments, titles and every other byte stay as they were. Address fields of the export are listed one by one. Last, every token-like query value seen in the session is looked for in the whole file: a playlist that still holds one, or an MPD that can't be read safely, is left out and marked. The MPD reader now reads numeric character references too.
- **Fixes from a fifth outside review:** an address element whose address is split across text and CDATA is cut as one address (one that holds another element is left out), and the last check reads values through CDATA markers; the last check takes no plain word (such as "session") for a token and never changes the fields the app writes itself, so an exported session always opens again.
- **Fixes from a sixth outside review (logic, screens, storage and events):**
  - A viewer's pause or the end of the stream closes a stall in progress, so paused time is no longer counted as stall time; resuming gives the playhead a second from then.
  - A manifest check started right after Play is no longer cancelled by the session start still waiting to be sent; a check that is cancelled now clears the checking state.
  - DevTools panel: Clear and a page change drop requests still on their way, so cleared or previous-page requests don't come back.
  - DevTools panel: while hidden, it keeps no more requests than the analysis does, so memory stays bounded.
  - Save and JSON download each get their own reply, and a save whose export failed shows as failed instead of saving.
  - The compare page forgets picks whose session was removed, so they don't count against the four-session limit.
  - A setting that can't be saved goes back to its stored value, with a short note; turning auto-open off keeps site access while the setting still reads on.
  - The requests table keeps the URL readable on a narrow panel by leaving out the phase bar, headroom, throughput and download time, in that order; new requests no longer move the row you are reading.
- **Fixes from the follow-up checks of the sixth review:**
  - On a panel narrower than the fixed columns, the requests table keeps a minimum width and scrolls sideways, so the URL never shrinks to nothing.
  - Two setting saves that overlap and both fail now show the stored value, not the first save's value.
  - A failed download leaves a save in progress waiting for its own reply, instead of marking it failed.
  - When the analysis worker stops for good after repeated crashes, the page says so, a save or manifest check in progress shows as failed, and later requests fail at once instead of waiting.
  - Each save has its own id and only the newest decides the Save button; a worker restart fails only saves still waiting for the worker, so a save already being stored finishes and an older save can't overwrite a retry.

## 1.0.0 (2026-12-23)

First release on the Chrome Web Store.

- **Player:** HLS and DASH playback with hls.js 1.7 and dash.js 5, rendition list with locking, live charts (bitrate, bandwidth estimate, buffer, latency, segment download time and headroom), audio and subtitle menus.
- **Stream diagnosis:** goals for low-latency live, smooth VOD and general; up to five key figures shown large, the rest in a compact list; plain-sentence notes with the limit crossed; event log.
- **Manifest checks:** HLS (RFC 8216) and DASH MPDs, alternate renditions, I-frame playlists, Low-Latency HLS (RFC 8216bis) and LL-DASH, DRM signalling, audio and subtitle tracks, WebVTT, ad markers and SCTE-35, and a cross-origin (CORS) check.
- **Segment checks:** the first segments of each variant or representation, MPEG-TS or fragmented MP4, read for keyframes, codecs, lengths and timestamp jumps.
- **Protected streams:** request headers and site cookies, and a license server for Widevine, PlayReady or ClearKey, kept in the tab's memory only.
- **CMCD:** send CMCD as a query or headers; read and validate a site's CMCD in DevTools.
- **DevTools panel:** a page's manifest and segment requests, CDN and edge cache hit ratio, connection phases per request, and the site's own video element.
- **Sessions:** save up to 50 sessions and compare up to four side by side; export JSON and CSV.
- **Support:** a PayPal tip link on the About page, and once after an export (dismissible).
- English, Korean and Japanese.
