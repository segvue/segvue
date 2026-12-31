# Chrome Web Store listing (English)

**Name** (from the manifest): SegVue – HLS & DASH Player and Analyzer

**Summary** (manifest description, max 132 characters):
Play and diagnose HLS and DASH streams: segments, buffer, bitrate, stalls, DRM, CMCD, and CDN cache in DevTools.

**Category:** Developer Tools

**Description:**

SegVue plays HLS (.m3u8) and DASH (.mpd) streams in Chrome and shows what the player is doing and why, live.

PLAYER
• Paste a stream address, or right-click a link and choose Open in SegVue.
• Renditions with resolution, bitrate, frame rate and codecs. Click one to lock it, or leave it on Auto.
• Live charts: playing bitrate against the bandwidth estimate, buffer ahead, live latency, and each segment's download time and headroom.
• Timeline: every segment request on the media timeline, by quality, with failures, gaps, stalls and quality changes; jump from problem to problem.
• Steps to the first frame: manifest, playlists, key, license and first segments as bars in the order they started.
• Audio and subtitle menus, including captions inside the video (CEA-608), with each switch timed.
• Request headers and cookies for protected streams, and a license server for Widevine or ClearKey DRM. Kept in the tab's memory only.

STREAM DIAGNOSIS
• A verdict first: what is wrong, what it means for viewers, where it most likely comes from (encoder or packager, origin, CDN, network, player, DRM, the address or a token) and what to try. Copy report puts it in a ticket, with where and over how much it was observed, and no tokens.
• Pick a goal (low-latency live, smooth VOD, or general). The key figures for it come first, and the guide says in plain sentences what is outside its limits right now.
• Startup, time to first byte, throughput, headroom, stalls, dropped frames, quality switches, latency and errors.
• Live HLS playlists and DASH MPDs that stop, skip segments or restart, and signed addresses refused with 401 or 403 or past their expiry.
• Event log of switches, stalls, seeks, slow segments, ad breaks, license requests and errors.

MANIFEST AND SEGMENT CHECKS
• HLS against RFC 8216 and DASH MPDs: codecs, bandwidth, target durations, segment counts, alternate renditions and I-frame playlists.
• Reads the first segments (MPEG-TS or fragmented MP4) for keyframes, codecs, lengths and timestamp jumps.
• Low-Latency HLS (parts, blocking reload, hold-back) and LL-DASH target latency.
• AES-128 keys: download time, size, https, IV and key rotation.
• DRM signalling, audio and subtitle tracks, WebVTT, and ad markers (DATERANGE, CUE-OUT, SCTE-35).
• Tells you when another website's player would be blocked by CORS.

THE PAGE YOU'RE ON
• Open the popup on any page: it lists the HLS and DASH streams the page plays or loaded, and opens one in the player in a click.
• It watches how the page's own player plays (stalls, dropped frames, picture size) and marks the toolbar button when something is wrong.
• Watch the network too: after you allow the page's sites, it reads the stream requests from then on: failures, time to first byte, CDN cache hits and the quality received.
• Open in a window: the same reading beside the page, with the verdict, figures, charts, event log and the stream requests, as on the player page.
• What it reads stays in that page's memory; it stops when you leave the page or press Stop.

DEVTOOLS PANEL
• Open DevTools on any page that plays a stream and pick the SegVue tab.
• The same kind of verdict from the page's requests, for example slow first bytes that come from CDN cache misses.
• The page's manifest and segment requests with time to first byte, throughput and headroom; filter to failed, slow or missed requests.
• CDN name, edge cache hit ratio, cache misses next to hits, and live playlists cached too long.
• Each request split into DNS, connect, TLS, server wait and receive.
• The site's own video element: buffer, stalls, picture size and dropped frames.
• Reads and validates the CMCD the site's player sends.

ALSO
• Save sessions and compare up to four side by side.
• Export a session as JSON, or segments and samples as CSV. Exported and saved files leave out address tokens unless you keep them.
• Optional auto-open: .m3u8 and .mpd links go straight to the player.
• Light, dark or the system's theme; the DevTools panel follows DevTools.
• English, Korean and Japanese.

Private by design: SegVue has no server, no analytics and no ads. Measurements stay in your browser unless you export them.

Free and open source (MIT): https://github.com/segvue/segvue

SegVue does not download or save videos and does not remove DRM.
