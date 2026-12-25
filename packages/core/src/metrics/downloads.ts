import { charted } from '../columns';
import { RingBuffer } from '../ring';
import type { RawEvent, SegmentPoint, Summary } from '../types';
import type { MetricContext } from './context';
import type { QualityCollector } from './quality';
import type { SampleCollector } from './samples';
import { SegmentStats } from './segment-stats';

type DownloadFigures = Pick<
  Summary,
  'segmentCount' | 'partCount' | 'chunkedCount' | 'subtitleSegmentCount' | 'totalBytes' | 'avgThroughputBps' | 'medianTtfbMs' | 'p95TtfbMs' | 'p95DownloadMs' | 'minHeadroom' | 'p10Headroom' | 'slowShare' | 'slowCount'
>;

/** Segment downloads: the chart points and the shared download figures. */
export class DownloadCollector {
  readonly points: RingBuffer<SegmentPoint>;
  /** Charted (video or muxed) points pushed out of `points` so far, for chart deltas. */
  chartDropped = 0;
  private readonly stats: SegmentStats;
  private segmentCount = 0;
  private partCount = 0;
  private chunkedCount = 0;
  private subtitleCount = 0;
  private totalBytes = 0;

  constructor(
    private readonly ctx: MetricContext,
    private readonly quality: QualityCollector,
    private readonly samples: SampleCollector,
  ) {
    this.points = new RingBuffer(ctx.opts.maxPoints);
    this.stats = new SegmentStats(ctx.opts.maxStats, ctx.opts.lowHeadroomThreshold);
  }

  add(e: Extract<RawEvent, { type: 'segment' }>): void {
    const ttfbMs = Math.max(0, e.tFirstByte - e.tRequest);
    const downloadMs = Math.max(0, e.tEnd - e.tRequest);
    const duration = e.duration !== null && e.duration > 0 ? e.duration : null;
    // A part's download time can include waiting for the encoder, so it says little about the network.
    // Subtitle files are a few kilobytes of text: their speed says nothing about the video's.
    const timed = !e.part && !e.chunked && e.kind !== 'subtitle';
    const throughputBps = downloadMs > 0 && timed ? (e.bytes * 8 * 1000) / downloadMs : null;
    const bitrateBps = duration !== null && timed ? (e.bytes * 8) / duration : null;

    if (e.chunked) this.chunkedCount += 1;
    if (e.part) this.partCount += 1;
    else if (e.kind === 'subtitle') this.subtitleCount += 1;
    else this.segmentCount += 1;
    this.totalBytes += e.bytes;
    // Only media segments (with a duration) count towards the download figures.
    const headroom = duration !== null && timed ? this.stats.add({ startMs: e.tRequest, ttfbMs, downloadMs, bytes: e.bytes, duration }) : null;
    if (headroom !== null && headroom < this.ctx.opts.lowHeadroomThreshold) {
      // With a full buffer one slow segment is harmless; log only when it can lead to a stall.
      const buffer = this.samples.last?.bufferAhead ?? null;
      if (buffer === null || buffer < this.ctx.opts.lowBufferSeconds) {
        this.ctx.log({ kind: 'lowHeadroom', t: e.tEnd, level: e.level, headroom, bufferAhead: buffer });
      }
    }
    if (bitrateBps !== null) this.quality.segmentBitrate(e.kind, e.level, bitrateBps);

    const dropped = this.points.push({
      t: e.tEnd,
      kind: e.kind,
      level: e.level,
      bytes: e.bytes,
      ttfbMs,
      downloadMs,
      throughputBps,
      headroom,
      bwEstimate: e.bwEstimate ?? null,
      bitrateBps,
    });
    if (dropped && charted(dropped)) this.chartDropped += 1;
    this.ctx.changed('segments');
  }

  figures(): DownloadFigures {
    const { medianQueuedMs: _queued, ...figures } = this.stats.figures();
    return { segmentCount: this.segmentCount, partCount: this.partCount, chunkedCount: this.chunkedCount, subtitleSegmentCount: this.subtitleCount, totalBytes: this.totalBytes, ...figures };
  }
}
