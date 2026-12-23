/**
 * Tells the player page whether SegVue's DevTools panel is open on its tab,
 * so the segment chart shows in one place only.
 *
 * The panel holds a Web Lock named for its tab while it is open; the browser
 * releases it when the panel closes or crashes. The player waits on that lock,
 * so it learns of the close at once, with no timers that a hidden DevTools
 * window could slow down. A BroadcastChannel message tells a player that is
 * already open when a panel appears, and the player answers, so the panel
 * knows it is inspecting SegVue's own player and can leave the summary to it.
 */

const CHANNEL = 'segvue-panel-link';

type LinkMessage = { type: 'open'; tabId: number } | { type: 'player'; tabId: number; present: boolean };

function isLinkMessage(value: unknown): value is LinkMessage {
  const m = value as { type?: unknown; tabId?: unknown; present?: unknown } | null;
  if (!m || typeof m.tabId !== 'number') return false;
  return m.type === 'open' || (m.type === 'player' && typeof m.present === 'boolean');
}

export const panelLockName = (tabId: number) => `segvue-panel-${tabId}`;

/**
 * Called from the DevTools panel for the tab it inspects. `onPlayer` learns
 * whether that tab is a SegVue player page. Returns a stop function.
 */
export function announcePanel(tabId: number, locks: LockManager = navigator.locks, onPlayer?: (present: boolean) => void): () => void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event) => {
    const m: unknown = event.data;
    if (isLinkMessage(m) && m.type === 'player' && m.tabId === tabId) onPlayer?.(m.present);
  };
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
      channel.postMessage({ type: 'player', tabId, present: true } satisfies LinkMessage);
      await locks.request(name, { signal: stop.signal }, () => undefined);
      set(false);
    } catch {
      // Stopped while waiting.
    } finally {
      watching = false;
    }
  };

  channel.onmessage = (event) => {
    const m: unknown = event.data;
    if (isLinkMessage(m) && m.type === 'open' && m.tabId === tabId) void watch();
  };
  void watch();
  // The tab may move on to another page, which runs no cleanup.
  const leave = () => channel.postMessage({ type: 'player', tabId, present: false } satisfies LinkMessage);
  globalThis.addEventListener?.('pagehide', leave);
  return () => {
    stop.abort();
    globalThis.removeEventListener?.('pagehide', leave);
    leave();
    channel.close();
  };
}
