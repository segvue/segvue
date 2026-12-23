/**
 * How the stream was delivered, from what only the browser's network log
 * shows: which CDN answered, whether its cache had the segment, how long
 * playlists may be cached, the HTTP version, and the phases of each request.
 * Pure and DOM-free.
 */
import { median } from './stats';

/** Response headers worth keeping, lower case. Everything else (cookies included) is dropped. */
export const DELIVERY_HEADERS = [
  'age',
  'cache-control',
  'cdn-cache-control',
  'cf-cache-status',
  'cf-ray',
  'server',
  'via',
  'x-cache',
  'x-cache-status',
  'x-cache-hits',
  'x-served-by',
  'x-amz-cf-pop',
  'x-azure-ref',
  'x-akamai-request-id',
  'x-edge-location',
  'x-fastly-request-id',
  'cdn-cache',
  'x-proxy-cache',
] as const;

/** Keeps the delivery headers of a response; names are matched in any case. */
export function pickDeliveryHeaders(headers: ReadonlyArray<{ name: string; value: string }>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { name, value } of headers) {
    const key = name.toLowerCase();
    if ((DELIVERY_HEADERS as readonly string[]).includes(key)) out[key] = out[key] ? `${out[key]}, ${value}` : value;
  }
  return out;
}

export type CacheStatus = 'hit' | 'miss' | 'stale';

const HIT = /\b(?:TCP_)?(?:MEM_)?(?:REFRESH_)?HIT\b/i;
const MISS = /\bMISS\b|\bEXPIRED\b|\bBYPASS\b|\bDYNAMIC\b/i;
const STALE = /\bSTALE\b|\bUPDATING\b|\bREVALIDATED\b/i;

/**
 * Whether the edge cache had the response. Layered CDNs (a shield, then the
 * edge) list a value per layer, "MISS, HIT"; the last one is the edge that
 * answered the browser.
 */
export function cacheStatus(h: Readonly<Record<string, string>>): CacheStatus | null {
  const raw = h['cf-cache-status'] ?? h['x-cache'] ?? h['x-cache-status'] ?? h['cdn-cache'] ?? h['x-proxy-cache'];
  if (raw) {
    const last = raw.split(',').map((s) => s.trim()).filter(Boolean).pop() ?? raw;
    if (STALE.test(last)) return 'stale';
    if (HIT.test(last)) return 'hit';
    if (MISS.test(last)) return 'miss';
  }
  // Without a cache header, a positive Age still says the response came out of a cache.
  const age = Number(h.age);
  if (Number.isFinite(age) && age > 0) return 'hit';
  return null;
}

/** Which CDN answered, from headers only it sends. */
export function cdnOf(h: Readonly<Record<string, string>>): string | null {
  const server = (h.server ?? '').toLowerCase();
  const via = (h.via ?? '').toLowerCase();
  if (h['cf-ray'] || h['cf-cache-status'] || server.includes('cloudflare')) return 'Cloudflare';
  if (h['x-amz-cf-pop'] || via.includes('cloudfront') || /cloudfront/i.test(h['x-cache'] ?? '')) return 'CloudFront';
  if (h['x-fastly-request-id'] || /\bcache-[a-z]{3}-/i.test(h['x-served-by'] ?? '') || via.includes('varnish')) return 'Fastly';
  if (h['x-akamai-request-id'] || server.includes('akamai') || /TCP_\w+/.test(h['x-cache'] ?? '')) return 'Akamai';
  if (h['x-azure-ref']) return 'Azure Front Door';
  if (server.includes('google') || via.includes('google')) return 'Google Cloud CDN';
  if (server.includes('bunnycdn')) return 'Bunny';
  if (server.includes('ecacc') || server.includes('ecs (')) return 'Edgio';
  if (server.includes('nginx')) return 'nginx';
  return null;
}

/** max-age (or s-maxage for shared caches) from Cache-Control, seconds; null when the response sets none. */
export function maxAgeOf(h: Readonly<Record<string, string>>): number | null {
  const cc = (h['cdn-cache-control'] ?? h['cache-control'] ?? '').toLowerCase();
  if (/no-store|no-cache/.test(cc)) return 0;
  const m = /s-maxage=(\d+)/.exec(cc) ?? /max-age=(\d+)/.exec(cc);
  return m ? Number(m[1]) : null;
}

/** HAR timings split into the request's phases, in ms; -1 and missing count as 0. */
export interface RequestPhases {
  queued: number;
  dns: number;
  connect: number;
  tls: number;
  send: number;
  wait: number;
  receive: number;
}

const pos = (n: number | undefined) => (n !== undefined && n > 0 ? n : 0);

export function phasesOf(t: { blocked?: number; dns?: number; connect?: number; ssl?: number; send?: number; wait?: number; receive?: number }): RequestPhases {
  // In HAR, connect includes ssl.
  const tls = pos(t.ssl);
  return { queued: pos(t.blocked), dns: pos(t.dns), connect: Math.max(0, pos(t.connect) - tls), tls, send: pos(t.send), wait: pos(t.wait), receive: pos(t.receive) };
}

/** h1, h2 or h3 from HAR httpVersion (Chrome writes "http/1.1", "h2", "h3"). */
export function httpVersionOf(raw: string | undefined): string | null {
  const v = (raw ?? '').toLowerCase();
  if (!v) return null;
  if (v.includes('h3') || v.includes('quic')) return 'HTTP/3';
  if (v === 'h2' || v.includes('http/2')) return 'HTTP/2';
  if (v.includes('1.1') || v.includes('1.0')) return 'HTTP/1.1';
  return null;
}

