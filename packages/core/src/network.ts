import { MpdParseCache } from './mpd-cache';
import type { Observed } from './types';
import { observedOf, widen, type Span } from './window';
import { LiveTracker, type LiveFigures } from './live-tracker';
import { dashLiveWindows, DashTimeNumbering } from './dash-live';
import { playlistKey } from './token';
import { CmcdStats, formatCmcd, parseCmcd, type CmcdFigures } from './cmcd';
import { parseHlsPlaylist } from './hls-playlist';
import { segmentMatchers, type DashManifest, type DashSegmentMatcher } from './dash-mpd';
import { RingBuffer, setCapped } from './ring';
import { classifyResponse, emptyResponseCounts, type ResponseCounts } from './response';
import { SegmentStats } from './metrics/segment-stats';
import { cacheStatus, cdnOf, DeliveryStats, httpVersionOf, maxAgeOf, phasesOf, type CacheStatus, type DeliveryFigures, type RequestPhases } from './delivery';

/**
 * Model for the DevTools panel: requests that another page's player made,
 * as reported by chrome.devtools.network (HAR entries). DOM-free, runs in the core worker.
 */

/** 'key' is an HLS AES-128 key file; counted, but never listed or read. */
export type RequestKind = 'hlsManifest' | 'dashManifest' | 'segment' | 'key';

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
  /** The request's CMCD-* headers, when it had any. */
  cmcdHeaders?: Record<string, string>;
  /** Response headers about caching and the CDN, lower-case names (see DELIVERY_HEADERS). */
  responseHeaders?: Record<string, string>;
  /** HAR httpVersion, such as "h2". */
  httpVersion?: string;
  /** The page called the request off before it was answered (DevTools reports status 0). */
  cancelled?: boolean;
  /**
   * The size wasn't reported (webRequest gives no byte count, only a
   * Content-Length header when there is one): `bytes` is 0 and the request
   * is left out of throughput, but still counts for timing and headroom.
   */
  bytesUnknown?: boolean;
  /**
   * A copy of a playlist the page loaded before the network was watched:
   * only read (its renditions and segment lengths), never counted as a
   * request, a delivery or a manifest row.
   */
  seed?: boolean;
}

export interface RequestRow {
  /** Stable id for list keys. */
  id: number;
  /** When the request began, wall-clock ms (since 1970); shown against the window's start. */
  at: number;
  kind: RequestKind;
  url: string;
  status: number;
  /** The page called it off; such a row has status 0 but isn't a failure. */
  cancelled?: true;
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
  /** Counted in the timing figures: it brought media, from the network, whole. */
  timed?: boolean;
  /** CMCD the request carried, as text, and how many problems it has. */
  cmcd?: { text: string; problems: number; mode: 'query' | 'header' };
  /** Whether the CDN's cache had it, from the response headers. */
  cache?: CacheStatus;
  /** HTTP version, such as HTTP/2. */
  http?: string;
  /** The request's phases, in ms. */
  phases?: RequestPhases;
}

export interface ManifestRow {
  /** Stable id for list keys. */
  id: number;
  /** When the request began, wall-clock ms (since 1970). */
  at: number;
  kind: 'hlsManifest' | 'dashManifest';
  url: string;
  status: number;
  cancelled?: true;
  bytes: number;
  /** HLS: master or media playlist. */
  playlistType: 'master' | 'media' | null;
}

export interface NetworkSummary extends LiveFigures {
  requestCount: number;
  segmentCount: number;
  failedCount: number;
  /** Failed requests by status over the whole session (0 is no answer), most first; the request list keeps only the newest. */
  failedStatuses?: Array<{ status: number; count: number }>;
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
  /** CMCD the page's player sends, over manifest and segment requests; null when none does. */
  cmcd: CmcdFigures | null;
  /** CDN, cache and connection figures; null before any request. */
  delivery: DeliveryFigures | null;
  /** HLS AES-128 key file requests, and those that failed. */
  keyCount: number;
  keyFailCount: number;
  /** Stream requests the server refused with 401 or 403. */
  authFailCount: number;
  /** Segment requests answered 425 (Too Early), and how many came in a row since the last segment that brought media. */
  tooEarlyCount?: number;
  tooEarlyRun?: number;
  /** Segment requests by what their answer means; they add up to all segment requests. */
  segmentAnswers?: ResponseCounts;
  /** Whether a manifest the page loaded was live; null before one was read. */
  streamLive?: boolean | null;
  /**
   * The video rendition of the segments received, by the manifests' own
   * declarations: the newest one's bitrate and height, and how often it
   * changed (and of those, to a lower bitrate). What was received, not what the
   * player showed. Absent until a received segment could be matched to one.
   */
  receivedBitrate?: number | null;
  receivedWidth?: number | null;
  receivedHeight?: number | null;
  receivedSwitches?: number;
  receivedDownswitches?: number;
}

