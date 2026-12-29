import { isRecentMessage, playerUrl, RecentList } from '@/src/lib/recent';
import { AUTO_OPEN_KEY, setAutoOpen, syncAutoOpenRule } from '@/src/lib/auto-open';
import { PageReports } from '@/src/lib/page-reports';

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
  browser.tabs.onRemoved.addListener((tabId) => void reports.drop(tabId));
  // The tab loads another page: the old page's reading no longer applies. (Its address isn't
  // visible without the tabs permission; a site that changes address without loading is
  // followed by the watch itself, which sends a new reading.)
  browser.tabs.onUpdated.addListener((tabId, change) => {
    if (change.status === 'loading') void reports.drop(tabId);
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
