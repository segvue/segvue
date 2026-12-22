/**
 * Auto-open: redirect top-level navigations to .m3u8 / .mpd URLs into the
 * SegVue player page with a declarativeNetRequest dynamic rule.
 *
 * Redirect rules only fire on hosts the extension has permission for, so the
 * rule is installed only while the setting is on AND the user has granted
 * access to all http(s) sites (an optional permission asked for when the
 * setting is turned on).
 */
import type { Browser } from 'wxt/browser';

export const AUTO_OPEN_KEY = 'autoOpen';
export const AUTO_OPEN_RULE_ID = 1;
export const ALL_SITES = ['http://*/*', 'https://*/*'];

/**
 * RE2 pattern (declarativeNetRequest) for http(s) URLs whose path ends in
 * .m3u8, .m3u or .mpd, with an optional query string. The whole URL is
 * captured as \0 for the redirect.
 */
export const STREAM_URL_REGEX = '^https?://[^?#]*\\.(?:[mM]3[uU]8?|[mM][pP][dD])(?:\\?[^#]*)?$';

export function buildAutoOpenRule(playerPageUrl: string): Browser.declarativeNetRequest.Rule {
  return {
    id: AUTO_OPEN_RULE_ID,
    priority: 1,
    condition: {
      regexFilter: STREAM_URL_REGEX,
      resourceTypes: ['main_frame' as Browser.declarativeNetRequest.ResourceType],
    },
    action: {
      type: 'redirect' as Browser.declarativeNetRequest.RuleActionType,
      // The stream URL goes in the hash, so it needs no escaping.
      redirect: { regexSubstitution: `${playerPageUrl}#\\0` },
    },
  };
}

export async function getAutoOpen(): Promise<boolean> {
  const data = await browser.storage.local.get(AUTO_OPEN_KEY);
  return data[AUTO_OPEN_KEY] === true;
}

export async function setAutoOpen(on: boolean): Promise<void> {
  await browser.storage.local.set({ [AUTO_OPEN_KEY]: on });
}

export async function hasAllSitesAccess(): Promise<boolean> {
  return browser.permissions.contains({ origins: ALL_SITES });
}

/** Installs or removes the redirect rule to match the setting and permission. */
export async function syncAutoOpenRule(): Promise<boolean> {
  const enabled = (await getAutoOpen()) && (await hasAllSitesAccess());
  await browser.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [AUTO_OPEN_RULE_ID],
    addRules: enabled ? [buildAutoOpenRule(browser.runtime.getURL('/player.html'))] : [],
  });
  return enabled;
}
