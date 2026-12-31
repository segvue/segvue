import { RingBuffer } from '../ring';
import type { MediaKind, RawEvent, Summary, TimelineEntry, TimelineStall, WaterfallStep, WaterfallStepId } from '../types';
import type { MetricContext } from './context';

/**
 * The one rule for a hole in the media timeline, read by the timeline and by the summary alike: seconds missing between
 * one segment's end and the next one's start beyond what players still treat as continuous media (hls.js's
 * maxBufferHole, 0.1 s by default; SegVue's player pins it from here). A smaller difference is the container's
 * timestamps rounding to audio frames (an MPEG-TS AAC frame is about 21–23 ms), not missing media.
 */
export const MEDIA_HOLE_S = 0.1;
const MAX_STALLS = 200;

const finite = (v: number | null | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const isVideo = (kind: MediaKind) => kind === 'video' || kind === 'main' || kind === 'unknown';

/**
 * The segment timeline: each segment request placed on the media timeline,
 * the stalls, and the steps from the start of the session to the first frame.
 */
export class TimelineCollector {
  private joined = false;
  readonly entries: RingBuffer<TimelineEntry>;
  private readonly stallList: RingBuffer<TimelineStall>;
  /** The last segment that arrived of each kind, to find holes between segments whose numbers follow on. */
  private readonly lastOk = new Map<MediaKind, { sn: number; end: number }>();
  private readonly steps = new Map<WaterfallStepId, WaterfallStep>();
  private drm = false;
  /** Holes by MEDIA_HOLE_S over the whole session (the entries keep only the newest): how many, and the largest, seconds. */
  private holes = 0;
  private largestHole: number | null = null;
  private audioPlaylist = false;
  private dash = false;

  constructor(private readonly ctx: MetricContext) {
    this.entries = new RingBuffer(ctx.opts.maxTimeline);
    this.stallList = new RingBuffer(MAX_STALLS);
  }

  apply(e: RawEvent): void {
    switch (e.type) {
      case 'manifest':
        this.step('manifest', e.tRequest, e.t);
        return;
      case 'playlist':
        if (e.key.startsWith('audio:')) {
          this.audioPlaylist = true;
          this.step('audioPlaylist', e.tRequest ?? null, e.t);
        } else this.step('playlist', e.tRequest ?? null, e.t);
        return;
      case 'drm':
        if (e.phase === 'keySystem') this.drm = true;
        else if (e.phase === 'license') this.step('license', e.t - e.durationMs, e.t);
        else if (e.phase === 'keyFile') this.step('key', e.t - e.durationMs, e.t);
        return;
      case 'playRequest':
        this.step('playRequest', e.t, e.t);
        return;
      case 'startup':
        // Watching that began mid-play saw no start, and a later resume isn't one.
        if (e.joined) this.joined = true;
        else if (!this.joined) this.step('firstFrame', e.t, e.t);
        return;
      case 'segment':
        this.segment(e);
        return;
      case 'segmentAbandoned':
        this.abandoned(e);
        return;
      case 'stallStart':
        this.stallList.push({ t: e.t, position: e.position, durationMs: null });
        this.ctx.changed('timeline');
        return;
      case 'stallEnd': {
        const open = this.stallList.last();
        if (open && open.durationMs === null) open.durationMs = Math.max(0, e.t - open.t);
        this.ctx.changed('timeline');
        return;
      }
      default:
    }
  }

  /** The first time a step happens is the one the waterfall shows. */
  private step(id: WaterfallStepId, start: number | null, end: number): void {
    if (this.steps.has(id)) return;
    this.steps.set(id, { id, start: start ?? null, end });
    this.ctx.changed('timeline');
  }

  private segment(e: Extract<RawEvent, { type: 'segment' }>): void {
    if (e.duration === null) {
      if (isVideo(e.kind)) this.step('init', e.tRequest, e.tEnd);
      return;
    }
    if (isVideo(e.kind)) this.step('firstVideo', e.tRequest, e.tEnd);
    else if (e.kind === 'audio') this.step('firstAudio', e.tRequest, e.tEnd);
    const start = finite(e.start);
    if (start === null || !(e.duration > 0)) return;
    const sn = finite(e.sn);
    const prev = this.lastOk.get(e.kind);
    const hole = prev && sn !== null && sn === prev.sn + 1 ? start - prev.end : 0;
    if (sn !== null) this.lastOk.set(e.kind, { sn, end: start + e.duration });
    const gapBefore = hole > MEDIA_HOLE_S ? hole : null;
    if (gapBefore !== null) {
      this.holes += 1;
      this.largestHole = Math.max(this.largestHole ?? 0, gapBefore);
    }
    const downloadMs = Math.max(0, e.tEnd - e.tRequest);
    this.push({
      t: e.tEnd,
      kind: e.kind,
      level: e.level,
      start,
      duration: e.duration,
      sn,
      url: e.url ?? null,
      bytes: e.bytes,
      ttfbMs: Math.max(0, e.tFirstByte - e.tRequest),
      downloadMs,
      status: 'ok',
      httpStatus: null,
      gapBefore,
      part: e.part === true,
      // Same rule as the download figures: a part or a chunked segment's time includes waiting for the encoder.
      headroom: !e.part && !e.chunked && e.kind !== 'subtitle' && downloadMs > 0 ? (e.duration * 1000) / downloadMs : null,
    });
  }

  private abandoned(e: Extract<RawEvent, { type: 'segmentAbandoned' }>): void {
    const start = finite(e.start);
    const duration = finite(e.duration);
    if (start === null || duration === null || !(duration > 0)) return;
    this.push({
      t: e.tEnd,
      kind: e.kind,
      level: e.level,
      start,
      duration,
      sn: finite(e.sn),
      url: e.url ?? null,
      bytes: e.bytes,
      ttfbMs: null,
      downloadMs: Math.max(0, e.tEnd - e.tRequest),
      status: e.reason,
      httpStatus: e.status ?? null,
      gapBefore: null,
      part: e.part === true,
      headroom: null,
    });
  }

  private push(entry: TimelineEntry): void {
    this.entries.push(entry);
    this.ctx.changed('timeline');
  }

  /** The holes in the media timeline, by the same rule the timeline marks them with. */
  figures(): Pick<Summary, 'mediaGapCount' | 'maxMediaGapS'> {
    return { mediaGapCount: this.holes, maxMediaGapS: this.largestHole };
  }

  get stalls(): TimelineStall[] {
    return this.stallList.toArray().map((s) => ({ ...s }));
  }

  /** The start-up steps in the order they are drawn; steps the stream doesn't have are marked. */
  /** A DASH MPD has no media playlists; it has separate audio when an audio adaptation set is listed. */
  dashManifest(hasAudio: boolean): void {
    this.dash = true;
    if (hasAudio) this.audioPlaylist = true;
  }

  waterfall(): WaterfallStep[] {
    const order: WaterfallStepId[] = ['manifest', 'playlist', 'audioPlaylist', 'key', 'license', 'init', 'firstVideo', 'firstAudio', 'playRequest', 'firstFrame'];
    return order.flatMap((id): WaterfallStep[] => {
      const got = this.steps.get(id);
      if (got) return [{ ...got }];
      if (this.dash && (id === 'playlist' || id === 'audioPlaylist')) return [];
      if (id === 'license' && !this.drm) return [{ id, start: null, end: null, none: true }];
      // Without a separate audio playlist or a key, those steps aren't part of this stream.
      if ((id === 'audioPlaylist' || id === 'firstAudio') && !this.audioPlaylist) return [];
      if (id === 'key') return [];
      // Media segments without an init segment before them (MPEG-TS) need none.
      if (id === 'init' && this.steps.has('firstVideo')) return [];
      return [{ id, start: null, end: null }];
    });
  }
}
