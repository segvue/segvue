import type { SampleColumns, SamplePoint, SegmentColumns, SegmentPoint } from './types';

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
    if (s.kind === 'audio' || s.kind === 'subtitle') continue;
    cols.t.push(s.t / 1000);
    cols.downloadMs.push(s.downloadMs);
    cols.headroom.push(s.headroom);
  }
  return cols;
}
