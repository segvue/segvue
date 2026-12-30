import { isRecentMessage, playerUrl, RecentList } from '@/src/lib/recent';
import { AUTO_OPEN_KEY, setAutoOpen, syncAutoOpenRule } from '@/src/lib/auto-open';
import { readTextCapped } from '@/src/lib/manifest-bodies';
import { PAGE_PORT, REFETCH_KEY } from '@/src/lib/net-watch';
import { WatchService, type HubPort } from '@/src/lib/watch-service';

const MENU_ID = 'segvue-open-link';
const LINK_PATTERNS = ['*://*/*.m3u8*', '*://*/*.m3u*', '*://*/*.mpd*', '*://*/*.MPD*', '*://*/*.M3U8*'];

/**
 * Background service worker. It only keeps settings in effect (context menu,
 * auto-open rule, recent list) and passes on what the watch on a site's page
 * reports; it does no measurement, because it can stop at any time.
 */
export default defineBackground(() => {
  // Pages send recent-list changes here, so they are written one at a time.
  const recent = new RecentList(browser.storage.local);
  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== browser.runtime.id || !isRecentMessage(message)) return false;
    void recent.apply(message.op, message.url).then(
      () => sendResponse(true),
      () => sendResponse(false),
    );
    // Keeps the channel open until sendResponse runs.
    return true;
  });

  // The page watch: one port per watched page, from its watch in the tab's top frame. The background keeps
  // nothing else (watch-service.ts): a network watch lives on its port, the stream requests of that watch are
  // passed on over it, with the playlists fetched again (webRequest gives no body; with the site's cookies
  // where the browser sends them), and the toolbar mark follows what arrives on it.
  // While a network watch runs, an extension call every 20 s starts Chrome's 30 s idle count again (Chrome 110+),
  // so the worker, and the watch's port with it, stays. The page can't do this: Chrome runs a background tab's
  // timers once a minute after a few minutes.
  let keepAlive: ReturnType<typeof setInterval> | undefined;
  const service = new WatchService({
    setting: () => browser.storage.local.get(REFETCH_KEY).then((items) => items[REFETCH_KEY]),
    contains: (origins) => browser.permissions.contains({ origins }),
    badge: async (tabId, text, color) => {
      await browser.action.setBadgeText({ tabId, text });
      if (text) await browser.action.setBadgeBackgroundColor({ tabId, color });
    },
    fetchText: (url, signal) => fetch(url, { credentials: 'include', cache: 'no-store', signal }).then((r) => readTextCapped(r)),
    awake: (on) => {
      clearInterval(keepAlive);
      keepAlive = on ? setInterval(() => void browser.runtime.getPlatformInfo().catch(() => undefined), 20_000) : undefined;
    },
  });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && REFETCH_KEY in changes) service.setting(changes[REFETCH_KEY]?.newValue);
  });
  browser.runtime.onConnect.addListener((port) => {
    const sender = port.sender as (Browser.runtime.MessageSender & { documentLifecycle?: string }) | undefined;
    const tabId = sender?.tab?.id;
    // Only SegVue's own page watch, in a tab's top frame, in the document that is the tab's page now.
    if (port.name !== PAGE_PORT || sender?.id !== browser.runtime.id || tabId === undefined || (sender.frameId ?? 0) !== 0 || (sender.documentLifecycle !== undefined && sender.documentLifecycle !== 'active')) {
      if (port.name === PAGE_PORT) port.disconnect();
      return;
    }
    service.connect(port as unknown as HubPort, tabId);
  });
  // webRequest only shows requests to sites SegVue was granted, from a page it was granted; the listeners
  // are added here at once so that a request wakes the worker.
  const tracker = service.tracker;
  const filter = { urls: ['http://*/*', 'https://*/*'], types: ['xmlhttprequest', 'media', 'other'] as Browser.webRequest.ResourceType[] };
  browser.webRequest.onBeforeRequest.addListener((d) => void tracker.beforeRequest(d), filter);
  browser.webRequest.onSendHeaders.addListener((d) => tracker.sendHeaders(d), filter, ['requestHeaders']);
  browser.webRequest.onHeadersReceived.addListener((d) => void tracker.headersReceived(d), filter, ['responseHeaders']);
  browser.webRequest.onResponseStarted.addListener((d) => tracker.responseStarted(d), filter);
  browser.webRequest.onBeforeRedirect.addListener((d) => tracker.beforeRedirect(d), filter);
  browser.webRequest.onCompleted.addListener((d) => tracker.completed(d), filter);
  browser.webRequest.onErrorOccurred.addListener((d) => tracker.errorOccurred(d), filter);

  // A tab that closes or loads another page drops its page watch's port, which ends all of it here.

  browser.runtime.onInstalled.addListener(() => {
    browser.contextMenus.removeAll().then(() => {
      browser.contextMenus.create({
        id: MENU_ID,
        title: browser.i18n.getMessage('contextMenuOpen'),
        contexts: ['link'],
        targetUrlPatterns: LINK_PATTERNS,
      });
    });
    void syncAutoOpenRule();
  });

  browser.runtime.onStartup.addListener(() => void syncAutoOpenRule());

  browser.contextMenus.onClicked.addListener((info) => {
    if (info.menuItemId !== MENU_ID || !info.linkUrl) return;
    void browser.tabs.create({ url: playerUrl(info.linkUrl) });
  });

  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && AUTO_OPEN_KEY in changes) void syncAutoOpenRule();
  });

  // The popup may close while Chrome shows the permission prompt, so react to
  // the grant here rather than in the popup.
  browser.permissions.onAdded.addListener(() => {
    void syncAutoOpenRule();
    service.granted();
  });
  browser.permissions.onRemoved.addListener(async () => {
    void service.revoked();
    const enabled = await syncAutoOpenRule();
    if (!enabled) await setAutoOpen(false);
  });
});
