# SegVue privacy policy

Last updated: 2026-12-30

SegVue is a browser extension that plays HLS and DASH streams and shows how they load. It is built to work without collecting anything about you.

## What SegVue does not do

- It does not send any data to the SegVue developers or to any other server operated for SegVue. There is no SegVue server.
- It has no analytics, telemetry, tracking or advertising.
- It does not sell or share data with anyone.

## What stays on your computer

- **Settings and recent streams.** The addresses of the last 10 streams you opened and your settings are kept in the browser's extension storage on your computer. You can remove recent streams in the popup, turn the list off in Settings, or remove all data by removing the extension.
- **Measurements.** Segment timings, buffer levels and other measurements exist only in the open player page or DevTools panel, and are gone when you close it, unless you export them. The reading of a page you watch from the popup (below) is kept only in memory, by the watch in that page; SegVue's background keeps of it only what the toolbar mark is set from: whether the page has a video, the two verdicts (playback and network: fine, worth a look or a problem) and which network watch the network verdict belongs to, not the address or any figure, until that tab closes or loads another page; nothing of it is written to storage. It holds the page address without its query or fragment, the verdict's headlines and a few rounded figures, and no request address. The watch in the page also holds whether you stopped it and, while you watch its network, the sites you let it see and since when.
- **Exports.** JSON and CSV files are saved only when you press an export button, to the place your browser saves downloads. Exported files and saved sessions leave out each address's query and fragment, where signed tokens usually sit, unless you turn on "Keep tokens in exported files" in Settings. A token written inside the path stays. A key written inline in a playlist (a data: address) is shown and exported as hidden. SegVue omits the playlist text from the file if it detects possible credentials after cleaning or cannot read the text safely.
- **Saved sessions.** When you press Save in the player, or open session files on the compare page, the session's stream address, figures and a thinned-out buffer and bitrate series (up to 50 sessions) are kept in the browser's extension storage on your computer. Request headers and license servers are not part of them. You can remove each one on the compare page.

## Pages you watch from the popup

