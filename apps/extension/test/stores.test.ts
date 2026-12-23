import { effect } from '@preact/signals';
import { describe, expect, it } from 'vitest';
import type { NetworkSnapshot, RequestRow, Snapshot, Summary } from '@segvue/core';
import { NetworkStore } from '../src/devtools/network-store';
import { sameFields, sameRows } from '../src/lib/same';
import { PlaybackStore } from '../src/player/playback-store';

const summary = (over: Partial<Summary> = {}): Summary => ({ segmentCount: 0, ...over }) as Summary;

function snap(versions: Snapshot['versions'], over: Partial<Snapshot> = {}): Snapshot {
  return {
    session: null,
    ladder: [],
    currentLevel: {},
    segments: [],
    samples: [],
    log: [],
    summary: summary(),
    stalled: false,
    versions,
    ...over,
  };
}

/** Counts how often a signal's subscribers would run. */
function runs(read: () => unknown): { count: () => number; stop: () => void } {
  let n = -1;
  const stop = effect(() => {
    read();
    n++;
  });
  return { count: () => n, stop };
}

describe('PlaybackStore', () => {
  it('updates only the parts whose counter moved', () => {
    const store = new PlaybackStore();
    store.apply(snap({ ladder: 1, segments: 1, samples: 1, log: 0 }));
    const ladder = runs(() => store.ladder.value);
    const samples = runs(() => store.samples.value);
    store.apply(snap({ ladder: 1, segments: 2, samples: 2, log: 0 }));
    expect(ladder.count()).toBe(0);
    expect(samples.count()).toBe(1);
    ladder.stop();
    samples.stop();
  });

  it('keeps the summary while its values are the same', () => {
    const store = new PlaybackStore();
    store.apply(snap({ ladder: 0, segments: 0, samples: 0, log: 0 }, { summary: summary({ segmentCount: 3 }) }));
    const seen = runs(() => store.summary.value);
    store.apply(snap({ ladder: 0, segments: 0, samples: 0, log: 0 }, { summary: summary({ segmentCount: 3 }) }));
    expect(seen.count()).toBe(0);
    store.apply(snap({ ladder: 0, segments: 0, samples: 0, log: 0 }, { summary: summary({ segmentCount: 4 }) }));
    expect(seen.count()).toBe(1);
    expect(store.segmentCount.value).toBe(4);
    seen.stop();
  });

  it('shows a new stream even when its counters match the old one', () => {
    const store = new PlaybackStore();
    const oldLadder = [{ index: 0 }] as Snapshot['ladder'];
    const newLadder = [{ index: 1 }] as Snapshot['ladder'];
    store.apply(snap({ ladder: 1, segments: 0, samples: 0, log: 0 }, { ladder: oldLadder }));
    store.reset();
    expect(store.hasData.value).toBe(false);
    store.apply(snap({ ladder: 1, segments: 0, samples: 0, log: 0 }, { ladder: newLadder }));
    expect(store.ladder.value).toBe(newLadder);
  });
});

const row = (id: number) => ({ id }) as RequestRow;

describe('NetworkStore', () => {
  it('keeps the request list while no row was added', () => {
    const store = new NetworkStore();
    const base = { origin: 0, manifests: [], summary: { requestCount: 2 } } as unknown as NetworkSnapshot;
    store.apply({ ...base, requests: [row(1), row(2)] });
    const first = store.requests.value;
    store.apply({ ...base, requests: [row(1), row(2)] });
    expect(store.requests.value).toBe(first);
    store.apply({ ...base, requests: [row(2), row(3)] });
    expect(store.requests.value.map((r) => r.id)).toEqual([2, 3]);
    expect(store.hasData.value).toBe(true);
  });
});

describe('sameFields and sameRows', () => {
  it('compares shallowly', () => {
    expect(sameFields({ a: 1, b: 2 }, { a: 1, b: 2 })).toBe(true);
    expect(sameFields({ a: 1 } as Record<string, number>, { a: 1, b: 2 })).toBe(false);
  });

  it('compares row lists by their ends', () => {
    expect(sameRows([row(1), row(2)], [row(1), row(2)])).toBe(true);
    expect(sameRows([row(1), row(2)], [row(2), row(3)])).toBe(false);
    expect(sameRows([], [])).toBe(true);
  });
});
