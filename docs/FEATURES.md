# SegVue features

Everything SegVue measures and checks, and its known limits. The [README](../README.md) has the short version.

[한국어](#한국어) · [日本語](#日本語)

## Player page

- Paste a stream URL in the popup or on the player page. HLS or DASH is detected from the URL, or you can pick it.
- Rendition list with resolution, peak and declared average bitrate (`AVERAGE-BANDWIDTH`), frame rate, codecs and the share of time each rendition played. Click a row to lock it, or choose Auto.
- Live charts: playing bitrate vs. bandwidth estimate, buffer ahead, live latency (live streams only), and segment download time with headroom (segment duration ÷ download time; below 1× means downloads are slower than playback).
- Summary: up to five key figures shown large (those outside the goal's limits first, then the goal's own key figures), and every other figure in a compact list by group:
  - **Start & response:** startup time from the first play request (shows "waiting for Play" or "failed" when it didn't start), median and P95 time to first byte, average seek wait.
  - **Throughput & headroom:** download throughput (bytes over the time any download was running, so overlapping audio and video count once), headroom of the slowest 10% of segments with the single worst one, share of slow segments, and actual ÷ declared segment bitrate with the peak.
  - **Buffer:** seconds ahead and how fast it is filling or draining.
  - **Stability:** stalls (also ones the `<video>` element doesn't announce, found from playback progress; buffering after a seek is counted separately, and a viewer's pause or the end of the stream closes a stall, so paused time isn't counted), stall time including a stall in progress, errors with fatal ones in brackets (the player's own stall reports are left out), dropped frames over the last 10 s, and abandoned downloads with the time and data they wasted.
  - **Quality:** time-weighted played bitrate, decoded resolution, ABR switches, quality drops, and manual switches kept apart from ABR ones.
  - **Live:** latency with the player's target (for HLS this is the distance behind the playlist's newest segment, labelled "Behind edge"; with `EXT-X-PROGRAM-DATE-TIME` a clock-based latency card is added), latency trend, playback rate (catch-up), and late playlist reloads.
- **Stream diagnosis:** pick a goal (low-latency live, smooth VOD, or general; Auto picks live or VOD from the stream). The key figures follow it, figures outside that goal's limits are coloured with a warning icon, each group shows a "Watch n" or "Problem n" badge, and the guide lists what is wrong right now in plain sentences. Click a sentence to jump to the figure; each sentence shows the limit it crossed. It also says what to watch for that perspective and how the values should move. The limits are SegVue's reference values, not a standard, and the player page's verdicts come from SegVue's own hls.js or dash.js playback, which can differ from the site's player.
- **Segment check:** the manifest check also downloads the first two segments of up to six variants (two near the live edge for live) and reads them, MPEG-TS or fragmented MP4, without decoding. It flags a segment that doesn't open on a keyframe, codecs that CODECS doesn't list, a length far from EXTINF, timestamps that jump between segments without a discontinuity tag, and variants whose segments start at different times. HLS segments encrypted whole with AES-128 are read after decrypting them with their key, when the key downloads; sample encryption (SAMPLE-AES) is read as is.
  - For DASH it reads up to four video and two audio representations, from `SegmentTemplate` (live ones from the clock), `SegmentList` byte ranges, or `SegmentBase` through its `sidx` index, and compares against `@codecs` and the MPD's segment lengths. Segments line up only within an adaptation set. CENC-encrypted segments are still read, since only the samples are encrypted.
- **Request headers:** the key button next to Play takes headers (`Name: value`, one per line) and a switch to send the site's cookies. They go with every playlist, segment, manifest-check and cross-origin-check request of that stream, stay in the tab's memory, and are never saved, put in the address or exported. Browsers don't let pages set `Referer` or `Cookie`, so those are refused with a note.
- **DRM:** the same panel takes a license server for Widevine, PlayReady or ClearKey, with headers sent to the license server only (kept in memory like the request headers). The summary shows the key system and the first license request's time, which the start waits for; the log lists each license request, failed requests and key statuses that stop playback (HDCP output restriction, expiry). The manifest check names the DRM systems and scheme from `EXT-X-KEY`/`EXT-X-SESSION-KEY` or `ContentProtection`, warns when Chrome has no system it can use, and compares the init segment's scheme, key ID and `pssh` with the MPD. Chrome plays Widevine and ClearKey; PlayReady needs Edge on Windows and FairPlay Safari.
- **AES-128 and signed addresses:** for HLS encrypted with a key file (no DRM), the summary times the key download and counts each key and failed key requests; the manifest check downloads up to four keys, checks that each is 16 bytes, comes over https when the playlist does and has a valid IV, counts key rotation, and decrypts the sampled segments to read them. A 401 or 403 is reported as a refused request, and as an expired token when the address carries an expiry (Akamai, CloudFront, AWS, Google, Azure, Wowza or a plain `exp`); the manifest check says when the token expires. The key panel can add the address's query (a token) to every request to the same origin (same scheme, host and port). Key bytes stay in memory for that check only, and the DevTools panel never reads key responses.
- **Low latency:** the manifest check reads Low-Latency HLS (parts, `EXT-X-SERVER-CONTROL`, preload hints, rendition reports) and checks it against RFC 8216bis: parts within `PART-TARGET`, `CAN-BLOCK-RELOAD=YES`, `PART-HOLD-BACK` of at least two part targets (three recommended), `HOLD-BACK` of three target durations, independent parts. For DASH it shows the `ServiceDescription` target latency and `availabilityTimeOffset`. The live group shows whether hls.js plays in low-latency mode, the part target and the parts loaded; parts are left out of throughput and headroom, since they're asked for before they exist.
- **Live playlist changes:** for live HLS, the player and the DevTools panel follow each playlist's media sequence from load to load. They log and count a playlist that keeps reloading with no new segment for more than 1.5 target durations (the encoder or packager stopped), segments that left the playlist before a reload saw them, and a numbering that starts again. DASH isn't followed yet.
- **CMCD:** the same panel can make the player send Common Media Client Data (CTA-5004) as a query parameter or as headers, to see whether the CDN accepts it; header mode is included in the cross-origin check, which tells a server that refuses only the CMCD headers apart from one that blocks the stream. The DevTools panel reads the CMCD a site's player sends, checks keys, types, tokens and headers against CTA-5004, and counts requests marked with buffer starvation (`bs`), the player's own view of a stall.
- **Audio and subtitle tracks:** menus under the video switch audio and subtitles, with each change timed and failed loads counted. In HLS the subtitle menu also lists captions carried inside the video (CEA-608/708), and Off turns them off. The manifest check lists the tracks and checks them: language tags (BCP 47), one DEFAULT per group with AUTOSELECT, unique names, CHANNELS, subtitle URIs, caption INSTREAM-ID, the same choices in every alternate group, audio codecs in CODECS, and the first WebVTT segment (`WEBVTT` header, `X-TIMESTAMP-MAP`). For DASH it checks `lang`, `Role` main among several audio sets, and that subtitles are WebVTT or IMSC.
- **Ad markers:** the manifest check reads `EXT-X-DATERANGE`, `EXT-X-CUE-OUT`/`CUE-IN`, `EXT-OATCLS-SCTE35` and DASH SCTE-35 event streams. It checks DATERANGE against RFC 8216 (needs PROGRAM-DATE-TIME, valid dates, one start per ID), decodes SCTE-35 payloads, and finds breaks with no length or no end, edges without a discontinuity, and variants that mark different breaks. While playing, ad breaks go to the event log, and stalls that begin at a break's start or end are flagged.
- **Saved sessions and comparison:** Save in the player keeps a session's figures on this computer; the compare page (in the popup, or Compare in the player) puts up to four sessions side by side, marks the best and worst of each figure and the change from the first, and opens session JSON files exported from SegVue, so a run from a colleague or another network can be compared too.
- **Cross-origin check:** SegVue reads streams with its own site access, which skips CORS. A sandboxed page without that access tries the manifest, a media playlist and a segment, and the check panel says if a web player on another site would be refused. Plain `http` streams are skipped, since https sites block them as mixed content anyway.
- Event log of switches (direction, manual or ABR), stalls, seeks, slow segments with the buffer at the time, a draining buffer, abandoned downloads, late playlist reloads and player errors.
- Export: the whole session as JSON, segment downloads as CSV, buffer and bitrate samples as CSV. Exported files, saved sessions and opened session files leave out each address's query and fragment (where tokens usually are) unless **Keep tokens in exported files** is on (a token inside the path stays); a key written inline in a playlist is always hidden.

## Manifest checks

- **HLS:** loads the master playlist, every variant playlist, and alternate renditions (`EXT-X-MEDIA`) and I-frame playlists, and checks them against RFC 8216: missing CODECS / RESOLUTION / BANDWIDTH, AVERAGE-BANDWIDTH above BANDWIDTH, duplicate bandwidths, segments longer than the target duration, empty playlists, audio or subtitle groups that no `EXT-X-MEDIA` defines, I-frame playlists without `EXT-X-I-FRAMES-ONLY`, and, across playlists, different target durations, segment counts or lengths.
- **DASH:** reads the MPD and checks representations for codecs, bandwidth and resolution, duplicate bandwidths, different segment lengths, multiple periods, and for live MPDs `availabilityStartTime`, `UTCTiming`, `minimumUpdatePeriod` and the suggested presentation delay.
- Shows a variant table, a table of alternate renditions, and the raw playlist or MPD text.

## DevTools panel

- Open DevTools on any page that plays HLS or DASH and pick the **SegVue** tab. It lists the page's manifest and segment requests with status, size, time to first byte (the browser's own queue is shown apart), download time and throughput.
- Headroom comes from the HLS media playlists or DASH manifests the page loaded. Responses from the browser cache are marked and left out of timing figures; byte-range segments are measured one by one.
- The same stream diagnosis, with limits for downloads: failed requests, long browser queues, a slow tail of first bytes, and slow segments.
- **CDN and cache:** names the CDN from its own headers, shows the edge cache hit ratio (`X-Cache`, `CF-Cache-Status`, `Age`), time to first byte of misses next to hits (a wide gap points to a slow origin), and flags a live playlist cached longer than half its target duration. Each segment row is marked HIT or MISS.
- **Connection phases:** each request is drawn as DNS, connect, TLS, send, server wait and receive, with the medians, how many requests opened a new connection, and the HTTP version.
- **The site's own player:** reads the page's `<video>` element every second, whatever player the site uses: state, buffer ahead, stalls, decoded size against the size on screen, and dropped frames.
- On a narrow panel the requests table leaves out the phase bar, headroom, throughput and download time, in that order, so the URL stays readable; narrower still, the table scrolls sideways.
- On SegVue's own player tab, the panel shows only what the network log adds (CDN, cache, connection phases), since the page already shows the rest.
- Any manifest can be checked with the same rules as the player page, reusing the text the page already received. Requests can be exported as CSV, with the cache status and HTTP version.

