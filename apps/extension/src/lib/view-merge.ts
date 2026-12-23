import type { NetworkView, PlayerView } from '@segvue/core';

/** Combines two player views; parts in `next` win, parts it leaves out keep `prev`'s. */
export function mergePlayerViews(prev: PlayerView | null, next: PlayerView): PlayerView {
  if (!prev) return next;
  const out: PlayerView = { ...prev, summary: next.summary, stalled: next.stalled };
  if (next.ladder) out.ladder = next.ladder;
  if (next.currentLevel) out.currentLevel = next.currentLevel;
  if (next.log) out.log = next.log;
  if (next.samples) out.samples = next.samples;
  if (next.segments) out.segments = next.segments;
  return out;
}

/** Combines two network views so that applying the result equals applying both. */
export function mergeNetworkViews(prev: NetworkView | null, next: NetworkView): NetworkView {
  if (!prev || next.replace) return next;
  return {
    replace: prev.replace,
    added: [...prev.added, ...next.added],
    firstRequestId: next.firstRequestId,
    manifests: next.manifests ?? prev.manifests,
    summary: next.summary,
  };
}
