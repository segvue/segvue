import { GOAL_KEY, isNetRequestMessage, PAGE_REPORT, PageWatcher } from '@/src/lib/page-watch';
import { NET_ENDED, STOP_WATCH, WATCH_PING } from '@/src/lib/net-watch';

/**
 * Injected into the tab the popup was opened on (scripting.executeScript, in
 * the isolated world), where it stays until the page goes away. A second
 * injection only asks for a fresh report.
 */
export default defineUnlistedScript(() => {
  const g = globalThis as { __segvuePageWatch?: PageWatcher };
  if (g.__segvuePageWatch) {
    g.__segvuePageWatch.report(true);
    return;
  }
  const watcher: PageWatcher = new PageWatcher({
    doc: document,
    location: () => location.href,
    now: () => performance.now(),
    wallClock: () => Date.now(),
    // A site that changes address without loading: told at once (Chrome's Navigation API; popstate for going back).
    onNavigate: (callback) => {
      const nav = (globalThis as { navigation?: EventTarget }).navigation;
      nav?.addEventListener('currententrychange', callback);
      addEventListener('popstate', callback);
      return () => {
        nav?.removeEventListener('currententrychange', callback);
        removeEventListener('popstate', callback);
      };
    },
    send: (report) => {
      // After the extension is updated or reloaded, this script is cut off from it: stop watching.
      if (!browser.runtime?.id) return watcher.stop();
      browser.runtime.sendMessage({ type: PAGE_REPORT, report }).catch(() => undefined);
    },
  });
  g.__segvuePageWatch = watcher;
  watcher.start();
  void browser.storage.local.get(GOAL_KEY).then((items) => watcher.setGoal(items[GOAL_KEY]), () => undefined);
  const onGoal = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area === 'local' && GOAL_KEY in changes) watcher.setGoal(changes[GOAL_KEY]?.newValue);
  };
  // The page's stream requests, passed on by the background once the person let SegVue see the page's
  // sites; and the popup's stop, after which nothing is read or sent until the popup starts a new watch.
  const onMessage = (message: unknown, sender: Browser.runtime.MessageSender, sendResponse: (r: unknown) => void) => {
    if (sender.id !== browser.runtime.id || sender.tab) return false;
    const m = message as { type?: unknown; watch?: unknown } | null;
    if (isNetRequestMessage(message)) watcher.addRequest(message.request, message.watch);
    else if (m?.type === NET_ENDED && typeof m.watch === 'string') watcher.endNetwork(m.watch);
    // The background, started again, asks whether this watch still runs (a stopped one has no listener left).
    else if (m?.type === WATCH_PING) sendResponse(true);
    else if (m?.type === STOP_WATCH) {
      watcher.stop();
      browser.runtime.onMessage.removeListener(onMessage);
      browser.storage.onChanged.removeListener(onGoal);
      delete g.__segvuePageWatch;
      sendResponse(true);
    }
    return false;
  };
  browser.runtime.onMessage.addListener(onMessage);
  browser.storage.onChanged.addListener(onGoal);
});