## Everywhere

- English, Korean and Japanese UI, following the browser language, or picked from the language menu.
- Right-click a `.m3u8` or `.mpd` link and choose **Open in SegVue**.
- Optional auto-open: turn it on in the popup and stream links you open go straight to the player.
- Settings (**About and support** page): auto-open, **Keep tokens in exported files** and **Remember recent addresses**. A setting that can't be saved goes back to its stored value, with a short note.

## Known limits

- Late playlist reloads are measured for HLS only.
- For DASH, failed requests don't report their host, so only the manifest's host is offered for access.
- In DASH, subtitle changes aren't timed (dash.js shows them from what it already has) and ad breaks come only from SCTE-35 events, not from period changes.
- Low-latency DASH segments sent in chunks while they're made count towards headroom as whole segments, so headroom reads low there; LL-HLS parts are left out instead.
- The DASH segment check doesn't follow a hierarchical `sidx` (an index pointing at other indexes) or `SegmentTemplate` with `$SubNumber$`.
- In the DevTools panel, DASH headroom needs `SegmentTemplate` representations, since segment durations are matched from the template.
- Dropped frames depend on the browser's `getVideoPlaybackQuality()`, and live latency on what hls.js and dash.js report. The clock-based HLS latency is only as right as this computer's clock and the encoder's dates.
- History is kept within fixed limits so long sessions stay light: the last 3,000 chart points, 500 log entries and 2,000 DevTools requests, and in the DevTools panel up to 50 manifest texts or 16 million characters, whichever comes first.
- The segment chart gets a point only when a segment finishes downloading. Once the buffer is full, the player downloads one segment at a time as playback uses it, so the chart can stay still for several seconds.
- The cross-origin check sends requests with an opaque origin (`Origin: null`). A server that allows only certain sites shows as refused, though those sites can still play it.

