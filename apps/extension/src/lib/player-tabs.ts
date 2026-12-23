/**
 * Marks which tabs show SegVue's own player page, so the DevTools panel can
 * tell when it is inspecting the player rather than another site. The player
 * page already charts the same segment requests, so the panel would only
 * repeat them.
 *
 * Kept in session storage, which Chrome clears when the browser closes.
 */
const key = (tabId: number) => `playerTab:${tabId}`;

export async function markPlayerTab(): Promise<void> {
  const tab = await browser.tabs.getCurrent();
  if (tab?.id === undefined) return;
  const id = tab.id;
  await browser.storage.session.set({ [key(id)]: true });
  // Unmark when the tab navigates away or closes.
  addEventListener('pagehide', () => void browser.storage.session.remove(key(id)));
}

/** Calls `onChange` now and whenever the tab starts or stops showing the player. */
export function watchPlayerTab(tabId: number, onChange: (isPlayer: boolean) => void): () => void {
  const k = key(tabId);
  void browser.storage.session.get(k).then((v) => onChange(v[k] === true));
  const listener = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area === 'session' && k in changes) onChange(changes[k]?.newValue === true);
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}
