import { GOAL_KEY, PAGE_REPORT, PageWatcher } from '@/src/lib/page-watch';
import { PageControl, type Watching } from '@/src/lib/page-control';

/**
 * Injected into the tab the popup was opened on (scripting.executeScript, in
 * the isolated world), where it stays until the page goes away. Its
 * PageControl is the authority on what SegVue watches in this document
 * (page-control.ts): the background and the popup act on its answers, and
 * the background, started again, asks it what it holds. A second injection
 * only asks for a fresh report (and does nothing on a stopped page).
 */
export default defineUnlistedScript(() => {
  const g = globalThis as { __segvuePageWatch?: { again(): void } };
  if (g.__segvuePageWatch) {
    g.__segvuePageWatch.again();
    return;
  }
  let control: PageControl | null = null;
  const begin = (): Watching => {
    const w: PageWatcher = new PageWatcher({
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
        if (!browser.runtime?.id) return control?.end();
        browser.runtime.sendMessage({ type: PAGE_REPORT, report }).catch(() => undefined);
      },
    });
    w.start();
    void browser.storage.local.get(GOAL_KEY).then((items) => w.setGoal(items[GOAL_KEY]), () => undefined);
    const onGoal = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'local' && GOAL_KEY in changes) w.setGoal(changes[GOAL_KEY]?.newValue);
    };
    browser.storage.onChanged.addListener(onGoal);
    return {
      startNetwork: (id) => w.startNetwork(id),
      endNetwork: (id) => w.endNetwork(id),
      addRequest: (request, watch) => w.addRequest(request, watch),
      current: () => w.current(),
      report: (force) => w.report(force),
      stop: () => {
        w.stop();
        browser.storage.onChanged.removeListener(onGoal);
      },
    };
  };
  const c = new PageControl(begin);
  control = c;
  g.__segvuePageWatch = { again: () => c.again() };

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== browser.runtime.id || sender.tab) return false;
    const handled = c.handle(message);
    if (handled) sendResponse(handled.answer);
    return false;
  });
});