---

## 한국어

- **플레이어 페이지:** 화질 목록(최대·평균 비트레이트, 화질별 재생 비중), 비트레이트·버퍼·라이브 지연·세그먼트 차트, 시작·응답, 처리량·여유율, 버퍼, 안정성, 화질, 라이브로 묶은 요약, 이벤트 기록, JSON·CSV 내보내기.
- **스트림 진단:** 저지연 라이브, 끊김 없는 VOD, 일반 중 목표를 고르면 요약이 그 목표에 맞게 정렬되고, 기준을 벗어난 지표에 테두리와 경고 아이콘, 섹션에 "주의 n"·"문제 n" 배지가 붙습니다. 지금 문제를 넘은 기준값과 함께 문장으로 보여 주고, 누르면 해당 지표로 이동합니다. 기준값은 표준이 아닌 참고값이고, 플레이어 페이지의 진단은 SegVue 자체 재생(hls.js, dash.js) 결과라 사이트 플레이어와 다를 수 있습니다.
- **세그먼트 검사:** 매니페스트 검사 때 화질 최대 6개의 첫 세그먼트 2개(라이브는 최신 근처 2개)를 받아 MPEG-TS·fMP4 구조를 읽습니다. 키프레임으로 시작하지 않음, CODECS에 없는 코덱, EXTINF와 다른 길이, 불연속 표시 없는 타임스탬프 건너뜀, 화질마다 다른 시작 시각을 알려 줍니다. AES-128로 통째 암호화된 HLS 세그먼트는 키를 받으면 복호화해서 읽고, 샘플만 암호화된(SAMPLE-AES) 세그먼트는 그대로 읽습니다.
  - DASH는 영상 표현 최대 4개와 음성 2개를 `SegmentTemplate`(라이브는 시계 기준), `SegmentList` 바이트 범위, `SegmentBase`의 `sidx` 색인으로 찾아 읽고 `@codecs`와 MPD의 세그먼트 길이와 비교합니다. 시작 시각은 같은 적응 세트 안에서만 비교합니다. CENC 암호화는 샘플만 암호화하므로 그대로 읽습니다.
