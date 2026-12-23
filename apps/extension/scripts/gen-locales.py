"""Generates public/_locales/{en,ko,ja}/messages.json from one table.

Edit the MESSAGES table and run: python3 scripts/gen-locales.py
Entries are grouped by key prefix; keep one entry per key.
"""
import json
import pathlib

# key: (en, ko, ja, placeholders)
# placeholders map a name to its $n index, e.g. {"code": 1}; their order follows the arguments passed to t().
MESSAGES = {
    # Extension name and description (the store takes the title from the manifest)
    "extName": ("SegVue – HLS & DASH Player and Analyzer", "SegVue – HLS·DASH 플레이어 겸 분석기", "SegVue – HLS・DASH プレーヤー&アナライザー", None),
    "extShortName": ("SegVue", "SegVue", "SegVue", None),
    "extDescription": (
        "Play HLS and DASH streams and watch segment downloads, buffer, bitrate and stalls live.",
        "HLS·DASH 스트림을 재생하며 세그먼트 다운로드, 버퍼, 비트레이트, 끊김을 실시간으로 보여 줍니다.",
        "HLS・DASHストリームを再生し、セグメントのダウンロード、バッファ、ビットレート、停止をリアルタイムで表示します。",
        None,
    ),

    # url
    "urlPlaceholder": ("HLS (.m3u8) or DASH (.mpd) URL", "HLS(.m3u8) 또는 DASH(.mpd) 주소", "HLS(.m3u8)またはDASH(.mpd)のURL", None),

    # invalid
    "invalidUrl": ("Enter a URL that starts with http:// or https://.", "http:// 또는 https://로 시작하는 주소를 넣어 주세요.", "http://またはhttps://で始まるURLを入力してください。", None),

    # Popup
    "popupOpen": ("Open in player", "플레이어에서 열기", "プレーヤーで開く", None),
    "popupRecent": ("Recent", "최근 주소", "最近のURL", None),
    "popupRecentEmpty": ("No recent streams yet.", "아직 연 스트림이 없어요.", "まだ開いたストリームはありません。", None),
    "popupAbout": ("About and support", "정보·후원", "情報・支援", None),

    # remove
    "remove": ("Remove", "삭제", "削除", None),

    # language
    "languageLabel": ("Language", "언어", "言語", None),
    "languageAuto": ("Auto (Chrome)", "자동(크롬 언어)", "自動(Chromeの言語)", None),

    # Player page
    "playerLoading": ("Loading stream…", "스트림을 불러오는 중…", "ストリームを読み込み中…", None),
    "playerEmptyTitle": ("No stream yet", "아직 연 스트림이 없어요", "まだストリームがありません", None),
    "playerPlay": ("Play", "재생", "再生", None),
    "playerEmpty": (
        "Paste an HLS (.m3u8) or DASH (.mpd) URL above to start.",
        "위에 HLS(.m3u8) 또는 DASH(.mpd) 주소를 넣으면 시작해요.",
        "上にHLS(.m3u8)またはDASH(.mpd)のURLを入力すると開始します。",
        None,
    ),

    # DevTools panel
    "dtEmptyTitle": ("Waiting for stream requests", "스트림 요청을 기다리는 중", "ストリームのリクエストを待っています", None),
    "dtEmpty": (
        "Play an HLS or DASH stream on this page. Its manifest and segment requests will show up here.",
        "이 페이지에서 HLS·DASH 스트림을 재생하면 매니페스트와 세그먼트 요청이 여기에 나와요.",
        "このページでHLS・DASHストリームを再生すると、マニフェストとセグメントのリクエストがここに表示されます。",
        None,
    ),
    "dtNavigateHint": (
        "The list starts over when the page navigates. Requests made before DevTools opened are included when Chrome kept them.",
        "페이지를 이동하면 목록이 새로 시작돼요. DevTools를 열기 전의 요청도 크롬이 기록해 두었다면 함께 보여요.",
        "ページを移動すると一覧は最初からになります。DevToolsを開く前のリクエストも、Chromeが記録していれば表示されます。",
        None,
    ),
    "dtClear": ("Clear", "지우기", "クリア", None),
    "dtManifests": ("Manifests", "매니페스트", "マニフェスト", None),
    "dtRequests": ("Segment requests", "세그먼트 요청", "セグメントのリクエスト", None),
    "dtRequestCount": ("$COUNT$ requests, newest first", "요청 $COUNT$개, 최신순", "リクエスト$COUNT$件、新しい順", {"count": 1}),
    "dtStatus": ("Status", "상태", "ステータス", None),
    "dtSize": ("Size", "크기", "サイズ", None),
    "dtTtfb": ("TTFB", "첫 바이트", "TTFB", None),
    "dtHeadroom": ("Headroom", "여유율", "余裕率", None),
    "dtDownload": ("Time", "시간", "時間", None),
    "dtThroughput": ("Throughput", "처리량", "スループット", None),
    "dtType": ("Type", "종류", "種類", None),
    "dtMaster": ("master", "마스터", "マスター", None),
    "dtMedia": ("media", "미디어", "メディア", None),
    "dtCheck": ("Check", "검사", "検査", None),
    "dtRequestsTotal": ("Requests", "요청", "リクエスト", None),
    "dtFailed": ("Failed", "실패", "失敗", None),
    "dtPlayerHistory": (
        "From SegVue's player on this tab, including segments loaded before DevTools opened. The request list starts when DevTools opens.",
        "이 탭의 SegVue 플레이어가 받은 세그먼트로, DevTools를 열기 전 것도 포함해요. 요청 목록은 DevTools를 연 뒤부터 쌓여요.",
        "このタブのSegVueプレーヤーが取得したセグメントで、DevToolsを開く前のものも含みます。リクエスト一覧はDevToolsを開いてから記録されます。",
        None,
    ),
    "dtHeadroomHint": (
        "Headroom needs segment durations, which SegVue reads from HLS media playlists the page loaded. DASH segments show no headroom yet.",
        "다운로드 여유는 페이지가 받은 HLS 미디어 플레이리스트에서 세그먼트 길이를 읽어 계산해요. DASH 세그먼트는 아직 표시하지 않아요.",
        "ヘッドルームは、ページが読み込んだHLSメディアプレイリストからセグメントの長さを読み取って計算します。DASHのセグメントはまだ表示しません。",
        None,
    ),
    "dtQueued": ("Median queue", "대기열 중앙값", "キュー中央値", None),
    "dtCached": ("From cache", "캐시 응답", "キャッシュ応答", None),
    "dtCachedMark": ("cache", "캐시", "キャッシュ", None),
    "dtTtfbTip": ("Queue $QUEUE$ before sending", "보내기 전 대기열 $QUEUE$", "送信前のキュー $QUEUE$", {"queue": 1}),

    # protocol
    "protocolAuto": ("Auto", "자동", "自動", None),
    "protocolHls": ("HLS", "HLS", "HLS", None),
    "protocolDash": ("DASH", "DASH", "DASH", None),

    # unknown
    "unknownProtocol": (
        "Couldn't tell whether this URL is HLS or DASH. Pick one from the list.",
        "이 주소가 HLS인지 DASH인지 알 수 없어요. 목록에서 골라 주세요.",
        "このURLがHLSかDASHか判別できません。一覧から選んでください。",
        None,
    ),

    # fatal
    "fatalError": ("Playback stopped because of an error: $CODE$", "오류로 재생이 멈췄어요: $CODE$", "エラーのため再生が停止しました: $CODE$", {"code": 1}),

    # cors
    "corsHint": (
        "If nothing loads, the stream server may be refusing the request, or the stream may need a sign-in or token.",
        "아무것도 불러오지 못하면 스트림 서버가 요청을 거절하고 있거나, 로그인이나 토큰이 필요한 스트림일 수 있어요.",
        "何も読み込まれない場合、ストリームのサーバーがリクエストを拒否しているか、ログインやトークンが必要なストリームの可能性があります。",
        None,
    ),

    # allow
    "allowSite": ("Allow access to $HOSTS$", "$HOSTS$ 접근 허용", "$HOSTS$へのアクセスを許可", {"hosts": 1}),
    "allowSiteHint": (
        "This server doesn't allow requests from extensions. If you allow SegVue to access it, SegVue can load the stream directly. SegVue only uses this to load streams.",
        "이 서버는 확장의 요청을 허용하지 않아요. SegVue에 이 사이트 접근을 허용하면 스트림을 직접 불러올 수 있어요. 스트림을 불러오는 데만 써요.",
        "このサーバーは拡張機能からのリクエストを許可していません。SegVueにこのサイトへのアクセスを許可すると、ストリームを直接読み込めます。ストリームの読み込みにのみ使用します。",
        None,
    ),
    "allowSiteDenied": ("Access wasn't allowed, so the stream can't be loaded.", "접근이 허용되지 않아 스트림을 불러올 수 없어요.", "アクセスが許可されなかったため、ストリームを読み込めません。", None),

    # Auto-open
    "autoOpenLabel": ("Open .m3u8 and .mpd links in SegVue", ".m3u8·.mpd 링크를 SegVue로 열기", ".m3u8・.mpdのリンクをSegVueで開く", None),
    "autoOpenHint": (
        "Chrome will ask for access to all sites, because it only lets extensions redirect addresses on sites they can access. SegVue only redirects stream links and reads nothing else.",
        "크롬은 접근 권한이 있는 사이트의 주소만 확장이 바꿀 수 있게 해서, 모든 사이트 접근 권한을 물어봐요. SegVue는 스트림 링크만 넘기고 다른 것은 읽지 않아요.",
        "Chromeは拡張機能がアクセスできるサイトのアドレスしか転送できないため、すべてのサイトへのアクセスを求めます。SegVueはストリームのリンクだけを転送し、それ以外は読み取りません。",
        None,
    ),
    "autoOpenDenied": (
        "Auto-open stays off because access wasn't allowed. You can still right-click a link and choose Open in SegVue.",
        "접근이 허용되지 않아 자동 열기는 꺼 둘게요. 링크를 우클릭해 'SegVue로 열기'를 고를 수는 있어요.",
        "アクセスが許可されなかったため、自動で開く機能はオフのままです。リンクを右クリックして「SegVueで開く」を選ぶことはできます。",
        None,
    ),

    # context
    "contextMenuOpen": ("Open in SegVue", "SegVue로 열기", "SegVueで開く", None),

    # stalled
    "stalled": ("Stalled", "끊김", "停止中", None),

    # section
    "sectionLadder": ("Renditions", "화질 단계", "画質レベル", None),
    "sectionSummary": ("Summary", "요약", "概要", None),
    "sectionLog": ("Events", "이벤트 기록", "イベント記録", None),
    "sectionInspect": ("Manifest check", "매니페스트 검사", "マニフェスト検査", None),

    # Manifest check panel
    "inspectHint": (
        "Loads the master playlist and every variant playlist once, and checks them against the HLS spec (RFC 8216).",
        "마스터 플레이리스트와 모든 화질 단계 플레이리스트를 한 번씩 받아 HLS 규격(RFC 8216)에 맞는지 확인해요.",
        "マスタープレイリストとすべてのバリアントのプレイリストを一度ずつ読み込み、HLS仕様(RFC 8216)に沿っているか確認します。",
        None,
    ),
    "inspectRun": ("Check manifest", "매니페스트 검사", "マニフェストを検査", None),
    "inspectRerun": ("Check again", "다시 검사", "再検査", None),
    "inspectRunning": ("Checking…", "검사 중…", "検査中…", None),
    "inspectNone": ("No problems found.", "문제를 찾지 못했어요.", "問題は見つかりませんでした。", None),
    "inspectMaster": ("Master playlist", "마스터 플레이리스트", "マスタープレイリスト", None),
    "inspectVariant": ("Variant", "화질 단계", "バリアント", None),
    "inspectVariants": ("Variant playlists", "화질 단계 플레이리스트", "バリアントのプレイリスト", None),
    "inspectSegments": ("Segments", "세그먼트", "セグメント", None),
    "inspectLength": ("Length", "길이", "長さ", None),
    "inspectTarget": ("Target", "목표 길이", "目標長", None),
    "inspectMaxSegment": ("Longest", "가장 긴 것", "最長", None),
    "inspectLive": ("Live", "라이브", "ライブ", None),
    "inspectSegmentsRead": ("Segments read", "읽어 본 세그먼트", "読み込んだセグメント", None),
    "inspectSequence": ("Seq.", "순번", "番号", None),
    "inspectContainer": ("Format", "형식", "形式", None),
    "inspectStart": ("Start", "시작", "開始", None),
    "inspectKeyframe": ("Keyframe", "키프레임", "キーフレーム", None),
    "inspectYes": ("Yes", "예", "はい", None),
    "inspectNo": ("No", "아니요", "いいえ", None),
    "inspectListedLength": ("Actual / listed in the manifest ($LENGTH$)", "실제 / 매니페스트 값($LENGTH$)", "実際 / マニフェストの値($LENGTH$)", {"length": 1}),
    "inspectFailed": ("Failed", "실패", "失敗", None),
    "inspectRaw": ("Playlist text", "플레이리스트 원문", "プレイリスト本文", None),
    "inspectTruncated": ("Only the first 200 KB is shown.", "앞의 200KB만 보여요.", "先頭の200KBのみ表示しています。", None),
    "inspectRenditions": ("Alternate renditions and I-frame playlists", "대체 렌디션과 I-frame 재생목록", "代替レンディションとIフレームプレイリスト", None),
    "inspectRenditionType": ("Type", "종류", "種類", None),
    "inspectRenditionName": ("Name", "이름", "名前", None),
    "inspectRepresentation": ("Representation", "표현", "Representation", None),

    # network
    "networkError": ("network error", "네트워크 오류", "ネットワークエラー", None),

    # Check severity
    "severityError": ("Error", "오류", "エラー", None),
    "severityWarning": ("Warning", "주의", "注意", None),
    "severityInfo": ("Note", "참고", "参考", None),

    # Manifest checks
    "checkFetchFailed": (
        "$WHERE$: couldn't load the playlist ($STATUS$).",
        "$WHERE$: 플레이리스트를 받지 못했어요($STATUS$).",
        "$WHERE$: プレイリストを読み込めませんでした($STATUS$)。",
        {"where": 1, "status": 2},
    ),
    "checkHlsNotPlaylist": (
        "$WHERE$: this isn't an HLS playlist (no #EXTM3U at the top).",
        "$WHERE$: HLS 플레이리스트가 아니에요(맨 위에 #EXTM3U가 없음).",
        "$WHERE$: HLSプレイリストではありません(先頭に#EXTM3Uがありません)。",
        {"where": 1},
    ),
    "checkHlsNoVariants": ("The master playlist lists no variants.", "마스터 플레이리스트에 화질 단계가 하나도 없어요.", "マスタープレイリストにバリアントがありません。", None),
    "checkHlsMissingCodecs": (
        "$WHERE$: no CODECS attribute, so players may have to guess the format.",
        "$WHERE$: CODECS 속성이 없어 플레이어가 형식을 추측해야 할 수 있어요.",
        "$WHERE$: CODECS属性がないため、プレーヤーが形式を推測する必要があるかもしれません。",
        {"where": 1},
    ),
    "checkHlsMissingResolution": ("$WHERE$: no RESOLUTION attribute.", "$WHERE$: RESOLUTION 속성이 없어요.", "$WHERE$: RESOLUTION属性がありません。", {"where": 1}),
    "checkHlsMissingBandwidth": (
        "$WHERE$: no BANDWIDTH attribute, which is required.",
        "$WHERE$: 필수인 BANDWIDTH 속성이 없어요.",
        "$WHERE$: 必須のBANDWIDTH属性がありません。",
        {"where": 1},
    ),
    "checkHlsAverageAboveBandwidth": (
        "$WHERE$: AVERAGE-BANDWIDTH is higher than BANDWIDTH, which should be the peak.",
        "$WHERE$: AVERAGE-BANDWIDTH가 최대값이어야 할 BANDWIDTH보다 커요.",
        "$WHERE$: AVERAGE-BANDWIDTHが、最大値であるべきBANDWIDTHより大きくなっています。",
        {"where": 1},
    ),
    "checkHlsDuplicateBandwidth": (
        "$COUNT$ variants share the same BANDWIDTH ($BANDWIDTH$).",
        "화질 단계 $COUNT$개의 BANDWIDTH가 같아요($BANDWIDTH$).",
        "$COUNT$個のバリアントのBANDWIDTHが同じです($BANDWIDTH$)。",
        {"count": 1, "bandwidth": 2},
    ),
    "checkHlsNoIndependentSegments": (
        "No #EXT-X-INDEPENDENT-SEGMENTS tag, so players may wait for a keyframe after switching.",
        "#EXT-X-INDEPENDENT-SEGMENTS 태그가 없어 화질을 바꾼 뒤 키프레임을 기다릴 수 있어요.",
        "#EXT-X-INDEPENDENT-SEGMENTSタグがないため、切り替え後にキーフレームを待つ場合があります。",
        None,
    ),
    "checkHlsTooManyVariants": (
        "Only the first $CHECKED$ of $TOTAL$ variants were checked.",
        "화질 단계 $TOTAL$개 중 앞의 $CHECKED$개만 검사했어요.",
        "$TOTAL$個のバリアントのうち、先頭の$CHECKED$個のみ検査しました。",
        {"checked": 1, "total": 2},
    ),
    "checkHlsMissingTargetDuration": (
        "$WHERE$: no #EXT-X-TARGETDURATION, which is required.",
        "$WHERE$: 필수인 #EXT-X-TARGETDURATION이 없어요.",
        "$WHERE$: 必須の#EXT-X-TARGETDURATIONがありません。",
        {"where": 1},
    ),
    "checkHlsEmptyPlaylist": ("$WHERE$: the playlist has no segments.", "$WHERE$: 플레이리스트에 세그먼트가 없어요.", "$WHERE$: プレイリストにセグメントがありません。", {"where": 1}),
    "checkHlsSegmentOverTarget": (
        "$WHERE$: $COUNT$ segments are longer than the target duration of $TARGET$ s (longest $MAX$ s).",
        "$WHERE$: 세그먼트 $COUNT$개가 목표 길이 $TARGET$초보다 길어요(가장 긴 것 $MAX$초).",
        "$WHERE$: $COUNT$個のセグメントが目標長$TARGET$秒を超えています(最長$MAX$秒)。",
        {"where": 1, "count": 2, "target": 3, "max": 4},
    ),
    "checkHlsTargetDurationMismatch": (
        "Variants use different target durations ($VALUES$ s).",
        "화질 단계마다 목표 길이가 달라요($VALUES$초).",
        "バリアントごとに目標長が異なります($VALUES$秒)。",
        {"values": 1},
    ),
    "checkHlsSegmentCountMismatch": (
        "Variants have different segment counts ($MIN$ to $MAX$), so switching may skip or repeat content.",
        "화질 단계마다 세그먼트 수가 달라요($MIN$~$MAX$개). 화질을 바꿀 때 내용이 건너뛰거나 반복될 수 있어요.",
        "バリアントごとにセグメント数が異なります($MIN$〜$MAX$個)。切り替え時に内容が飛んだり繰り返されたりする可能性があります。",
        {"min": 1, "max": 2},
    ),
    "checkHlsDurationMismatch": ("Variant lengths differ by up to $DIFF$ s.", "화질 단계 사이 길이가 최대 $DIFF$초 달라요.", "バリアント間の長さが最大$DIFF$秒異なります。", {"diff": 1}),
    "checkDashNotMpd": ("This doesn't look like a DASH MPD.", "DASH MPD가 아닌 것 같아요.", "DASHのMPDではないようです。", None),
    "checkHlsMissingMediaGroup": (
        "$WHERE$ uses group \"$GROUP$\", but no EXT-X-MEDIA defines it.",
        "$WHERE$가 \"$GROUP$\" 그룹을 쓰지만, 그 그룹을 정의한 EXT-X-MEDIA가 없어요.",
        "$WHERE$は\"$GROUP$\"グループを使っていますが、それを定義するEXT-X-MEDIAがありません。",
        {"where": 1, "group": 2},
    ),
    "checkHlsRenditionDurationMismatch": (
        "$WHERE$ is $DIFF$ s longer or shorter than the video.",
        "$WHERE$의 길이가 영상과 $DIFF$초 달라요.",
        "$WHERE$の長さが映像と$DIFF$秒違います。",
        {"where": 1, "diff": 2},
    ),
    "checkHlsIframeNotIframesOnly": (
        "$WHERE$ is listed as an I-frame playlist but has no EXT-X-I-FRAMES-ONLY tag.",
        "$WHERE$는 I-frame 재생목록으로 등록됐지만 EXT-X-I-FRAMES-ONLY 태그가 없어요.",
        "$WHERE$はIフレームプレイリストとして登録されていますが、EXT-X-I-FRAMES-ONLYタグがありません。",
        {"where": 1},
    ),
    "checkDashNoRepresentations": (
        "The MPD has no video or audio representations.",
        "MPD에 비디오나 오디오 표현(Representation)이 없어요.",
        "MPDにビデオまたはオーディオのRepresentationがありません。",
        None,
    ),
    "checkDashMissingCodecs": ("$WHERE$ has no @codecs.", "$WHERE$에 @codecs가 없어요.", "$WHERE$に@codecsがありません。", {"where": 1}),
    "checkDashMissingBandwidth": ("$WHERE$ has no @bandwidth.", "$WHERE$에 @bandwidth가 없어요.", "$WHERE$に@bandwidthがありません。", {"where": 1}),
    "checkDashMissingResolution": ("$WHERE$ has no @width/@height.", "$WHERE$에 @width/@height가 없어요.", "$WHERE$に@width/@heightがありません。", {"where": 1}),
    "checkDashDuplicateBandwidth": (
        "$COUNT$ representations share $BANDWIDTH$.",
        "표현 $COUNT$개가 $BANDWIDTH$로 같아요.",
        "$COUNT$個のRepresentationが$BANDWIDTH$で同じです。",
        {"count": 1, "bandwidth": 2},
    ),
    "checkDashSegmentDurationMismatch": (
        "Video representations use different segment lengths: $VALUES$ s.",
        "비디오 표현마다 세그먼트 길이가 달라요: $VALUES$초.",
        "ビデオのRepresentationごとにセグメント長が違います: $VALUES$秒。",
        {"values": 1},
    ),
    "checkDashMultiPeriod": (
        "The MPD has $COUNT$ periods; each period boundary can cause a short gap.",
        "MPD에 기간(Period)이 $COUNT$개 있어요. 경계마다 짧은 끊김이 생길 수 있어요.",
        "MPDに$COUNT$個のPeriodがあります。境界ごとに短い途切れが起きることがあります。",
        {"count": 1},
    ),
    "checkDashLiveNoAvailabilityStart": (
        "Live MPD without availabilityStartTime: players can't find the live edge.",
        "라이브 MPD에 availabilityStartTime이 없어요. 플레이어가 라이브 끝을 찾을 수 없어요.",
        "ライブMPDにavailabilityStartTimeがありません。プレーヤーがライブの最先端を見つけられません。",
        None,
    ),
    "checkDashLiveNoUtcTiming": (
        "Live MPD without UTCTiming: players rely on the device clock, so latency is off by however far the clock is.",
        "라이브 MPD에 UTCTiming이 없어요. 플레이어가 기기 시계에 기대므로, 시계가 틀린 만큼 지연이 어긋나요.",
        "ライブMPDにUTCTimingがありません。プレーヤーが端末の時計に頼るため、時計のずれの分だけ遅延がずれます。",
        None,
    ),
    "checkDashLiveNoUpdatePeriod": (
        "Live MPD without minimumUpdatePeriod: players won't reload it.",
        "라이브 MPD에 minimumUpdatePeriod가 없어요. 플레이어가 다시 받지 않아요.",
        "ライブMPDにminimumUpdatePeriodがありません。プレーヤーが再読み込みしません。",
        None,
    ),
    "checkSegEncrypted": (
        "Segments are encrypted, so their contents weren't checked.",
        "세그먼트가 암호화돼 있어 내용은 확인하지 않았어요.",
        "セグメントが暗号化されているため、中身は確認していません。",
        None,
    ),
    "checkSegIndexFailed": ("$WHERE$: the segment index (sidx) couldn't be downloaded ($STATUS$).", "$WHERE$: 세그먼트 색인(sidx)을 받지 못했어요($STATUS$).", "$WHERE$: セグメントインデックス(sidx)を取得できませんでした($STATUS$)。", {"where": 1, "status": 2}),
    "checkSegIndexUnreadable": ("$WHERE$: indexRange doesn't point at a readable sidx, so its segments weren't read.", "$WHERE$: indexRange가 읽을 수 있는 sidx를 가리키지 않아 세그먼트를 읽지 않았어요.", "$WHERE$: indexRangeが読めるsidxを指していないため、セグメントを読んでいません。", {"where": 1}),
    "checkSegCodecMismatchMpd": (
        "$WHERE$: segments hold $FOUND$, which @codecs ($LISTED$) doesn't list. Players may pick a quality they can't play.",
        "$WHERE$: 세그먼트에 @codecs($LISTED$)에 없는 $FOUND$가 들어 있어요. 플레이어가 재생 못 하는 화질을 고를 수 있어요.",
        "$WHERE$: セグメントに@codecs($LISTED$)にない$FOUND$が入っています。プレーヤーが再生できない画質を選ぶ場合があります。",
        {"where": 1, "found": 2, "listed": 3},
    ),
    "checkSegDurationMismatchMpd": (
        "$WHERE$: segment $SEQ$ is $ACTUAL$ s long but the MPD says $LISTED$ s.",
        "$WHERE$: $SEQ$번 세그먼트 실제 길이는 $ACTUAL$초인데 MPD는 $LISTED$초예요.",
        "$WHERE$: セグメント$SEQ$の実際の長さは$ACTUAL$秒ですが、MPDは$LISTED$秒です。",
        {"where": 1, "seq": 2, "actual": 3, "listed": 4},
    ),
    "checkSegTimestampGapMpd": (
        "$WHERE$: segment $SEQ$ starts $GAP$ s away from where the previous one ended. Expect a stall or a skip.",
        "$WHERE$: $SEQ$번 세그먼트가 앞 세그먼트 끝에서 $GAP$초 떨어져 시작해요. 멈춤이나 건너뜀이 생겨요.",
        "$WHERE$: セグメント$SEQ$が前のセグメントの終わりから$GAP$秒ずれて始まります。停止やスキップが起きます。",
        {"where": 1, "seq": 2, "gap": 3},
    ),
    "checkSegFetchFailed": ("$WHERE$: segment $SEQ$ couldn't be downloaded ($STATUS$).", "$WHERE$: $SEQ$번 세그먼트를 받지 못했어요($STATUS$).", "$WHERE$: セグメント$SEQ$を取得できませんでした($STATUS$)。", {"where": 1, "seq": 2, "status": 3}),
    "checkSegUnreadable": ("$WHERE$: segment $SEQ$ is neither MPEG-TS nor fragmented MP4.", "$WHERE$: $SEQ$번 세그먼트가 MPEG-TS도 fMP4도 아니에요.", "$WHERE$: セグメント$SEQ$はMPEG-TSでもfMP4でもありません。", {"where": 1, "seq": 2}),
    "checkSegNoKeyframe": (
        "$WHERE$: segment $SEQ$ doesn't start with a keyframe. Switching to this quality or seeking here shows a frozen or broken picture.",
        "$WHERE$: $SEQ$번 세그먼트가 키프레임으로 시작하지 않아요. 이 화질로 바꾸거나 여기로 이동하면 화면이 멈추거나 깨져요.",
        "$WHERE$: セグメント$SEQ$がキーフレームで始まっていません。この画質への切り替えやシークで映像が止まったり乱れたりします。",
        {"where": 1, "seq": 2},
    ),
    "checkSegCodecMismatch": (
        "$WHERE$: segments hold $FOUND$, which CODECS ($LISTED$) doesn't list. Players may pick a quality they can't play.",
        "$WHERE$: 세그먼트에 CODECS($LISTED$)에 없는 $FOUND$가 들어 있어요. 플레이어가 재생 못 하는 화질을 고를 수 있어요.",
        "$WHERE$: セグメントにCODECS($LISTED$)にない$FOUND$が入っています。プレーヤーが再生できない画質を選ぶ場合があります。",
        {"where": 1, "found": 2, "listed": 3},
    ),
    "checkSegDurationMismatch": (
        "$WHERE$: segment $SEQ$ is $ACTUAL$ s long but EXTINF says $LISTED$ s.",
        "$WHERE$: $SEQ$번 세그먼트 실제 길이는 $ACTUAL$초인데 EXTINF는 $LISTED$초예요.",
        "$WHERE$: セグメント$SEQ$の実際の長さは$ACTUAL$秒ですが、EXTINFは$LISTED$秒です。",
        {"where": 1, "seq": 2, "actual": 3, "listed": 4},
    ),
    "checkSegTimestampGap": (
        "$WHERE$: segment $SEQ$ starts $GAP$ s away from where the previous one ended, with no discontinuity tag. Expect a stall or a skip.",
        "$WHERE$: $SEQ$번 세그먼트가 앞 세그먼트 끝에서 $GAP$초 떨어져 시작하는데 불연속 표시가 없어요. 멈춤이나 건너뜀이 생겨요.",
        "$WHERE$: セグメント$SEQ$が前のセグメントの終わりから$GAP$秒ずれて始まり、不連続タグがありません。停止やスキップが起きます。",
        {"where": 1, "seq": 2, "gap": 3},
    ),
    "checkSegMisaligned": (
        "Segment $SEQ$ starts up to $SPREAD$ s apart across qualities. Quality switches can jump or repeat a moment.",
        "$SEQ$번 세그먼트 시작 시각이 화질마다 최대 $SPREAD$초 달라요. 화질이 바뀔 때 장면이 튀거나 반복될 수 있어요.",
        "セグメント$SEQ$の開始時刻が画質ごとに最大$SPREAD$秒ずれています。画質の切り替えで場面が飛んだり繰り返したりします。",
        {"seq": 1, "spread": 2},
    ),
    "checkCorsManifest": (
        "The manifest has no CORS permission for other sites. A web player on another site may be blocked.",
        "매니페스트에 다른 사이트용 CORS 허용이 없어요. 다른 사이트의 웹 플레이어에서는 막힐 수 있어요.",
        "マニフェストに他サイト向けのCORS許可がありません。他サイトのWebプレーヤーではブロックされる場合があります。",
        None,
    ),
    "checkCorsPlaylist": (
        "A media playlist has no CORS permission for other sites. A web player on another site may be blocked.",
        "미디어 재생목록에 다른 사이트용 CORS 허용이 없어요. 다른 사이트의 웹 플레이어에서는 막힐 수 있어요.",
        "メディアプレイリストに他サイト向けのCORS許可がありません。他サイトのWebプレーヤーではブロックされる場合があります。",
        None,
    ),
    "checkCorsSegment": (
        "Segments have no CORS permission for other sites. A web player on another site may be blocked.",
        "세그먼트에 다른 사이트용 CORS 허용이 없어요. 다른 사이트의 웹 플레이어에서는 막힐 수 있어요.",
        "セグメントに他サイト向けのCORS許可がありません。他サイトのWebプレーヤーではブロックされる場合があります。",
        None,
    ),
    "checkCorsCmcdHeader": (
        "The server doesn't allow CMCD headers for other sites (Access-Control-Allow-Headers), though it allows the stream. A web player on another site that sends CMCD as headers is blocked; send CMCD as a query, or allow CMCD-Object, CMCD-Request, CMCD-Session and CMCD-Status.",
        "서버가 스트림은 다른 사이트에 허용하지만 CMCD 헤더는 허용하지 않아요(Access-Control-Allow-Headers). 다른 사이트의 웹 플레이어가 CMCD를 헤더로 보내면 막혀요. CMCD를 쿼리로 보내거나, 서버에서 CMCD-Object, CMCD-Request, CMCD-Session, CMCD-Status를 허용하세요.",
        "サーバーはストリームを他サイトに許可していますが、CMCDヘッダーは許可していません(Access-Control-Allow-Headers)。他サイトのWebプレーヤーがCMCDをヘッダーで送るとブロックされます。CMCDをクエリで送るか、サーバーでCMCD-Object、CMCD-Request、CMCD-Session、CMCD-Statusを許可してください。",
        None,
    ),
    "checkDashLiveDelay": (
        "Suggested presentation delay: $DELAY$ s behind live.",
        "권장 재생 지연(suggestedPresentationDelay): 라이브보다 $DELAY$초 뒤.",
        "推奨再生遅延(suggestedPresentationDelay): ライブより$DELAY$秒後。",
        {"delay": 1},
    ),

    # Export
    "exportTitle": ("Export", "내보내기", "エクスポート", None),
    "exportJson": ("Session (JSON)", "세션 전체(JSON)", "セッション全体(JSON)", None),
    "exportSegments": ("Segments (CSV)", "세그먼트(CSV)", "セグメント(CSV)", None),
    "exportSamples": ("Buffer and bitrate (CSV)", "버퍼·비트레이트(CSV)", "バッファ・ビットレート(CSV)", None),
    "exportRequests": ("Requests (CSV)", "요청 목록(CSV)", "リクエスト一覧(CSV)", None),

    # Summary groups
    "statGroupTiming": ("Start & response", "시작·응답", "開始・応答", None),
    "statGroupThroughput": ("Throughput & headroom", "처리량·여유", "スループット・余裕", None),
    "statGroupStability": ("Stability", "안정성", "安定性", None),
    "statGroupData": ("Data", "데이터", "データ", None),
    "statGroupBuffer": ("Buffer", "버퍼", "バッファ", None),
    "statGroupQuality": ("Quality", "화질", "画質", None),
    "statGroupLive": ("Live", "라이브", "ライブ", None),

    # Figure tooltips
    "tipStartup": (
        "From the first play request (autoplay or pressing Play) to the first frame. Time spent waiting for you to press Play isn't counted.",
        "첫 재생 요청(자동 재생이나 재생 버튼)부터 첫 화면까지예요. 재생 버튼을 누르기 전에 기다린 시간은 들어가지 않아요.",
        "最初の再生要求(自動再生または再生ボタン)から最初の映像までです。再生ボタンを押すまで待った時間は含みません。",
        None,
    ),
    "tipThroughput": (
        "Media bytes divided by the time any download was in progress. Audio and video downloads that overlap count once; the wait for the first byte is included, so this is lower than the link speed.",
        "미디어 바이트를 다운로드가 진행 중이던 시간으로 나눈 값이에요. 겹쳐 받은 오디오와 비디오는 한 번만 세고, 첫 바이트를 기다린 시간도 들어가서 회선 속도보다 낮게 나와요.",
        "メディアのバイト数を、ダウンロードが進行していた時間で割った値です。重なったオーディオとビデオは一度だけ数え、最初のバイトを待つ時間も含むため、回線速度より低くなります。",
        None,
    ),
    "tipTtfb": (
        "Median time from sending a segment request to its first byte.",
        "세그먼트 요청을 보낸 뒤 첫 바이트가 오기까지 걸린 시간의 중앙값이에요.",
        "セグメントのリクエストを送ってから最初のバイトが届くまでの時間の中央値です。",
        None,
    ),
    "tipP95": (
        "95% of segments finished downloading within this time. Segment length and quality vary, so headroom compares downloads more fairly.",
        "세그먼트의 95%가 이 시간 안에 다운로드를 마쳤어요. 세그먼트 길이와 화질이 달라서, 비교는 여유율이 더 정확해요.",
        "セグメントの95%がこの時間内にダウンロードを終えました。長さや画質が異なるため、比較には余裕率のほうが正確です。",
        None,
    ),
    "tipHeadroomNone": (
        "Not available yet: segment lengths come from the HLS media playlists or the DASH manifest the page loads.",
        "아직 계산할 수 없어요. 세그먼트 길이는 페이지가 받은 HLS 미디어 재생목록이나 DASH 매니페스트에서 읽어요.",
        "まだ計算できません。セグメントの長さは、ページが読み込んだHLSメディアプレイリストまたはDASHマニフェストから読み取ります。",
        None,
    ),
    "tipStalls": (
        "Times playback stopped to wait for data, including stops the video element didn't announce. Buffering after a seek is counted as seek wait instead.",
        "데이터를 기다리느라 재생이 멈춘 횟수예요. video 요소가 알리지 않은 멈춤도 포함해요. 탐색 뒤 버퍼링은 탐색 대기로 따로 세요.",
        "データ待ちで再生が止まった回数です。video要素が通知しない停止も含みます。シーク後のバッファリングはシーク待ちとして別に数えます。",
        None,
    ),
    "tipStallTime": (
        "Total time playback was stopped, including a stall in progress.",
        "재생이 멈춰 있던 시간의 합이에요. 지금 진행 중인 멈춤도 포함해요.",
        "再生が止まっていた時間の合計です。進行中の停止も含みます。",
        None,
    ),
    "tipErrors": (
        "Player errors; fatal ones that stopped playback are in brackets. The player's stall reports are left out, since stalls are counted on their own.",
        "플레이어 오류 수예요. 괄호 안은 재생을 멈춘 치명적 오류예요. 멈춤은 따로 세므로 플레이어의 멈춤 보고는 빼요.",
        "プレーヤーのエラー数です。括弧内は再生を止めた致命的なエラーです。停止は別に数えるため、プレーヤーの停止報告は除きます。",
        None,
    ),
    "tipSwitches": ("Quality changes made by the player's adaptive logic.", "플레이어의 적응형(ABR) 로직이 화질을 바꾼 횟수예요.", "プレーヤーの適応型(ABR)ロジックが画質を変えた回数です。", None),
    "tipSegments": ("Media segments downloaded.", "받은 미디어 세그먼트 수예요.", "ダウンロードしたメディアセグメントの数です。", None),
    "tipData": ("Total size of everything downloaded for the stream.", "스트림을 위해 받은 데이터의 총량이에요.", "ストリームのためにダウンロードしたデータの合計です。", None),
    "tipRequests": (
        "Stream requests seen on this page: manifests, playlists and segments.",
        "이 페이지에서 본 스트림 요청 수예요(매니페스트, 플레이리스트, 세그먼트).",
        "このページで見たストリームのリクエスト数です(マニフェスト、プレイリスト、セグメント)。",
        None,
    ),
    "tipFailed": (
        "Requests that failed or returned an HTTP error (4xx or 5xx).",
        "실패했거나 HTTP 오류(4xx·5xx)가 난 요청 수예요.",
        "失敗した、またはHTTPエラー(4xx・5xx)になったリクエストの数です。",
        None,
    ),
    "tipTtfbP95": (
        "95% of segments got their first byte within this time. A high value with a normal median points to occasional slow responses, such as CDN cache misses.",
        "세그먼트의 95%가 이 시간 안에 첫 바이트를 받았어요. 중앙값은 정상인데 이 값만 높으면 CDN 캐시 미스처럼 가끔 느린 응답이 있다는 뜻이에요.",
        "セグメントの95%がこの時間内に最初のバイトを受け取りました。中央値が正常でこの値だけ高い場合、CDNのキャッシュミスのような時々の遅い応答があります。",
        None,
    ),
    "tipHeadroomP10": (
        "Segment length ÷ download time, for the slowest tenth of segments. Below 1× downloads are slower than playback.",
        "세그먼트 길이 ÷ 다운로드 시간을, 가장 느린 10% 세그먼트 기준으로 본 값이에요. 1× 미만이면 다운로드가 재생보다 느려요.",
        "セグメントの長さ ÷ ダウンロード時間を、最も遅い10%のセグメントで見た値です。1×未満ならダウンロードが再生より遅いです。",
        None,
    ),
    "tipSlowShare": (
        "Share of segments that took longer to download than to play. With a full buffer a few are harmless; with a small buffer each one can stall playback.",
        "재생 시간보다 다운로드가 오래 걸린 세그먼트의 비율이에요. 버퍼가 넉넉하면 몇 개는 괜찮지만, 버퍼가 작으면 하나하나가 멈춤으로 이어질 수 있어요.",
        "再生時間よりダウンロードに時間がかかったセグメントの割合です。バッファが十分なら少しは問題ありませんが、小さいと1つごとに停止につながります。",
        None,
    ),
    "tipBitrateRatio": (
        "Actual segment bitrate (size × 8 ÷ length) against the declared average (AVERAGE-BANDWIDTH, or BANDWIDTH). The tooltip's second figure is the highest segment against the declared peak; above 1× the player may pick qualities it can't sustain.",
        "실제 세그먼트 비트레이트(크기 × 8 ÷ 길이)를 선언된 평균값(AVERAGE-BANDWIDTH, 없으면 BANDWIDTH)과 비교한 값이에요. 가장 높은 세그먼트가 선언된 최대값을 넘으면(1× 초과) 플레이어가 감당하지 못할 화질을 고를 수 있어요.",
        "実際のセグメントビットレート(サイズ × 8 ÷ 長さ)を宣言された平均値(AVERAGE-BANDWIDTH、なければBANDWIDTH)と比べた値です。最も高いセグメントが宣言された最大値を超える(1×超)と、プレーヤーが維持できない画質を選ぶことがあります。",
        None,
    ),
    "tipBuffer": ("Seconds of media loaded ahead of the playhead.", "재생 위치 앞에 받아 둔 미디어의 길이예요.", "再生位置より先に読み込んだメディアの長さです。", None),
    "tipBufferTrend": (
        "How the buffer moved over the last 20 seconds of playback, in seconds per minute. Negative means it is draining; a steady negative trend ends in a stall.",
        "최근 20초 동안 재생 중 버퍼가 분당 몇 초씩 움직였는지예요. 음수면 줄고 있다는 뜻이고, 계속 음수면 결국 멈춰요.",
        "直近20秒の再生中にバッファが毎分何秒動いたかです。負なら減っており、負が続くといずれ停止します。",
        None,
    ),
    "tipDropRate": (
        "Frames the browser had to skip over the last 10 seconds. The second figure is the total for the session. Above 1% the device may struggle to decode this quality.",
        "최근 10초 동안 브라우저가 건너뛴 프레임 비율이에요. 두 번째 값은 세션 전체 수예요. 1%를 넘으면 기기가 이 화질을 디코딩하기 버거울 수 있어요.",
        "直近10秒にブラウザがスキップしたフレームの割合です。2つ目はセッション全体の数です。1%を超えると、端末がこの画質のデコードに苦労している可能性があります。",
        None,
    ),
    "tipAbandoned": (
        "Segment downloads that never finished: given up for a lower quality or failed before a retry. They don't count in the download figures above, so wasted time and data show here.",
        "끝나지 않은 세그먼트 다운로드예요. 낮은 화질로 바꾸느라 포기했거나 재시도 전에 실패한 경우예요. 위 다운로드 수치에는 들어가지 않으니, 낭비된 시간과 데이터는 여기서 봐요.",
        "完了しなかったセグメントのダウンロードです。低い画質に切り替えるため中断したか、再試行前に失敗したものです。上のダウンロード値には含まれないため、無駄になった時間とデータはここで確認します。",
        None,
    ),
    "tipSeekWait": ("Average time from a seek until playback could go on.", "탐색 뒤 재생을 이어 갈 수 있을 때까지 걸린 평균 시간이에요.", "シークしてから再生を続けられるまでの平均時間です。", None),
    "tipPlayedBitrate": (
        "Bitrate of the renditions played, weighted by how long each played.",
        "재생된 화질들의 비트레이트를 재생 시간으로 가중 평균한 값이에요.",
        "再生された画質のビットレートを再生時間で加重平均した値です。",
        None,
    ),
    "tipDownswitches": ("Of the ABR switches, those to a lower bitrate.", "ABR 전환 중 낮은 비트레이트로 바뀐 횟수예요.", "ABR切替のうち、低いビットレートへの切り替え回数です。", None),
    "tipManualSwitches": ("Changes made by locking a quality in the ladder.", "화질 목록에서 직접 고정해서 바뀐 횟수예요.", "画質一覧で固定して切り替えた回数です。", None),
    "tipResolution": ("Size of the video as decoded right now.", "지금 디코딩되어 표시되는 영상 크기예요.", "現在デコードされ表示されている映像のサイズです。", None),
    "tipBehindEdge": (
        "How far playback is behind the newest segment in the playlist, with the player's target. This is not the delay from camera to screen: encoding, packaging and the CDN come on top. It should stay near the target; a steady rise means playback is falling behind.",
        "재생 위치가 재생목록의 가장 새 세그먼트보다 얼마나 뒤에 있는지와 플레이어의 목표값이에요. 카메라부터 화면까지의 지연은 아니에요. 인코딩, 패키징, CDN 시간이 더해져요. 목표 근처에서 유지돼야 하고, 계속 오르면 재생이 밀리고 있다는 뜻이에요.",
        "再生位置がプレイリストの最新セグメントからどれだけ遅れているかと、プレーヤーの目標値です。カメラから画面までの遅延ではなく、エンコード、パッケージング、CDNの時間が加わります。目標付近を保つべきで、上がり続けると再生が遅れています。",
        None,
    ),
    "tipClockLatency": (
        "This computer's clock minus the PROGRAM-DATE-TIME of the frame on screen: close to the delay from capture to screen when the encoder stamps the capture time. If the two clocks disagree, this is off by the same amount.",
        "이 컴퓨터 시계에서 지금 화면에 나온 장면의 PROGRAM-DATE-TIME을 뺀 값이에요. 인코더가 촬영 시각을 찍는다면 촬영부터 화면까지의 지연에 가까워요. 두 시계가 어긋나면 그만큼 틀려요.",
        "このコンピューターの時計から、画面に出ている場面のPROGRAM-DATE-TIMEを引いた値です。エンコーダーが撮影時刻を記録していれば、撮影から画面までの遅延に近くなります。2つの時計がずれていると、その分だけ誤差が出ます。",
        None,
    ),
    "tipLatency": (
        "The wall clock minus the media time on screen, from the manifest's availability times, with the player's target. It should stay near the target; a steady rise means playback is falling behind.",
        "벽시계 시각에서 지금 화면의 미디어 시각을 뺀 값으로, 매니페스트의 제공 시각을 기준으로 해요. 플레이어의 목표값도 함께 보여요. 목표 근처에서 유지돼야 하고, 계속 오르면 재생이 밀리고 있다는 뜻이에요.",
        "壁時計の時刻から画面のメディア時刻を引いた値で、マニフェストの提供時刻を基準にしています。プレーヤーの目標値も示します。目標付近を保つべきで、上がり続けると再生が遅れています。",
        None,
    ),
    "tipLatencyTrend": ("How the live latency moved over the last minute.", "최근 1분 동안 라이브 지연이 움직인 정도예요.", "直近1分でライブ遅延が動いた量です。", None),
    "tipPlaybackRate": (
        "Above 1× the player is catching up with the live edge; below, it is letting the buffer grow.",
        "1×보다 크면 플레이어가 라이브 끝을 따라잡는 중이고, 작으면 버퍼를 늘리는 중이에요.",
        "1×より大きいとプレーヤーがライブの最先端に追いつこうとしており、小さいとバッファを増やしています。",
        None,
    ),
    "tipPlaylistLate": (
        "Live playlist reloads that came more than 1.5 target durations after the previous one. The tooltip gives the longest gap.",
        "이전 갱신보다 목표 세그먼트 길이의 1.5배 넘게 늦은 라이브 재생목록 갱신 수예요.",
        "前回から目標セグメント長の1.5倍以上遅れたライブプレイリストの更新回数です。",
        None,
    ),
    "tipLongestGap": ("Longest gap: $GAP$", "가장 긴 간격: $GAP$", "最長の間隔: $GAP$", {"gap": 1}),
    "tipQueued": (
        "Median time requests waited in the browser's own queue before being sent. A long queue means too few connections to the server, not a slow server.",
        "요청이 보내지기 전에 브라우저 대기열에서 기다린 시간의 중앙값이에요. 길면 서버가 느린 게 아니라 서버로 가는 연결이 부족하다는 뜻이에요.",
        "リクエストが送信される前にブラウザのキューで待った時間の中央値です。長い場合はサーバーが遅いのではなく、サーバーへの接続が足りません。",
        None,
    ),
    "tipCached": (
        "Segment responses served from the browser cache. They are left out of timing and headroom figures.",
        "브라우저 캐시에서 온 세그먼트 응답 수예요. 시간과 여유율 계산에서는 빼요.",
        "ブラウザキャッシュから返されたセグメント応答の数です。時間と余裕率の計算からは除きます。",
        None,
    ),

    # core
    "coreError": (
        "The analysis engine hit a problem and was restarted. Playback goes on, but some earlier measurements may be missing.",
        "분석 엔진에 문제가 생겨 다시 시작했어요. 재생은 계속되지만 앞의 측정값 일부가 빠졌을 수 있어요.",
        "分析エンジンに問題が起きたため再起動しました。再生は続きますが、それまでの測定値の一部が欠けている可能性があります。",
        None,
    ),

    # panel
    "panelError": (
        "This section ran into a problem and stopped showing. The rest of the page still works.",
        "이 영역에 문제가 생겨 표시를 멈췄어요. 페이지의 나머지 부분은 그대로 동작해요.",
        "この領域で問題が起きたため表示を止めました。ページのほかの部分はそのまま動作します。",
        None,
    ),
    "panelRetry": ("Show again", "다시 표시", "再表示", None),

    # close
    "close": ("Close", "닫기", "閉じる", None),

    # About and support
    "aboutVersion": ("Version $VERSION$", "버전 $VERSION$", "バージョン $VERSION$", {"version": 1}),
    "aboutPrivacy": (
        "SegVue runs entirely in your browser. It sends no measurements anywhere, has no analytics and shows no ads. Files are saved only when you export them.",
        "SegVue는 브라우저 안에서만 동작해요. 측정 결과를 어디에도 보내지 않고, 사용 통계도 광고도 없어요. 파일은 내보내기를 누를 때만 저장돼요.",
        "SegVueはブラウザ内だけで動作します。計測結果はどこにも送信せず、利用統計も広告もありません。ファイルはエクスポートしたときだけ保存されます。",
        None,
    ),
    "aboutSettings": ("Settings", "설정", "設定", None),
    "aboutSupport": ("Support SegVue", "SegVue 후원", "SegVueを支援", None),
    "aboutSupportText": (
        "SegVue is free and open source. If it saves you time, a small sponsorship helps keep it maintained.",
        "SegVue는 무료 오픈 소스예요. 시간을 아껴 드렸다면 작은 후원이 계속 관리하는 데 큰 힘이 돼요.",
        "SegVueは無料のオープンソースです。時間の節約に役立ったなら、少しのご支援が開発の継続を支えます。",
        None,
    ),
    "aboutSupportSoon": ("Sponsorship links will appear here soon.", "후원 링크는 곧 여기에 생겨요.", "支援リンクはまもなくここに表示されます。", None),
    "aboutLinks": ("Links", "링크", "リンク", None),
    "aboutSource": ("Source code (GitHub)", "소스 코드(GitHub)", "ソースコード(GitHub)", None),
    "aboutIssues": ("Report a problem or suggest a feature", "문제 신고·기능 제안", "問題の報告・機能の提案", None),
    "aboutPrivacyPolicy": ("Privacy policy", "개인정보 처리방침", "プライバシーポリシー", None),
    "aboutLicense": ("MIT License", "MIT 라이선스", "MITライセンス", None),

    # sponsor
    "sponsorGithub": ("Sponsor on GitHub", "GitHub Sponsors로 후원", "GitHub Sponsorsで支援", None),
    "sponsorPaypal": ("Tip with PayPal", "PayPal로 후원", "PayPalで支援", None),

    # About and support
    "supportNote": (
        "Export saved. If SegVue helps your work, you can support it.",
        "내보내기를 저장했어요. SegVue가 도움이 됐다면 후원으로 응원하실 수 있어요.",
        "エクスポートを保存しました。SegVueが役に立ったら、支援で応援できます。",
        None,
    ),
    "supportNoteLink": ("Support SegVue", "후원하기", "支援する", None),

    # Media kinds
    "kindMain": ("Main", "메인", "メイン", None),
    "kindVideo": ("Video", "영상", "映像", None),
    "kindAudio": ("Audio", "음성", "音声", None),
    "kindSubtitle": ("Subtitles", "자막", "字幕", None),
    "kindUnknown": ("Other", "기타", "その他", None),

    # Quality ladder
    "ladderAuto": ("Auto (ABR)", "자동(ABR)", "自動(ABR)", None),
    "ladderResolution": ("Resolution", "해상도", "解像度", None),
    "ladderBitrate": ("Bitrate", "비트레이트", "ビットレート", None),
    "ladderCodecs": ("Codecs", "코덱", "コーデック", None),
    "ladderFrameRate": ("FPS", "FPS", "FPS", None),
    "ladderNoFrameRate": (
        "This stream's manifest doesn't list a frame rate (FRAME-RATE), so FPS isn't shown.",
        "이 스트림의 매니페스트에 프레임 수(FRAME-RATE)가 없어 FPS를 표시하지 않아요.",
        "このストリームのマニフェストにフレームレート(FRAME-RATE)がないため、FPSは表示しません。",
        None,
    ),
    "ladderPlaying": ("Playing", "재생 중", "再生中", None),
    "ladderLockHint": (
        "Click a row to lock that rendition. Auto lets the player choose.",
        "행을 누르면 그 화질로 고정해요. 자동은 플레이어가 고르게 둬요.",
        "行をクリックするとその画質に固定します。自動はプレーヤーに任せます。",
        None,
    ),
    "ladderPlayedTime": ("Played", "재생 비중", "再生割合", None),
    "ladderAverage": ("avg $BITRATE$", "평균 $BITRATE$", "平均 $BITRATE$", {"bitrate": 1}),
    "ladderAverageTip": (
        "Peak bitrate (BANDWIDTH) with the declared average (AVERAGE-BANDWIDTH) under it. The player compares against the average.",
        "최대 비트레이트(BANDWIDTH)이고, 아래는 선언된 평균(AVERAGE-BANDWIDTH)이에요. 실제 비트레이트 비교는 평균 기준이에요.",
        "最大ビットレート(BANDWIDTH)で、下は宣言された平均(AVERAGE-BANDWIDTH)です。実測との比較は平均を基準にします。",
        None,
    ),

    # Summary figures
    "summarySegments": ("Segments", "세그먼트", "セグメント", None),
    "summaryData": ("Data received", "받은 데이터", "受信データ", None),
    "summaryThroughput": ("Throughput", "처리량", "取得速度", None),
    "summaryTtfb": ("Median TTFB", "첫 바이트 중앙값", "TTFB中央値", None),
    "summaryP95Download": ("P95 download", "다운로드 95%", "ダウンロード P95", None),
    "summaryMinHeadroom": ("lowest", "최저", "最低", None),
    "summaryStartup": ("Startup", "시작 시간", "起動時間", None),
    "summaryStalls": ("Stalls", "멈춤", "停止", None),
    "summaryStallTime": ("Stall time", "멈춘 시간", "停止時間", None),
    "summarySwitches": ("ABR switches", "ABR 전환", "ABR切替", None),
    "summaryErrors": ("Errors", "오류", "エラー", None),
    "summaryTtfbP95": ("P95 TTFB", "첫 바이트 95%", "TTFB P95", None),
    "summaryHeadroomP10": ("Headroom P10", "여유율 P10", "余裕率 P10", None),
    "summarySlowShare": ("Slow segments", "느린 세그먼트", "遅いセグメント", None),
    "summaryBitrateRatio": ("Actual ÷ declared", "실제 ÷ 선언", "実測 ÷ 宣言", None),
    "summaryBuffer": ("Buffer", "버퍼", "バッファ", None),
    "summaryBufferTrend": ("Buffer trend", "버퍼 추세", "バッファ傾向", None),
    "summaryDropRate": ("Dropped frames", "프레임 드롭", "フレーム落ち", None),
    "summaryAbandoned": ("Aborted requests", "중단한 요청", "中断した取得", None),
    "summarySeekWait": ("Seek wait", "탐색 대기", "シーク待ち", None),
    "summaryPlayedBitrate": ("Avg played bitrate", "평균 재생 비트레이트", "平均再生ビットレート", None),
    "summaryDownswitches": ("Quality drops", "화질 하락", "画質低下", None),
    "summaryManualSwitches": ("Manual switches", "수동 전환", "手動切替", None),
    "summaryPeak": ("peak $RATIO$", "최대 $RATIO$", "最大 $RATIO$", {"ratio": 1}),
    "summaryResolution": ("Showing", "표시 해상도", "表示解像度", None),
    "summaryLatency": ("Live latency", "라이브 지연", "ライブ遅延", None),
    "summaryBehindEdge": ("Behind edge", "엣지와 거리", "エッジとの差", None),
    "summaryLatencyTrend": ("Latency trend", "지연 추세", "遅延の傾向", None),
    "summaryPlaybackRate": ("Playback rate", "재생 속도", "再生速度", None),
    "summaryPlaylistLate": ("Late playlist reloads", "늦은 재생목록 갱신", "遅れたプレイリスト更新", None),

    # Charts
    "chartBitrate": ("Bitrate", "비트레이트", "ビットレート", None),
    "chartLevelBitrate": ("Playing rendition", "재생 중 화질", "再生中の画質", None),
    "chartBwEstimate": ("Bandwidth estimate", "대역폭 추정", "帯域推定", None),
    "chartBuffer": ("Buffer ahead", "버퍼 길이", "バッファ長", None),
    "chartSegments": ("Segment downloads", "세그먼트 다운로드", "セグメントのダウンロード", None),
    "chartDownloadTime": ("Download time", "다운로드 시간", "ダウンロード時間", None),
    "chartHeadroom": ("Headroom", "다운로드 여유", "ヘッドルーム", None),
    "chartLatency": ("Live latency", "라이브 지연", "ライブ遅延", None),

    # Event log
    "logEmpty": ("No events yet.", "아직 이벤트가 없어요.", "まだイベントはありません。", None),
    "logTime": ("Time", "시각", "時刻", None),
    "logEvent": ("Event", "이벤트", "イベント", None),
    "logDetail": ("Detail", "내용", "詳細", None),
    "logSwitch": ("Rendition switch", "화질 전환", "画質切替", None),
    "logStall": ("Stall", "끊김", "停止", None),
    "logError": ("Error", "오류", "エラー", None),
    "logFatalError": ("Fatal error", "치명적 오류", "致命的エラー", None),
    "logLowHeadroom": ("Slow segment", "느린 세그먼트", "遅いセグメント", None),
    "logStallOngoing": ("ongoing", "진행 중", "継続中", None),
    "logHeadroomDetail": (
        "downloaded at $RATIO$× playback speed with $BUFFER$ buffered",
        "버퍼 $BUFFER$일 때 재생 속도의 $RATIO$배로 받음",
        "バッファ$BUFFER$のとき再生速度の$RATIO$倍でダウンロード",
        {"ratio": 1, "buffer": 2},
    ),
    "logStallDetail": ("$DURATION$ at $POSITION$", "$POSITION$ 지점에서 $DURATION$", "$POSITION$の位置で$DURATION$", {"duration": 1, "position": 2}),
    "logSwitchManual": ("manual", "수동", "手動", None),
    "logAbandoned": ("Abandoned download", "버려진 다운로드", "破棄したダウンロード", None),
    "logAbandonedDetail": (
        "$KIND$ · $REASON$ after $DURATION$, $BYTES$",
        "$KIND$ · $DURATION$ 뒤 $REASON$, $BYTES$",
        "$KIND$ · $DURATION$後に$REASON$、$BYTES$",
        {"kind": 1, "reason": 2, "duration": 3, "bytes": 4},
    ),
    "logSeek": ("Seek", "탐색", "シーク", None),
    "logSeekDetail": ("ready after $DURATION$", "$DURATION$ 뒤 준비됨", "$DURATION$後に準備完了", {"duration": 1}),
    "logBufferFalling": ("Buffer draining", "버퍼 감소", "バッファ減少", None),
    "logBufferFallingDetail": ("$BUFFER$ left, falling $TREND$", "$BUFFER$ 남음, $TREND$ 감소", "残り$BUFFER$、$TREND$で減少", {"buffer": 1, "trend": 2}),
    "cmcdQuery": ("query", "쿼리", "クエリ", None),
    "cmcdHeader": ("headers", "헤더", "ヘッダー", None),
    "cmcdMixed": ("query and headers", "쿼리·헤더", "クエリ・ヘッダー", None),
    "cmcdHint": (
        "Sends Common Media Client Data (CTA-5004) with each request, to test how the CDN takes it. Headers make the browser ask the server first (CORS preflight).",
        "요청마다 CMCD(CTA-5004)를 함께 보내 CDN이 받아들이는지 확인해요. 헤더 방식은 브라우저가 서버에 먼저 허락을 구해요(CORS 사전 요청).",
        "リクエストごとにCMCD(CTA-5004)を送り、CDNが受け付けるか確認します。ヘッダー方式ではブラウザーが先にサーバーへ許可を求めます(CORSプリフライト)。",
        None,
    ),
    "cmcdSent": ("Requests with CMCD", "CMCD 보낸 요청", "CMCD付きリクエスト", None),
    "cmcdStarvation": ("Buffer starvation", "버퍼 고갈", "バッファ枯渇", None),
    "cmcdInvalid": ("Invalid CMCD", "잘못된 CMCD", "不正なCMCD", None),
    "cmcdSessions": ("Sessions", "세션", "セッション", None),
    "cmcdProblems": ("CMCD problems", "CMCD 문제", "CMCDの問題", None),
    "tipCmcdSent": ("Share of the page's stream requests that carry CMCD. Keys seen: $KEYS$.", "페이지의 스트림 요청 중 CMCD를 보낸 비율이에요. 본 키: $KEYS$.", "ページのストリームリクエストのうちCMCD付きの割合です。見つかったキー: $KEYS$。", {"keys": 1}),
    "tipCmcdStarvation": ("Requests where the page's own player reported its buffer ran dry (bs), the player's view of a stall.", "페이지의 플레이어가 버퍼가 바닥났다고 알린(bs) 요청 수예요. 플레이어가 본 멈춤이에요.", "ページのプレーヤーがバッファ切れを知らせた(bs)リクエスト数です。プレーヤーから見た停止です。", None),
    "tipCmcdInvalid": ("Requests whose CMCD breaks CTA-5004: unknown keys, wrong types or values, or keys in the wrong header.", "CTA-5004에 맞지 않는 CMCD를 보낸 요청 수예요. 모르는 키, 잘못된 값, 다른 헤더에 든 키 등이에요.", "CTA-5004に合わないCMCDのリクエスト数です。未知のキー、誤った値、別ヘッダーのキーなどです。", None),
    "tipCmcdSessions": ("Distinct session ids (sid). One playback should keep one.", "서로 다른 세션 ID(sid) 수예요. 한 번의 재생은 하나를 유지해야 해요.", "異なるセッションID(sid)の数です。1回の再生では1つを保つべきです。", None),
    "cmcdProblemMalformed": ("$KEY$: can't read \u201c$DETAIL$\u201d.", "$KEY$: \u201c$DETAIL$\u201d를 읽을 수 없어요.", "$KEY$: \u201c$DETAIL$\u201dを読めません。", {"key": 1, "detail": 2}),
    "cmcdProblemUnknownKey": ("$KEY$ isn't a CMCD key; custom keys need a hyphen.", "$KEY$는 CMCD 키가 아니에요. 사용자 정의 키는 하이픈이 있어야 해요.", "$KEY$はCMCDのキーではありません。独自キーにはハイフンが必要です。", {"key": 1}),
    "cmcdProblemBadValue": ("$KEY$ has a value of the wrong type: $DETAIL$.", "$KEY$ 값의 형식이 잘못됐어요: $DETAIL$.", "$KEY$の値の型が誤っています: $DETAIL$。", {"key": 1, "detail": 2}),
    "cmcdProblemBadToken": ("$KEY$=$DETAIL$ isn't one of the allowed values.", "$KEY$=$DETAIL$는 허용된 값이 아니에요.", "$KEY$=$DETAIL$は許可された値ではありません。", {"key": 1, "detail": 2}),
    "cmcdProblemTooLong": ("$KEY$ is longer than 64 characters.", "$KEY$가 64자보다 길어요.", "$KEY$が64文字を超えています。", {"key": 1}),
    "cmcdProblemWrongHeader": ("$KEY$ belongs in the $DETAIL$ header.", "$KEY$는 $DETAIL$ 헤더에 들어가야 해요.", "$KEY$は$DETAIL$ヘッダーに入れるべきです。", {"key": 1, "detail": 2}),
    "cmcdProblemDuplicate": ("$KEY$ is sent twice.", "$KEY$가 두 번 들어 있어요.", "$KEY$が2回入っています。", {"key": 1}),
    "noteCmcdStarvation": ("The page's player reported buffer starvation in $COUNT$ requests (CMCD bs).", "페이지의 플레이어가 요청 $COUNT$개에서 버퍼 고갈을 알렸어요(CMCD bs).", "ページのプレーヤーが$COUNT$件のリクエストでバッファ枯渇を知らせました(CMCD bs)。", {"count": 1}),
    "noteCmcdInvalid": ("$COUNT$ requests carry CMCD that breaks CTA-5004; the CDN may drop it.", "요청 $COUNT$개의 CMCD가 CTA-5004에 맞지 않아요. CDN이 무시할 수 있어요.", "$COUNT$件のリクエストのCMCDがCTA-5004に合いません。CDNが無視することがあります。", {"count": 1}),
    "summaryLowLatency": ("Low latency", "저지연", "低遅延", None),
    "summaryParts": ("parts $TARGET$ s · $COUNT$", "파트 $TARGET$초 · $COUNT$개", "パート$TARGET$秒・$COUNT$個", {"target": 1, "count": 2}),
    "llOff": ("Off", "꺼짐", "オフ", None),
    "tipLowLatency": (
        "Low-Latency HLS: the stream offers parts shorter than a segment, and the player loads them to stay close to live. Parts are counted but left out of throughput and headroom, since the player asks for them before they exist.",
        "LL-HLS: 스트림이 세그먼트보다 짧은 파트를 주고, 플레이어가 그 파트를 받아 라이브에 가깝게 재생해요. 파트는 만들어지기 전에 요청하므로 처리량·여유율에서는 빼고 개수만 세요.",
        "LL-HLS: ストリームがセグメントより短いパートを提供し、プレーヤーはそれを読み込んでライブ近くで再生します。パートは作られる前に要求されるため、取得速度・余裕率からは外し、数だけ数えます。",
        None,
    ),
    "checkLlFound": ("Low-Latency HLS: part target $PART$ s, part hold-back $HOLDBACK$ s.", "LL-HLS: 파트 목표 $PART$초, 파트 홀드백 $HOLDBACK$초.", "LL-HLS: パート目標$PART$秒、パートホールドバック$HOLDBACK$秒。", {"part": 1, "holdback": 2}),
    "checkLlNoPartInf": ("$WHERE$ has EXT-X-PART but no EXT-X-PART-INF.", "$WHERE$에 EXT-X-PART는 있는데 EXT-X-PART-INF가 없어요.", "$WHERE$にEXT-X-PARTはありますがEXT-X-PART-INFがありません。", {"where": 1}),
    "checkLlPartOverTarget": ("$WHERE$: $COUNT$ parts are longer than PART-TARGET $TARGET$ s (longest $MAX$ s).", "$WHERE$: 파트 $COUNT$개가 PART-TARGET $TARGET$초보다 길어요(최장 $MAX$초).", "$WHERE$: $COUNT$個のパートがPART-TARGET $TARGET$秒より長いです(最長$MAX$秒)。", {"where": 1, "count": 2, "max": 3, "target": 4}),
    "checkLlNoBlockingReload": ("$WHERE$ has parts but no CAN-BLOCK-RELOAD=YES, which Low-Latency HLS requires.", "$WHERE$에 파트는 있는데 LL-HLS에 필요한 CAN-BLOCK-RELOAD=YES가 없어요.", "$WHERE$にパートはありますが、LL-HLSに必要なCAN-BLOCK-RELOAD=YESがありません。", {"where": 1}),
    "checkLlNoPartHoldBack": ("$WHERE$ has parts but no PART-HOLD-BACK in EXT-X-SERVER-CONTROL.", "$WHERE$에 파트는 있는데 EXT-X-SERVER-CONTROL에 PART-HOLD-BACK이 없어요.", "$WHERE$にパートはありますが、EXT-X-SERVER-CONTROLにPART-HOLD-BACKがありません。", {"where": 1}),
    "checkLlPartHoldBackLow": ("$WHERE$: PART-HOLD-BACK $HOLDBACK$ s is under twice the part target ($MIN$ s). Players will stall.", "$WHERE$: PART-HOLD-BACK $HOLDBACK$초가 파트 목표의 두 배($MIN$초)보다 작아요. 플레이어가 멈춰요.", "$WHERE$: PART-HOLD-BACK $HOLDBACK$秒がパート目標の2倍($MIN$秒)未満です。プレーヤーが止まります。", {"where": 1, "holdback": 2, "min": 3}),
    "checkLlPartHoldBackTight": ("$WHERE$: PART-HOLD-BACK $HOLDBACK$ s is under the recommended three part targets ($RECOMMENDED$ s).", "$WHERE$: PART-HOLD-BACK $HOLDBACK$초가 권장값인 파트 목표 세 배($RECOMMENDED$초)보다 작아요.", "$WHERE$: PART-HOLD-BACK $HOLDBACK$秒が推奨値のパート目標3倍($RECOMMENDED$秒)未満です。", {"where": 1, "holdback": 2, "recommended": 3}),
    "checkLlNoPreloadHint": ("$WHERE$ has no EXT-X-PRELOAD-HINT, so players learn of each part one reload late.", "$WHERE$에 EXT-X-PRELOAD-HINT가 없어 플레이어가 파트를 한 번 늦게 알아요.", "$WHERE$にEXT-X-PRELOAD-HINTがないため、プレーヤーはパートを1回遅れて知ります。", {"where": 1}),
    "checkLlNoIndependentParts": ("$WHERE$: no part is marked INDEPENDENT=YES, so players can start or switch only at segment boundaries.", "$WHERE$: INDEPENDENT=YES인 파트가 없어 플레이어가 세그먼트 경계에서만 시작·전환할 수 있어요.", "$WHERE$: INDEPENDENT=YESのパートがないため、プレーヤーはセグメント境界でしか開始・切り替えできません。", {"where": 1}),
    "checkLlNoRenditionReport": ("$WHERE$ has no EXT-X-RENDITION-REPORT, so switching quality costs an extra playlist request.", "$WHERE$에 EXT-X-RENDITION-REPORT가 없어 화질 전환 때 재생목록을 한 번 더 받아야 해요.", "$WHERE$にEXT-X-RENDITION-REPORTがないため、画質切り替えでプレイリストを1回余分に取得します。", {"where": 1}),
    "checkHlsHoldBackLow": ("$WHERE$: HOLD-BACK $HOLDBACK$ s is under three target durations ($MIN$ s).", "$WHERE$: HOLD-BACK $HOLDBACK$초가 목표 길이 세 배($MIN$초)보다 작아요.", "$WHERE$: HOLD-BACK $HOLDBACK$秒が目標長の3倍($MIN$秒)未満です。", {"where": 1, "holdback": 2, "min": 3}),
    "checkDashLowLatency": ("Low-latency DASH: target latency $TARGET$ s, availabilityTimeOffset $OFFSET$ s.", "저지연 DASH: 목표 지연 $TARGET$초, availabilityTimeOffset $OFFSET$초.", "低遅延DASH: 目標遅延$TARGET$秒、availabilityTimeOffset $OFFSET$秒。", {"target": 1, "offset": 2}),
    "checkDashLlNoTarget": ("Low-latency MPD without a ServiceDescription latency target; each player picks its own.", "저지연 MPD에 ServiceDescription의 목표 지연이 없어 플레이어마다 다르게 정해요.", "低遅延MPDにServiceDescriptionの目標遅延がないため、プレーヤーごとに異なります。", None),
    "logLicense": ("License", "라이선스", "ライセンス", None),
    "logLicenseFailed": ("License failed", "라이선스 실패", "ライセンス失敗", None),
    "logKeyStatus": ("Key unusable", "키 사용 불가", "キー使用不可", None),
    "licenseNoAnswer": ("no answer", "응답 없음", "応答なし", None),
    "summaryLicense": ("License", "라이선스", "ライセンス", None),
    "summaryLicenseCount": ("$COUNT$ requests", "$COUNT$회", "$COUNT$回", {"count": 1}),
    "tipLicense": (
        "Time of the first DRM license request, from sending it to the answer. Playback of a protected stream waits for it.",
        "첫 DRM 라이선스 요청을 보낸 뒤 응답까지 걸린 시간이에요. 보호된 스트림은 이 응답을 받아야 재생을 시작해요.",
        "最初のDRMライセンス要求を送ってから応答までの時間です。保護されたストリームはこの応答を待って再生を始めます。",
        None,
    ),
    "noteLicenseSlow": ("The license took $DURATION$; the start waits for it.", "라이선스 응답에 $DURATION$ 걸렸어요. 재생 시작이 이만큼 늦어요.", "ライセンス応答に$DURATION$かかりました。再生開始がその分遅れます。", {"duration": 1}),
    "noteLicenseFailed": ("$COUNT$ license requests failed. Check the server address, its headers and the key system.", "라이선스 요청 $COUNT$회가 실패했어요. 서버 주소, 헤더, DRM 종류를 확인하세요.", "ライセンス要求が$COUNT$回失敗しました。サーバーのアドレス、ヘッダー、DRMの種類を確認してください。", {"count": 1}),
    "noteKeyOutputRestricted": ("The key can't be used on this display (HDCP). An external screen or screen capture can cause it.", "이 화면에서는 키를 쓸 수 없어요(HDCP). 외부 모니터나 화면 캡처가 원인일 수 있어요.", "この画面ではキーを使えません(HDCP)。外部モニターや画面キャプチャが原因の場合があります。", None),
    "noteKeyExpired": ("The license has expired; the player needs a new one.", "라이선스가 만료됐어요. 플레이어가 새 라이선스를 받아야 해요.", "ライセンスの期限が切れました。プレーヤーは新しいライセンスが必要です。", None),
    "noteKeyInternal": ("The browser's DRM module failed to use the key.", "브라우저의 DRM 모듈이 키를 쓰지 못했어요.", "ブラウザーのDRMモジュールがキーを使えませんでした。", None),
    "checkDrmFound": ("DRM: $SYSTEMS$, scheme $SCHEME$.", "DRM: $SYSTEMS$, 방식 $SCHEME$.", "DRM: $SYSTEMS$、方式 $SCHEME$。", {"systems": 1, "scheme": 2}),
    "checkDrmNoChromeSystem": (
        "Only $SYSTEMS$ is signalled. Chrome needs Widevine or ClearKey, so it can't play this stream.",
        "$SYSTEMS$만 있어요. 크롬은 Widevine이나 ClearKey가 필요해서 이 스트림을 재생하지 못해요.",
        "$SYSTEMS$だけがあります。ChromeにはWidevineかClearKeyが必要なため、このストリームは再生できません。",
        {"systems": 1},
    ),
    "checkDrmKidMismatch": ("$WHERE$: the key ID is $FOUND$ in the init segment but $LISTED$ in the manifest. The license won't unlock it.", "$WHERE$: init 세그먼트의 키 ID는 $FOUND$인데 매니페스트는 $LISTED$예요. 라이선스로 풀 수 없어요.", "$WHERE$: initセグメントのキーIDは$FOUND$ですが、マニフェストは$LISTED$です。ライセンスで解除できません。", {"where": 1, "listed": 2, "found": 3}),
    "checkDrmSchemeMismatch": ("$WHERE$: segments use $FOUND$ but the manifest says $LISTED$.", "$WHERE$: 세그먼트는 $FOUND$ 방식인데 매니페스트는 $LISTED$라고 해요.", "$WHERE$: セグメントは$FOUND$方式ですが、マニフェストは$LISTED$です。", {"where": 1, "listed": 2, "found": 3}),
    "checkDrmNoPssh": ("$WHERE$: no pssh in the MPD or the init segment, so the player can't build a license request.", "$WHERE$: MPD와 init 세그먼트 모두에 pssh가 없어 라이선스 요청을 만들 수 없어요.", "$WHERE$: MPDにもinitセグメントにもpsshがないため、ライセンス要求を作れません。", {"where": 1}),
    "checkDrmUnsignalled": ("$WHERE$: segments are encrypted but the manifest names no key or DRM, so players won't decrypt them.", "$WHERE$: 세그먼트는 암호화됐는데 매니페스트에 키나 DRM 정보가 없어 플레이어가 풀지 못해요.", "$WHERE$: セグメントは暗号化されていますが、マニフェストにキーやDRMの情報がないため、プレーヤーは復号できません。", {"where": 1}),
    "checkDrmMixedClear": ("$CLEAR$ video representations are clear and $PROTECTED$ protected. Switching between them can stall on the key.", "영상 표현 $CLEAR$개는 암호화되지 않았고 $PROTECTED$개는 보호돼 있어요. 둘 사이를 바꿀 때 키 때문에 멈출 수 있어요.", "映像表現$CLEAR$個は暗号化されておらず、$PROTECTED$個は保護されています。切り替え時にキーのせいで止まることがあります。", {"clear": 1, "protected": 2}),
    "logPlaylistLate": ("Late playlist reload", "늦은 재생목록 갱신", "遅れたプレイリスト更新", None),
    "logPlaylistLateDetail": ("$GAP$ since the last one (target $TARGET$)", "이전 갱신 뒤 $GAP$(목표 $TARGET$)", "前回から$GAP$(目標 $TARGET$)", {"gap": 1, "target": 2}),
    "logStallReport": ("Stall report", "멈춤 보고", "停止の報告", None),

    # Startup states
    "startupWaiting": ("waiting for Play", "재생 대기", "再生待ち", None),
    "startupLoading": ("loading", "불러오는 중", "読み込み中", None),
    "startupFailed": ("failed", "실패", "失敗", None),

    # of
    "ofCount": ("$PART$ / $TOTAL$", "$PART$ / $TOTAL$", "$PART$ / $TOTAL$", {"part": 1, "total": 2}),

    # with
    "fromProgramDate": ("from PROGRAM-DATE-TIME", "PDT 기준", "PDT基準", None),
    "withTarget": ("target $TARGET$", "목표 $TARGET$", "目標 $TARGET$", {"target": 1}),

    # Abandoned downloads
    "abandonedAborted": ("given up", "포기", "中断", None),
    "abandonedFailed": ("failed", "실패", "失敗", None),

    # Stream diagnosis
    "guideBasisPlayer": ("Measured in SegVue's own player ($ENGINE$). The site's player may behave differently.", "SegVue 자체 플레이어($ENGINE$)로 잰 결과예요. 사이트의 플레이어는 다를 수 있어요.", "SegVue自身のプレーヤー($ENGINE$)で測った結果です。サイトのプレーヤーでは異なる場合があります。", {"engine": 1}),
    "guideBasisNetwork": ("From this tab's network requests only.", "이 탭의 네트워크 요청만 보고 판단해요.", "このタブのネットワーク要求だけで判断しています。", None),
    "guideLimit": ("limit $VALUE$", "기준 $VALUE$", "基準 $VALUE$", {"value": 1}),
    "guideLimitsNote": ("Limits are SegVue's reference values, not a standard. Weigh them against your service's own targets.", "기준값은 표준이 아니라 SegVue가 정한 참고값이에요. 서비스 목표에 맞춰 판단하세요.", "基準値は標準ではなく、SegVueが定めた参考値です。サービスの目標に合わせて判断してください。", None),
    "requestOptions": ("Request headers", "요청 헤더", "リクエストヘッダー", None),
    "requestCookies": ("Send the site's cookies", "사이트 쿠키 함께 보내기", "サイトのCookieも送る", None),
    "requestHint": (
        "One per line as Name: value. Used in this tab only, never saved or exported. Browsers don't let pages set Referer or Cookie, so use the cookie option instead.",
        "한 줄에 이름: 값 형식으로 적어요. 이 탭에서만 쓰고 저장하거나 내보내지 않아요. Referer와 Cookie는 브라우저가 막으니, 쿠키는 위 옵션을 쓰세요.",
        "1行に名前: 値の形式で書きます。このタブでのみ使い、保存やエクスポートはしません。RefererとCookieはブラウザーが禁止しているため、Cookieは上のオプションを使ってください。",
        None,
    ),
    "requestPanel": ("Request headers and DRM", "요청 헤더·DRM", "リクエストヘッダー・DRM", None),
    "licenseServer": ("DRM license server", "DRM 라이선스 서버", "DRMライセンスサーバー", None),
    "licenseNone": ("None", "없음", "なし", None),
    "licenseHeaders": ("License request headers", "라이선스 요청 헤더", "ライセンス要求ヘッダー", None),
    "licenseHint": (
        "For protected streams. These headers go to the license server only. Chrome plays Widevine and ClearKey; PlayReady needs Edge on Windows.",
        "보호된 스트림용이에요. 이 헤더는 라이선스 서버에만 보내요. 크롬은 Widevine과 ClearKey를 재생하고, PlayReady는 Windows의 Edge가 필요해요.",
        "保護されたストリーム用です。このヘッダーはライセンスサーバーにだけ送ります。ChromeはWidevineとClearKeyを再生でき、PlayReadyにはWindowsのEdgeが必要です。",
        None,
    ),
    "licenseUrlInvalid": ("Enter the license server as an http(s) address.", "라이선스 서버를 http(s) 주소로 적어 주세요.", "ライセンスサーバーをhttp(s)のアドレスで入力してください。", None),
    "requestActive": ("$COUNT$ headers", "헤더 $COUNT$개", "ヘッダー$COUNT$件", {"count": 1}),
    "requestActiveCookies": ("cookies", "쿠키", "Cookie", None),
    "headerFormat": ("Line $LINE$: write it as Name: value.", "$LINE$번째 줄: 이름: 값 형식으로 적어 주세요.", "$LINE$行目: 名前: 値の形式で書いてください。", {"line": 1}),
    "headerForbidden": ("Line $LINE$: browsers don't let pages send $NAME$.", "$LINE$번째 줄: $NAME$ 헤더는 브라우저가 막아서 보낼 수 없어요.", "$LINE$行目: $NAME$ ヘッダーはブラウザーが禁止しているため送れません。", {"line": 1, "name": 2}),
    "guideTitle": ("Stream diagnosis", "스트림 진단", "ストリーム診断", None),
    "guidePerspective": ("Goal", "목표", "目標", None),
    "guideNow": ("Now", "지금", "現在", None),
    "guideWatchFor": ("Watch for $PERSPECTIVE$", "$PERSPECTIVE$ 기준", "$PERSPECTIVE$の基準", {"perspective": 1}),
    "guideAllClear": ("All within limits.", "모두 기준 안이에요.", "すべて基準内です。", None),
    "guideWaiting": ("Waiting for playback data.", "재생 데이터를 기다리는 중이에요.", "再生データを待っています。", None),
    "guideLive1": ("Latency: flat near the target", "지연: 목표 근처에서 유지", "遅延: 目標付近で一定", None),
    "guideLive2": ("Buffer: 1–3 s is normal; near 0 means a stall", "버퍼: 1~3초 정상, 0에 가까우면 멈춤 직전", "バッファ: 1〜3秒が正常、0付近は停止寸前", None),
    "guideLive3": ("Playback rate: above 1× is catch-up", "재생 속도: 1× 초과는 따라잡는 중", "再生速度: 1×超は追いつき中", None),
    "guideLive4": ("Playlist reload: about once per target duration", "재생목록 갱신: 목표 길이마다 한 번", "プレイリスト更新: 目標長ごとに1回", None),
    "guideLive5": ("Headroom: every segment above 1×", "여유율: 모든 세그먼트 1× 이상", "余裕率: 全セグメント1×以上", None),
    "guideVod1": ("Stalls: 0", "멈춤: 0", "停止: 0", None),
    "guideVod2": ("Buffer: holding or growing", "버퍼: 유지되거나 증가", "バッファ: 維持または増加", None),
    "guideVod3": ("Headroom, lowest 10%: 1.5× or more", "여유율 하위 10%: 1.5× 이상", "余裕率 下位10%: 1.5×以上", None),
    "guideVod4": ("Quality drops and abandoned downloads: rare", "화질 하락·버려진 다운로드: 드묾", "画質低下・破棄: まれ", None),
    "guideVod5": ("Dropped frames: under 1%", "프레임 드롭: 1% 미만", "フレーム落ち: 1%未満", None),
    "guideGeneral1": ("Startup, stalls, errors first", "시작 시간·멈춤·오류 먼저", "起動・停止・エラーを先に", None),
    "guideGeneral2": ("Slow segments and throughput: network margin", "느린 세그먼트·처리량: 네트워크 여유", "遅いセグメント・スループット: 回線の余裕", None),
    "guideGeneral3": ("Actual ÷ declared bitrate: near 1×", "실제 ÷ 선언 비트레이트: 1× 근처", "実測 ÷ 宣言ビットレート: 1×付近", None),
    "guideDevtools1": ("Failed requests: 0; browser queue: short", "실패 요청: 0, 브라우저 대기열: 짧게", "失敗: 0、ブラウザキュー: 短く", None),
    "guideDevtools2": ("P95 TTFB: close to the median", "첫 바이트 95%: 중앙값에 가깝게", "TTFB P95: 中央値に近い", None),

    # Stream diagnosis goals
    "perspectiveAuto": ("Auto ($CURRENT$)", "자동($CURRENT$)", "自動($CURRENT$)", {"current": 1}),
    "perspectiveGeneral": ("General", "일반", "一般", None),
    "perspectiveLive": ("Low-latency live", "저지연 라이브", "低遅延ライブ", None),
    "perspectiveVod": ("Smooth VOD", "끊김 없는 VOD", "途切れないVOD", None),

    # per
    "perMinute": ("$VALUE$/min", "$VALUE$/분", "$VALUE$/分", {"value": 1}),

    # Diagnosis badges
    "badgeWarn": ("Watch $COUNT$", "주의 $COUNT$", "注意 $COUNT$", {"count": 1}),
    "badgeBad": ("Problem $COUNT$", "문제 $COUNT$", "問題 $COUNT$", {"count": 1}),

    # Diagnosis levels
    "levelWarn": ("Watch", "주의", "注意", None),
    "levelBad": ("Problem", "문제", "問題", None),
    "levelInfo": ("Note", "참고", "参考", None),

    # Stream diagnosis notes
    "noteStallNow": ("Stalled for $DURATION$", "$DURATION$째 멈춤", "$DURATION$停止中", {"duration": 1}),
    "noteStalls": ("$COUNT$ stalls, $DURATION$ total", "멈춤 $COUNT$번, 총 $DURATION$", "停止$COUNT$回、計$DURATION$", {"count": 1, "duration": 2}),
    "noteBufferFalling": ("Buffer falling $TREND$ ($BUFFER$ left)", "버퍼 감소 $TREND$ (남은 $BUFFER$)", "バッファ減少 $TREND$ (残り$BUFFER$)", {"trend": 1, "buffer": 2}),
    "noteBufferLow": ("Buffer $BUFFER$, below $LIMIT$", "버퍼 $BUFFER$, 기준 $LIMIT$ 미만", "バッファ$BUFFER$、基準$LIMIT$未満", {"buffer": 1, "limit": 2}),
    "noteLatencyHigh": ("Latency $LATENCY$, target $TARGET$", "지연 $LATENCY$, 목표 $TARGET$", "遅延$LATENCY$、目標$TARGET$", {"latency": 1, "target": 2}),
    "noteLatencyRising": ("Latency rising $TREND$", "지연 증가 $TREND$", "遅延増加 $TREND$", {"trend": 1}),
    "noteCatchUp": ("Catching up at $RATE$", "$RATE$로 따라잡는 중", "$RATE$で追いつき中", {"rate": 1}),
    "notePlaylistLate": (
        "$COUNT$ late playlist reloads (max $GAP$)",
        "늦은 재생목록 갱신 $COUNT$번 (최대 $GAP$)",
        "プレイリスト更新の遅れ$COUNT$回 (最大$GAP$)",
        {"count": 1, "gap": 2},
    ),
    "noteSlowShare": ("Slow segments $SHARE$", "느린 세그먼트 $SHARE$", "遅いセグメント$SHARE$", {"share": 1}),
    "noteHeadroomLow": ("Headroom, lowest 10%: $RATIO$", "여유율 하위 10% $RATIO$", "余裕率 下位10% $RATIO$", {"ratio": 1}),
    "noteDownswitches": ("$COUNT$ quality drops", "화질 하락 $COUNT$번", "画質低下$COUNT$回", {"count": 1}),
    "noteAbandoned": ("$COUNT$ abandoned downloads ($BYTES$)", "버려진 다운로드 $COUNT$개 ($BYTES$)", "破棄したダウンロード$COUNT$件 ($BYTES$)", {"count": 1, "bytes": 2}),
    "noteDrops": ("Dropped frames $SHARE$ (last 10 s)", "프레임 드롭 $SHARE$ (최근 10초)", "フレーム落ち$SHARE$ (直近10秒)", {"share": 1}),
    "noteErrors": ("$COUNT$ errors ($FATAL$ fatal)", "오류 $COUNT$개 (치명적 $FATAL$개)", "エラー$COUNT$件 (致命的$FATAL$件)", {"count": 1, "fatal": 2}),
    "noteStartupSlow": ("Startup $DURATION$", "시작 $DURATION$", "起動$DURATION$", {"duration": 1}),
    "noteStartupFailed": ("Playback didn't start", "재생 시작 실패", "再生開始に失敗", None),
    "noteBitratePeak": ("Segment bitrate up to $RATIO$ the declared peak", "세그먼트 비트레이트가 선언 최대값의 $RATIO$", "セグメントのビットレートが宣言最大値の$RATIO$", {"ratio": 1}),
    "noteTtfbTail": ("P95 TTFB $DURATION$", "첫 바이트 95% $DURATION$", "TTFB P95 $DURATION$", {"duration": 1}),
    "noteSeekSlow": ("Seek wait $DURATION$ on average", "탐색 대기 평균 $DURATION$", "シーク待ち平均$DURATION$", {"duration": 1}),
    "noteFailed": ("$COUNT$ failed requests", "실패한 요청 $COUNT$개", "失敗したリクエスト$COUNT$件", {"count": 1}),
    "noteQueued": ("Browser queue $DURATION$ (median)", "브라우저 대기열 $DURATION$ (중앙값)", "ブラウザキュー$DURATION$ (中央値)", {"duration": 1}),
    "noteCached": ("$COUNT$ cached segments left out", "캐시 응답 세그먼트 $COUNT$개 제외", "キャッシュ応答$COUNT$件を除外", {"count": 1}),
    # Audio, subtitle and caption tracks
    "trackAudio": ("Audio", "오디오", "音声", None),
    "trackSubtitles": ("Subtitles", "자막", "字幕", None),
    "trackCaptions": ("Captions", "캡션", "クローズドキャプション", None),
    "subtitlesOff": ("Off", "끔", "オフ", None),
    "trackDefault": ("default", "기본", "既定", None),
    "trackAutoselect": ("auto-select", "자동 선택", "自動選択", None),
    "trackForced": ("forced", "강제", "強制", None),
    "trackChannels": ("$CHANNELS$ ch", "$CHANNELS$채널", "$CHANNELS$ch", {"channels": 1}),
    "inspectTracks": ("Tracks", "트랙", "トラック", None),
    "inspectLanguage": ("Language", "언어", "言語", None),
    "inspectGroup": ("Group", "그룹", "グループ", None),
    "inspectTrackFlags": ("Details", "속성", "属性", None),
    "logTrackSwitch": ("Track change", "트랙 변경", "トラック変更", None),
    "logTrackFailed": ("Track failed", "트랙 실패", "トラック失敗", None),
    "logAdBreak": ("Ad break", "광고 구간", "広告枠", None),
    "logAdBreakDetail": ("at $START$, $DURATION$ long", "$START$부터 $DURATION$", "$START$から$DURATION$", {"start": 1, "duration": 2}),
    "summaryTracks": ("Audio track", "오디오 트랙", "音声トラック", None),
    "tipTracks": (
        "The audio track playing now and the subtitles shown. Change them in the menus under the video.",
        "지금 재생 중인 오디오 트랙과 표시 중인 자막이에요. 영상 아래 메뉴에서 바꿀 수 있어요.",
        "再生中の音声トラックと表示中の字幕です。映像の下のメニューで変えられます。",
        None,
    ),
    "summaryTrackSwitch": ("Track change", "트랙 변경 시간", "トラック変更時間", None),
    "summaryTrackSwitchCount": ("$COUNT$ changes, longest", "$COUNT$회 중 가장 긴 시간", "$COUNT$回中の最長", {"count": 1}),
    "tipTrackSwitch": (
        "The longest audio or subtitle change, from picking the track to the player loading it.",
        "오디오나 자막을 고른 뒤 플레이어가 그 트랙을 불러오기까지 걸린 가장 긴 시간이에요.",
        "音声や字幕を選んでから、プレーヤーがそのトラックを読み込むまでの最長時間です。",
        None,
    ),
    "summaryAdBreaks": ("Ad breaks", "광고 구간", "広告枠", None),
    "summaryAdBoundaryStalls": ("$COUNT$ stalls at a break edge", "경계에서 멈춤 $COUNT$회", "境界で停止$COUNT$回", {"count": 1}),
    "tipAdBreaks": (
        "Ad breaks the player saw in the stream (EXT-X-DATERANGE, EXT-X-CUE-OUT, SCTE-35 events), and stalls that began within a few seconds of a break's start or end.",
        "플레이어가 스트림에서 본 광고 구간(EXT-X-DATERANGE, EXT-X-CUE-OUT, SCTE-35 이벤트)이에요. 구간 시작이나 끝 몇 초 안에 생긴 멈춤도 세요.",
        "プレーヤーがストリームで見た広告枠(EXT-X-DATERANGE、EXT-X-CUE-OUT、SCTE-35イベント)です。枠の開始や終了の数秒以内に起きた停止も数えます。",
        None,
    ),
    "noteTrackFailed": ("$COUNT$ audio or subtitle loads failed; the track may be silent or missing.", "오디오나 자막 불러오기가 $COUNT$회 실패했어요. 소리나 자막이 빠질 수 있어요.", "音声や字幕の読み込みが$COUNT$回失敗しました。音や字幕が欠けることがあります。", {"count": 1}),
    "noteTrackSwitchSlow": ("A track change took $DURATION$.", "트랙 변경에 $DURATION$ 걸렸어요.", "トラック変更に$DURATION$かかりました。", {"duration": 1}),
    "noteAdBoundaryStall": ("$COUNT$ stalls began at an ad break's edge. Check timestamps and codecs where the ad is spliced in.", "광고 구간 경계에서 $COUNT$번 멈췄어요. 광고를 이어 붙인 곳의 타임스탬프와 코덱을 확인하세요.", "広告枠の境界で$COUNT$回停止しました。広告をつないだ箇所のタイムスタンプとコーデックを確認してください。", {"count": 1}),
    "checkTrackFound": ("Tracks: audio $AUDIO$, subtitles $SUBTITLES$, captions $CAPTIONS$ ($LANGUAGES$).", "트랙: 오디오 $AUDIO$, 자막 $SUBTITLES$, 캡션 $CAPTIONS$ ($LANGUAGES$).", "トラック: 音声$AUDIO$、字幕$SUBTITLES$、キャプション$CAPTIONS$ ($LANGUAGES$)。", {"audio": 1, "subtitles": 2, "captions": 3, "languages": 4}),
    "checkTrackNoLanguage": ("$WHERE$: no language, so players can't match it to the viewer's language.", "$WHERE$: 언어가 없어 플레이어가 시청자 언어에 맞출 수 없어요.", "$WHERE$: 言語がないため、プレーヤーが視聴者の言語に合わせられません。", {"where": 1}),
    "checkTrackBadLanguage": ("$WHERE$: \"$LANGUAGE$\" isn't a BCP 47 language tag (like en or pt-BR).", "$WHERE$: \"$LANGUAGE$\"는 BCP 47 언어 태그(en, pt-BR 같은)가 아니에요.", "$WHERE$: 「$LANGUAGE$」はBCP 47の言語タグ(en、pt-BRなど)ではありません。", {"where": 1, "language": 2}),
    "checkTrackDefaultNotAutoselect": ("$WHERE$: DEFAULT=YES needs AUTOSELECT=YES.", "$WHERE$: DEFAULT=YES이면 AUTOSELECT=YES여야 해요.", "$WHERE$: DEFAULT=YESならAUTOSELECT=YESが必要です。", {"where": 1}),
    "checkTrackForcedNotSubtitles": ("$WHERE$: FORCED is only for subtitles.", "$WHERE$: FORCED는 자막에만 쓸 수 있어요.", "$WHERE$: FORCEDは字幕にだけ使えます。", {"where": 1}),
    "checkTrackSubtitlesNoUri": ("$WHERE$: a subtitle track needs a URI.", "$WHERE$: 자막 트랙에는 URI가 있어야 해요.", "$WHERE$: 字幕トラックにはURIが必要です。", {"where": 1}),
    "checkTrackCaptionsUri": ("$WHERE$: closed captions are in the video and can't have a URI.", "$WHERE$: 캡션은 영상 안에 있어서 URI를 쓸 수 없어요.", "$WHERE$: キャプションは映像の中にあるため、URIは使えません。", {"where": 1}),
    "checkTrackCaptionsNoInstream": ("$WHERE$: closed captions need INSTREAM-ID (CC1–CC4 or SERVICEn).", "$WHERE$: 캡션에는 INSTREAM-ID(CC1~CC4 또는 SERVICEn)가 있어야 해요.", "$WHERE$: キャプションにはINSTREAM-ID(CC1〜CC4またはSERVICEn)が必要です。", {"where": 1}),
    "checkTrackNoChannels": ("$WHERE$: no CHANNELS, so players can't tell stereo from surround.", "$WHERE$: CHANNELS가 없어 플레이어가 스테레오와 서라운드를 구분하지 못해요.", "$WHERE$: CHANNELSがないため、プレーヤーがステレオとサラウンドを区別できません。", {"where": 1}),
    "checkTrackDuplicateName": ("Group $GROUP$ has more than one track named \"$NAME$\"; names in a group have to differ.", "그룹 $GROUP$에 이름이 \"$NAME$\"인 트랙이 여럿이에요. 한 그룹 안에서는 이름이 달라야 해요.", "グループ$GROUP$に「$NAME$」という名前のトラックが複数あります。グループ内の名前は別々にする必要があります。", {"group": 1, "name": 2}),
    "checkTrackManyDefaults": ("Group $GROUP$ has more than one DEFAULT=YES track.", "그룹 $GROUP$에 DEFAULT=YES 트랙이 여럿이에요.", "グループ$GROUP$にDEFAULT=YESのトラックが複数あります。", {"group": 1}),
    "checkTrackGroupsDiffer": ("The $TYPE$ groups offer different tracks, so the menu changes as the player switches quality.", "$TYPE$ 그룹마다 트랙 구성이 달라서 화질이 바뀔 때 메뉴도 바뀌어요.", "$TYPE$グループごとにトラック構成が違うため、画質が変わるとメニューも変わります。", {"type": 1}),
    "checkTrackAudioGroupUneven": ("$WITHOUT$ of $TOTAL$ video variants name no audio group, so they play without the alternate audio.", "영상 변형 $TOTAL$개 중 $WITHOUT$개가 오디오 그룹을 지정하지 않아 대체 오디오 없이 재생돼요.", "映像バリアント$TOTAL$個のうち$WITHOUT$個が音声グループを指定していないため、代替音声なしで再生されます。", {"without": 1, "total": 2}),
    "checkTrackNoAudioCodec": ("$WHERE$: uses an audio group but CODECS lists no audio codec.", "$WHERE$: 오디오 그룹을 쓰는데 CODECS에 오디오 코덱이 없어요.", "$WHERE$: 音声グループを使っていますが、CODECSに音声コーデックがありません。", {"where": 1}),
    "checkVttNotWebvtt": ("$WHERE$: the first subtitle segment doesn't start with WEBVTT.", "$WHERE$: 첫 자막 세그먼트가 WEBVTT로 시작하지 않아요.", "$WHERE$: 最初の字幕セグメントがWEBVTTで始まっていません。", {"where": 1}),
    "checkVttNoTimestampMap": ("$WHERE$: no X-TIMESTAMP-MAP, so subtitles can show at the wrong time next to TS video.", "$WHERE$: X-TIMESTAMP-MAP이 없어 TS 영상과 자막 시점이 어긋날 수 있어요.", "$WHERE$: X-TIMESTAMP-MAPがないため、TS映像と字幕の時刻がずれることがあります。", {"where": 1}),
    "checkDashTextFormat": ("$WHERE$: subtitle format $FORMAT$ isn't WebVTT or IMSC, which browser players show.", "$WHERE$: 자막 형식 $FORMAT$은 브라우저 플레이어가 보여 주는 WebVTT나 IMSC가 아니에요.", "$WHERE$: 字幕形式$FORMAT$は、ブラウザーのプレーヤーが表示するWebVTTやIMSCではありません。", {"where": 1, "format": 2}),
    "checkDashAudioNoMain": ("$COUNT$ audio adaptation sets and none has Role main, so each player picks its own default.", "오디오 적응 세트가 $COUNT$개인데 Role main이 없어 플레이어마다 기본 오디오가 달라요.", "音声アダプテーションセットが$COUNT$個ありますがRole mainがないため、プレーヤーごとに既定の音声が違います。", {"count": 1}),

    # Ad markers
    "checkAdFound": ("Ad markers: $KINDS$, $BREAKS$ breaks.", "광고 표시: $KINDS$, 구간 $BREAKS$개.", "広告マーカー: $KINDS$、枠$BREAKS$個。", {"kinds": 1, "breaks": 2}),
    "checkAdScte35Bad": ("$COUNT$ of $TOTAL$ SCTE-35 payloads can't be read as a splice_info_section.", "SCTE-35 값 $TOTAL$개 중 $COUNT$개를 splice_info_section으로 읽을 수 없어요.", "SCTE-35の値$TOTAL$個のうち$COUNT$個をsplice_info_sectionとして読めません。", {"count": 1, "total": 2}),
    "checkAdCueNoDuration": ("$WHERE$: EXT-X-CUE-OUT without a length, so players can't tell when the programme comes back.", "$WHERE$: EXT-X-CUE-OUT에 길이가 없어 플레이어가 본방송 복귀 시점을 알 수 없어요.", "$WHERE$: EXT-X-CUE-OUTに長さがないため、プレーヤーが本編に戻る時点を判断できません。", {"where": 1}),
    "checkAdCueUnclosed": ("$WHERE$: an ad break starts (EXT-X-CUE-OUT) but never ends (EXT-X-CUE-IN).", "$WHERE$: 광고 구간이 시작(EXT-X-CUE-OUT)만 되고 끝(EXT-X-CUE-IN)이 없어요.", "$WHERE$: 広告枠の開始(EXT-X-CUE-OUT)だけで、終了(EXT-X-CUE-IN)がありません。", {"where": 1}),
    "checkAdCueNoDiscontinuity": ("$WHERE$: $COUNT$ ad break edges have no EXT-X-DISCONTINUITY; a spliced ad's timestamps read as a jump.", "$WHERE$: 광고 구간 경계 $COUNT$곳에 EXT-X-DISCONTINUITY가 없어요. 이어 붙인 광고의 타임스탬프가 튄 것으로 읽혀요.", "$WHERE$: 広告枠の境界$COUNT$か所にEXT-X-DISCONTINUITYがありません。つないだ広告のタイムスタンプが飛んだと読まれます。", {"where": 1, "count": 2}),
    "checkAdVariantMismatch": ("Variants mark different numbers of ad breaks ($MIN$ to $MAX$), so ads come and go as quality changes.", "변형마다 광고 구간 수가 달라요($MIN$~$MAX$). 화질이 바뀌면 광고가 생기거나 사라져요.", "バリアントごとに広告枠の数が違います($MIN$〜$MAX$)。画質が変わると広告が現れたり消えたりします。", {"min": 1, "max": 2}),
    "checkHlsDaterangeNoPdt": ("$WHERE$: EXT-X-DATERANGE needs at least one EXT-X-PROGRAM-DATE-TIME.", "$WHERE$: EXT-X-DATERANGE를 쓰려면 EXT-X-PROGRAM-DATE-TIME이 하나 이상 있어야 해요.", "$WHERE$: EXT-X-DATERANGEを使うにはEXT-X-PROGRAM-DATE-TIMEが1つ以上必要です。", {"where": 1}),
    "checkHlsDaterangeBad": ("$WHERE$: EXT-X-DATERANGE $ID$ has a missing or wrong $ATTRIBUTE$.", "$WHERE$: EXT-X-DATERANGE $ID$의 $ATTRIBUTE$가 없거나 잘못됐어요.", "$WHERE$: EXT-X-DATERANGE $ID$の$ATTRIBUTE$がないか、誤っています。", {"where": 1, "id": 2, "attribute": 3}),
    "checkHlsDaterangeConflict": ("$WHERE$: EXT-X-DATERANGE $ID$ appears again with another START-DATE.", "$WHERE$: EXT-X-DATERANGE $ID$가 다른 START-DATE로 다시 나와요.", "$WHERE$: EXT-X-DATERANGE $ID$が別のSTART-DATEで再び出てきます。", {"where": 1, "id": 2}),
    "checkDashEventNoId": ("$COUNT$ SCTE-35 events have no id, so a player can act on the same event twice.", "SCTE-35 이벤트 $COUNT$개에 id가 없어 플레이어가 같은 이벤트를 두 번 처리할 수 있어요.", "SCTE-35イベント$COUNT$個にidがないため、プレーヤーが同じイベントを2回処理することがあります。", {"count": 1}),
    # Saved sessions and comparison
    "sessionSave": ("Save", "세션 저장", "セッション保存", None),
    "sessionSaved": ("Saved", "저장됨", "保存済み", None),
    "sessionSaveFailed": ("Couldn't save", "저장 실패", "保存失敗", None),
    "compareOpen": ("Compare", "비교", "比較", None),
    "compareTitle": ("Compare sessions", "세션 비교", "セッション比較", None),
    "compareSaved": ("Saved sessions", "저장한 세션", "保存したセッション", None),
    "compareImport": ("Open files", "파일 열기", "ファイルを開く", None),
    "compareImportFailed": ("$COUNT$ files aren't SegVue session exports (JSON).", "파일 $COUNT$개는 SegVue 세션 내보내기(JSON)가 아니에요.", "$COUNT$個のファイルはSegVueのセッション書き出し(JSON)ではありません。", {"count": 1}),
    "compareHint": (
        "Save a session from the player, or open session JSON files exported from SegVue. Pick up to $MAX$ to compare. Sessions stay on this computer.",
        "플레이어에서 세션을 저장하거나, SegVue에서 내보낸 세션 JSON 파일을 여세요. 최대 $MAX$개까지 골라 비교할 수 있어요. 세션은 이 컴퓨터에만 저장돼요.",
        "プレーヤーでセッションを保存するか、SegVueで書き出したセッションのJSONファイルを開いてください。最大$MAX$個まで選んで比較できます。セッションはこのコンピューターにだけ保存されます。",
        {"max": 1},
    ),
    "compareEmpty": ("No saved sessions yet.", "저장한 세션이 아직 없어요.", "保存したセッションはまだありません。", None),
    "compareImported": ("from file", "파일", "ファイル", None),
    "compareBad": ("$COUNT$ over limit", "기준 초과 $COUNT$", "基準超え$COUNT$", {"count": 1}),
    "compareWarn": ("$COUNT$ near limit", "주의 $COUNT$", "注意$COUNT$", {"count": 1}),
    "compareFigures": ("Figures", "수치 비교", "数値の比較", None),
    "compareBaseline": ("Changes are against the first column. Best and worst of each row are coloured.", "변화는 첫 번째 열과 비교한 값이에요. 줄마다 가장 좋은 값과 나쁜 값에 색을 칠해요.", "変化は1列目との比較です。行ごとに最良と最悪の値に色を付けます。", None),
    "compareLength": ("Session length", "세션 길이", "セッションの長さ", None),
}

LOCALES = ("en", "ko", "ja")


def main() -> None:
    root = pathlib.Path(__file__).resolve().parent.parent / "public" / "_locales"
    for i, locale in enumerate(LOCALES):
        out = {}
        for key, entry in MESSAGES.items():
            item = {"message": entry[i]}
            placeholders = entry[3]
            if placeholders:
                item["placeholders"] = {
                    name: {"content": f"${n}"} for name, n in placeholders.items()
                }
            out[key] = item
        path = root / locale / "messages.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"wrote {path.relative_to(root.parent.parent)}")


if __name__ == "__main__":
    main()
