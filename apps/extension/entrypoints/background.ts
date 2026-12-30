import { isRecentMessage, playerUrl, RecentList } from '@/src/lib/recent';
import { AUTO_OPEN_KEY, setAutoOpen, syncAutoOpenRule } from '@/src/lib/auto-open';
import { PageReports } from '@/src/lib/page-reports';
import { NET_REQUEST, NET_WATCH_PREFIX, PAGE_REPORT_PREFIX } from '@/src/lib/page-report';
import { RequestTracker } from '@/src/lib/web-requests';
import { ManifestBodies, readTextCapped, TabOrder } from '@/src/lib/manifest-bodies';
import { isNetWatchMessage, NetWatches, parseRefetch, REFETCH_KEY, WATCH_OFF_PREFIX } from '@/src/lib/net-watch';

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

  // What the background knows of each tab, mirrored from session storage (the worker can stop at any time):
  // tabs whose stream requests are watched, tabs whose watch the person stopped, and the document each watch runs in.
  const watched = new Set<number>();
  const stopped = new Set<number>();
  const documents = new Map<number, string>();
  const mirror = (key: string, value: unknown) => {
    const tabOf = (prefix: string) => Number(key.slice(prefix.length));
    if (key.startsWith(NET_WATCH_PREFIX)) {
      if (value === undefined) watched.delete(tabOf(NET_WATCH_PREFIX));
      else watched.add(tabOf(NET_WATCH_PREFIX));
    } else if (key.startsWith(WATCH_OFF_PREFIX)) {
      if (value === undefined) stopped.delete(tabOf(WATCH_OFF_PREFIX));
      else stopped.add(tabOf(WATCH_OFF_PREFIX));
    } else if (key.startsWith(PAGE_REPORT_PREFIX)) {
      const doc = (value as { documentId?: unknown } | undefined)?.documentId;
      if (typeof doc === 'string') documents.set(tabOf(PAGE_REPORT_PREFIX), doc);
      else documents.delete(tabOf(PAGE_REPORT_PREFIX));
    }
  };
  // The person's setting: whether a watched page's playlists may be fetched again.
  let refetch = true;
  const watches = new NetWatches({
    store: browser.storage.session,
    contains: (origins) => browser.permissions.contains({ origins }),
    now: () => Date.now(),
  });
  const loaded = Promise.all([
    browser.storage.session.get(null).then((items) => {
      for (const [key, value] of Object.entries(items)) mirror(key, value);
    }),
    browser.storage.local.get(REFETCH_KEY).then((items) => (refetch = parseRefetch(items[REFETCH_KEY]))),
    // A grant may have been taken back while the worker was stopped.
    watches.recheck(),
  ]).catch(() => undefined);
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && REFETCH_KEY in changes) refetch = parseRefetch(changes[REFETCH_KEY]?.newValue);
    if (area !== 'session') return;
    for (const [key, change] of Object.entries(changes)) mirror(key, change.newValue);
  });

  // The watch on a site's page reports here; the newest report per tab goes to session storage and the badge.
  const reports = new PageReports({
    store: browser.storage.session,
    badge: async (tabId, text, color) => {
      await browser.action.setBadgeText({ tabId, text });
      if (text) await browser.action.setBadgeBackgroundColor({ tabId, color });
    },
    stopped: (tabId) => stopped.has(tabId),
  });
  browser.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== browser.runtime.id) return false;
    if (isNetWatchMessage(message)) {
      // Only SegVue's own pages (the popup) say what the person did; a page's watch never does.
      if (!sender.url?.startsWith(browser.runtime.getURL('/'))) return false;
      if (message.op === 'stop') {
        stopped.add(message.tabId);
        forget(message.tabId);
      }
      if (message.op === 'resume') stopped.delete(message.tabId);
      void loaded.then(() => watches.handle(message)).catch(() => undefined);
      return false;
    }
    const documentId = (sender as { documentId?: string }).documentId;
    const tabId = sender.tab?.id;
    if (reports.receive(message, tabId, sender.frameId, documentId) && tabId !== undefined && documentId && !stopped.has(tabId)) documents.set(tabId, documentId);
    return false;
  });
  // Stream requests of the tabs the person asked to watch, passed to that tab's watch. webRequest only
  // shows requests to sites SegVue was granted, from a page it was granted; the listeners are added
  // here at once so that a request wakes the worker.
  // A playlist's text is fetched again (webRequest gives none), with the site's cookies where the browser sends them.
  const bodies = new ManifestBodies((url, signal) => fetch(url, { credentials: 'include', cache: 'no-store', signal }).then((r) => readTextCapped(r)));
  const order = new TabOrder();
  const tracker = new RequestTracker((tabId, request) => {
    void loaded.then(() => {
      if (!watched.has(tabId) || stopped.has(tabId)) return;
      order.run(tabId, refetch ? bodies.withBody(request, tabId) : Promise.resolve(request), (r) => {
        // To the document the watch runs in, so a request still on its way never reaches the next page's watch.
        const documentId = documents.get(tabId);
        const target = documentId ? { documentId } : { frameId: 0 };
        browser.tabs.sendMessage(tabId, { type: NET_REQUEST, request: r }, target).catch(() => undefined);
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

  /** Drops what is on its way for a tab: its requests, its playlist copies, its reading and badge. */
  function forget(tabId: number): void {
    tracker.dropTab(tabId);
    order.drop(tabId);
    bodies.dropTab(tabId);
    documents.delete(tabId);
    void reports.drop(tabId);
  }
  browser.tabs.onRemoved.addListener((tabId) => {
    forget(tabId);
    void watches.drop(tabId);
  });
  // The tab loads another page: the old page's reading no longer applies, nor does a stop the person
  // asked for on it. (Its address isn't visible without the tabs permission; a site that changes address
  // without loading is followed by the watch itself, which sends a new reading.)
  browser.tabs.onUpdated.addListener((tabId, change) => {
    if (change.status !== 'loading') return;
    forget(tabId);
    void watches.drop(tabId);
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
    void loaded.then(() => watches.granted());
  });
  browser.permissions.onRemoved.addListener(async () => {
    void loaded.then(() => watches.recheck());
    const enabled = await syncAutoOpenRule();
    if (!enabled) await setAutoOpen(false);
  });
});