- **요청 헤더:** 재생 버튼 옆 열쇠 버튼에서 헤더(`이름: 값`, 한 줄에 하나)와 사이트 쿠키 함께 보내기를 설정합니다. 그 스트림의 재생목록·세그먼트·매니페스트 검사·CORS 확인 요청에 모두 붙고, 탭 메모리에만 있으며 저장·주소·내보내기에 남지 않습니다. `Referer`와 `Cookie`는 브라우저가 막아 넣을 수 없습니다.
- **DRM:** 같은 패널에서 Widevine·PlayReady·ClearKey 라이선스 서버와 라이선스 서버에만 보낼 헤더를 설정합니다(요청 헤더처럼 메모리에만 보관). 요약에 DRM 종류와 첫 라이선스 응답 시간을 보여 주고, 이벤트 로그에 라이선스 요청·실패·재생을 막는 키 상태(HDCP 출력 제한, 만료)를 남깁니다. 매니페스트 검사는 `EXT-X-KEY`/`EXT-X-SESSION-KEY`나 `ContentProtection`에서 DRM 종류와 방식을 읽고, 크롬이 쓸 수 있는 DRM이 없으면 알리며, init 세그먼트의 방식·키 ID·`pssh`를 MPD와 비교합니다. 크롬은 Widevine과 ClearKey를 재생하고, PlayReady는 Windows의 Edge, FairPlay는 Safari가 필요합니다.
- **AES-128·서명 주소:** 키 파일로 암호화한 HLS(DRM 없음)는 요약에 키를 받은 시간, 키 개수, 실패한 키 요청을 보여 줍니다. 매니페스트 검사는 키를 최대 4개 받아 16바이트인지, 재생목록이 https면 키도 https인지, IV 형식이 맞는지 확인하고 키 교체를 세며, 고른 세그먼트를 복호화해 검사합니다. 401·403은 거부된 요청으로, 주소에 만료 시각(Akamai, CloudFront, AWS, Google, Azure, Wowza, `exp`)이 있으면 토큰 만료로 알려 주고, 매니페스트 검사가 토큰 만료 시각을 보여 줍니다. 열쇠 패널에서 주소의 쿼리(토큰)를 같은 출처(프로토콜·호스트·포트가 같은 주소)의 모든 요청에 붙일 수 있습니다. 키 내용은 그 검사 동안만 메모리에 두고, DevTools 패널은 키 응답을 읽지 않습니다.
- **저지연:** 매니페스트 검사가 LL-HLS(파트, `EXT-X-SERVER-CONTROL`, 프리로드 힌트, 렌디션 리포트)를 읽어 RFC 8216bis 기준으로 확인합니다. 파트가 `PART-TARGET` 이내인지, `CAN-BLOCK-RELOAD=YES`, 파트 목표의 두 배 이상(권장 세 배)인 `PART-HOLD-BACK`, 목표 길이 세 배의 `HOLD-BACK`, 독립 파트를 봅니다. DASH는 `ServiceDescription` 목표 지연과 `availabilityTimeOffset`을 보여 줍니다. 라이브 묶음에 hls.js 저지연 모드 여부, 파트 목표, 받은 파트 수가 나오며, 파트는 만들어지기 전에 요청하므로 처리량·여유율에서 뺍니다.
- **라이브 재생목록 변화:** 라이브 HLS는 플레이어와 DevTools 패널이 재생목록을 받을 때마다 미디어 시퀀스를 따라가요. 갱신은 되는데 목표 길이의 1.5배 넘게 새 세그먼트가 없는 경우(인코더·패키저 멈춤), 갱신이 보기 전에 목록에서 빠진 세그먼트, 번호 재시작을 기록하고 세요. DASH는 아직 따라가지 않아요.
- **CMCD:** 같은 패널에서 플레이어가 CMCD(CTA-5004)를 쿼리나 헤더로 보내게 해 CDN이 받아들이는지 볼 수 있고, 헤더 방식은 CORS 확인에도 반영되며, 서버가 CMCD 헤더만 막는 경우를 스트림 전체가 막히는 경우와 구분해 알려 줍니다. 개발자 도구 패널은 사이트 플레이어가 보내는 CMCD를 읽어 키·형식·값·헤더를 CTA-5004 기준으로 검사하고, 버퍼 고갈(`bs`)로 표시된 요청을 셉니다.
- **오디오·자막 트랙:** 영상 아래 메뉴로 오디오와 자막을 바꾸고, 바꿀 때마다 걸린 시간과 불러오기 실패를 셉니다. HLS에서는 영상 안에 든 캡션(CEA-608/708)도 자막 메뉴에 나오고, 끔으로 함께 꺼집니다. 매니페스트 검사는 트랙 목록을 보여 주고 언어 태그(BCP 47), 그룹당 하나뿐인 DEFAULT와 AUTOSELECT, 이름 중복, CHANNELS, 자막 URI, 캡션 INSTREAM-ID, 대체 그룹 간 구성, CODECS의 오디오 코덱, 첫 WebVTT 세그먼트(`WEBVTT` 머리글, `X-TIMESTAMP-MAP`)를 확인합니다. DASH는 `lang`, 여러 오디오 세트 중 `Role` main, 자막이 WebVTT나 IMSC인지 봅니다.
- **광고 표시:** 매니페스트 검사가 `EXT-X-DATERANGE`, `EXT-X-CUE-OUT`/`CUE-IN`, `EXT-OATCLS-SCTE35`, DASH SCTE-35 이벤트 스트림을 읽습니다. DATERANGE를 RFC 8216 기준(PROGRAM-DATE-TIME 필요, 날짜 형식, ID별 시작 시각 하나)으로 확인하고 SCTE-35 값을 해석하며, 길이나 끝이 없는 구간, 불연속 표시가 없는 경계, 변형마다 다른 광고 구간을 찾습니다. 재생 중에는 광고 구간을 이벤트 기록에 남기고, 구간 시작이나 끝에서 생긴 멈춤을 따로 표시합니다.
- **세션 저장·비교:** 플레이어의 세션 저장으로 세션 수치를 이 컴퓨터에 남기고, 비교 페이지(팝업이나 플레이어의 비교)에서 최대 4개를 나란히 놓고 수치마다 가장 좋은 값과 나쁜 값, 첫 세션 대비 변화를 보여 줍니다. SegVue에서 내보낸 세션 JSON 파일도 열 수 있어 동료나 다른 네트워크에서 잰 결과와도 비교할 수 있습니다.
- **다른 사이트 재생 확인(CORS):** SegVue는 자체 사이트 권한으로 읽어 CORS를 건너뜁니다. 권한 없는 샌드박스 페이지로 매니페스트·재생목록·세그먼트를 읽어 보고, 다른 사이트의 웹 플레이어에서 막힐지 알려 줍니다.
- **매니페스트 검사:** HLS(변형, 대체 렌디션, I-frame 재생목록)와 DASH MPD를 검사합니다.
- **DevTools 패널:** 다른 사이트에서 재생 중인 스트림의 요청을 보고, 브라우저 대기열·캐시 응답을 구분해 측정합니다. CDN 이름과 엣지 캐시 적중률, 미스 응답 시간, 라이브 재생목록 캐시 시간, 요청별 DNS·연결·TLS·서버 대기·수신 단계, 사이트 플레이어의 video 요소 상태(버퍼, 끊김, 해상도, 누락 프레임)도 보여 줍니다.
- **내보내기·개인정보:** 내보낸 파일, 저장한 세션, 비교 페이지에서 연 세션 파일은 주소의 쿼리와 프래그먼트(토큰이 주로 있는 곳)를 뺍니다. 설정의 **내보낸 파일에 토큰 남기기**를 켜면 남깁니다(경로 안의 토큰은 남습니다). 재생목록에 직접 적힌 키는 항상 가립니다.
- **설정(정보·후원 페이지):** 자동 열기, **내보낸 파일에 토큰 남기기**, **최근 주소 기억하기**. 설정을 저장하지 못하면 저장된 값으로 되돌리고 한 줄로 알립니다.
- **제약:** 긴 세션도 가볍도록 기록에 상한이 있습니다(차트 최근 3,000점, 로그 500개, DevTools 요청 2,000개, DevTools 매니페스트 원문 50개 또는 1,600만 자). 세그먼트 차트는 다운로드가 끝날 때만 점이 생겨서, 버퍼가 가득 차면 몇 초씩 그대로일 수 있습니다. 좁은 DevTools 패널에서는 요청 표가 단계·여유율·처리량·다운로드 시간 열을 이 순서로 빼고, 더 좁으면 가로로 스크롤합니다.

