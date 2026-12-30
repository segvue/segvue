import { isRecentMessage, playerUrl, RecentList } from '@/src/lib/recent';
import { AUTO_OPEN_KEY, setAutoOpen, syncAutoOpenRule } from '@/src/lib/auto-open';
import { isPageReportMessage } from '@/src/lib/page-report';
import { readTextCapped } from '@/src/lib/manifest-bodies';
import { isNetWatchMessage, REFETCH_KEY } from '@/src/lib/net-watch';
import { WatchService } from '@/src/lib/watch-service';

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

  // The page watch: the background's copy of what each tab's page watches (the page's own watch is the
  // authority, and is asked again as the worker starts, beside each tab's valid network watch id kept in
  // session storage), the stream requests of the tabs the person asked
  // to watch, the playlists fetched again (webRequest gives no body; with the site's cookies where the
  // browser sends them) and the toolbar marks. One owner (watch-service.ts), one event at a time.
  const service = new WatchService({
    session: browser.storage.session,
    tabs: () => browser.tabs.query({}).then((tabs) => tabs.map((t) => t.id).filter((id): id is number => id !== undefined)),
    setting: () => browser.storage.local.get(REFETCH_KEY).then((items) => items[REFETCH_KEY]),
    contains: (origins) => browser.permissions.contains({ origins }),
    sendToTab: (tabId, message, doc) => browser.tabs.sendMessage(tabId, message, doc ? { documentId: doc } : { frameId: 0 }),
    badge: async (tabId, text, color) => {
      await browser.action.setBadgeText({ tabId, text });
      if (text) await browser.action.setBadgeBackgroundColor({ tabId, color });
    },
    fetchText: (url, signal) => fetch(url, { credentials: 'include', cache: 'no-store', signal }).then((r) => readTextCapped(r)),
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
  });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && REFETCH_KEY in changes) service.setting(changes[REFETCH_KEY]?.newValue);
  });
  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== browser.runtime.id) return false;
    if (isNetWatchMessage(message)) {
      // Only SegVue's own pages (the popup) say what the person did; a page's watch never does.
      if (!sender.url?.startsWith(browser.runtime.getURL('/'))) return false;
      // Answered once the state holds it; a stop with whether the page said it stopped.
      void service.message(message).then(
        (answer) => sendResponse(answer),
        () => sendResponse(false),
      );
      return true;
    }
    // A reading from the page's watch: from a tab's top frame, in a document that is the tab's page now.
    const s = sender as { documentId?: string; documentLifecycle?: string };
    const tabId = sender.tab?.id;
    if (isPageReportMessage(message) && tabId !== undefined && (sender.frameId ?? 0) === 0 && (s.documentLifecycle === undefined || s.documentLifecycle === 'active')) {
      void service.report(tabId, message.report, s.documentId);
    }
    return false;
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

  browser.tabs.onRemoved.addListener((tabId) => void service.closed(tabId));
  // The tab loads another page: what the background held of the old page (its reading, its network watch,
  // a stop the person asked for on it) goes, as the old page's watch does. (Its address isn't visible without the tabs permission; a site that changes
  // address without loading is followed by the watch itself, which sends a new reading.)
  browser.tabs.onUpdated.addListener((tabId, change) => {
    if (change.status === 'loading') void service.loading(tabId);
  });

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
    void service.granted();
  });
  browser.permissions.onRemoved.addListener(async () => {
    void service.revoked();
    const enabled = await syncAutoOpenRule();
    if (!enabled) await setAutoOpen(false);
  });
});
