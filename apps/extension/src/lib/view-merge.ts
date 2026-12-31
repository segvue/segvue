import type { NetworkView, PlayerView } from '@segvue/core';

/** Combines two player views; parts in `next` win, parts it leaves out keep `prev`'s. */
export function mergePlayerViews(prev: PlayerView | null, next: PlayerView): PlayerView {
  if (!prev) return next;
  const out: PlayerView = { ...prev, summary: next.summary, stalled: next.stalled };
  if (next.observed !== undefined) out.observed = next.observed;
  if (next.ladder) out.ladder = next.ladder;
  if (next.currentLevel) out.currentLevel = next.currentLevel;
  if (next.log) out.log = next.log;
  if (next.samples) out.samples = next.samples;
  if (next.segments) out.segments = next.segments;
  if (next.timeline) out.timeline = next.timeline;
  if (next.stalls) out.stalls = next.stalls;
  if (next.waterfall) out.waterfall = next.waterfall;
  return out;
}

/** Combines two network views so that applying the result equals applying both. */
export function mergeNetworkViews(prev: NetworkView | null, next: NetworkView): NetworkView {
  if (!prev || next.replace) return next;
  // Rows the worker has since dropped go now, so a hidden panel holds no more than the worker keeps.
  const first = next.firstRequestId;
  const kept = first === null ? prev.added : prev.added.filter((r) => r.id >= first);
  return {
    replace: prev.replace,
    added: kept.concat(next.added),
    firstRequestId: next.firstRequestId,
    manifests: next.manifests ?? prev.manifests,
    summary: next.summary,
    ...(next.observed !== undefined ? { observed: next.observed } : prev.observed !== undefined ? { observed: prev.observed } : {}),
  };
}
