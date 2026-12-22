"""Generates public/_locales/{en,ko,ja}/messages.json from one table.

Edit the MESSAGES table and run: python3 scripts/gen-locales.py
"""
import json
import pathlib

# key: (en, ko, ja, placeholders)
# placeholders map a name to its $n index, e.g. {"code": 1}
MESSAGES = {
    "extName": ("SegVue", "SegVue", "SegVue", None),
    "extDescription": (
        "Play HLS and DASH streams and watch segment downloads, buffer, bitrate and stalls live.",
        "HLS·DASH 스트림을 재생하며 세그먼트 다운로드, 버퍼, 비트레이트, 끊김을 실시간으로 보여 줍니다.",
        "HLS・DASHストリームを再生し、セグメントのダウンロード、バッファ、ビットレート、停止をリアルタイムで表示します。",
        None,
    ),
    "urlPlaceholder": (
        "HLS (.m3u8) or DASH (.mpd) URL",
        "HLS(.m3u8) 또는 DASH(.mpd) 주소",
        "HLS(.m3u8)またはDASH(.mpd)のURL",
        None,
    ),
    "invalidUrl": (
        "Enter a URL that starts with http:// or https://.",
        "http:// 또는 https://로 시작하는 주소를 넣어 주세요.",
        "http://またはhttps://で始まるURLを入力してください。",
        None,
    ),
    "popupOpen": ("Open in player", "플레이어에서 열기", "プレーヤーで開く", None),
    "popupRecent": ("Recent", "최근 주소", "最近のURL", None),
    "popupRecentEmpty": ("No recent streams yet.", "아직 연 스트림이 없어요.", "まだ開いたストリームはありません。", None),
    "remove": ("Remove", "삭제", "削除", None),
    "playerPlay": ("Play", "재생", "再生", None),
    "protocolAuto": ("Auto", "자동", "自動", None),
    "protocolHls": ("HLS", "HLS", "HLS", None),
    "protocolDash": ("DASH", "DASH", "DASH", None),
    "playerEmpty": (
        "Paste an HLS (.m3u8) or DASH (.mpd) URL above to start.",
        "위에 HLS(.m3u8) 또는 DASH(.mpd) 주소를 넣으면 시작해요.",
        "上にHLS(.m3u8)またはDASH(.mpd)のURLを入力すると開始します。",
        None,
    ),
    "unknownProtocol": (
        "Couldn't tell whether this URL is HLS or DASH. Pick one from the list.",
        "이 주소가 HLS인지 DASH인지 알 수 없어요. 목록에서 골라 주세요.",
        "このURLがHLSかDASHか判別できません。一覧から選んでください。",
        None,
    ),
    "fatalError": (
        "Playback stopped because of an error: $CODE$",
        "오류로 재생이 멈췄어요: $CODE$",
        "エラーのため再生が停止しました: $CODE$",
        {"code": 1},
    ),
    "corsHint": (
        "If nothing loads, the stream server may be refusing the request, or the stream may need a sign-in or token.",
        "아무것도 불러오지 못하면 스트림 서버가 요청을 거절하고 있거나, 로그인이나 토큰이 필요한 스트림일 수 있어요.",
        "何も読み込まれない場合、ストリームのサーバーがリクエストを拒否しているか、ログインやトークンが必要なストリームの可能性があります。",
        None,
    ),
    "allowSite": (
        "Allow access to $HOSTS$",
        "$HOSTS$ 접근 허용",
        "$HOSTS$へのアクセスを許可",
        {"hosts": 1},
    ),
    "allowSiteHint": (
        "This server doesn't allow requests from extensions. If you allow SegVue to access it, SegVue can load the stream directly. SegVue only uses this to load streams.",
        "이 서버는 확장의 요청을 허용하지 않아요. SegVue에 이 사이트 접근을 허용하면 스트림을 직접 불러올 수 있어요. 스트림을 불러오는 데만 써요.",
        "このサーバーは拡張機能からのリクエストを許可していません。SegVueにこのサイトへのアクセスを許可すると、ストリームを直接読み込めます。ストリームの読み込みにのみ使用します。",
        None,
    ),
    "allowSiteDenied": (
        "Access wasn't allowed, so the stream can't be loaded.",
        "접근이 허용되지 않아 스트림을 불러올 수 없어요.",
        "アクセスが許可されなかったため、ストリームを読み込めません。",
        None,
    ),
    "autoOpenLabel": (
        "Open .m3u8 and .mpd links in SegVue",
        ".m3u8·.mpd 링크를 SegVue로 열기",
        ".m3u8・.mpdのリンクをSegVueで開く",
        None,
    ),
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
    "contextMenuOpen": ("Open in SegVue", "SegVue로 열기", "SegVueで開く", None),
    "stalled": ("Stalled", "끊김", "停止中", None),
    "sectionLadder": ("Renditions", "화질 단계", "画質レベル", None),
    "sectionSummary": ("Summary", "요약", "概要", None),
    "sectionLog": ("Events", "이벤트 기록", "イベント記録", None),
    "sectionInspect": ("Manifest check", "매니페스트 검사", "マニフェスト検査", None),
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
    "inspectFailed": ("Failed", "실패", "失敗", None),
    "inspectRaw": ("Playlist text", "플레이리스트 원문", "プレイリスト本文", None),
    "inspectTruncated": ("Only the first 200 KB is shown.", "앞의 200KB만 보여요.", "先頭の200KBのみ表示しています。", None),
    "networkError": ("network error", "네트워크 오류", "ネットワークエラー", None),
    "severityError": ("Error", "오류", "エラー", None),
    "severityWarning": ("Warning", "주의", "注意", None),
    "severityInfo": ("Note", "참고", "参考", None),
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
    "checkHlsNoVariants": (
        "The master playlist lists no variants.",
        "마스터 플레이리스트에 화질 단계가 하나도 없어요.",
        "マスタープレイリストにバリアントがありません。",
        None,
    ),
    "checkHlsMissingCodecs": (
        "$WHERE$: no CODECS attribute, so players may have to guess the format.",
        "$WHERE$: CODECS 속성이 없어 플레이어가 형식을 추측해야 할 수 있어요.",
        "$WHERE$: CODECS属性がないため、プレーヤーが形式を推測する必要があるかもしれません。",
        {"where": 1},
    ),
    "checkHlsMissingResolution": (
        "$WHERE$: no RESOLUTION attribute.",
        "$WHERE$: RESOLUTION 속성이 없어요.",
        "$WHERE$: RESOLUTION属性がありません。",
        {"where": 1},
    ),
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
    "checkHlsEmptyPlaylist": (
        "$WHERE$: the playlist has no segments.",
        "$WHERE$: 플레이리스트에 세그먼트가 없어요.",
        "$WHERE$: プレイリストにセグメントがありません。",
        {"where": 1},
    ),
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
    "checkHlsDurationMismatch": (
        "Variant lengths differ by up to $DIFF$ s.",
        "화질 단계 사이 길이가 최대 $DIFF$초 달라요.",
        "バリアント間の長さが最大$DIFF$秒異なります。",
        {"diff": 1},
    ),
    "checkDashNotMpd": (
        "This doesn't look like a DASH MPD.",
        "DASH MPD가 아닌 것 같아요.",
        "DASHのMPDではないようです。",
        None,
    ),
    "checkDashChecksLater": (
        "Detailed DASH checks come in a later version. The MPD text is shown below.",
        "DASH 세부 검사는 다음 버전에 들어가요. 아래에서 MPD 원문을 볼 수 있어요.",
        "DASHの詳細な検査は今後のバージョンで対応します。下にMPDの本文を表示しています。",
        None,
    ),
    "exportTitle": ("Export", "내보내기", "エクスポート", None),
    "exportJson": ("Session (JSON)", "세션 전체(JSON)", "セッション全体(JSON)", None),
    "exportSegments": ("Segments (CSV)", "세그먼트(CSV)", "セグメント(CSV)", None),
    "exportSamples": ("Buffer and bitrate (CSV)", "버퍼·비트레이트(CSV)", "バッファ・ビットレート(CSV)", None),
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
    "dtShowing": ("Newest $COUNT$ shown.", "최근 $COUNT$개만 보여요.", "新しい$COUNT$件を表示しています。", {"count": 1}),
    "dtStatus": ("Status", "상태", "ステータス", None),
    "dtSize": ("Size", "크기", "サイズ", None),
    "dtTtfb": ("TTFB", "첫 바이트", "TTFB", None),
    "dtDownload": ("Time", "시간", "時間", None),
    "dtThroughput": ("Throughput", "처리량", "スループット", None),
    "dtType": ("Type", "종류", "種類", None),
    "dtMaster": ("master", "마스터", "マスター", None),
    "dtMedia": ("media", "미디어", "メディア", None),
    "dtCheck": ("Check", "검사", "検査", None),
    "dtRequestsTotal": ("Requests", "요청", "リクエスト", None),
    "dtFailed": ("Failed", "실패", "失敗", None),
    "dtSlow": ("Slow segments", "느린 세그먼트", "遅いセグメント", None),
    "dtHeadroomHint": (
        "Headroom needs segment durations, which SegVue reads from HLS media playlists the page loaded. DASH segments show no headroom yet.",
        "다운로드 여유는 페이지가 받은 HLS 미디어 플레이리스트에서 세그먼트 길이를 읽어 계산해요. DASH 세그먼트는 아직 표시하지 않아요.",
        "ヘッドルームは、ページが読み込んだHLSメディアプレイリストからセグメントの長さを読み取って計算します。DASHのセグメントはまだ表示しません。",
        None,
    ),
    "exportRequests": ("Requests (CSV)", "요청 목록(CSV)", "リクエスト一覧(CSV)", None),
    "kindMain": ("Main", "메인", "メイン", None),
    "kindVideo": ("Video", "영상", "映像", None),
    "kindAudio": ("Audio", "음성", "音声", None),
    "kindSubtitle": ("Subtitles", "자막", "字幕", None),
    "kindUnknown": ("Other", "기타", "その他", None),
    "ladderAuto": ("Auto (ABR)", "자동(ABR)", "自動(ABR)", None),
    "ladderResolution": ("Resolution", "해상도", "解像度", None),
    "ladderBitrate": ("Bitrate", "비트레이트", "ビットレート", None),
    "ladderCodecs": ("Codecs", "코덱", "コーデック", None),
    "ladderFrameRate": ("FPS", "FPS", "FPS", None),
    "ladderPlaying": ("Playing", "재생 중", "再生中", None),
    "ladderLockHint": (
        "Click a row to lock that rendition. Auto lets the player choose.",
        "행을 누르면 그 화질로 고정해요. 자동은 플레이어가 고르게 둬요.",
        "行をクリックするとその画質に固定します。自動はプレーヤーに任せます。",
        None,
    ),
    "summarySegments": ("Segments", "세그먼트", "セグメント", None),
    "summaryData": ("Data received", "받은 데이터", "受信データ", None),
    "summaryThroughput": ("Avg throughput", "평균 처리량", "平均スループット", None),
    "summaryTtfb": ("Median TTFB", "첫 바이트 중앙값", "TTFB中央値", None),
    "summaryP95Download": ("P95 download", "다운로드 95%", "ダウンロード P95", None),
    "summaryMinHeadroom": ("Min headroom", "최소 다운로드 여유", "最小ヘッドルーム", None),
    "summaryStartup": ("Startup", "시작 시간", "起動時間", None),
    "summaryStalls": ("Stalls", "끊김", "停止", None),
    "summaryStallTime": ("Stall time", "끊김 시간", "停止時間", None),
    "summarySwitches": ("Switches", "화질 전환", "画質切替", None),
    "summaryErrors": ("Errors", "오류", "エラー", None),
    "chartBitrate": ("Bitrate", "비트레이트", "ビットレート", None),
    "chartLevelBitrate": ("Playing rendition", "재생 중 화질", "再生中の画質", None),
    "chartBwEstimate": ("Bandwidth estimate", "대역폭 추정", "帯域推定", None),
    "chartBuffer": ("Buffer ahead", "버퍼 길이", "バッファ長", None),
    "chartSegments": ("Segment downloads", "세그먼트 다운로드", "セグメントのダウンロード", None),
    "chartDownloadTime": ("Download time", "다운로드 시간", "ダウンロード時間", None),
    "chartHeadroom": ("Headroom", "다운로드 여유", "ヘッドルーム", None),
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
        "downloaded at $RATIO$× playback speed",
        "재생 속도의 $RATIO$배로 받음",
        "再生速度の$RATIO$倍でダウンロード",
        {"ratio": 1},
    ),
    "logStallDetail": (
        "$DURATION$ at $POSITION$",
        "$POSITION$ 지점에서 $DURATION$",
        "$POSITION$の位置で$DURATION$",
        {"duration": 1, "position": 2},
    ),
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