## 日本語

- **プレーヤーページ:** 画質一覧(最大・平均ビットレート、画質ごとの再生割合)、ビットレート・バッファ・ライブ遅延・セグメントのグラフ、開始・応答、スループット・余裕、バッファ、安定性、画質、ライブに分けたサマリー、イベント記録、JSON・CSVエクスポート。
- **ストリーム診断:** 低遅延ライブ、途切れないVOD、一般から目標を選ぶと、サマリーがその目標に合わせて並び替わり、基準を外れた指標に枠線と警告アイコン、セクションに「注意 n」「問題 n」のバッジが付きます。今の問題を超えた基準値とともに文章で示し、クリックするとその指標に移動します。基準値は標準ではなく参考値で、プレーヤーページの診断はSegVue自身の再生(hls.js、dash.js)の結果のため、サイトのプレーヤーとは異なる場合があります。
- **セグメント検査:** マニフェスト検査の際、最大6画質の最初の2セグメント(ライブは最新付近の2つ)を取得し、MPEG-TS・fMP4の構造を読みます。キーフレームで始まらない、CODECSにないコーデック、EXTINFと異なる長さ、不連続タグのないタイムスタンプの飛び、画質ごとに異なる開始時刻を知らせます。AES-128で丸ごと暗号化されたHLSセグメントはキーを取得できれば復号して読み、サンプルだけ暗号化されたもの(SAMPLE-AES)はそのまま読みます。
  - DASHは映像表現最大4つと音声2つを`SegmentTemplate`(ライブは時計基準)、`SegmentList`のバイト範囲、`SegmentBase`の`sidx`インデックスから探して読み、`@codecs`とMPDのセグメント長と比べます。開始時刻は同じアダプテーションセット内でだけ比べます。CENC暗号化はサンプルだけが暗号化されるため、そのまま読みます。
