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
