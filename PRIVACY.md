# SegVue privacy policy

Last updated: 2026-12-24

SegVue is a browser extension that plays HLS and DASH streams and shows how they load. It is built to work without collecting anything about you.

## What SegVue does not do

- It does not send any data to the SegVue developers or to any other server operated for SegVue. There is no SegVue server.
- It has no analytics, telemetry, tracking or advertising.
- It does not sell or share data with anyone.

## What stays on your computer

- **Settings and recent streams.** The addresses of the last 10 streams you opened and your settings are kept in the browser's extension storage on your computer. You can remove recent streams in the popup, turn the list off in Settings, or remove all data by removing the extension.
- **Measurements.** Segment timings, buffer levels and other measurements exist only in the open player page or DevTools panel, and are gone when you close it, unless you export them.
- **Exports.** JSON and CSV files are saved only when you press an export button, to the place your browser saves downloads. Exported files and saved sessions leave out each address's query and fragment, where signed tokens usually sit, unless you turn on "Keep tokens in exported files" in Settings. A token written inside the path stays. A key written inline in a playlist (a data: address) is shown and exported as hidden. SegVue omits the playlist text from the file if it detects possible credentials after cleaning or cannot read the text safely.
- **Saved sessions.** When you press Save in the player, or open session files on the compare page, the session's stream address, figures and a thinned-out buffer and bitrate series (up to 50 sessions) are kept in the browser's extension storage on your computer. Request headers and license servers are not part of them. You can remove each one on the compare page.

## Network requests

SegVue requests only the stream addresses you open, and the playlists and segments those streams point to, directly from the servers that host them, just as any video player would. When you run a manifest check, SegVue loads each variant playlist of that stream once and a few of its segments. For a stream encrypted with HLS AES-128, it also downloads up to four of the stream's key files to decrypt those few segments; the keys stay in memory for that check and are never saved, sent anywhere else or shown. Request headers and a DRM license server you enter are kept only in the open player page and are never saved or exported; when you enter a license server, the player sends license requests to it, as the stream's own player would.

## Permissions

- **storage:** keeps your settings, recent streams and saved sessions.
- **contextMenus:** adds "Open in SegVue" to stream links.
- **declarativeNetRequest:** when you turn on auto-open, sends `.m3u8` and `.mpd` addresses you open to the SegVue player page.
- **Site access (optional):** asked for one site at a time when a stream server blocks requests from extensions, and for all sites only if you turn on auto-open, because Chrome only lets extensions redirect addresses on sites they can access. SegVue uses this access only to load streams and to redirect stream links. It does not read or change web pages.
- **DevTools panel:** reads the network requests of the page you are inspecting, only while DevTools is open, and keeps only HLS and DASH requests in memory. Of their response headers it keeps only those about caching and the CDN (such as `X-Cache`, `Age`, `Cache-Control`), never cookies. It also reads the state of the page's video element (buffer, stalls, picture size, dropped frames) once a second, and adds a few listeners to that element to count stalls; it reads nothing else on the page and sends nothing anywhere.

## Contact

Questions about this policy: open an issue at https://github.com/segvue/segvue/issues.

---

# SegVue 개인정보 처리방침

최종 수정: 2026-12-24

SegVue는 HLS·DASH 스트림을 재생하고 불러오는 과정을 보여 주는 브라우저 확장이에요. 사용자에 대한 정보를 모으지 않고 동작하도록 만들었어요.

