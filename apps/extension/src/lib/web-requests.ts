import { classifyRequest, pickDeliveryHeaders, type NetRequest } from '@segvue/core';

/**
 * Turns the webRequest events of one request into the core's NetRequest, the
 * same input the DevTools panel builds from HAR. webRequest reports only
 * requests to sites the extension was granted (and from a page it was
 * granted), and gives no body, no byte count and no DNS, connection or TLS
 * split: the size comes from Content-Length when there is one, and the
 * first-byte wait is the time from sending the headers to the response
 * starting. Only requests that belong to a stream are passed on.
 */

interface Base {
  requestId: string;
  url: string;
  tabId: number;
  timeStamp: number;
}
export interface HeaderLike {
  name: string;
  value?: string;
}
export type BeforeRequest = Base & { method?: string };
export type SendHeaders = Base & { requestHeaders?: HeaderLike[] };
export type HeadersReceived = Base & { statusCode: number; statusLine?: string; responseHeaders?: HeaderLike[] };
export type ResponseStarted = Base & { statusCode: number; fromCache: boolean };
export type Completed = Base & { statusCode: number; fromCache: boolean };
export type Redirect = Base & { statusCode: number; redirectUrl: string; fromCache: boolean };
export type Failed = Base & { error: string; fromCache?: boolean };

interface Pending {
  url: string;
  tabId: number;
  t0: number;
  tSend: number | null;
  tFirst: number | null;
  status: number;
  headers: HeaderLike[];
  range?: { start: number; end: number | null };
  cmcd?: Record<string, string>;
  fromCache: boolean;
  /** The tab's network watch the request belongs to; null while it can't be told yet (tentative). */
  watch: string | null;
  /**
   * Started while the background was still reading which tabs are watched:
   * only its timings are kept (no address, no headers) until that is known,
   * then it is dropped or kept as any other.
   */
  tentative: boolean;
}

/** Requests waiting for their end; past this the oldest are dropped, so a page that never finishes requests can't grow it. */
const MAX_PENDING = 2000;

const header = (list: readonly HeaderLike[], name: string): string | undefined => list.find((h) => h.name.toLowerCase() === name)?.value;

function rangeOf(value: string | undefined): Pending['range'] {
  const m = value ? /^bytes=(\d+)-(\d*)$/i.exec(value.trim()) : null;
  return m ? { start: Number(m[1]), end: m[2] ? Number(m[2]) : null } : undefined;
}

function cmcdOf(list: readonly HeaderLike[]): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const h of list) if (/^cmcd-/i.test(h.name) && h.value !== undefined) out[h.name] = h.value;
  return Object.keys(out).length ? out : undefined;
}

/**
 * Whether a tab's requests are wanted, asked as each request starts: the id of
 * the tab's network watch while it is watched, null when it isn't (the request
 * isn't kept at all), or undefined when it can't be told yet (the background
 * is still reading its state: only the request's timings are kept, no address
 * and no headers, and it is judged at its next event).
 */
export type WatchOf = (tabId: number) => string | null | undefined;

export class RequestTracker {
  private readonly pending = new Map<string, Pending>();

  /**
   * `done` gets each finished stream request with the tab it came from and the
   * network watch it belongs to.
   */
  constructor(
    private readonly done: (tabId: number, request: NetRequest, watch: string) => void,
    private readonly watching: WatchOf = () => 'w',
  ) {}

  get size(): number {
    return this.pending.size;
  }

  beforeRequest(d: BeforeRequest): void {
    // Requests that aren't a tab's (the extension's own, a service worker's) are left out.
    if (d.tabId < 0) return;
    // A tab nobody asked to watch: nothing of its requests is kept, not even for a moment.
    const watch = this.watching(d.tabId);
    if (watch === null) return;
    const tentative = watch === undefined;
    this.pending.set(d.requestId, { url: tentative ? '' : d.url, tabId: d.tabId, t0: d.timeStamp, tSend: null, tFirst: null, status: 0, headers: [], fromCache: false, watch: watch ?? null, tentative });
    while (this.pending.size > MAX_PENDING) this.pending.delete(this.pending.keys().next().value as string);
  }

  /**
   * The request's entry, once it is known to be a watched tab's: a tentative
   * one is decided as soon as the background can tell, and dropped if the tab
   * isn't watched. 'hold' while it still can't tell: only timings may be noted.
   */
  private entry(d: Base): Pending | 'hold' | null {
    const p = this.pending.get(d.requestId);
    if (!p) return null;
    if (!p.tentative) return p;
    const watch = this.watching(p.tabId);
    if (watch === undefined) return 'hold';
    if (watch === null) {
      this.pending.delete(d.requestId);
      return null;
    }
    p.tentative = false;
    p.watch = watch;
    p.url = d.url;
    return p;
  }

  /** Timings of a request that is still tentative. */
  private held(d: Base): Pending | undefined {
    return this.pending.get(d.requestId);
  }

