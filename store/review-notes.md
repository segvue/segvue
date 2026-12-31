# Chrome Web Store review answers

Copy these into the **Privacy practices** tab of the developer dashboard.

## Single purpose

SegVue helps people play and troubleshoot HLS and DASH video streams: it plays a stream and shows how its playlists and segments load (timings, buffer, bitrate, stalls, errors), checks HLS playlists and DASH manifests, and shows how a stream on a page the user is on plays and is delivered: from the popup, and in a DevTools panel.

## Permission justifications

| Permission | Justification |
| --- | --- |
| `storage` | Saves, locally, the user's settings (auto-open, display language, diagnosis goal), the addresses of the last 10 streams they opened, and up to 50 sessions they choose to save for comparison (stream address and measurements; never request headers or license servers). |
| `contextMenus` | Adds "Open in SegVue" to the right-click menu of `.m3u8` and `.mpd` links. |
| `activeTab` | When the user opens the popup, it reads the tab they are on, to list the HLS and DASH streams that page plays and to watch how its video plays (see `scripting`). Nothing is read until the popup is opened, and only that tab. |
| `scripting` | With `activeTab`, runs code from the package in that tab's page (isolated world): one fixed function lists the page's video elements and the addresses in its Resource Timing; one packaged script (`page-watch.js`) follows the page's main video element (its playback events, buffered range, frame counts and size) until the page closes, loads another page or the user presses "Stop watching this page", and keeps the reading (page address without query, verdict headlines, rounded figures; no request address) for the popup and sends it to the extension's own service worker, which only sets that tab's badge. When the user presses "Open in a window" in the popup, it also sends its full reading (including the stream requests of a network watch the user started) over a port to that extension page, only while the window is open; when the user presses "Copy report", it gives the popup a report with no address query or fragment, which the popup copies to the clipboard. It changes nothing on the page and sends nothing outside the browser. |
| `webRequest` | Watches, without blocking or changing anything, the requests of a tab the user asked to watch from the popup ("Watch the network too"; never started without that press, even on sites granted before), and only to sites the user granted there through Chrome's own prompt (the page's site and the sites its playlists and segments came from; the host permissions stay optional, as before). Only HLS and DASH stream requests (playlists, segments, keys) are kept: their address, status, timing and caching headers go to the watch in that tab, which judges them the way the DevTools panel does. No request or response body is read from webRequest. To read a playlist (HLS .m3u8 or DASH .mpd) the watched page loaded, the extension fetches that same address once more under the site permission the user granted (at most 4 at once, each address at most once a second per tab, cut off past 16 M characters), and reads it only for segment lengths and renditions; the user can turn this off in Settings. Nothing of it is written to storage; it runs only while the page's connection to the extension's service worker is open, and nothing is sent anywhere but that refetch to the same site. |
| `declarativeNetRequest` | When the user turns on auto-open, one dynamic rule redirects top-level navigations to `.m3u8` / `.mpd` addresses to the extension's player page. No rule exists while auto-open is off. |
| Host permissions (optional, `http://*/*`, `https://*/*`) | Requested at runtime only. Per site when a stream server refuses cross-origin requests, so the player can load that stream. All sites only when the user turns on auto-open, because redirect rules apply only on hosts the extension can access; released when auto-open is turned off. When the user presses "Watch the network too" in the popup, the page's site and the sites its streams came from, so `webRequest` reports those stream requests and the playlists can be fetched again. Not used to modify page content. |
| `devtools_page` | Adds a DevTools panel that, while DevTools is open, lists the HLS / DASH requests of the inspected page (keeping only cache and CDN response headers, never cookies) and reads the state of that page's video element once a second (buffer, stalls, picture size, dropped frames). Nothing leaves the browser. |

**Remote code:** No. All code is bundled in the package. hls.js runs its worker from the bundled `hls.worker.js`. The DevTools panel's read of the page's video element is a fixed expression in the package, run with `devtools.inspectedWindow.eval`.

## Data usage

Select **none** of the data categories: SegVue does not collect or transmit user data.

Certify:
- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** https://github.com/segvue/segvue/blob/main/PRIVACY.md