/** A video rendition as a manifest declares it. */
interface Rendition {
  bandwidth: number | null;
  width: number | null;
  height: number | null;
}

export interface NetworkSnapshot {
  /** The window the requests cover; null before any. */
  observed: Observed | null;
  manifests: ManifestRow[];
  requests: RequestRow[];
  summary: NetworkSummary;
}

/**
 * What the DevTools panel draws, sent by the worker: the requests added since
 * the last view, the manifests when they changed, and the summary.
 */
export interface NetworkView {
  /** The window the requests cover, from the session (null before any request). */
  observed?: Observed | null;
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
/** Total size of the kept manifest bodies, in characters: a few large live MPDs would otherwise fill hundreds of MB. */
const MAX_BODY_CHARS = 16_000_000;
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

/**
 * Decides whether a request belongs to a stream, and how. `bytes`, when known,
 * lets a tiny binary response count as an AES-128 key file (16 bytes).
 */
export function classifyRequest(url: string, mimeType: string, bytes?: number): RequestKind | null {
  const path = pathOf(url);
  if (path.endsWith('.key')) return 'key';
  if (path.endsWith('.m3u8') || path.endsWith('.m3u') || /mpegurl/i.test(mimeType)) return 'hlsManifest';
  if (path.endsWith('.mpd') || /dash\+xml/i.test(mimeType)) return 'dashManifest';
  if (MANIFEST_MIME.test(mimeType)) return 'hlsManifest';
  if (SEGMENT_EXT.test(path)) return 'segment';
  if (SEGMENT_MIME.test(mimeType) && !/^(text|application\/json)/i.test(mimeType) && /\/(seg|chunk|frag|media|video|audio)/i.test(path)) {
    return 'segment';
  }
  if (bytes !== undefined && bytes > 0 && bytes <= MAX_KEY_BYTES && (mimeType === '' || /octet-stream|binary/i.test(mimeType))) return 'key';
  return null;
}

/** A key file is 16 bytes; a little more allows for odd servers, far less than any segment. */
const MAX_KEY_BYTES = 64;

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
  /** Reuse the parse of an MPD that comes back unchanged; every receipt is still observed. */
  reuseMpdParse?: boolean;
}

export class NetworkModel {
  /** The earliest start and latest end of the requests taken in, whatever order they arrived in. */
  private span: Span | null = null;
  private manifests = new RingBuffer<ManifestRow>(MAX_MANIFESTS);
  private requests: RingBuffer<RequestRow>;
  private manifestVersion = 0;
  /**
   * Segment URL (without query) -> media duration, from captured HLS media
   * playlists. Byte-range segments are keyed as URL#offset.
   */
  private durations = new Map<string, number>();
  /** HLS: segment path (with #offset for byte ranges) -> the media playlist that listed it. */
  private segmentPlaylist = new Map<string, string>();
  /** HLS: media playlist path -> its variant in a multivariant playlist. */
  private variants = new Map<string, Rendition>();
  private received: Rendition | null = null;
  private receivedSwitches = 0;
  private receivedDownswitches = 0;
  /** Segment matchers from captured DASH manifests, by manifest URL. */
  private mpds = new Map<string, DashSegmentMatcher[]>();
  /** Captured manifest bodies by URL, for checks without refetching. */
  private readonly bodies = new Map<string, string>();
  private bodyChars = 0;
  /** AES-128 key URLs (without query) named by captured playlists, so a refused key is still known as one. */
  private readonly keyUrls = new Map<string, true>();
  private readonly maxRequests: number;
  private readonly reuseMpdParse: boolean;
  private mpdCache: MpdParseCache;

  // Running totals that survive trimming.
  private requestCount = 0;
  private segmentCount = 0;
  private failedCount = 0;
  private readonly failedByStatus = new Map<number, number>();
  private keyCount = 0;
  private keyFailCount = 0;
  private authFailCount = 0;
  private totalBytes = 0;
  /** Download figures, computed the same way as on the player page. */
  private stats = new SegmentStats();
  private cachedCount = 0;
  private cmcd = new CmcdStats();
  private delivery = new DeliveryStats();
  /** How the page's live playlists move from load to load. */
  private live = new LiveTracker();
  private tooEarlyCount = 0;
  private segmentAnswers = emptyResponseCounts();
  private tooEarlyRun = 0;
  private streamLive: boolean | null = null;
  /** Numbers of $Time$ segments, kept from one MPD load to the next. */
  private dashNumbering = new DashTimeNumbering();
  /** Ids for manifest and request rows, stable for list keys. */
  private seq = 0;

