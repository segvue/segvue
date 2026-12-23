import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { announcePanel, watchPanel } from '../src/lib/panel-link';

const tick = () => new Promise((r) => setTimeout(r, 20));

beforeEach(() => {
  vi.stubGlobal('browser', { tabs: { getCurrent: async () => ({ id: 7 }) } });
  vi.stubGlobal('addEventListener', () => undefined);
  vi.stubGlobal('removeEventListener', () => undefined);
});

afterEach(() => vi.unstubAllGlobals());

describe('panel link', () => {
  it('tells the player when the panel on its tab opens and closes', async () => {
    const seen: boolean[] = [];
    const stopWatch = await watchPanel((open) => seen.push(open));
    const stopPanel = announcePanel(7);
    await tick();
    expect(seen).toEqual([true]);
    stopPanel();
    await tick();
    expect(seen).toEqual([true, false]);
    stopWatch();
  });

  it('finds a panel that was already open', async () => {
    const stopPanel = announcePanel(7);
    const seen: boolean[] = [];
    const stopWatch = await watchPanel((open) => seen.push(open));
    await tick();
    expect(seen).toEqual([true]);
    stopPanel();
    stopWatch();
  });

  it('ignores panels on other tabs', async () => {
    const seen: boolean[] = [];
    const stopWatch = await watchPanel((open) => seen.push(open));
    const stopPanel = announcePanel(8);
    await tick();
    expect(seen).toEqual([]);
    stopPanel();
    stopWatch();
  });
});
