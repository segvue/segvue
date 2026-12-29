import { GOAL_KEY, isNetRequestMessage, PAGE_REPORT, PageWatcher } from '@/src/lib/page-watch';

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
    send: (report) => {
      // After the extension is updated or reloaded, this script is cut off from it: stop watching.
      if (!browser.runtime?.id) return watcher.stop();
      browser.runtime.sendMessage({ type: PAGE_REPORT, report }).catch(() => undefined);
    },
  });
  g.__segvuePageWatch = watcher;
  watcher.start();
  void browser.storage.local.get(GOAL_KEY).then((items) => watcher.setGoal(items[GOAL_KEY]), () => undefined);
  // The page's stream requests, passed on by the background once the person let SegVue see the page's sites.
  browser.runtime.onMessage.addListener((message, sender) => {
    if (sender.id === browser.runtime.id && !sender.tab && isNetRequestMessage(message)) watcher.addRequest(message.request);
    return false;
  });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && GOAL_KEY in changes) watcher.setGoal(changes[GOAL_KEY]?.newValue);
  });
});
