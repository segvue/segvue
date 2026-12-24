# Changelog

## Unreleased

- **AES-128 keys:** key download time, key count and failed key requests in the summary, log and diagnosis; the manifest check downloads the keys, checks size, https, IV and rotation, and decrypts sampled segments to read them; a CORS check for key files.
- **Signed addresses:** 401 and 403 reported as refused requests, or as an expired token when the address carries an expiry; the manifest check shows when the token expires; an option adds the address's query to every request to the same host.
- **DevTools panel:** counts key requests, failed keys and 401/403 refusals.
- **Live playlist changes (HLS):** the player and the DevTools panel log and count a live playlist that reloads with no new segment for more than 1.5 target durations, segments that left it before a reload saw them, and numbering restarts; shown in the summary and the diagnosis.

## 1.0.0 (2026-12-23)

First release on the Chrome Web Store.

- **Player:** HLS and DASH playback with hls.js 1.7 and dash.js 5, rendition list with locking, live charts (bitrate, bandwidth estimate, buffer, latency, segment download time and headroom), audio and subtitle menus.
- **Stream diagnosis:** goals for low-latency live, smooth VOD and general; up to five key figures shown large, the rest in a compact list; plain-sentence notes with the limit crossed; event log.
- **Manifest checks:** HLS (RFC 8216) and DASH MPDs, alternate renditions, I-frame playlists, Low-Latency HLS (RFC 8216bis) and LL-DASH, DRM signalling, audio and subtitle tracks, WebVTT, ad markers and SCTE-35, and a cross-origin (CORS) check.
- **Segment checks:** the first segments of each variant or representation, MPEG-TS or fragmented MP4, read for keyframes, codecs, lengths and timestamp jumps.
- **Protected streams:** request headers and site cookies, and a license server for Widevine, PlayReady or ClearKey, kept in the tab's memory only.
- **CMCD:** send CMCD as a query or headers; read and validate a site's CMCD in DevTools.
- **DevTools panel:** a page's manifest and segment requests, CDN and edge cache hit ratio, connection phases per request, and the site's own video element.
- **Sessions:** save up to 50 sessions and compare up to four side by side; export JSON and CSV.
- **Support:** a PayPal tip link on the About page, and once after an export (dismissible).
- English, Korean and Japanese.
