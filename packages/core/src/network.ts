import { parseHlsPlaylist } from './hls-playlist';
import { parseMpd, segmentMatchers, type DashSegmentMatcher } from './dash-mpd';
import { RingBuffer, setCapped } from './ring';
import { RollingValues } from './stats';
import { BusyTime } from './trend';

/**
 * Model for the DevTools panel: requests that another page's player made,
 * as reported by chrome.devtools.network (HAR entries). DOM-free, runs in the core worker.
 */

export type RequestKind = 'hlsManifest' | 'dashManifest' | 'segment';

/** The parts of a HAR entry the model needs, plus manifest text when captured. */
export interface NetRequest {
  url: string;
  status: number;
  mimeType: string;
  /** Epoch milliseconds (HAR startedDateTime). */
  startedAt: number;
  /** Total time in ms (HAR time). */
  time: number;
  /** HAR timings; -1 means not applicable. */
  timings: { blocked?: number; dns?: number; connect?: number; ssl?: number; send?: number; wait?: number; receive?: number };
  /** Response body bytes (HAR content.size or bodySize). */
  bytes: number;
  /** Body text, captured for manifests only. */
  content?: string;
  /** Served from the browser's memory or disk cache, not the network. */
  fromCache?: boolean;
  /** Byte range asked for with a Range header, when there was one. */
  range?: { start: number; end: number | null };
}

export interface RequestRow {
  /** Stable id for list keys. */
  id: number;
  /** Milliseconds since the first request seen. */
  t: number;
  kind: RequestKind;
  url: string;
  status: number;
  bytes: number;
  /** Server and connection time before the first byte, without the browser's queue. */
  ttfbMs: number;
  /** Time waiting in the browser's queue before the request was sent (HAR blocked). */
  queuedMs: number;
  /** From sending the request to the last byte, queue excluded. */
  downloadMs: number;
  throughputBps: number | null;
  /** Media duration from a captured HLS playlist or DASH manifest, when known. */
  duration: number | null;
  headroom: number | null;
  /** Served from the browser cache; left out of the timing figures. */
  cached: boolean;
}

export interface ManifestRow {
  /** Stable id for list keys. */
  id: number;
  t: number;
  kind: 'hlsManifest' | 'dashManifest';
  url: string;
  status: number;
  bytes: number;
  /** HLS: master or media playlist. */
  playlistType: 'master' | 'media' | null;
}

export interface NetworkSummary {
  requestCount: number;
  segmentCount: number;
  failedCount: number;
  totalBytes: number;
  /** Bytes over the time any download was in progress (overlaps count once), queue excluded. */
  avgThroughputBps: number | null;
  medianTtfbMs: number | null;
  p95TtfbMs: number | null;
  medianQueuedMs: number | null;
  p95DownloadMs: number | null;
  minHeadroom: number | null;
  p10Headroom: number | null;
  /** Share of segments with known duration whose headroom was below 1, 0 to 1. */
  slowShare: number | null;
  slowCount: number;
  /** Segment responses served from the browser cache. */
  cachedCount: number;
}

export interface NetworkSnapshot {
  origin: number | null;
  manifests: ManifestRow[];
  requests: RequestRow[];
  summary: NetworkSummary;
}

/**
 * What the DevTools panel draws, sent by the worker: the requests added since
 * the last view, the manifests when they changed, and the summary.
 */
export interface NetworkView {
  /** True when `added` replaces the panel's list instead of extending it. */
  replace: boolean;
  added: RequestRow[];
  /** Id of the oldest request still kept; the panel drops older rows. */
  firstRequestId: number | null;
  manifests?: ManifestRow[];
  summary: NetworkSummary;
}

/** What the last view carried, passed back to view(). */
export interface NetworkSent {
  requestId: number;
  manifestVersion: number;
}

/** Limits that keep a long live session's memory bounded. */
const MAX_MANIFESTS = 500;
const MAX_BODIES = 50;
const MAX_DURATIONS = 20_000;
const MAX_MPDS = 10;

const MANIFEST_MIME = /mpegurl|dash\+xml/i;
const SEGMENT_MIME = /^(video|audio)\/|iso\.segment|mp2t|octet-stream/i;
const SEGMENT_EXT = /\.(ts|m4s|mp4|m4v|m4a|aac|mp3|cmfv|cmfa|webm|vtt|webvtt)$/i;

function pathOf(url: string): string {
  try {
    return new URL(url).pathname.toLowerCase();
  } catch {
    return '';
  }
}

/** Decides whether a request belongs to a stream, and how. */
export function classifyRequest(url: string, mimeType: string): RequestKind | null {
  const path = pathOf(url);
  if (path.endsWith('.m3u8') || path.endsWith('.m3u') || /mpegurl/i.test(mimeType)) return 'hlsManifest';
  if (path.endsWith('.mpd') || /dash\+xml/i.test(mimeType)) return 'dashManifest';
  if (MANIFEST_MIME.test(mimeType)) return 'hlsManifest';
  if (SEGMENT_EXT.test(path)) return 'segment';
  if (SEGMENT_MIME.test(mimeType) && !/^(text|application\/json)/i.test(mimeType) && /\/(seg|chunk|frag|media|video|audio)/i.test(path)) {
    return 'segment';
  }
  return null;
}