  constructor(options: NetworkModelOptions = {}) {
    this.maxRequests = options.maxRequests ?? 2000;
    this.reuseMpdParse = options.reuseMpdParse ?? true;
    this.mpdCache = new MpdParseCache(this.reuseMpdParse);
    this.requests = new RingBuffer(this.maxRequests);
  }

  reset(): void {
    // Ids keep counting up so rows from before and after a reset never share a key.
    const seq = this.seq;
    const manifestVersion = this.manifestVersion;
    Object.assign(this, new NetworkModel({ maxRequests: this.maxRequests, reuseMpdParse: this.reuseMpdParse }));
    this.seq = seq;
    this.manifestVersion = manifestVersion + 1;
  }

  bodyFor(url: string): string | undefined {
    return this.bodies.get(url);
  }

  /** Total characters of the kept manifest bodies. */
  get keptBodyChars(): number {
    return this.bodyChars;
  }

  /**
   * Keeps a manifest body for checks, newest last, within a count and a total
   * size; the oldest go first. A body larger than the whole budget isn't kept,
   * and its check fetches the manifest again.
   */
  private keepBody(url: string, text: string): void {
    this.dropBody(url);
    if (text.length > MAX_BODY_CHARS) return;
    this.bodies.set(url, text);
    this.bodyChars += text.length;
    while (this.bodies.size > MAX_BODIES || this.bodyChars > MAX_BODY_CHARS) {
      const oldest = this.bodies.keys().next();
      if (oldest.done) break;
      this.dropBody(oldest.value);
    }
  }

