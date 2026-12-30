import { pageStreams, type PageScan, type PageStreams } from '@segvue/core';
import { NET_WATCH_MESSAGE, WATCH_STATUS, type NetWatchMessage } from './net-watch';
import { isPageStatus, type NetView, type PageStatus, type StopResult } from './tab-watch';

/**
 * Reads, inside the page, what pageStreams (core) needs: its video elements
 * and the addresses its Resource Timing lists. Runs in an isolated content
 * script through scripting.executeScript, so it must stay self-contained (no
 * imports, no closures) and touches nothing on the page.
 */
export function scanPage(): PageScan {
  const videos: HTMLVideoElement[] = [];
  // Open shadow roots too: a player's own element often sits in one. Closed ones can't be seen.
  const walk = (root: Document | ShadowRoot) => {
    for (const v of root.querySelectorAll('video')) videos.push(v);
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) walk(el.shadowRoot);
  };
  walk(document);
  const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
  return {
    url: location.href,
    videos: videos.map((v) => ({
      src: v.currentSrc || v.src || '',
      playing: !v.paused && !v.ended && v.readyState > 2,
      width: v.videoWidth,
      height: v.videoHeight,
    })),
    // The newest entries: a page's own buffer holds 250 unless it asks for more.
    resources: entries.slice(-2000).map((e) => ({ name: e.name, startTime: e.startTime })),
  };
}

export type TabScan = { state: 'found'; result: PageStreams } | { state: 'blocked' };

/** Pages no extension may read: the browser's own, and the store. */
export const readable = (url: string | undefined): boolean => !!url && /^https?:\/\//.test(url) && !/^https:\/\/chromewebstore\.google\.com\//.test(url);

/**
 * Scans the active tab's top frame. The popup opening grants activeTab for
 * that tab, so no host permission is asked; frames from other sites need their
 * own permission and are left out.
 */
export async function scanTab(tab: { id?: number; url?: string }): Promise<TabScan> {
  if (tab.id === undefined || !readable(tab.url)) return { state: 'blocked' };
  try {
    const results = await browser.scripting.executeScript({ target: { tabId: tab.id }, func: scanPage });
    const scans = results.map((r) => r.result).filter((r): r is PageScan => !!r && typeof r === 'object');
    return { state: 'found', result: pageStreams(scans) };
  } catch {
    return { state: 'blocked' };
  }
}

/**
 * Starts the watch on the active tab's own player (or asks a running one for
 * a fresh reading). Allowed by the same activeTab grant as the scan; the
 * watch stays until the page goes away.
 */
export async function watchTab(tab: { id?: number; url?: string }): Promise<boolean> {
  if (tab.id === undefined || !readable(tab.url)) return false;
  try {
    await browser.scripting.executeScript({ target: { tabId: tab.id }, files: ['/page-watch.js'] });
    return true;
  } catch {
    return false;
  }
}

/**
 * Stops the watch on the tab. The background ends its network watch and
 * badge, then tells the page's watch, which alone keeps the stop (until the
 * tab loads another page or the person starts it again): 'kept' only once
 * the page said it stopped.
 */
export async function stopWatch(tabId: number): Promise<StopResult> {
  try {
    const answer = await browser.runtime.sendMessage({ type: NET_WATCH_MESSAGE, op: 'stop', tabId } satisfies NetWatchMessage);
    return answer === 'kept' ? 'kept' : 'failed';
  } catch {
    // The background never got it: nothing was stopped.
    return 'failed';
  }
}

/** Starts the watch again on a tab the person stopped it on: the page's watch takes it, or a new one starts. */
export async function resumeWatch(tab: { id?: number; url?: string }): Promise<boolean> {
  if (tab.id === undefined) return false;
  const taken = await browser.runtime.sendMessage({ type: NET_WATCH_MESSAGE, op: 'resume', tabId: tab.id } satisfies NetWatchMessage).catch(() => false);
  return taken === true || watchTab(tab);
}

/** What the page's watch in the tab holds; null when no watch runs there (or it doesn't answer). */
export async function pageStatus(tabId: number): Promise<PageStatus | null> {
  const answer = browser.tabs.sendMessage(tabId, { type: WATCH_STATUS }, { frameId: 0 }).catch(() => null);
  const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000));
  const status = await Promise.race([answer, late]);
  return isPageStatus(status) ? status : null;
}

/** The background's copy of the tab's network watch; none when it can't be asked. */
export async function netView(tabId: number): Promise<NetView> {
  const answer = (await browser.runtime.sendMessage({ type: NET_WATCH_MESSAGE, op: 'status', tabId } satisfies NetWatchMessage).catch(() => null)) as NetView | null;
  return answer && typeof answer === 'object' && 'net' in answer ? answer : { net: 'off', watch: null };
}
