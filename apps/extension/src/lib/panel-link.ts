/**
 * Tells the player page whether SegVue's DevTools panel is open on its tab,
 * so the segment chart shows in one place only.
 *
 * The panel holds a Web Lock named for its tab while it is open; the browser
 * releases it when the panel closes or crashes. The player waits on that lock,
 * so it learns of the close at once, with no timers that a hidden DevTools
 * window could slow down. A BroadcastChannel message tells a player that is
 * already open when a panel appears.
 */

const CHANNEL = 'segvue-panel-link';

type LinkMessage = { type: 'open'; tabId: number };

function isLinkMessage(value: unknown): value is LinkMessage {
  const m = value as Partial<LinkMessage> | null;
  return !!m && m.type === 'open' && typeof m.tabId === 'number';
}

export const panelLockName = (tabId: number) => `segvue-panel-${tabId}`;

/** Called from the DevTools panel for the tab it inspects. Returns a stop function. */
export function announcePanel(tabId: number, locks: LockManager = navigator.locks): () => void {
  const channel = new BroadcastChannel(CHANNEL);
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  void locks.request(panelLockName(tabId), () => {
    channel.postMessage({ type: 'open', tabId } satisfies LinkMessage);
    return held;
  });
  return () => {
    release();
    channel.close();
  };
}

/** Called from the player page; `onChange` gets whether the panel is open on this tab. */
export async function watchPanel(onChange: (open: boolean) => void, locks: LockManager = navigator.locks): Promise<() => void> {
  const tab = await browser.tabs.getCurrent();
  if (tab?.id === undefined) return () => undefined;
  const name = panelLockName(tab.id);
  const tabId = tab.id;
  const channel = new BroadcastChannel(CHANNEL);
  const stop = new AbortController();
  let open = false;
  let watching = false;

  const set = (next: boolean) => {
    if (next === open) return;
    open = next;
    onChange(next);
  };

  // If the panel holds the lock, report it open and wait in line for the lock; getting it means the panel let go.
  const watch = async () => {
    if (watching || stop.signal.aborted) return;
    watching = true;
    try {
      const state = await locks.query();
      if (!state.held?.some((lock) => lock.name === name)) return;
      set(true);
      await locks.request(name, { signal: stop.signal }, () => undefined);
      set(false);
    } catch {
      // Stopped while waiting.
    } finally {
      watching = false;
    }
  };

  channel.onmessage = (event) => {
    if (isLinkMessage(event.data) && event.data.tabId === tabId) void watch();
  };
  void watch();
  return () => {
    stop.abort();
    channel.close();
  };
}
