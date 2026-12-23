import { NotHlsError, parseHlsPlaylist } from './hls-playlist';
import { RollingValues } from './stats';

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
  ttfbMs: number;
  downloadMs: number;
  throughputBps: number | null;
  /** Media duration from a captured HLS playlist, when known. */
  duration: number | null;
  headroom: number | null;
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
  avgThroughputBps: number | null;
  medianTtfbMs: number | null;
  p95DownloadMs: number | null;
  minHeadroom: number | null;
  slowCount: number;
}

export interface NetworkSnapshot {
  origin: number | null;
  manifests: ManifestRow[];
  requests: RequestRow[];
  summary: NetworkSummary;
}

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

/** Time to first byte from HAR timings: everything before `receive`. */
export function ttfbFromTimings(timings: NetRequest['timings']): number {
  return pos(timings.blocked) + pos(timings.dns) + pos(timings.connect) + pos(timings.send) + pos(timings.wait);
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
  private manifests: ManifestRow[] = [];
  private requests: RequestRow[] = [];
  /** Segment URL (without query) -> media duration, from captured HLS media playlists. */
  private durations = new Map<string, number>();
  /** Captured manifest bodies by URL, for checks without refetching. */
  private readonly bodies = new Map<string, string>();
  private readonly maxRequests: number;

  // Running totals that survive trimming.
  private requestCount = 0;
  private segmentCount = 0;
  private failedCount = 0;
  private totalBytes = 0;
  private bits = 0;
  private downloadMs = 0;
  private ttfbs = new RollingValues(5000);
  private downloads = new RollingValues(5000);
  /** Ids for manifest and request rows, stable for list keys. */
  private seq = 0;
  private minHeadroom: number | null = null;
  private slowCount = 0;

  constructor(options: NetworkModelOptions = {}) {
    this.maxRequests = options.maxRequests ?? 2000;
  }

  reset(): void {
    // Ids keep counting up so rows from before and after a reset never share a key.
    const seq = this.seq;
    Object.assign(this, new NetworkModel({ maxRequests: this.maxRequests }));
    this.seq = seq;
  }

  bodyFor(url: string): string | undefined {
    return this.bodies.get(url);
  }

  push(entries: readonly NetRequest[]): void {
    for (const e of entries) this.add(e);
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
        this.bodies.set(e.url, e.content);
        if (kind === 'hlsManifest') playlistType = this.indexPlaylist(e.url, e.content);
      }
      this.manifests.push({ id: ++this.seq, t, kind, url: e.url, status: e.status, bytes, playlistType });
      if (this.manifests.length > 500) this.manifests.splice(0, this.manifests.length - 500);
      return;
    }

    const ttfbMs = Math.min(e.time, ttfbFromTimings(e.timings));
    const downloadMs = Math.max(0, e.time);
    const throughputBps = downloadMs > 0 && !failed ? (bytes * 8 * 1000) / downloadMs : null;
    const duration = this.durations.get(stripQuery(e.url)) ?? this.durations.get(e.url) ?? null;
    const headroom = duration !== null && downloadMs > 0 && !failed ? (duration * 1000) / downloadMs : null;

    if (!failed) {
      this.segmentCount += 1;
      this.ttfbs.push(ttfbMs);
      this.downloads.push(downloadMs);
      if (downloadMs > 0) {
        this.bits += bytes * 8;
        this.downloadMs += downloadMs;
      }
    }
    if (headroom !== null) {
      this.minHeadroom = this.minHeadroom === null ? headroom : Math.min(this.minHeadroom, headroom);
      if (headroom < 1) this.slowCount += 1;
    }

    this.requests.push({ id: ++this.seq, t, kind, url: e.url, status: e.status, bytes, ttfbMs, downloadMs, throughputBps, duration, headroom });
    if (this.requests.length > this.maxRequests) this.requests.splice(0, this.requests.length - this.maxRequests);
  }

  /** Records segment durations from an HLS media playlist; returns its type. */
  private indexPlaylist(url: string, text: string): ManifestRow['playlistType'] {
    let parsed;
    try {
      parsed = parseHlsPlaylist(text);
    } catch (err) {
      if (err instanceof NotHlsError) return null;
      throw err;
    }
    if (parsed.type === 'master') return 'master';
    // Walk the text again for URIs, pairing each with its EXTINF duration.
    let pending: number | null = null;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (line.startsWith('#EXTINF:')) {
        const d = Number(line.slice(8).split(',')[0]);
        pending = Number.isFinite(d) ? d : null;
      } else if (line && !line.startsWith('#') && pending !== null) {
        try {
          this.durations.set(stripQuery(new URL(line, url).toString()), pending);
        } catch {
          // skip bad URI
        }
        pending = null;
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
      avgThroughputBps: this.downloadMs > 0 ? (this.bits * 1000) / this.downloadMs : null,
      medianTtfbMs: this.ttfbs.percentile(50),
      p95DownloadMs: this.downloads.percentile(95),
      minHeadroom: this.minHeadroom,
      slowCount: this.slowCount,
    };
  }

  snapshot(): NetworkSnapshot {
    return {
      origin: this.origin,
      manifests: [...this.manifests],
      requests: [...this.requests],
      summary: this.summary(),
    };
  }
}
