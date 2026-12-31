<p align="center"><img src="assets/brand/segvue-icon-dark.svg" width="96" height="96" alt="SegVue logo"></p>

# SegVue

SegVue is a free, open-source Chrome extension that plays HLS (`.m3u8`) and DASH (`.mpd`) streams and shows what the player is doing: segment downloads, buffer, bitrate and stalls, live.

[한국어](#한국어) · [日本語](#日本語)

## Features

- **Player:** play HLS or DASH by URL, with live charts of bitrate, buffer, latency and segment downloads.
- **Verdict first:** what is wrong, where it most likely comes from (packager, origin, CDN, network, player…), the figures behind it and what to try, with a report to copy into a ticket: where it was observed, over how much, against which goal, with no overall score and no tokens.
- **Stream diagnosis:** pick a goal (live, smooth VOD or general) and read each figure's verdict in plain sentences.
- **Manifest and segment checks:** HLS (RFC 8216, LL-HLS) and DASH rules, plus sampled segments read for keyframes, codecs and timing.
- **Protected streams:** Widevine, PlayReady and ClearKey licenses, AES-128 keys, signed-address tokens and custom request headers.
- **Live:** latency, late or stalled playlists, low-latency parts and CMCD.
- **Tracks and ads:** audio and subtitle switching, track checks, and SCTE-35 and DATERANGE ad markers.
- **Sessions:** save, compare up to four side by side, and export JSON or CSV with tokens taken out.
- **The page you're on:** the popup lists the HLS and DASH streams the page plays or loaded, opens one in the player in a click, and watches how the page's own player plays (stalls, dropped frames, picture size), with a mark on the toolbar button when something is wrong. When you ask, it also reads the page's stream requests: failures, first byte, CDN cache hits and the quality received.
- **DevTools panel:** streams playing on any site, with request timing, CDN cache, connection phases and the site's own video element.

Details and known limits are in [docs/FEATURES.md](docs/FEATURES.md).

## Permissions and privacy

| Permission | Why | When |
| --- | --- | --- |
| `storage` | Settings and recent streams | At install |
| `contextMenus` | **Open in SegVue** on stream links | At install |
| `devtools_page` | The SegVue tab in DevTools (no permission prompt) | At install |
| `declarativeNetRequest` | Redirect `.m3u8` / `.mpd` navigations to the player (auto-open) | At install; the rule is only added while auto-open is on |
| `activeTab`, `scripting` | List the streams of the page you're on and watch its video | At install; used only on the tab where you open the popup |
| `webRequest` | Read the page's stream requests (status, timing, caching headers; no bodies) | At install; used only after you press **Watch the network too**, and only for the sites you allow then |
| Access to a page's sites | Let Chrome show SegVue that page's stream requests, and fetch its playlists once more to read them | Asked when you press **Watch the network too**, for the page's site and the sites its streams come from |
| Access to one site | Load a stream whose server doesn't allow cross-origin requests | Asked on the player page, only for the hosts that failed |
| Access to all sites | Chrome only lets extensions redirect addresses on sites they can access | Asked only when you turn auto-open on, and released when you turn it off |

No data leaves your browser: no analytics, no ads, no remote server. What the popup reads on a page stays in memory and is never written to storage. See the [privacy policy](PRIVACY.md).

## Development

Requires Node 22+ and pnpm 10.

```sh
pnpm install
pnpm dev        # opens Chrome with the extension loaded (WXT)
pnpm test       # unit tests (core and extension)
pnpm typecheck
pnpm lint       # imports point one way (scripts/check-deps.mjs) and theme tokens only (no stray colours or sizes)
pnpm build      # apps/extension/.output/chrome-mv3
pnpm zip        # zip for the Chrome Web Store
pnpm --filter @segvue/extension e2e       # Playwright end-to-end tests against the built extension
pnpm --filter @segvue/extension analyze   # build with a bundle size report (stats.html)
```

CI runs typecheck, lint, unit tests, the build and the Playwright tests on every pull request, and lint and unit tests on Windows; a weekly field run plays public test streams in the built extension; run `pnpm --filter @segvue/extension exec playwright install chromium` once before running them locally. To try a build, open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and select `apps/extension/.output/chrome-mv3`.

How the code is laid out is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Releasing is in [store/RELEASING.md](store/RELEASING.md).

## Support

SegVue is free and open source. If it saves you time, you can [tip with PayPal](https://paypal.me/meet2u). The extension's About page has the same link.

## License

[MIT](LICENSE)

The UI font is a subset of [Pretendard](https://github.com/orioncactus/pretendard) by Kil Hyung-jin, renamed "SegVue Sans" as the SIL Open Font License 1.1 asks for modified copies. Its licence is in [apps/extension/public/fonts/Pretendard-OFL.txt](apps/extension/public/fonts/Pretendard-OFL.txt); `apps/extension/scripts/subset-font.py` rebuilds it.

---

## 한국어

SegVue는 HLS(`.m3u8`)·DASH(`.mpd`) 스트림을 크롬에서 재생하며 세그먼트 다운로드, 버퍼, 비트레이트, 끊김을 실시간으로 보여 주는 무료 오픈 소스 확장입니다. 측정 데이터는 브라우저 밖으로 나가지 않습니다.

- **플레이어:** 주소로 HLS·DASH를 재생하고 비트레이트, 버퍼, 지연, 세그먼트 다운로드를 실시간 차트로 보여 줍니다.
- **판정 먼저:** 무엇이 문제인지, 원인이 어디쯤인지(패키저, 오리진, CDN, 회선, 플레이어…), 근거 수치와 해 볼 것을 보여 주고, 티켓에 붙일 리포트(관측 출처, 범위, 판정 기준, 종합 점수와 토큰 없음)를 복사할 수 있습니다.
- **스트림 진단:** 목표(라이브, 끊김 없는 VOD, 일반)를 고르면 지표별 판정을 문장으로 알려 줍니다.
- **매니페스트·세그먼트 검사:** HLS(RFC 8216, LL-HLS)와 DASH 규칙을 검사하고, 고른 세그먼트의 키프레임·코덱·시간을 읽습니다.
- **보호된 스트림:** Widevine·PlayReady·ClearKey 라이선스, AES-128 키, 서명 주소 토큰, 요청 헤더를 다룹니다.
- **라이브:** 지연, 늦거나 멈춘 재생목록, 저지연 파트, CMCD를 봅니다.
- **트랙·광고:** 오디오·자막 전환과 트랙 검사, SCTE-35·DATERANGE 광고 표시를 다룹니다.
- **세션:** 저장하고 최대 4개를 나란히 비교하며, 토큰을 뺀 JSON·CSV로 내보냅니다.
- **지금 보는 페이지:** 팝업이 페이지가 재생하거나 불러온 HLS·DASH 스트림을 보여 주고 한 번에 플레이어로 열며, 페이지 자체 플레이어의 재생(멈춤, 끊긴 프레임, 영상 크기)을 지켜보다 문제가 있으면 툴바 버튼에 표시합니다. 요청하면 페이지의 스트림 요청(실패, 첫 바이트, CDN 캐시 적중, 받은 화질)도 읽습니다.
- **DevTools 패널:** 다른 사이트에서 재생 중인 스트림의 요청 시간, CDN 캐시, 연결 단계, 사이트 video 요소를 보여 줍니다.

자세한 기능과 알려진 제약은 [docs/FEATURES.md](docs/FEATURES.md#한국어)에 있습니다.

SegVue는 무료 오픈 소스입니다. 도움이 되었다면 [PayPal로 후원](https://paypal.me/meet2u)해 주세요. 개발을 이어 가는 데 큰 힘이 됩니다.

## 日本語

SegVueは、HLS(`.m3u8`)・DASH(`.mpd`)ストリームをChromeで再生し、セグメントのダウンロード、バッファ、ビットレート、停止をリアルタイムで表示する無料のオープンソース拡張機能です。計測データはブラウザの外に送信されません。

- **プレーヤー:** URLでHLS・DASHを再生し、ビットレート、バッファ、遅延、セグメントのダウンロードをリアルタイムのグラフで表示します。
- **判定を先に:** 何が問題か、原因がどこにありそうか(パッケージャー、オリジン、CDN、回線、プレーヤー…)、根拠の数値と試すことを示し、チケットに貼れるレポート(観測元、範囲、判定基準。総合スコアとトークンなし)をコピーできます。
- **ストリーム診断:** 目標(ライブ、途切れないVOD、一般)を選ぶと、指標ごとの判定を文章で知らせます。
- **マニフェスト・セグメント検査:** HLS(RFC 8216、LL-HLS)とDASHのルールを検査し、選んだセグメントのキーフレーム・コーデック・時刻を読みます。
- **保護されたストリーム:** Widevine・PlayReady・ClearKeyのライセンス、AES-128キー、署名付きアドレスのトークン、リクエストヘッダーを扱います。
- **ライブ:** 遅延、遅れたり止まったりしたプレイリスト、低遅延パート、CMCDを確認します。
- **トラック・広告:** 音声・字幕の切り替えとトラック検査、SCTE-35・DATERANGEの広告マーカーを扱います。
- **セッション:** 保存して最大4件を並べて比べ、トークンを除いたJSON・CSVで書き出します。
- **今見ているページ:** ポップアップがページで再生中または読み込まれたHLS・DASHストリームを一覧にしてワンクリックでプレーヤーで開き、ページ自身のプレーヤーの再生(停止、コマ落ち、映像サイズ)を見守って、問題があればツールバーボタンに表示します。求めればページのストリーム要求(失敗、最初のバイト、CDNキャッシュヒット、受信した画質)も読みます。
- **DevToolsパネル:** 他のサイトで再生中のストリームのリクエスト時間、CDNキャッシュ、接続フェーズ、サイトのvideo要素を表示します。

詳しい機能と既知の制限は[docs/FEATURES.md](docs/FEATURES.md#日本語)にあります。

SegVueは無料のオープンソースです。役に立ったら[PayPalで支援](https://paypal.me/meet2u)していただけると、開発の励みになります。