  private dropBody(url: string): void {
    const old = this.bodies.get(url);
    if (old === undefined) return;
    this.bodies.delete(url);
    this.bodyChars -= old.length;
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
    const kind = this.keyUrls.has(stripQuery(e.url)) ? 'key' : classifyRequest(e.url, e.mimeType, e.bytes);
    if (!kind) return;
    if (e.seed) {
      // Read for what it declares, with no time of its own: it says nothing about the network.
      if (e.content === undefined || (kind !== 'hlsManifest' && kind !== 'dashManifest')) return;
      this.keepBody(e.url, e.content);
      if (kind === 'hlsManifest') this.indexPlaylist(e.url, e.content, null);
      else this.indexMpd(e.url, e.content, null);
      return;
    }
    const t = e.startedAt;
    this.span = widen(this.span, t, t + Math.max(0, e.time));
    this.requestCount += 1;
    const answer = classifyResponse(e);
    const failed = answer === 'failed';
    // Only a 2xx with a body brings media; 204, 304, other 3xx, 425 and a cancel aren't failures, but bring no segment either.
    const noMedia = answer !== 'media';
    if (failed) {
      this.failedCount += 1;
      this.failedByStatus.set(e.status, (this.failedByStatus.get(e.status) ?? 0) + 1);
    }
    if (e.status === 401 || e.status === 403) this.authFailCount += 1;
    if (kind === 'key') {
      this.keyCount += 1;
      if (failed) this.keyFailCount += 1;
      return;
    }
    const bytes = Math.max(0, e.bytes);
    this.totalBytes += bytes;
    const cmcd = parseCmcd(e.url, e.cmcdHeaders);
    this.cmcd.add(cmcd);
    const headers = e.responseHeaders ?? {};
    const cache = cacheStatus(headers);
    const http = httpVersionOf(e.httpVersion);
    const phases = phasesOf(e.timings);
    const fromCache = e.fromCache === true;

    if (kind !== 'segment') {
      let playlistType: ManifestRow['playlistType'] = null;
      let live: { targetDuration: number | null } | null = null;
      if (e.content !== undefined) {
        this.keepBody(e.url, e.content);
        if (kind === 'hlsManifest') ({ playlistType, live } = this.indexPlaylist(e.url, e.content, noMedia || fromCache ? null : t));
        else this.indexMpd(e.url, e.content, noMedia || fromCache ? null : t);
      }
      this.delivery.add({
        segment: false,
        cache,
        cdn: cdnOf(headers),
        http,
        phases,
        ttfbMs: ttfbFromTimings(e.timings),
        fromCache,
        ...(live && !noMedia ? { livePlaylist: { maxAge: maxAgeOf(headers), targetDuration: live.targetDuration } } : {}),
      });
      this.manifests.push({ id: ++this.seq, at: t, kind, url: e.url, status: e.status, ...(answer === 'cancelled' ? { cancelled: true as const } : {}), bytes, playlistType });
      this.manifestVersion += 1;
      return;
    }

    const cached = fromCache;
    const queuedMs = queuedFromTimings(e.timings);
    const downloadMs = Math.max(0, e.time - queuedMs);
    const ttfbMs = Math.min(downloadMs, ttfbFromTimings(e.timings));
    // A cached response says nothing about the network: keep the row, leave it out of the figures.
    // Nor does a low-latency DASH segment read while it was being made: its time includes the encoder's.
    const timed = !noMedia && !cached && !this.chunkedSegment(e.url);
    const bytesKnown = e.bytesUnknown !== true;
    const throughputBps = downloadMs > 0 && timed && bytesKnown ? (bytes * 8 * 1000) / downloadMs : null;
    const duration = this.durationOf(e);

    this.segmentAnswers[answer] += 1;
    if (!noMedia) this.segmentCount += 1;
    if (!noMedia) {
      const rendition = this.renditionOf(e);
      if (rendition) this.receivedSegment(rendition);
    }
    if (answer === 'tooEarly') {
      this.tooEarlyCount += 1;
      this.tooEarlyRun += 1;
    } else if (!noMedia) this.tooEarlyRun = 0;
    if (cached) this.cachedCount += 1;
    if (!noMedia) this.delivery.add({ segment: true, cache, cdn: cdnOf(headers), http, phases, ttfbMs, fromCache });
    const headroom = timed ? this.stats.add({ startMs: e.startedAt + queuedMs, ttfbMs, downloadMs, bytes, duration, queuedMs, ...(bytesKnown ? {} : { bytesKnown: false }) }) : null;

    this.requests.push({
      id: ++this.seq,
      at: t,
      kind,
      url: e.url,
      status: e.status,
      ...(answer === 'cancelled' ? { cancelled: true as const } : {}),
      bytes,
      ttfbMs,
      queuedMs,
      downloadMs,
      throughputBps,
      duration,
      headroom,
      cached,
      timed,
      ...(cmcd ? { cmcd: { text: formatCmcd(cmcd.data), problems: cmcd.problems.length, mode: cmcd.mode } } : {}),
      ...(cache ? { cache } : {}),
      ...(http ? { http } : {}),
      ...(cached ? {} : { phases }),
    });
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
        const d = m.durationOf(e.url, e.range?.start);
        if (d !== null) return d;
      }
    }
    return null;
  }

  /** The video rendition a segment belongs to, by the manifests read; null for audio, text or one not matched. */
  private renditionOf(e: NetRequest): Rendition | null {
    const path = stripQuery(e.url);
    const playlist = (e.range ? this.segmentPlaylist.get(`${path}#${e.range.start}`) : undefined) ?? this.segmentPlaylist.get(path);
    if (playlist !== undefined) return this.variants.get(playlist) ?? null;
    for (const matchers of this.mpds.values()) {
      for (const m of matchers) {
        if (m.durationOf(e.url, e.range?.start) === null) continue;
        return m.rendition?.video ? { bandwidth: m.rendition.bandwidth, width: m.rendition.width, height: m.rendition.height } : null;
      }
    }
    return null;
  }

  /** A received segment of a known video rendition: a change of bitrate from the one before is a switch. */
  private receivedSegment(r: Rendition): void {
    const last = this.received;
    if (last && r.bandwidth !== null && last.bandwidth !== null && r.bandwidth !== last.bandwidth) {
      this.receivedSwitches += 1;
      if (r.bandwidth < last.bandwidth) this.receivedDownswitches += 1;
    }
    this.received = r;
  }

  /** Once any manifest reads as live, the session is live; until then the newest one decides. */
  private noteLive(live: boolean): void {
    if (this.streamLive !== true) this.streamLive = live;
  }

  /** The segment belongs to a low-latency MPD that offers segments before they're whole. */
  private chunkedSegment(url: string): boolean {
    for (const matchers of this.mpds.values()) {
      for (const m of matchers) if (m.chunked && m.durationOf(url) !== null) return true;
    }
    return false;
  }

  /** Matchers built once per parse, so an MPD that comes back unchanged reuses them with its parse. */
  private readonly matchers = new WeakMap<DashManifest, DashSegmentMatcher[]>();
  private matchersOf(mpd: DashManifest): DashSegmentMatcher[] {
    let m = this.matchers.get(mpd);
    if (!m) {
      m = segmentMatchers(mpd);
      this.matchers.set(mpd, m);
    }
    return m;
  }

  /** Keeps segment matchers from a DASH manifest the page loaded, and follows a live one from load to load. */
  private indexMpd(url: string, text: string, t: number | null = null): void {
    try {
      const mpd = this.mpdCache.parse(text, url);
      if (!mpd) return;
      this.noteLive(mpd.type === 'dynamic');
      setCapped(this.mpds, url, this.matchersOf(mpd), MAX_MPDS);
      if (t !== null) for (const w of dashLiveWindows(mpd, this.dashNumbering, `${playlistKey(url)} `)) this.live.observe(t, `${playlistKey(url)} ${w.key}`, w.first, w.last, w.segmentDuration);
    } catch {
      // A manifest we can't read: segments stay without durations.
    }
  }

  /** Records segment durations from an HLS media playlist; returns its type, and its target duration when it is live. */
  private indexPlaylist(url: string, text: string, t: number | null = null): { playlistType: ManifestRow['playlistType']; live: { targetDuration: number | null } | null } {
    let parsed;
    try {
      parsed = parseHlsPlaylist(text);
    } catch {
      // Not a playlist, or one we can't read: keep the row without durations.
      return { playlistType: null, live: null };
    }
    if (parsed.type === 'master') {
      for (const v of parsed.variants) {
        try {
          setCapped(this.variants, stripQuery(new URL(v.uri, url).toString()), { bandwidth: v.averageBandwidth ?? v.bandwidth, width: v.width, height: v.height }, MAX_DURATIONS);
        } catch {
          // A variant URI that doesn't resolve can't be matched to its playlist anyway.
        }
      }
      return { playlistType: 'master', live: null };
    }
    const playlistPath = stripQuery(url);
    for (const seg of parsed.segments) {
      if (seg.key?.method !== 'AES-128' || !seg.key.uri) continue;
      try {
        setCapped(this.keyUrls, stripQuery(new URL(seg.key.uri, url).toString()), true, MAX_DURATIONS);
      } catch {
        // A key URI that doesn't resolve can't be matched to a request anyway.
      }
    }
    const live = !parsed.endList && parsed.playlistType?.toUpperCase() !== 'VOD' ? { targetDuration: parsed.targetDuration } : null;
    this.noteLive(live !== null);
    // Loads may arrive in any order (the tracker drops a load older than the newest it has); a cached copy says nothing about the server, so it's left out by the caller's t.
    if (live && t !== null && parsed.segments.length) {
      this.live.observe(t, playlistKey(url), parsed.mediaSequence, parsed.mediaSequence + parsed.segments.length - 1, parsed.targetDuration);
    }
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
            setCapped(this.segmentPlaylist, `${path}#${offset}`, playlistPath, MAX_DURATIONS);
          } else {
            setCapped(this.durations, path, pending, MAX_DURATIONS);
            setCapped(this.segmentPlaylist, path, playlistPath, MAX_DURATIONS);
          }
        } catch {
          // skip bad URI
        }
        pending = null;
        range = null;
      }
    }
    return { playlistType: 'media', live };
  }

  summary(): NetworkSummary {
    return {
      ...this.live.figures(),
      requestCount: this.requestCount,
      segmentCount: this.segmentCount,
      failedCount: this.failedCount,
      failedStatuses: [...this.failedByStatus.entries()].map(([status, count]) => ({ status, count })).sort((a, b) => b.count - a.count),
      totalBytes: this.totalBytes,
      ...this.stats.figures(),
      cachedCount: this.cachedCount,
      cmcd: this.cmcd.figures(),
      delivery: this.delivery.figures(),
      keyCount: this.keyCount,
      keyFailCount: this.keyFailCount,
      authFailCount: this.authFailCount,
      tooEarlyCount: this.tooEarlyCount,
      segmentAnswers: { ...this.segmentAnswers },
      tooEarlyRun: this.tooEarlyRun,
      streamLive: this.streamLive,
      ...(this.received
        ? {
            receivedBitrate: this.received.bandwidth,
            receivedWidth: this.received.width,
            receivedHeight: this.received.height,
            receivedSwitches: this.receivedSwitches,
            receivedDownswitches: this.receivedDownswitches,
          }
        : {}),
    };
  }

  snapshot(): NetworkSnapshot {
    return {
      observed: this.observed,
      manifests: this.manifests.toArray(),
      requests: this.requests.toArray(),
      summary: this.summary(),
    };
  }

  /** The window the requests cover, from the earliest start (wall clock) to the latest end; null before any. */
  get observed(): Observed | null {
    return observedOf(this.span);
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
