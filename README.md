# SegVue

SegVue is a free, open-source Chrome extension that plays HLS (`.m3u8`) and DASH (`.mpd`) streams and shows what the player is doing: segment downloads, buffer, bitrate and stalls, live.

[한국어](#한국어) · [日本語](#日本語)

## Status

Stage 1 of 5: the player page.

| Stage | Scope | State |
| --- | --- | --- |
| 1 | Player page: play by URL, rendition list, live charts, stall and error log | In progress |
| 2 | Open `.m3u8` / `.mpd` links automatically, per-site permission | Planned |
| 3 | Manifest checks, JSON / CSV export | Planned |
| 4 | DevTools panel for streams playing on other sites | Planned |
| 5 | Chrome Web Store release, sponsorship links | Planned |

## What stage 1 does

- Paste a stream URL in the popup or on the player page. HLS or DASH is detected from the URL, or you can pick it.
- Rendition list with resolution, bitrate, frame rate and codecs. Click a row to lock it, or choose Auto.
- Live charts: playing bitrate vs. bandwidth estimate, buffer ahead, segment download time and headroom (segment duration ÷ download time; below 1× means downloads are slower than playback).
- Summary: startup time, average throughput, median time to first byte, P95 download time, stalls, switches and errors.
- Event log of rendition switches, stalls, slow segments and player errors.
- English, Korean and Japanese UI, following the browser language.

No data leaves your browser: no analytics, no ads, no remote server.

## Architecture

```
packages/core/      DOM-free TypeScript: metric aggregation, stream detection (runs in a Web Worker)
apps/extension/     WXT + Preact extension: popup, player page, hls.js / dash.js adapters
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

UI text lives in `apps/extension/scripts/gen-locales.py`. Edit the table there, then run `python3 apps/extension/scripts/gen-locales.py`.

### Known limits of stage 1

- The stream server must allow cross-origin requests (CORS). Per-site permission comes in stage 2.
- DASH metrics come from dash.js events and are less detailed than HLS for now.

## License

[MIT](LICENSE)

---

## 한국어

SegVue는 HLS(`.m3u8`)·DASH(`.mpd`) 스트림을 크롬에서 재생하며 세그먼트 다운로드, 버퍼, 비트레이트, 끊김을 실시간으로 보여 주는 무료 오픈 소스 확장입니다. 측정 데이터는 브라우저 밖으로 나가지 않습니다.

지금은 5단계 중 1단계(플레이어 페이지)를 만드는 중입니다. 개발 방법은 위 Development 항목을 보세요.

## 日本語

SegVueは、HLS(`.m3u8`)・DASH(`.mpd`)ストリームをChromeで再生し、セグメントのダウンロード、バッファ、ビットレート、停止をリアルタイムで表示する無料のオープンソース拡張機能です。計測データはブラウザの外に送信されません。

現在は全5段階のうち第1段階(プレーヤーページ)を開発中です。開発方法は上のDevelopmentをご覧ください。
