/**
 * Tells the player page whether SegVue's DevTools panel is open on its tab,
 * so the segment chart shows in one place only.
 *
 * Both are pages of this extension, so they talk directly over a
 * BroadcastChannel; the background service worker is not involved and can
 * sleep. The panel announces itself, repeats that every few seconds and says
 * goodbye when it closes. The player counts the panel as gone if it misses
 * the repeats, in case the goodbye is lost.
 */

const CHANNEL = 'segvue-panel-link';
const HEARTBEAT_MS = 2_000;
const TIMEOUT_MS = 5_000;

type LinkMessage =
  | { type: 'open'; tabId: number }
  | { type: 'close'; tabId: number }
  | { type: 'query'; tabId: number };

function isLinkMessage(value: unknown): value is LinkMessage {
  const m = value as Partial<LinkMessage> | null;
  return !!m && typeof m.tabId === 'number' && (m.type === 'open' || m.type === 'close' || m.type === 'query');
}

/** Called from the DevTools panel for the tab it inspects. Returns a stop function. */
export function announcePanel(tabId: number): () => void {
  const channel = new BroadcastChannel(CHANNEL);
  const open = () => channel.postMessage({ type: 'open', tabId } satisfies LinkMessage);
  const close = () => channel.postMessage({ type: 'close', tabId } satisfies LinkMessage);
  // A player page that opens later asks; answer right away.
  channel.onmessage = (event) => {
    if (isLinkMessage(event.data) && event.data.type === 'query' && event.data.tabId === tabId) open();
  };
  open();
  const timer = setInterval(open, HEARTBEAT_MS);
  addEventListener('pagehide', close);
  return () => {
    clearInterval(timer);
    removeEventListener('pagehide', close);
    close();
    channel.close();
  };
}

/** Called from the player page; `onChange` gets whether the panel is open on this tab. */
export async function watchPanel(onChange: (open: boolean) => void): Promise<() => void> {
  const tab = await browser.tabs.getCurrent();
  if (tab?.id === undefined) return () => undefined;
  const tabId = tab.id;
  const channel = new BroadcastChannel(CHANNEL);
  let open = false;
  let expiry: ReturnType<typeof setTimeout> | null = null;
  const set = (next: boolean) => {
    if (next !== open) {
      open = next;
      onChange(next);
    }
  };
  channel.onmessage = (event) => {
    const msg = event.data;
    if (!isLinkMessage(msg) || msg.tabId !== tabId || msg.type === 'query') return;
    if (expiry !== null) clearTimeout(expiry);
    expiry = null;
    if (msg.type === 'close') return set(false);
    set(true);
    expiry = setTimeout(() => set(false), TIMEOUT_MS);
  };
  channel.postMessage({ type: 'query', tabId } satisfies LinkMessage);
  return () => {
    if (expiry !== null) clearTimeout(expiry);
    channel.close();
  };
}
