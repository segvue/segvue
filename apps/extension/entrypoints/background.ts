import { playerUrl } from '@/src/lib/recent';
import { AUTO_OPEN_KEY, setAutoOpen, syncAutoOpenRule } from '@/src/lib/auto-open';
import { servePanelLinks } from '@/src/lib/panel-link';

const MENU_ID = 'segvue-open-link';
const LINK_PATTERNS = ['*://*/*.m3u8*', '*://*/*.m3u*', '*://*/*.mpd*', '*://*/*.MPD*', '*://*/*.M3U8*'];

/**
 * Background service worker. It only keeps settings in effect (context menu,
 * auto-open rule) and tells the player page when the DevTools panel is open on
 * its tab; it does no measurement, because it can stop at any time.
 */
export default defineBackground(() => {
  servePanelLinks();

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
