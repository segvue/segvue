import { GOAL_KEY, PageWatcher } from '@/src/lib/page-watch';
import { PageControl, type PagePort, type Watching } from '@/src/lib/page-control';
import { PAGE_PORT, PAGE_REPORT, SESSION_PORT, type SessionToViewer } from '@/src/lib/net-watch';
import { loadedManifests } from '@segvue/core';

/**
 * Injected into the tab the popup was opened on (scripting.executeScript, in
 * the isolated world), where it stays until the page goes away. Its
 * PageControl alone holds what SegVue watches in this document
 * (page-control.ts): the popup asks it directly, and the background acts
 * only on what arrives over its port. A second injection only asks for a
 * fresh report (and does nothing on a stopped page).
 */
export default defineUnlistedScript(() => {
  const g = globalThis as { __segvuePageWatch?: { again(): void } };
  if (g.__segvuePageWatch) {
    g.__segvuePageWatch.again();
    return;
  }
  let control: PageControl | null = null;
  /** The watcher running now, for a report the popup asks for; null once stopped. */
  let watcher: PageWatcher | null = null;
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
        control?.send(report);
      },
    });
    w.start();
    watcher = w;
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
        if (watcher === w) watcher = null;
        browser.storage.onChanged.removeListener(onGoal);
      },
    };
  };
  const c = new PageControl(begin, {
    connect: () => {
      if (!browser.runtime?.id) return null;
      try {
        return browser.runtime.connect({ name: PAGE_PORT }) as unknown as PagePort;
      } catch {
        return null;
      }
    },
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
    after: (ms, callback) => {
      const id = setTimeout(callback, ms);
      return () => clearTimeout(id);
    },
    manifests: () => loadedManifests((performance.getEntriesByType('resource') as PerformanceResourceTiming[]).map((e) => ({ name: e.name, startTime: e.startTime })), Number.POSITIVE_INFINITY),
  });
  control = c;
  g.__segvuePageWatch = { again: () => c.again() };
  // The first reading went out before `control` was set: sent again.
  c.again();

  // A page session view (page-session.html, SegVue's own page) asks for this watch's views over a port of its own.
  const viewerPage = browser.runtime.getURL('/page-session.html');
  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== SESSION_PORT || port.sender?.id !== browser.runtime.id || !port.sender?.url?.startsWith(viewerPage)) return;
    const post = (message: SessionToViewer) => {
      try {
        port.postMessage(message);
      } catch {
        // The view page went away; its disconnect is on its way.
      }
    };
    const w = watcher;
    if (!w) {
      post({ type: 'ended' });
      port.disconnect();
      return;
    }
    port.onDisconnect.addListener(w.attachViewer(post));
  });

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== browser.runtime.id || sender.tab) return false;
    if ((message as { type?: unknown } | null)?.type === PAGE_REPORT) {
      sendResponse(watcher?.shareReport() ?? null);
      return false;
    }
    const handled = c.handle(message);
    if (handled) sendResponse(handled.answer);
    return false;
  });
});
