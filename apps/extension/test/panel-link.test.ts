import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { announcePanel, watchPanel } from '../src/lib/panel-link';

const tick = () => new Promise((r) => setTimeout(r, 20));

/** A small LockManager: exclusive locks granted in request order, like the browser's. */
function fakeLocks(): LockManager {
  const held = new Map<string, Promise<unknown>>();
  const queues = new Map<string, Promise<unknown>>();
  return {
    async request(name: string, ...args: unknown[]) {
      const callback = args[args.length - 1] as () => unknown;
      const options = (args.length > 1 ? args[0] : {}) as LockOptions;
      const before = queues.get(name) ?? Promise.resolve();
      let done!: () => void;
      const mine = new Promise<void>((r) => (done = r));
      queues.set(name, before.then(() => mine));
      await new Promise<void>((resolve, reject) => {
        options.signal?.addEventListener('abort', () => {
          done();
          reject(new DOMException('aborted', 'AbortError'));
        });
        void before.then(() => resolve());
      });
      const result = Promise.resolve(callback());
      held.set(name, result);
      try {
        return await result;
      } finally {
        held.delete(name);
        done();
      }
    },
    async query() {
      return { held: [...held.keys()].map((name) => ({ name, mode: 'exclusive' as const, clientId: '' })), pending: [] };
    },
  } as unknown as LockManager;
}

let locks: LockManager;

beforeEach(() => {
  locks = fakeLocks();
  vi.stubGlobal('browser', { tabs: { getCurrent: async () => ({ id: 7 }) } });
});

afterEach(() => vi.unstubAllGlobals());

describe('panel link', () => {
  it('tells the panel that its tab is a SegVue player, and when it leaves', async () => {
    const player: boolean[] = [];
    const stopPanel = announcePanel(7, locks, (present) => player.push(present));
    await tick();
    expect(player).toEqual([]);
    const stopWatch = await watchPanel(() => undefined, locks);
    await tick();
    expect(player).toEqual([true]);
    stopWatch();
    await tick();
    expect(player).toEqual([true, false]);
    stopPanel();
  });

  it('answers a panel that opens after the player', async () => {
    const stopWatch = await watchPanel(() => undefined, locks);
    const player: boolean[] = [];
    const stopPanel = announcePanel(7, locks, (present) => player.push(present));
    await tick();
    expect(player).toEqual([true]);
    stopPanel();
    stopWatch();
  });

  it('ignores a player on another tab', async () => {
    const player: boolean[] = [];
    const stopPanel = announcePanel(8, locks, (present) => player.push(present));
    const stopWatch = await watchPanel(() => undefined, locks);
    await tick();
    expect(player).toEqual([]);
    stopPanel();
    stopWatch();
  });

  it('tells the player when the panel on its tab opens and closes', async () => {
    const seen: boolean[] = [];
    const stopWatch = await watchPanel((open) => seen.push(open), locks);
    const stopPanel = announcePanel(7, locks);
    await tick();
    expect(seen).toEqual([true]);
    stopPanel();
    await tick();
    expect(seen).toEqual([true, false]);
    stopWatch();
  });

  it('finds a panel that was already open', async () => {
    const stopPanel = announcePanel(7, locks);
    await tick();
    const seen: boolean[] = [];
    const stopWatch = await watchPanel((open) => seen.push(open), locks);
    await tick();
    expect(seen).toEqual([true]);
    stopPanel();
    stopWatch();
  });

  it('notices a panel that opens again after closing', async () => {
    const seen: boolean[] = [];
    const stopWatch = await watchPanel((open) => seen.push(open), locks);
    const first = announcePanel(7, locks);
    await tick();
    first();
    await tick();
    const second = announcePanel(7, locks);
    await tick();
    expect(seen).toEqual([true, false, true]);
    second();
    stopWatch();
  });

  it('ignores panels on other tabs', async () => {
    const seen: boolean[] = [];
    const stopWatch = await watchPanel((open) => seen.push(open), locks);
    const stopPanel = announcePanel(8, locks);
    await tick();
    expect(seen).toEqual([]);
    stopPanel();
    stopWatch();
  });
});
