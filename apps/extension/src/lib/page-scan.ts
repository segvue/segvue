import { pageStreams, type PageScan, type PageStreams } from '@segvue/core';
import type { ShareReport } from '@segvue/core';
import { isPageStatus, NET_ANSWER, NET_ASK, PAGE_REPORT, RESUME_WATCH, STOP_WATCH, WATCH_STATUS, type PageStatus } from './net-watch';
import type { StopResult } from './tab-watch';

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

/** A message to the page's watch in the tab's top frame, and its answer; undefined when none comes in time. */
function tellPage(tabId: number, message: object): Promise<unknown> {
  const answer = browser.tabs.sendMessage(tabId, message, { frameId: 0 }).catch(() => undefined);
  const late = new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 2000));
  return Promise.race([answer, late]);
}

/**
 * Stops the watch on the tab. The page's watch stops itself and drops its
 * port, which ends everything the background did for it; it keeps the stop
 * until the tab loads another page or the person starts it again. 'kept'
 * only once the page said it stopped.
 */
export async function stopWatch(tabId: number): Promise<StopResult> {
  return (await tellPage(tabId, { type: STOP_WATCH })) === true ? 'kept' : 'failed';
}

/** Starts the watch again on a tab the person stopped it on: the page's watch takes it, or a new one starts. */
export async function resumeWatch(tab: { id?: number; url?: string }): Promise<boolean> {
  if (tab.id === undefined) return false;
  return (await tellPage(tab.id, { type: RESUME_WATCH })) === true || watchTab(tab);
}

/** What the page's watch in the tab holds; null when no watch runs there (or it doesn't answer). */
export async function pageStatus(tabId: number): Promise<PageStatus | null> {
  const status = await tellPage(tabId, { type: WATCH_STATUS });
  return isPageStatus(status) ? status : null;
}

/**
 * Opens the page session view of the tab's watch in a window of its own, so the page stays the visible tab of its
 * window and its watch keeps reading at full speed.
 */
export async function openPageSession(tabId: number): Promise<void> {
  await browser.windows.create({ url: browser.runtime.getURL(`/page-session.html?tab=${tabId}`), type: 'popup', width: 1000, height: 800 });
}

/** A report to share of what the page's watch read; null when no watch runs there (or it doesn't answer). */
export async function pageShareReport(tabId: number): Promise<ShareReport | null> {
  const r = (await tellPage(tabId, { type: PAGE_REPORT })) as Partial<ShareReport> | null | undefined;
  return r && r.version === 1 && Array.isArray(r.readings) ? (r as ShareReport) : null;
}

/** Tells the page's watch the person asked to watch the network too, and then Chrome's answer to the prompt. */
export function netAsk(tabId: number, patterns: string[]): Promise<unknown> {
  return tellPage(tabId, { type: NET_ASK, patterns });
}

export function netAnswer(tabId: number, granted: boolean): Promise<unknown> {
  return tellPage(tabId, { type: NET_ANSWER, granted });
}
