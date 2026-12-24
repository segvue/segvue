import type { ColumnsDelta, SampleColumns, SamplePoint, SegmentColumns, SegmentPoint } from './types';

const mbps = (bps: number | null): number | null => (bps !== null && bps > 0 ? bps / 1_000_000 : null);

export function sampleColumns(samples: readonly SamplePoint[]): SampleColumns {
  const n = samples.length;
  const cols: SampleColumns = { t: new Array(n), latency: new Array(n), levelMbps: new Array(n), estimateMbps: new Array(n), bufferAhead: new Array(n) };
  for (let i = 0; i < n; i += 1) {
    const s = samples[i] as SamplePoint;
    cols.t[i] = s.t / 1000;
    cols.latency[i] = s.liveLatency;
    cols.levelMbps[i] = mbps(s.levelBitrate);
    cols.estimateMbps[i] = mbps(s.bwEstimate);
    cols.bufferAhead[i] = s.bufferAhead;
  }
  return cols;
}

/** Video and muxed segments only: audio and subtitle downloads would crowd the chart. */
export function segmentColumns(segments: readonly SegmentPoint[]): SegmentColumns {
  const cols: SegmentColumns = { t: [], downloadMs: [], headroom: [] };
  for (const s of segments) {
    if (!charted(s)) continue;
    cols.t.push(s.t / 1000);
    cols.downloadMs.push(s.downloadMs);
    cols.headroom.push(s.headroom);
  }
  return cols;
}

/** Segment points the segment chart draws: video and muxed ones. */
export const charted = (s: Pick<SegmentPoint, 'kind'>): boolean => s.kind !== 'audio' && s.kind !== 'subtitle';

/**
 * Applies a delta to chart columns in place (drop from the start, then
 * append) and returns a new object holding the same arrays, so a signal sees
 * a change without the arrays being copied.
 */
export function applyColumnsDelta<C extends object>(cols: C, delta: ColumnsDelta<C>): C {
  const out = { ...cols };
  for (const key of Object.keys(cols) as Array<keyof C>) {
    const arr = cols[key] as unknown as unknown[];
    const add = delta.add[key] as unknown as unknown[];
    if (delta.drop > 0) arr.splice(0, Math.min(delta.drop, arr.length));
    for (let i = 0; i < add.length; i += 1) arr.push(add[i]);
  }
  return out;
}
