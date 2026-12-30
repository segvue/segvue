import { isRecentMessage, playerUrl, RecentList } from '@/src/lib/recent';
import { AUTO_OPEN_KEY, setAutoOpen, syncAutoOpenRule } from '@/src/lib/auto-open';
import { PageReports } from '@/src/lib/page-reports';
import { NET_REQUEST, NET_WATCH_PREFIX } from '@/src/lib/page-report';
import { RequestTracker } from '@/src/lib/web-requests';
import { ManifestBodies, TabOrder } from '@/src/lib/manifest-bodies';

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

  // The watch on a site's page reports here; the newest report per tab goes to session storage and the badge.
  const reports = new PageReports({
    store: browser.storage.session,
    badge: async (tabId, text, color) => {
      await browser.action.setBadgeText({ tabId, text });
      if (text) await browser.action.setBadgeBackgroundColor({ tabId, color });
    },
  });
  browser.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== browser.runtime.id) return false;
    reports.receive(message, sender.tab?.id);
    return false;
  });
  // Stream requests of the tabs the person asked to watch, passed to that tab's watch. webRequest only
  // shows requests to sites SegVue was granted, from a page it was granted; the listeners are added
  // here at once so that a request wakes the worker.
  const watched = new Set<number>();
  const loaded = browser.storage.session.get(null).then(
    (items) => {
      for (const key of Object.keys(items)) if (key.startsWith(NET_WATCH_PREFIX)) watched.add(Number(key.slice(NET_WATCH_PREFIX.length)));
    },
    () => undefined,
  );
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'session') return;
    for (const [key, change] of Object.entries(changes)) {
      if (!key.startsWith(NET_WATCH_PREFIX)) continue;
      const tabId = Number(key.slice(NET_WATCH_PREFIX.length));
      if (change.newValue === undefined) watched.delete(tabId);
      else watched.add(tabId);
    }
  });
  // A playlist's text is fetched again (webRequest gives none), with the site's cookies where the browser sends them.
  const bodies = new ManifestBodies((url, signal) =>
    fetch(url, { credentials: 'include', cache: 'no-store', signal }).then((r) => (r.ok ? r.text() : null)),
  );
  const order = new TabOrder();
  const tracker = new RequestTracker((tabId, request) => {
    void loaded.then(() => {
      if (!watched.has(tabId)) return;
      order.run(tabId, bodies.withBody(request), (r) => {
        browser.tabs.sendMessage(tabId, { type: NET_REQUEST, request: r }, { frameId: 0 }).catch(() => undefined);
      });
    });
  });
  const filter = { urls: ['http://*/*', 'https://*/*'], types: ['xmlhttprequest', 'media', 'other'] as Browser.webRequest.ResourceType[] };
  browser.webRequest.onBeforeRequest.addListener((d) => void tracker.beforeRequest(d), filter);
  browser.webRequest.onSendHeaders.addListener((d) => tracker.sendHeaders(d), filter, ['requestHeaders']);
  browser.webRequest.onHeadersReceived.addListener((d) => void tracker.headersReceived(d), filter, ['responseHeaders']);
  browser.webRequest.onResponseStarted.addListener((d) => tracker.responseStarted(d), filter);
  browser.webRequest.onBeforeRedirect.addListener((d) => tracker.beforeRedirect(d), filter);
  browser.webRequest.onCompleted.addListener((d) => tracker.completed(d), filter);
  browser.webRequest.onErrorOccurred.addListener((d) => tracker.errorOccurred(d), filter);

  browser.tabs.onRemoved.addListener((tabId) => {
    tracker.dropTab(tabId);
    order.drop(tabId);
    void reports.drop(tabId);
  });
  // The tab loads another page: the old page's reading no longer applies. (Its address isn't
  // visible without the tabs permission; a site that changes address without loading is
  // followed by the watch itself, which sends a new reading.)
  browser.tabs.onUpdated.addListener((tabId, change) => {
    if (change.status !== 'loading') return;
    tracker.dropTab(tabId);
    order.drop(tabId);
    void reports.drop(tabId);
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
  browser.permissions.onAdded.addListener(() => void syncAutoOpenRule());
  browser.permissions.onRemoved.addListener(async () => {
    const enabled = await syncAutoOpenRule();
    if (!enabled) await setAutoOpen(false);
  });
});
