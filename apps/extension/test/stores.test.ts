import { effect } from '@preact/signals';
import { describe, expect, it } from 'vitest';
import type { NetworkView, PlayerView, RequestRow, SavedSession, Summary } from '@segvue/core';
import { keepExisting } from '../src/lib/saved-sessions';
import { NetworkStore, nextRequests } from '../src/devtools/network-store';
import { sameFields, sameRows } from '../src/lib/same';
import { mergeNetworkViews, mergePlayerViews } from '../src/lib/view-merge';
import { PlaybackStore } from '../src/player/playback-store';

const summary = (over: Partial<Summary> = {}): Summary => ({ segmentCount: 0, ...over }) as Summary;
const view = (over: Partial<PlayerView> = {}): PlayerView => ({ summary: summary(), stalled: false, ...over });
const samples = (t: number[]) => ({ t, latency: t.map(() => null), levelMbps: t.map(() => 1), estimateMbps: t.map(() => 2), bufferAhead: t.map(() => 5) });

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
  it('updates only the parts a view carries', () => {
    const store = new PlaybackStore();
    store.apply(view({ ladder: [], samples: samples([1]) }));
    const ladder = runs(() => store.ladder.value);
    const seen = runs(() => store.samples.value);
    store.apply(view({ samples: samples([1, 2]) }));
    expect(ladder.count()).toBe(0);
    expect(seen.count()).toBe(1);
    ladder.stop();
    seen.stop();
  });

  it('keeps the summary while its values are the same', () => {
    const store = new PlaybackStore();
    store.apply(view({ summary: summary({ segmentCount: 3 }) }));
    const seen = runs(() => store.summary.value);
    store.apply(view({ summary: summary({ segmentCount: 3 }) }));
    expect(seen.count()).toBe(0);
    store.apply(view({ summary: summary({ segmentCount: 4 }) }));
    expect(seen.count()).toBe(1);
    expect(store.segmentCount.value).toBe(4);
    seen.stop();
  });

  it('holds views while hidden and draws them combined when shown', () => {
    const store = new PlaybackStore();
    store.setHidden(true);
    store.apply(view({ samples: samples([1]), log: [] }));
    store.apply(view({ samples: samples([1, 2]) }));
    expect(store.samples.value.t).toEqual([]);
    store.setHidden(false);
    expect(store.samples.value.t).toEqual([1, 2]);
  });

  it('applies chart deltas, also while hidden, and draws the result when shown', () => {
    const store = new PlaybackStore();
    store.apply(view({ samples: samples([1, 2, 3]) }));
    store.apply(view({ samplesDelta: { drop: 1, add: samples([4]) } }));
    expect(store.samples.value.t).toEqual([2, 3, 4]);
    store.setHidden(true);
    store.apply(view({ samplesDelta: { drop: 0, add: samples([5]) } }));
    store.apply(view({ samplesDelta: { drop: 2, add: samples([6, 7]) } }));
    store.setHidden(false);
    expect(store.samples.value.t).toEqual([4, 5, 6, 7]);
    expect(store.samples.value.bufferAhead).toEqual([5, 5, 5, 5]);
  });

  it('starts from empty columns after a reset, not from the last stream', () => {
    const store = new PlaybackStore();
    store.apply(view({ samples: samples([1, 2]) }));
    store.reset();
    store.apply(view({ samplesDelta: { drop: 0, add: samples([9]) } }));
    expect(store.samples.value.t).toEqual([9]);
    store.reset();
    expect(store.samples.value.t).toEqual([]);
  });

  it('clears everything on reset, including held views', () => {
    const store = new PlaybackStore();
    store.apply(view({ summary: summary({ segmentCount: 1 }) }));
    store.setHidden(true);
    store.apply(view({ samples: samples([1]) }));
    store.reset();
    store.setHidden(false);
    expect(store.hasData.value).toBe(false);
    expect(store.samples.value.t).toEqual([]);
  });
});

const row = (id: number) => ({ id }) as RequestRow;
const netView = (over: Partial<NetworkView>): NetworkView => ({
  replace: false,
  added: [],
  firstRequestId: null,
  summary: { requestCount: 1 } as NetworkView['summary'],
  ...over,
});

describe('NetworkStore', () => {
  it('adds new requests and drops the ones the worker no longer keeps', () => {
    expect(nextRequests([row(1), row(2)], netView({ added: [row(3)], firstRequestId: 2 })).map((r) => r.id)).toEqual([2, 3]);
    const same = [row(1)];
    expect(nextRequests(same, netView({ firstRequestId: 1 }))).toBe(same);
    expect(nextRequests([row(1)], netView({ replace: true, added: [row(5)] })).map((r) => r.id)).toEqual([5]);
  });

  it('holds views while hidden and applies them as one', () => {
    const store = new NetworkStore();
    store.apply(netView({ replace: true, added: [row(1)], firstRequestId: 1 }));
    store.setHidden(true);
    store.apply(netView({ added: [row(2)], firstRequestId: 1 }));
    store.apply(netView({ added: [row(3)], firstRequestId: 2 }));
    expect(store.requests.value.map((r) => r.id)).toEqual([1]);
    store.setHidden(false);
    expect(store.requests.value.map((r) => r.id)).toEqual([2, 3]);
    expect(store.hasData.value).toBe(true);
  });
});

describe('view merging', () => {
  it('keeps parts a later view leaves out', () => {
    const merged = mergePlayerViews(view({ ladder: [], log: [] }), view({ samples: samples([1]), stalled: true }));
    expect(merged.ladder).toEqual([]);
    expect(merged.samples?.t).toEqual([1]);
    expect(merged.stalled).toBe(true);
  });

  it('starts over at a replacing network view', () => {
    const merged = mergeNetworkViews(netView({ added: [row(1)] }), netView({ replace: true, added: [row(9)] }));
    expect(merged.added.map((r) => r.id)).toEqual([9]);
    expect(merged.replace).toBe(true);
  });

  it('drops waiting rows the worker no longer keeps', () => {
    // While the panel is hidden, views queue up; the worker's limit still has to hold.
    let pending: NetworkView | null = null;
    for (let id = 1; id <= 5; id++) pending = mergeNetworkViews(pending, netView({ added: [row(id)], firstRequestId: Math.max(1, id - 1) }));
    expect(pending?.added.map((r) => r.id)).toEqual([4, 5]);
    const store = new NetworkStore();
    store.apply(netView({ replace: true, added: [], firstRequestId: null }));
    store.apply(pending as NetworkView);
    expect(store.requests.value.map((r) => r.id)).toEqual([4, 5]);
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
  });
});

describe('keepExisting', () => {
  const saved = (id: string) => ({ id }) as SavedSession;
  it('forgets picks whose session was removed', () => {
    expect(keepExisting(['a', 'b', 'c'], [saved('a'), saved('c')])).toEqual(['a', 'c']);
  });
  it('returns the same array when nothing went', () => {
    const picked = ['a'];
    expect(keepExisting(picked, [saved('a'), saved('b')])).toBe(picked);
  });
});