/** What one request adds to the delivery figures. */
export interface DeliveryRequest {
  segment: boolean;
  cache: CacheStatus | null;
  cdn: string | null;
  http: string | null;
  phases: RequestPhases;
  ttfbMs: number;
  /** A live media playlist: its Cache-Control max-age and its target duration, seconds. */
  livePlaylist?: { maxAge: number | null; targetDuration: number | null };
  fromCache: boolean;
}

export interface DeliveryFigures {
  cdns: string[];
  hit: number;
  miss: number;
  stale: number;
  /** Segments whose cache status the headers didn't tell. */
  unknown: number;
  /** Hits over hits and misses (stale counts as a hit), 0 to 1; null below 5 known. */
  hitRatio: number | null;
  medianHitTtfbMs: number | null;
  medianMissTtfbMs: number | null;
  /** Longest Cache-Control max-age seen on a live media playlist, and its target duration. */
  playlistMaxAge: number | null;
  playlistTarget: number | null;
  /** HTTP versions, with how many requests used each. */
  http: Array<{ version: string; count: number }>;
  /** Network requests that opened a new connection (connect time above 0). */
  newConnections: number;
  networkRequests: number;
  medianDnsMs: number | null;
  medianConnectMs: number | null;
  medianTlsMs: number | null;
  medianWaitMs: number | null;
  medianReceiveMs: number | null;
}

const MAX_SAMPLES = 2000;

function pushCapped(list: number[], value: number): void {
  list.push(value);
  if (list.length > MAX_SAMPLES) list.shift();
}

const medianOf = (list: number[]) => (list.length ? median(list) : null);

/** Running delivery figures over the requests the panel saw. */
export class DeliveryStats {
  private cdns = new Map<string, number>();
  private hit = 0;
  private miss = 0;
  private stale = 0;
  private unknown = 0;
  private hitTtfb: number[] = [];
  private missTtfb: number[] = [];
  private playlistMaxAge: number | null = null;
  private playlistTarget: number | null = null;
  private http = new Map<string, number>();
  private newConnections = 0;
  private networkRequests = 0;
  private dns: number[] = [];
  private connect: number[] = [];
  private tls: number[] = [];
  private wait: number[] = [];
  private receive: number[] = [];

  add(r: DeliveryRequest): void {
    if (r.cdn) this.cdns.set(r.cdn, (this.cdns.get(r.cdn) ?? 0) + 1);
    if (r.livePlaylist && r.livePlaylist.maxAge !== null && r.livePlaylist.maxAge >= (this.playlistMaxAge ?? -1)) {
      this.playlistMaxAge = r.livePlaylist.maxAge;
      this.playlistTarget = r.livePlaylist.targetDuration;
    }
    // The browser's own cache tells nothing about the CDN or the connection.
    if (r.fromCache) return;
    this.networkRequests += 1;
    if (r.http) this.http.set(r.http, (this.http.get(r.http) ?? 0) + 1);
    if (r.phases.connect + r.phases.tls > 0) this.newConnections += 1;
    if (r.phases.dns > 0) pushCapped(this.dns, r.phases.dns);
    if (r.phases.connect > 0) pushCapped(this.connect, r.phases.connect);
    if (r.phases.tls > 0) pushCapped(this.tls, r.phases.tls);
    pushCapped(this.wait, r.phases.wait);
    pushCapped(this.receive, r.phases.receive);
    if (!r.segment) return;
    if (r.cache === 'hit') {
      this.hit += 1;
      pushCapped(this.hitTtfb, r.ttfbMs);
    } else if (r.cache === 'miss') {
      this.miss += 1;
      pushCapped(this.missTtfb, r.ttfbMs);
    } else if (r.cache === 'stale') this.stale += 1;
    else this.unknown += 1;
  }

  figures(): DeliveryFigures | null {
    if (this.networkRequests === 0 && this.cdns.size === 0) return null;
    const known = this.hit + this.miss + this.stale;
    return {
      cdns: [...this.cdns.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name),
      hit: this.hit,
      miss: this.miss,
      stale: this.stale,
      unknown: this.unknown,
      hitRatio: known >= 5 ? (this.hit + this.stale) / known : null,
      medianHitTtfbMs: medianOf(this.hitTtfb),
      medianMissTtfbMs: medianOf(this.missTtfb),
      playlistMaxAge: this.playlistMaxAge,
      playlistTarget: this.playlistTarget,
      http: [...this.http.entries()].sort((a, b) => b[1] - a[1]).map(([version, count]) => ({ version, count })),
      newConnections: this.newConnections,
      networkRequests: this.networkRequests,
      medianDnsMs: medianOf(this.dns),
      medianConnectMs: medianOf(this.connect),
      medianTlsMs: medianOf(this.tls),
      medianWaitMs: medianOf(this.wait),
      medianReceiveMs: medianOf(this.receive),
    };
  }
}

/** A live playlist cached longer than half its target duration reaches players late (Apple's HLS authoring rule). */
export function playlistCachedTooLong(f: Pick<DeliveryFigures, 'playlistMaxAge' | 'playlistTarget'>): boolean {
  return f.playlistMaxAge !== null && f.playlistTarget !== null && f.playlistMaxAge > f.playlistTarget / 2;
}
