# Chrome Web Store review answers

Copy these into the **Privacy practices** tab of the developer dashboard.

## Single purpose

SegVue helps people play and troubleshoot HLS and DASH video streams: it plays a stream and shows how its playlists and segments load (timings, buffer, bitrate, stalls, errors), checks HLS playlists, and exports the measurements.

## Permission justifications

| Permission | Justification |
| --- | --- |
| `storage` | Saves the user's settings (auto-open on or off, display language) and the addresses of the last 10 streams they opened, locally. |
| `contextMenus` | Adds "Open in SegVue" to the right-click menu of `.m3u8` and `.mpd` links. |
| `declarativeNetRequest` | When the user turns on auto-open, one dynamic rule redirects top-level navigations to `.m3u8` / `.mpd` addresses to the extension's player page. No rule exists while auto-open is off. |
| Host permissions (optional, `http://*/*`, `https://*/*`) | Requested at runtime only. Per site when a stream server refuses cross-origin requests, so the player can load that stream. All sites only when the user turns on auto-open, because redirect rules apply only on hosts the extension can access; released when auto-open is turned off. Not used to read or modify page content. |
| `devtools_page` | Adds a DevTools panel that lists the HLS / DASH requests of the inspected page while DevTools is open. |

**Remote code:** No. All code is bundled in the package. hls.js runs its worker from the bundled `hls.worker.js`.

## Data usage

Select **none** of the data categories: SegVue does not collect or transmit user data.

Certify:
- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** https://github.com/segvue/segvue/blob/main/PRIVACY.md
