# Chrome Web Store listing (English)

**Name** (from the manifest): SegVue – HLS & DASH Player and Analyzer

**Summary** (manifest description, max 132 characters):
Play HLS and DASH streams and watch segment downloads, buffer, bitrate and stalls live.

**Category:** Developer Tools

**Description:**

SegVue plays HLS (.m3u8) and DASH (.mpd) streams in Chrome and shows what the player is doing, live.

• Player page: paste a stream address, or right-click a link and choose Open in SegVue.
• Renditions: resolution, bitrate, frame rate and codecs. Click one to lock it, or leave it on Auto.
• Live charts: playing bitrate against the bandwidth estimate, buffer ahead, and each segment's download time and headroom (segment length ÷ download time; below 1× means downloads are slower than playback).
• Summary: startup time, average throughput, time to first byte, P95 download time, stalls, quality switches and errors.
• Manifest check for HLS: loads every variant playlist once and checks it against the HLS specification, such as segments longer than the target duration, missing CODECS or RESOLUTION, and variants with different segment counts.
• DevTools panel: open DevTools on any page that plays a stream and pick the SegVue tab to see that player's manifest and segment requests, with headroom for HLS.
• Export a session as JSON, or segments and buffer samples as CSV.
• Optional auto-open: .m3u8 and .mpd links you open go straight to the player.
• English, Korean and Japanese.

Private by design: SegVue has no server, no analytics and no ads. Measurements stay in your browser unless you export them.

Free and open source (MIT): https://github.com/segvue/segvue

SegVue does not download or save videos and does not remove DRM.