- SegVue 개발자나 다른 서버로 어떤 데이터도 보내지 않아요. SegVue 서버는 없어요.
- 사용 통계, 추적, 광고가 없고, 데이터를 팔거나 공유하지 않아요.
- 최근 연 스트림 주소 10개와 설정은 사용자 컴퓨터의 확장 저장소에만 남아요. 팝업에서 지우거나, 설정에서 기록을 끄거나, 확장을 제거하면 사라져요.
- 측정 결과는 열려 있는 플레이어 페이지나 DevTools 패널 안에만 있고, 닫으면 사라져요. 내보내기를 누를 때만 파일로 저장돼요. 내보낸 파일과 저장한 세션에는 주소의 쿼리와 프래그먼트(서명 토큰이 보통 여기 있어요)가 빠져요. 설정에서 "내보낸 파일에 토큰 남기기"를 켜면 남아요. 경로 안에 쓴 토큰은 남아요. 플레이리스트 안에 직접 쓴 키(data: 주소)는 가려서 보여 주고 내보내요. 정리한 뒤에도 인증 정보로 추정되는 값이 감지되거나 안전하게 읽을 수 없는 플레이리스트 원문은 파일에서 제외합니다.
- 플레이어에서 세션 저장을 누르거나 비교 페이지에서 세션 파일을 열면, 스트림 주소와 수치, 간추린 버퍼·비트레이트 기록이 사용자 컴퓨터의 확장 저장소에 남아요(최대 50개). 요청 헤더와 라이선스 서버는 들어가지 않아요. 비교 페이지에서 하나씩 지울 수 있어요.
- 네트워크 요청은 사용자가 연 스트림과 그 스트림이 가리키는 플레이리스트·세그먼트로만 가요. DRM 라이선스 서버를 입력하면 그 서버로 라이선스 요청도 보내요.
- 입력한 요청 헤더와 라이선스 서버는 열려 있는 플레이어 페이지에만 있고 저장하거나 내보내지 않아요.
- DevTools 패널은 응답 헤더 중 캐시·CDN 관련 헤더(X-Cache, Age, Cache-Control 등)만 메모리에 두고 쿠키는 읽지 않아요. 검사 중인 페이지의 video 요소 상태(버퍼, 끊김, 영상 크기, 누락 프레임)를 1초마다 읽고, 끊김을 세려고 그 요소에 이벤트 리스너 몇 개를 붙여요. 페이지의 다른 내용은 읽지 않고 어디로도 보내지 않아요.
- 권한별 용도는 위 영어 본문의 Permissions 항목과 같아요.

문의: https://github.com/segvue/segvue/issues

---

# SegVue プライバシーポリシー

最終更新: 2026-12-24

SegVueは、HLS・DASHストリームを再生し、その読み込みの様子を表示するブラウザ拡張機能です。利用者の情報を収集せずに動作するよう設計しています。

- SegVueの開発者やその他のサーバーにデータを送信しません。SegVueのサーバーはありません。
- 利用統計、トラッキング、広告はなく、データを販売・共有しません。
- 最近開いたストリームのアドレス10件と設定は、お使いのコンピューターの拡張機能ストレージにのみ保存されます。ポップアップから削除するか、設定で記録をオフにするか、拡張機能を削除すると消えます。
- 計測結果は開いているプレーヤーページまたはDevToolsパネル内にのみあり、閉じると消えます。エクスポートしたときだけファイルとして保存されます。書き出したファイルと保存したセッションには、アドレスのクエリとフラグメント(署名トークンは通常ここにあります)を含めません。設定で「書き出したファイルにトークンを残す」をオンにすると残ります。パス内のトークンは残ります。プレイリストに直接書かれたキー(data:アドレス)は伏せて表示・書き出しします。処理後も認証情報と思われる値が検出された場合や、プレイリストの原文を安全に読み取れない場合は、原文をファイルに含めません。
- プレーヤーでセッション保存を押すか、比較ページでセッションファイルを開くと、ストリームのアドレス、数値、間引いたバッファー・ビットレートの記録がお使いのコンピューターの拡張機能ストレージに保存されます(最大50件)。リクエストヘッダーとライセンスサーバーは含まれません。比較ページで1件ずつ削除できます。
- ネットワークリクエストは、開いたストリームと、そのストリームが参照するプレイリスト・セグメントにのみ送られます。DRMライセンスサーバーを入力した場合は、そのサーバーにライセンス要求も送ります。
- 入力したリクエストヘッダーとライセンスサーバーは開いているプレーヤーページにのみあり、保存やエクスポートはしません。
- DevToolsパネルはレスポンスヘッダーのうちキャッシュ・CDN関連(X-Cache、Age、Cache-Controlなど)だけをメモリに保持し、Cookieは読みません。検査中のページのvideo要素の状態(バッファー、途切れ、映像サイズ、ドロップフレーム)を1秒ごとに読み、途切れを数えるためにその要素にイベントリスナーをいくつか追加します。ページのほかの内容は読まず、どこにも送信しません。
- 各権限の用途は、上の英語本文のPermissionsと同じです。

お問い合わせ: https://github.com/segvue/segvue/issues
