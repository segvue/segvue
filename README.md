<p align="center"><img src="assets/brand/segvue-icon-dark.svg" width="96" height="96" alt="SegVue logo"></p>

# SegVue

SegVue is a free, open-source Chrome extension that plays HLS (`.m3u8`) and DASH (`.mpd`) streams and shows what the player is doing: segment downloads, buffer, bitrate and stalls, live.

[한국어](#한국어) · [日本語](#日本語)

## Status

Stage 5 of 5: Chrome Web Store release and sponsorship.

| Stage | Scope | State |
| --- | --- | --- |
| 1 | Player page: play by URL, rendition list, live charts, stall and error log | Done |
| 2 | Open `.m3u8` / `.mpd` links automatically, per-site permission | Done |
| 3 | Manifest checks, JSON / CSV export | Done |
| 4 | DevTools panel for streams playing on other sites | Done |
| 5 | Chrome Web Store release, sponsorship links | In progress |

## What it does

- Paste a stream URL in the popup or on the player page. HLS or DASH is detected from the URL, or you can pick it.
- Rendition list with resolution, bitrate, frame rate and codecs. Click a row to lock it, or choose Auto.
- Live charts: playing bitrate vs. bandwidth estimate, buffer ahead, segment download time and headroom (segment duration ÷ download time; below 1× means downloads are slower than playback).
- Summary: startup time, average throughput, median time to first byte, P95 download time, stalls, switches and errors.
- Event log of rendition switches, stalls, slow segments and player errors.
- English, Korean and Japanese UI, following the browser language.
- Right-click a `.m3u8` or `.mpd` link and choose **Open in SegVue**.
- Optional auto-open: turn it on in the popup and stream links you open go straight to the player.
- Manifest check (HLS): loads the master playlist and every variant playlist once and checks them against RFC 8216: missing CODECS / RESOLUTION / BANDWIDTH, AVERAGE-BANDWIDTH above BANDWIDTH, duplicate bandwidths, segments longer than the target duration, empty playlists, and, across variants, different target durations, segment counts or lengths. Shows a variant table and the raw playlist text.
- Export: the whole session as JSON, segment downloads as CSV, buffer and bitrate samples as CSV.
- DevTools panel: open DevTools on any page that plays HLS or DASH and pick the **SegVue** tab. It lists the page's manifest and segment requests with status, size, time to first byte, download time and throughput; headroom (segment duration ÷ download time) comes from the HLS media playlists the page loaded. Any manifest can be checked with the same rules as the player page, reusing the text the page already received. Requests can be exported as CSV.

## Permissions

| Permission | Why | When |
| --- | --- | --- |
| `storage` | Settings and recent streams | At install |
| `contextMenus` | **Open in SegVue** on stream links | At install |
| `devtools_page` | The SegVue tab in DevTools (no permission prompt) | At install |
| `declarativeNetRequest` | Redirect `.m3u8` / `.mpd` navigations to the player (auto-open) | At install; the rule is only added while auto-open is on |
| Access to one site | Load a stream whose server doesn't allow cross-origin requests | Asked on the player page, only for the hosts that failed |
| Access to all sites | Chrome only lets extensions redirect addresses on sites they can access | Asked only when you turn auto-open on, and released when you turn it off |

No data leaves your browser: no analytics, no ads, no remote server. See the [privacy policy](PRIVACY.md).

## Architecture

```
packages/core/      DOM-free TypeScript: metric aggregation, HLS playlist parser and checks, export (runs in a Web Worker)
apps/extension/     WXT + Preact extension: popup, player page, DevTools panel, hls.js / dash.js adapters
```

The UI thread only drives playback, timestamps player and `<video>` events, and sends them in batches to a Web Worker running `@segvue/core`. The worker returns chart series, a summary and a log. hls.js transmuxing runs in its own bundled worker (`hls.worker.js`), because MV3 extension pages cannot start `blob:` workers.

The core returns codes and numbers only; all text is translated in the UI from `_locales`.

## Development

Requires Node 22+ and pnpm 10.

```sh
pnpm install
pnpm dev        # opens Chrome with the extension loaded (WXT)
pnpm test       # core and locale tests
pnpm typecheck
pnpm build      # apps/extension/.output/chrome-mv3
pnpm zip        # zip for the Chrome Web Store
```

To try a build by hand: open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and select `apps/extension/.output/chrome-mv3`.

The logo is drawn by `apps/extension/scripts/gen-icons.mjs`, which writes the SVG sources in `assets/brand/` and the PNG icons in `apps/extension/public/icon/` (`pnpm --filter @segvue/extension gen:icons`).

UI text lives in `apps/extension/scripts/gen-locales.py`. Edit the table there, then run `python3 apps/extension/scripts/gen-locales.py`.

### Known limits

- DASH metrics come from dash.js events and are less detailed than HLS for now.
- For DASH, failed requests don't report their host, so only the manifest's host is offered for access.
- DASH manifest checks are not done yet; the raw MPD is shown.
- In the DevTools panel, DASH segments show no headroom yet, because segment durations are only read from HLS playlists.

## Releasing

See [store/RELEASING.md](store/RELEASING.md). Store listing text in three languages and the review answers are in [store/](store/).

## License

[MIT](LICENSE)

The UI font is a subset of [Pretendard](https://github.com/orioncactus/pretendard) by Kil Hyung-jin, renamed "SegVue Sans" as the SIL Open Font License 1.1 asks for modified copies. Its licence is in [apps/extension/public/fonts/Pretendard-OFL.txt](apps/extension/public/fonts/Pretendard-OFL.txt); `apps/extension/scripts/subset-font.py` rebuilds it.

---

## 한국어

SegVue는 HLS(`.m3u8`)·DASH(`.mpd`) 스트림을 크롬에서 재생하며 세그먼트 다운로드, 버퍼, 비트레이트, 끊김을 실시간으로 보여 주는 무료 오픈 소스 확장입니다. 측정 데이터는 브라우저 밖으로 나가지 않습니다.

지금은 5단계 중 마지막 5단계(웹스토어 공개와 후원 연결)를 준비하고 있습니다. 개발 방법은 위 Development 항목을 보세요.

## 日本語

SegVueは、HLS(`.m3u8`)・DASH(`.mpd`)ストリームをChromeで再生し、セグメントのダウンロード、バッファ、ビットレート、停止をリアルタイムで表示する無料のオープンソース拡張機能です。計測データはブラウザの外に送信されません。

現在は全5段階のうち最後の第5段階(ウェブストア公開と支援リンク)を準備しています。開発方法は上のDevelopmentをご覧ください。