const pos = (n: number | undefined) => (n !== undefined && n > 0 ? n : 0);

/**
 * Time to first byte from HAR timings: connection, sending and waiting for the
 * server. The browser's own queue (`blocked`) is left out, since it says
 * nothing about the server.
 */
export function ttfbFromTimings(timings: NetRequest['timings']): number {
  return pos(timings.dns) + pos(timings.connect) + pos(timings.send) + pos(timings.wait);
}

/** Time a request waited in the browser's queue. */
export function queuedFromTimings(timings: NetRequest['timings']): number {
  return pos(timings.blocked);
}

function stripQuery(url: string): string {
  const i = url.search(/[?#]/);
  return i < 0 ? url : url.slice(0, i);
}

export interface NetworkModelOptions {
  maxRequests?: number;
}

export class NetworkModel {
  private origin: number | null = null;
  private manifests = new RingBuffer<ManifestRow>(MAX_MANIFESTS);
  private requests: RingBuffer<RequestRow>;
  private manifestVersion = 0;
  /**
   * Segment URL (without query) -> media duration, from captured HLS media
   * playlists. Byte-range segments are keyed as URL#offset.
   */
  private durations = new Map<string, number>();
  /** Segment matchers from captured DASH manifests, by manifest URL. */
  private mpds = new Map<string, DashSegmentMatcher[]>();
  /** Captured manifest bodies by URL, for checks without refetching. */
  private readonly bodies = new Map<string, string>();
  private readonly maxRequests: number;

  // Running totals that survive trimming.
  private requestCount = 0;
  private segmentCount = 0;
  private failedCount = 0;
  private totalBytes = 0;
  private bits = 0;
  private busy = new BusyTime();
  private ttfbs = new RollingValues(5000);
  private queued = new RollingValues(5000);
  private downloads = new RollingValues(5000);
  private headrooms = new RollingValues(5000);
  private timedSegments = 0;
  private cachedCount = 0;
  /** Ids for manifest and request rows, stable for list keys. */
  private seq = 0;
  private minHeadroom: number | null = null;
  private slowCount = 0;

  constructor(options: NetworkModelOptions = {}) {
    this.maxRequests = options.maxRequests ?? 2000;
    this.requests = new RingBuffer(this.maxRequests);
  }

  reset(): void {
    // Ids keep counting up so rows from before and after a reset never share a key.
    const seq = this.seq;
    const manifestVersion = this.manifestVersion;
    Object.assign(this, new NetworkModel({ maxRequests: this.maxRequests }));
    this.seq = seq;
    this.manifestVersion = manifestVersion + 1;
  }

  bodyFor(url: string): string | undefined {
    return this.bodies.get(url);
  }

  /** Adds requests; one malformed entry is skipped without losing the rest. Returns how many were skipped. */
  push(entries: readonly NetRequest[]): number {
    let skipped = 0;
    for (const e of entries) {
      try {
        this.add(e);
      } catch {
        skipped += 1;
      }
    }
    return skipped;
  }

  private add(e: NetRequest): void {
    const kind = classifyRequest(e.url, e.mimeType);
    if (!kind) return;
    if (this.origin === null) this.origin = e.startedAt;
    const t = e.startedAt - this.origin;
    this.requestCount += 1;
    const failed = e.status === 0 || e.status >= 400;
    if (failed) this.failedCount += 1;
    const bytes = Math.max(0, e.bytes);
    this.totalBytes += bytes;

    if (kind !== 'segment') {
      let playlistType: ManifestRow['playlistType'] = null;
      if (e.content !== undefined) {
        setCapped(this.bodies, e.url, e.content, MAX_BODIES);
        if (kind === 'hlsManifest') playlistType = this.indexPlaylist(e.url, e.content);
        else this.indexMpd(e.url, e.content);
      }
      this.manifests.push({ id: ++this.seq, t, kind, url: e.url, status: e.status, bytes, playlistType });
      this.manifestVersion += 1;
      return;
    }

    const cached = e.fromCache === true;
    const queuedMs = queuedFromTimings(e.timings);
    const downloadMs = Math.max(0, e.time - queuedMs);
    const ttfbMs = Math.min(downloadMs, ttfbFromTimings(e.timings));
    // A cached response says nothing about the network: keep the row, leave it out of the figures.
    const timed = !failed && !cached;
    const throughputBps = downloadMs > 0 && timed ? (bytes * 8 * 1000) / downloadMs : null;
    const duration = this.durationOf(e);
    const headroom = duration !== null && downloadMs > 0 && timed ? (duration * 1000) / downloadMs : null;

    if (!failed) this.segmentCount += 1;
    if (cached) this.cachedCount += 1;
    if (timed) {
      this.ttfbs.push(ttfbMs);
      this.queued.push(queuedMs);
      this.downloads.push(downloadMs);
      if (downloadMs > 0) {
        this.bits += bytes * 8;
        const start = e.startedAt + queuedMs;
        this.busy.add(start, start + downloadMs);
      }
    }
    if (headroom !== null) {
      this.timedSegments += 1;
      this.headrooms.push(headroom);
      this.minHeadroom = this.minHeadroom === null ? headroom : Math.min(this.minHeadroom, headroom);
      if (headroom < 1) this.slowCount += 1;
    }

    this.requests.push({ id: ++this.seq, t, kind, url: e.url, status: e.status, bytes, ttfbMs, queuedMs, downloadMs, throughputBps, duration, headroom, cached });
  }

  private durationOf(e: NetRequest): number | null {
    const path = stripQuery(e.url);
    if (e.range) {
      const ranged = this.durations.get(`${path}#${e.range.start}`);
      if (ranged !== undefined) return ranged;
    }
    const byUrl = this.durations.get(path) ?? this.durations.get(e.url);
    if (byUrl !== undefined) return byUrl;
    for (const matchers of this.mpds.values()) {
      for (const m of matchers) {
        const d = m.durationOf(e.url);
        if (d !== null) return d;
      }
    }
    return null;
  }

  /** Keeps segment matchers from a DASH manifest the page loaded. */
  private indexMpd(url: string, text: string): void {
    try {
      const mpd = parseMpd(text, url);
      if (mpd) setCapped(this.mpds, url, segmentMatchers(mpd), MAX_MPDS);
    } catch {
      // A manifest we can't read: segments stay without durations.
    }
  }

  /** Records segment durations from an HLS media playlist; returns its type. */
  private indexPlaylist(url: string, text: string): ManifestRow['playlistType'] {
    let parsed;
    try {
      parsed = parseHlsPlaylist(text);
    } catch {
      // Not a playlist, or one we can't read: keep the row without durations.
      return null;
    }
    if (parsed.type === 'master') return 'master';
    // Walk the text again for URIs, pairing each with its EXTINF duration.
    // Byte-range segments share a URI, so they are keyed by URI and offset.
    let pending: number | null = null;
    let range: { length: number; offset: number | null } | null = null;
    const nextOffset = new Map<string, number>();
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (line.startsWith('#EXTINF:')) {
        const d = Number(line.slice(8).split(',')[0]);
        pending = Number.isFinite(d) ? d : null;
      } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
        const [length, offset] = line.slice('#EXT-X-BYTERANGE:'.length).split('@').map(Number);
        range = Number.isFinite(length) ? { length: length as number, offset: offset !== undefined && Number.isFinite(offset) ? offset : null } : null;
      } else if (line && !line.startsWith('#') && pending !== null) {
        try {
          const path = stripQuery(new URL(line, url).toString());
          if (range) {
            // Without @offset, a range follows the previous one of the same URI.
            const offset = range.offset ?? nextOffset.get(path) ?? 0;
            nextOffset.set(path, offset + range.length);
            setCapped(this.durations, `${path}#${offset}`, pending, MAX_DURATIONS);
          } else {
            setCapped(this.durations, path, pending, MAX_DURATIONS);
          }
        } catch {
          // skip bad URI
        }
        pending = null;
        range = null;
      }
    }
    return 'media';
  }

  summary(): NetworkSummary {
    return {
      requestCount: this.requestCount,
      segmentCount: this.segmentCount,
      failedCount: this.failedCount,
      totalBytes: this.totalBytes,
      avgThroughputBps: this.busy.ms > 0 ? (this.bits * 1000) / this.busy.ms : null,
      medianTtfbMs: this.ttfbs.percentile(50),
      p95TtfbMs: this.ttfbs.percentile(95),
      medianQueuedMs: this.queued.percentile(50),
      p95DownloadMs: this.downloads.percentile(95),
      minHeadroom: this.minHeadroom,
      p10Headroom: this.headrooms.percentile(10),
      slowShare: this.timedSegments > 0 ? this.slowCount / this.timedSegments : null,
      slowCount: this.slowCount,
      cachedCount: this.cachedCount,
    };
  }

  snapshot(): NetworkSnapshot {
    return {
      origin: this.origin,
      manifests: this.manifests.toArray(),
      requests: this.requests.toArray(),
      summary: this.summary(),
    };
  }

  /** Counters to pass back to view() as what was sent. */
  get sent(): NetworkSent {
    return { requestId: this.requests.last()?.id ?? 0, manifestVersion: this.manifestVersion };
  }

  /** The changes since `sent`; with `sent` null, everything, replacing the panel's list. */
  view(sent: NetworkSent | null): NetworkView {
    const added: RequestRow[] = [];
    for (let i = this.requests.length - 1; i >= 0; i -= 1) {
      const row = this.requests.at(i) as RequestRow;
      if (sent && row.id <= sent.requestId) break;
      added.push(row);
    }
    added.reverse();
    const view: NetworkView = {
      replace: sent === null,
      added,
      firstRequestId: this.requests.first()?.id ?? null,
      summary: this.summary(),
    };
    if (!sent || sent.manifestVersion !== this.manifestVersion) view.manifests = this.manifests.toArray();
    return view;
  }
}
