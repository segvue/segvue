/**
 * Tells the player page whether SegVue's DevTools panel is open on its tab,
 * so the segment chart shows in one place only.
 *
 * Both pages hold a runtime port to the background. A port disconnects when
 * its page closes, so nothing goes stale. If the background service worker
 * stops, every port disconnects and the pages reconnect, which rebuilds the
 * state from the pages that are still open.
 */

const PANEL = 'panel';
const PLAYER = 'player';
/** Messages on a port reset the service worker's idle timer. */
const KEEPALIVE_MS = 20_000;
const RECONNECT_MS = 500;

export interface PanelState {
  panelOpen: boolean;
}

function connect(name: string, onMessage?: (msg: PanelState) => void): () => void {
  let port: ReturnType<typeof browser.runtime.connect> | null = null;
  let stopped = false;
  let retry = 0;
  const ping = setInterval(() => port?.postMessage({ ping: true }), KEEPALIVE_MS);
  const open = () => {
    if (stopped) return;
    port = browser.runtime.connect({ name });
    if (onMessage) port.onMessage.addListener((msg: PanelState) => onMessage(msg));
    port.onDisconnect.addListener(() => {
      port = null;
      if (!stopped) retry = window.setTimeout(open, RECONNECT_MS);
    });
  };
  open();
  return () => {
    stopped = true;
    clearInterval(ping);
    clearTimeout(retry);
    port?.disconnect();
  };
}

/** Called from the DevTools panel for the tab it inspects. */
export function announcePanel(tabId: number): () => void {
  return connect(`${PANEL}:${tabId}`);
}

/** Called from the player page; `onChange` gets whether the panel is open on this tab. */
export async function watchPanel(onChange: (open: boolean) => void): Promise<() => void> {
  const tab = await browser.tabs.getCurrent();
  if (tab?.id === undefined) return () => undefined;
  return connect(`${PLAYER}:${tab.id}`, (msg) => onChange(msg.panelOpen === true));
}

type Port = ReturnType<typeof browser.runtime.connect>;

/** Background side: pairs panel ports with player ports by tab id. */
export function servePanelLinks(): void {
  const panels = new Map<number, Set<Port>>();
  const players = new Map<number, Set<Port>>();
  const add = (map: Map<number, Set<Port>>, id: number, port: Port) => {
    const set = map.get(id) ?? new Set<Port>();
    set.add(port);
    map.set(id, set);
  };
  const remove = (map: Map<number, Set<Port>>, id: number, port: Port) => {
    const set = map.get(id);
    set?.delete(port);
    if (set && set.size === 0) map.delete(id);
  };
  const tell = (id: number) => {
    const state: PanelState = { panelOpen: panels.has(id) };
    for (const p of players.get(id) ?? []) p.postMessage(state);
  };

  browser.runtime.onConnect.addListener((port) => {
    const [kind, raw] = port.name.split(':');
    const id = Number(raw);
    if (!Number.isInteger(id) || (kind !== PANEL && kind !== PLAYER)) return;
    if (kind === PANEL) {
      add(panels, id, port);
      tell(id);
      port.onDisconnect.addListener(() => {
        remove(panels, id, port);
        tell(id);
      });
    } else {
      add(players, id, port);
      port.postMessage({ panelOpen: panels.has(id) } satisfies PanelState);
      port.onDisconnect.addListener(() => remove(players, id, port));
    }
  });
}