- **When it starts:** opening the popup on a tab lists the streams of that page and starts watching the page's main video element (playback events, buffered range, frame counts, picture size). Nothing is read on a page before you open the popup on it.
- **How long:** until the tab closes, loads another page, or you press "Stop watching this page" in the popup. After a stop, opening the popup doesn't start it again on that page until you press "Watch this page".
- **The network (only when you ask):** pressing "Watch the network too" asks Chrome to let SegVue see the page's site and the sites its stream came from, even if you granted them before. From then on, for that tab only, SegVue sees the page's HLS and DASH requests (address, status, timing, caching headers) and judges them in the page's watch. No response body is read from them.
- **Playlist copies:** to read segment lengths and quality, SegVue fetches each playlist and MPD the watched page loads once more, from the same address, with the cookies the browser sends to that site. When the watch starts, it also fetches once the playlists the page loaded before (up to 8, read from the page's own list of loaded addresses, only on the sites you granted), since a player doesn't load them again; these copies are read only for quality and segment length and aren't counted, and their addresses aren't kept once fetched. You can turn this off in Settings ("Fetch a watched page's playlists again"), for example for sites with one-time addresses or request limits.
- **What the popup gets:** the page address without its query or fragment, the verdict headlines and a few rounded figures; no request address. **Copy report** gives the popup a report built the same way (addresses without query or fragment), which it puts on your clipboard when you press it.
- **What the window gets:** "Open in a window" opens a SegVue page beside the page; while it is open, the page's watch sends it its full reading, the stream requests and playlists of a network watch you started included, every address without its query or fragment. The window keeps the last of it until you close it, and writes nothing to storage.
- Nothing of this leaves your browser, except those copies, which go to the same site the page itself loaded them from (with their full address, as the page loaded them).

## Network requests

SegVue requests only the stream addresses you open, and the playlists and segments those streams point to, directly from the servers that host them, just as any video player would. When you run a manifest check, SegVue loads each variant playlist of that stream once and a few of its segments. For a stream encrypted with HLS AES-128, it also downloads up to four of the stream's key files to decrypt those few segments; the keys stay in memory for that check and are never saved, sent anywhere else or shown. Request headers and a DRM license server you enter are kept only in the open player page and are never saved or exported; when you enter a license server, the player sends license requests to it, as the stream's own player would.

## Permissions

- **storage:** keeps your settings, recent streams and saved sessions.
- **contextMenus:** adds "Open in SegVue" to stream links.
- **declarativeNetRequest:** when you turn on auto-open, sends `.m3u8` and `.mpd` addresses you open to the SegVue player page.
- **activeTab and scripting:** when you open the popup, read the tab you are on: its video elements and the addresses it loaded, to list its streams, and its main video's state, to watch how it plays (see above). They change nothing on the page.
- **webRequest:** sees, without blocking or changing them, the stream requests of a tab you asked to watch the network of, and only to sites you granted.
- **Site access (optional):** asked for one site at a time when a stream server blocks requests from extensions, for the sites of a page when you press "Watch the network too", and for all sites only if you turn on auto-open, because Chrome only lets extensions redirect addresses on sites they can access. SegVue uses this access only to load streams, to redirect stream links and to watch the stream requests of a page you asked it to watch. It does not change web pages.
- **DevTools panel:** reads the network requests of the page you are inspecting, only while DevTools is open, and keeps only HLS and DASH requests in memory. Of their response headers it keeps only those about caching and the CDN (such as `X-Cache`, `Age`, `Cache-Control`), never cookies. It also reads the state of the page's video element (buffer, stalls, picture size, dropped frames) once a second, and adds a few listeners to that element to count stalls; it reads nothing else on the page and sends nothing anywhere.

## Contact

Questions about this policy: open an issue at https://github.com/segvue/segvue/issues.

---

# SegVue 개인정보 처리방침

최종 수정: 2026-12-30

SegVue는 HLS·DASH 스트림을 재생하고 불러오는 과정을 보여 주는 브라우저 확장이에요. 사용자에 대한 정보를 모으지 않고 동작하도록 만들었어요.

- SegVue 개발자나 다른 서버로 어떤 데이터도 보내지 않아요. SegVue 서버는 없어요.
- 사용 통계, 추적, 광고가 없고, 데이터를 팔거나 공유하지 않아요.
- 최근 연 스트림 주소 10개와 설정은 사용자 컴퓨터의 확장 저장소에만 남아요. 팝업에서 지우거나, 설정에서 기록을 끄거나, 확장을 제거하면 사라져요.
- 측정 결과는 열려 있는 플레이어 페이지나 DevTools 패널 안에만 있고, 닫으면 사라져요. 내보내기를 누를 때만 파일로 저장돼요. 내보낸 파일과 저장한 세션에는 주소의 쿼리와 프래그먼트(서명 토큰이 보통 여기 있어요)가 빠져요. 설정에서 "내보낸 파일에 토큰 남기기"를 켜면 남아요. 경로 안에 쓴 토큰은 남아요. 플레이리스트 안에 직접 쓴 키(data: 주소)는 가려서 보여 주고 내보내요. 정리한 뒤에도 인증 정보로 추정되는 값이 감지되거나 안전하게 읽을 수 없는 플레이리스트 원문은 파일에서 제외합니다.
- 플레이어에서 세션 저장을 누르거나 비교 페이지에서 세션 파일을 열면, 스트림 주소와 수치, 간추린 버퍼·비트레이트 기록이 사용자 컴퓨터의 확장 저장소에 남아요(최대 50개). 요청 헤더와 라이선스 서버는 들어가지 않아요. 비교 페이지에서 하나씩 지울 수 있어요.
- 네트워크 요청은 사용자가 연 스트림과 그 스트림이 가리키는 플레이리스트·세그먼트로만 가요. DRM 라이선스 서버를 입력하면 그 서버로 라이선스 요청도 보내요.
- 입력한 요청 헤더와 라이선스 서버는 열려 있는 플레이어 페이지에만 있고 저장하거나 내보내지 않아요.
- DevTools 패널은 응답 헤더 중 캐시·CDN 관련 헤더(X-Cache, Age, Cache-Control 등)만 메모리에 두고 쿠키는 읽지 않아요. 검사 중인 페이지의 video 요소 상태(버퍼, 끊김, 영상 크기, 누락 프레임)를 1초마다 읽고, 끊김을 세려고 그 요소에 이벤트 리스너 몇 개를 붙여요. 페이지의 다른 내용은 읽지 않고 어디로도 보내지 않아요.
- 팝업에서 페이지를 보면: 탭에서 팝업을 열면 그 페이지의 스트림을 찾고, 페이지의 주 영상(재생 이벤트, 버퍼, 프레임 수, 크기)을 지켜보기 시작해요. 팝업을 열기 전에는 페이지를 읽지 않아요. 탭을 닫거나 다른 페이지로 가거나 팝업에서 "이 페이지 그만 보기"를 누를 때까지 이어져요. 그만 본 페이지는 "이 페이지 보기"를 누를 때까지 다시 보지 않아요.
- 네트워크는 "네트워크도 보기"를 누를 때만 봐요. 전에 허용한 사이트여도 마찬가지예요. 그 탭의 HLS·DASH 요청(주소, 상태, 시간, 캐시 헤더)만 보고 응답 본문은 읽지 않아요. 세그먼트 길이와 화질을 읽으려고 페이지가 받은 재생 목록을 같은 주소에서 브라우저가 그 사이트에 보내는 쿠키와 함께 한 번 더 받아요. 관찰을 시작할 때는 플레이어가 다시 받지 않는, 그 전에 받은 재생 목록도 한 번 받아요(페이지의 받은 주소 목록에서 최대 8개, 허용한 사이트만). 이 사본은 화질과 세그먼트 길이를 읽는 데만 쓰고 요청 수에는 세지 않으며, 주소는 받은 뒤 남겨 두지 않아요. 설정의 "지켜보는 페이지의 재생 목록 다시 받기"로 끌 수 있어요.
- 이렇게 본 결과는 탭을 닫거나 다른 페이지로 갈 때까지 그 페이지 관찰기의 메모리에만 있어요. SegVue 백그라운드는 툴바 표시에 쓰는 것만 가져요. 영상이 있는지, 두 판정(재생과 네트워크의 정상·주의·문제), 네트워크 판정이 어느 네트워크 관찰의 것인지예요. 주소나 수치는 갖지 않아요. 결과는 저장소에 쓰지 않아요. 쿼리와 프래그먼트를 뺀 페이지 주소, 판정 제목, 반올림한 수치 몇 개만 있고 요청 주소는 없어요. 페이지의 관찰기는 관찰을 멈췄는지와, 네트워크를 보는 동안 보도록 허락한 사이트와 시작 시각도 함께 갖고 있어요. 다시 받기 요청이 그 사이트로 가는 것 말고는 브라우저 밖으로 나가지 않아요.
- 팝업은 쿼리와 프래그먼트를 뺀 페이지 주소, 판정 제목, 반올림한 수치 몇 개만 받고 요청 주소는 받지 않아요. "리포트 복사"를 누르면 같은 방식(쿼리와 프래그먼트를 뺀 주소)으로 만든 리포트를 받아 클립보드에 넣어요.
- "창에서 자세히 보기"로 연 SegVue 창은, 열려 있는 동안 페이지 관찰기에서 관찰 내용 전체를 받아요. 직접 켠 네트워크 관찰의 스트림 요청과 재생 목록도 포함하고, 모든 주소에서 쿼리와 프래그먼트를 빼요. 창은 닫을 때까지 마지막 내용을 갖고 있고 저장소에는 쓰지 않아요.
- 권한별 용도는 위 영어 본문의 Permissions 항목과 같아요.

문의: https://github.com/segvue/segvue/issues

---

# SegVue プライバシーポリシー

最終更新: 2026-12-30

SegVueは、HLS・DASHストリームを再生し、その読み込みの様子を表示するブラウザ拡張機能です。利用者の情報を収集せずに動作するよう設計しています。

- SegVueの開発者やその他のサーバーにデータを送信しません。SegVueのサーバーはありません。
- 利用統計、トラッキング、広告はなく、データを販売・共有しません。
- 最近開いたストリームのアドレス10件と設定は、お使いのコンピューターの拡張機能ストレージにのみ保存されます。ポップアップから削除するか、設定で記録をオフにするか、拡張機能を削除すると消えます。
- 計測結果は開いているプレーヤーページまたはDevToolsパネル内にのみあり、閉じると消えます。エクスポートしたときだけファイルとして保存されます。書き出したファイルと保存したセッションには、アドレスのクエリとフラグメント(署名トークンは通常ここにあります)を含めません。設定で「書き出したファイルにトークンを残す」をオンにすると残ります。パス内のトークンは残ります。プレイリストに直接書かれたキー(data:アドレス)は伏せて表示・書き出しします。処理後も認証情報と思われる値が検出された場合や、プレイリストの原文を安全に読み取れない場合は、原文をファイルに含めません。
- プレーヤーでセッション保存を押すか、比較ページでセッションファイルを開くと、ストリームのアドレス、数値、間引いたバッファー・ビットレートの記録がお使いのコンピューターの拡張機能ストレージに保存されます(最大50件)。リクエストヘッダーとライセンスサーバーは含まれません。比較ページで1件ずつ削除できます。
- ネットワークリクエストは、開いたストリームと、そのストリームが参照するプレイリスト・セグメントにのみ送られます。DRMライセンスサーバーを入力した場合は、そのサーバーにライセンス要求も送ります。
- 入力したリクエストヘッダーとライセンスサーバーは開いているプレーヤーページにのみあり、保存やエクスポートはしません。
- DevToolsパネルはレスポンスヘッダーのうちキャッシュ・CDN関連(X-Cache、Age、Cache-Controlなど)だけをメモリに保持し、Cookieは読みません。検査中のページのvideo要素の状態(バッファー、途切れ、映像サイズ、ドロップフレーム)を1秒ごとに読み、途切れを数えるためにその要素にイベントリスナーをいくつか追加します。ページのほかの内容は読まず、どこにも送信しません。
- ポップアップでページを見る場合: タブでポップアップを開くと、そのページのストリームを探し、ページのメイン映像(再生イベント、バッファー、フレーム数、サイズ)を見始めます。ポップアップを開く前にページを読むことはありません。タブを閉じるか、別のページに移るか、ポップアップで「このページを見るのをやめる」を押すまで続きます。停止したページは「このページを見る」を押すまで再び見ません。
- ネットワークは「ネットワークも見る」を押したときだけ見ます。以前に許可したサイトでも同じです。そのタブのHLS・DASH要求(アドレス、状態、時間、キャッシュヘッダー)だけを見て、レスポンス本文は読みません。セグメントの長さと画質を読むため、ページが取得したプレイリストを同じアドレスから、ブラウザがそのサイトに送るCookieとともにもう一度取得します。見始めるときは、プレーヤーが再取得しない、それ以前に取得したプレイリストも一度取得します(ページの取得アドレス一覧から最大8件、許可したサイトのみ)。この写しは画質とセグメントの長さを読むためだけに使い、リクエスト数には数えず、取得後にアドレスを残しません。設定の「見ているページのプレイリストを再取得」でオフにできます。
- こうして見た結果は、タブを閉じるか別のページに移るまで、そのページの観察のメモリにだけあります。SegVueのバックグラウンドが持つのは、ツールバーの表示に使うものだけです。動画があるかどうか、二つの判定(再生とネットワークの正常・注意・問題)、ネットワークの判定がどのネットワーク観察のものかで、アドレスや数値は持ちません。結果はストレージに書き込みません。クエリとフラグメントを除いたページのアドレス、判定の見出し、丸めた数値がいくつかあるだけで、要求アドレスはありません。ページの観察は、観察を止めたかどうかと、ネットワークを見ている間は見ることを許可したサイトと開始時刻も持っています。再取得の要求がそのサイトに送られることを除き、ブラウザの外には出ません。
- ポップアップが受け取るのは、クエリとフラグメントを除いたページのアドレス、判定の見出し、丸めた数値がいくつかだけで、要求アドレスは受け取りません。「レポートをコピー」を押すと、同じ方法(クエリとフラグメントを除いたアドレス)で作ったレポートを受け取り、クリップボードに入れます。
- 「ウィンドウで詳しく見る」で開いたSegVueのウィンドウは、開いている間、ページの観察から観察内容の全体を受け取ります。自分でオンにしたネットワーク観察のストリーム要求とプレイリストも含み、すべてのアドレスからクエリとフラグメントを除きます。ウィンドウは閉じるまで最後の内容を持ち、ストレージには書き込みません。
- 各権限の用途は、上の英語本文のPermissionsと同じです。

お問い合わせ: https://github.com/segvue/segvue/issues