- **リクエストヘッダー:** 再生ボタン横の鍵ボタンで、ヘッダー(`名前: 値`、1行に1つ)とサイトのCookie送信を設定します。そのストリームのプレイリスト・セグメント・マニフェスト検査・CORS確認のリクエストすべてに付き、タブのメモリにのみ保持され、保存・アドレス・エクスポートには残りません。`Referer`と`Cookie`はブラウザーが禁止しているため設定できません。
- **DRM:** 同じパネルでWidevine・PlayReady・ClearKeyのライセンスサーバーと、ライセンスサーバーにだけ送るヘッダーを設定します(リクエストヘッダーと同じくメモリにのみ保持)。サマリーにDRMの種類と最初のライセンス応答時間を表示し、イベントログにライセンス要求・失敗・再生を止めるキー状態(HDCP出力制限、期限切れ)を残します。マニフェスト検査は`EXT-X-KEY`/`EXT-X-SESSION-KEY`や`ContentProtection`からDRMの種類と方式を読み、Chromeが使えるDRMがなければ知らせ、initセグメントの方式・キーID・`pssh`をMPDと比べます。ChromeはWidevineとClearKeyを再生でき、PlayReadyにはWindowsのEdge、FairPlayにはSafariが必要です。
- **AES-128・署名付きアドレス:** キーファイルで暗号化したHLS(DRMなし)は、サマリーにキーの取得時間、キーの数、失敗したキー要求を表示します。マニフェスト検査はキーを最大4つ取得し、16バイトか、プレイリストがhttpsならキーもhttpsか、IVの形式が正しいかを確認してキーローテーションを数え、選んだセグメントを復号して検査します。401・403は拒否されたリクエストとして、アドレスに有効期限(Akamai、CloudFront、AWS、Google、Azure、Wowza、`exp`)があればトークン期限切れとして示し、マニフェスト検査がトークンの期限を表示します。鍵パネルでアドレスのクエリ(トークン)を同じオリジン(プロトコル・ホスト・ポートが同じアドレス)へのすべてのリクエストに付けられます。キーの中身はその検査の間だけメモリに置き、DevToolsパネルはキーの応答を読みません。
- **低遅延:** マニフェスト検査がLL-HLS(パート、`EXT-X-SERVER-CONTROL`、プリロードヒント、レンディションレポート)を読み、RFC 8216bisに沿って確認します。パートが`PART-TARGET`以内か、`CAN-BLOCK-RELOAD=YES`、パート目標の2倍以上(推奨3倍)の`PART-HOLD-BACK`、目標長3倍の`HOLD-BACK`、独立パートを見ます。DASHは`ServiceDescription`の目標遅延と`availabilityTimeOffset`を表示します。ライブのグループにhls.jsの低遅延モード、パート目標、取得したパート数を表示し、パートは作られる前に要求されるため取得速度・余裕率から外します。
- **ライブプレイリストの変化:** ライブHLSでは、プレーヤーとDevToolsパネルがプレイリストを取得するたびにメディアシーケンスを追います。更新されているのに目標長の1.5倍以上新しいセグメントがない場合(エンコーダー・パッケージャーの停止)、更新で見る前にリストから消えたセグメント、番号の再開を記録して数えます。DASHはまだ追いません。
- **CMCD:** 同じパネルでプレーヤーにCMCD(CTA-5004)をクエリまたはヘッダーで送らせ、CDNが受け付けるか確認できます。ヘッダー方式はCORS確認にも反映され、サーバーがCMCDヘッダーだけを拒否する場合をストリーム全体がブロックされる場合と区別して示します。DevToolsパネルはサイトのプレーヤーが送るCMCDを読み、キー・型・値・ヘッダーをCTA-5004に沿って検査し、バッファ枯渇(`bs`)のリクエストを数えます。
- **音声・字幕トラック:** 映像の下のメニューで音声と字幕を切り替え、切り替えにかかった時間と読み込み失敗を数えます。HLSでは映像に含まれるキャプション(CEA-608/708)も字幕メニューに並び、オフで一緒に消えます。マニフェスト検査はトラック一覧を表示し、言語タグ(BCP 47)、グループごとに1つのDEFAULTとAUTOSELECT、名前の重複、CHANNELS、字幕のURI、キャプションのINSTREAM-ID、代替グループ間の構成、CODECSの音声コーデック、最初のWebVTTセグメント(`WEBVTT`ヘッダー、`X-TIMESTAMP-MAP`)を確認します。DASHは`lang`、複数の音声セットの`Role` main、字幕がWebVTTかIMSCかを見ます。
- **広告マーカー:** マニフェスト検査が`EXT-X-DATERANGE`、`EXT-X-CUE-OUT`/`CUE-IN`、`EXT-OATCLS-SCTE35`、DASHのSCTE-35イベントストリームを読みます。DATERANGEをRFC 8216に沿って確認し(PROGRAM-DATE-TIMEが必要、日付の形式、IDごとに開始時刻は1つ)、SCTE-35の値を解析し、長さや終わりのない枠、不連続マークのない境界、バリアントごとに異なる広告枠を見つけます。再生中は広告枠をイベントログに記録し、枠の開始や終了で起きた停止を示します。
- **セッションの保存・比較:** プレーヤーのセッション保存で数値をこのコンピューターに残し、比較ページ(ポップアップまたはプレーヤーの比較)で最大4件を並べて、数値ごとの最良・最悪と1件目からの変化を示します。SegVueで書き出したセッションJSONファイルも開けるので、同僚や別のネットワークで測った結果とも比べられます。
- **他サイトでの再生確認(CORS):** SegVueは自身のサイト権限で読み込むためCORSを通りません。権限のないサンドボックスページでマニフェスト・プレイリスト・セグメントを読み、他サイトのWebプレーヤーでブロックされるかを知らせます。
- **マニフェスト検査:** HLS(バリアント、代替レンディション、Iフレームプレイリスト)とDASH MPDを検査します。
- **DevToolsパネル:** 他のサイトで再生中のストリームのリクエストを表示し、ブラウザのキューとキャッシュ応答を分けて計測します。CDN名とエッジキャッシュヒット率、ミスの応答時間、ライブプレイリストのキャッシュ時間、リクエストごとのDNS・接続・TLS・サーバー待ち・受信のフェーズ、サイトのプレーヤーのvideo要素の状態(バッファー、途切れ、解像度、ドロップフレーム)も表示します。
- **書き出し・プライバシー:** 書き出したファイル、保存したセッション、比較ページで開いたセッションファイルは、アドレスのクエリとフラグメント(トークンが主にある部分)を除きます。設定の**書き出したファイルにトークンを残す**をオンにすると残します(パス内のトークンは残ります)。プレイリストに直接書かれたキーは常に隠します。
- **設定(情報・支援ページ):** 自動で開く、**書き出したファイルにトークンを残す**、**最近のアドレスを記憶**。設定を保存できなかったときは保存済みの値に戻し、1行で知らせます。
- **制限:** 長いセッションでも軽く動くよう、記録に上限があります(グラフは直近3,000点、ログ500件、DevToolsのリクエスト2,000件、DevToolsのマニフェスト本文50件または1,600万文字)。セグメントのグラフはダウンロードが終わったときだけ点が増えるため、バッファが満杯だと数秒間変わらないことがあります。狭いDevToolsパネルでは、リクエスト表がフェーズ・余裕率・スループット・ダウンロード時間の列をこの順に省き、さらに狭いと横にスクロールします。