  sendHeaders(d: SendHeaders): void {
    const e = this.entry(d);
    if (e === 'hold') {
      this.held(d)!.tSend = d.timeStamp;
      return;
    }
    if (!e) return;
    const p = e;
    p.tSend = d.timeStamp;
    const headers = d.requestHeaders ?? [];
    p.range = rangeOf(header(headers, 'range'));
    p.cmcd = cmcdOf(headers);
  }

  headersReceived(d: HeadersReceived): void {
    const e = this.entry(d);
    if (e === 'hold') {
      this.held(d)!.status = d.statusCode;
      return;
    }
    if (!e) return;
    const p = e;
    p.status = d.statusCode;
    p.headers = d.responseHeaders ?? [];
  }

  responseStarted(d: ResponseStarted): void {
    const e = this.entry(d);
    const p = e === 'hold' ? this.held(d) : e;
    if (!p) return;
    p.tFirst ??= d.timeStamp;
    p.status = d.statusCode;
    p.fromCache = d.fromCache;
  }

  /** A redirect ends this hop as its own 3xx answer; the request goes on under the same id to the new address. */
  beforeRedirect(d: Redirect): void {
    const e = this.entry(d);
    if (e === 'hold') {
      // This hop can't be told yet: the next one starts over, still tentative.
      const h = this.held(d)!;
      this.pending.set(d.requestId, { ...h, t0: d.timeStamp, tSend: null, tFirst: null, status: 0 });
      return;
    }
    if (!e) return;
    const p = e;
    p.status = d.statusCode;
    p.fromCache = d.fromCache;
    this.finish(d.requestId, p, d.timeStamp, false);
    this.pending.set(d.requestId, { url: d.redirectUrl, tabId: p.tabId, t0: d.timeStamp, tSend: null, tFirst: null, status: 0, headers: [], fromCache: false, watch: p.watch, tentative: false });
  }

  completed(d: Completed): void {
    const p = this.settled(d);
    if (!p) return;
    p.status = d.statusCode;
    p.fromCache = d.fromCache;
    this.finish(d.requestId, p, d.timeStamp, false);
  }

  errorOccurred(d: Failed): void {
    const p = this.settled(d);
    if (!p) return;
    // The page calling a request off (a player dropping a segment) is a cancel, not a failure.
    const cancelled = d.error === 'net::ERR_ABORTED';
    p.status = 0;
    this.finish(d.requestId, p, d.timeStamp, cancelled);
  }

  /** The entry of a request that ends now; one that still can't be told is dropped. */
  private settled(d: Base): Pending | null {
    const e = this.entry(d);
    if (e === 'hold') {
      this.pending.delete(d.requestId);
      return null;
    }
    return e;
  }

  /** Keeps only the requests of tabs `keep` says are watched; the rest go at once. */
  retain(keep: (tabId: number) => boolean): void {
    for (const [id, p] of this.pending) if (!keep(p.tabId)) this.pending.delete(id);
  }

  /** Forgets the requests of a tab that closed or loaded another page. */
  /** The watches the tab's requests on their way belong to (null: not decided yet), one entry per request. */
  watchesOf(tabId: number): Array<string | null> {
    return [...this.pending.values()].filter((p) => p.tabId === tabId).map((p) => p.watch);
  }

  /** Forgets the requests on their way that belong to one network watch of the tab (it ended). */
  dropWatch(tabId: number, watch: string): void {
    for (const [id, p] of this.pending) if (p.tabId === tabId && p.watch === watch) this.pending.delete(id);
  }

  dropTab(tabId: number): void {
    for (const [id, p] of this.pending) if (p.tabId === tabId) this.pending.delete(id);
  }

  private finish(id: string, p: Pending, tEnd: number, cancelled: boolean): void {
    this.pending.delete(id);
    const mimeType = (header(p.headers, 'content-type') ?? '').split(';')[0]!.trim();
    const length = Number(header(p.headers, 'content-length'));
    const bytesKnown = Number.isFinite(length) && length >= 0 && header(p.headers, 'content-length') !== undefined;
    const bytes = bytesKnown ? length : 0;
    if (classifyRequest(p.url, mimeType, bytesKnown ? bytes : undefined) === null) return;
    const tSend = p.tSend ?? p.t0;
    const tFirst = p.tFirst ?? tEnd;
    const responseHeaders = pickDeliveryHeaders(p.headers.map((h) => ({ name: h.name, value: h.value ?? '' })));
    const request: NetRequest = {
      url: p.url,
      status: p.status,
      mimeType,
      startedAt: p.t0,
      time: Math.max(0, tEnd - p.t0),
      timings: { blocked: Math.max(0, tSend - p.t0), send: 0, wait: Math.max(0, tFirst - tSend), receive: Math.max(0, tEnd - tFirst) },
      bytes,
      ...(bytesKnown ? {} : { bytesUnknown: true }),
      ...(p.fromCache ? { fromCache: true } : {}),
      ...(p.range ? { range: p.range } : {}),
      ...(p.cmcd ? { cmcdHeaders: p.cmcd } : {}),
      ...(Object.keys(responseHeaders).length ? { responseHeaders } : {}),
      ...(cancelled ? { cancelled: true } : {}),
    };
    if (p.watch !== null) this.done(p.tabId, request, p.watch);
  }
}
