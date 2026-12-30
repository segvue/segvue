import { classifyRequest, classifyResponse, type NetRequest } from '@segvue/core';

/**
 * webRequest gives no response body, so the playlists and MPDs a watched
 * page loads are fetched again by the extension, which may read them with
 * its site permission, and handed to the panel's reading with the request.
 * The copy is only read: segment lengths, renditions and live progress. It
 * isn't the page's own answer (a live window moves, a one-time signed address
 * can be refused, a player's own headers aren't sent), so its status is never
 * counted and a copy that can't be had leaves the request as it was.
 */

/** Bodies larger than this are left out, as the panel leaves them out. */
export const MAX_BODY_CHARS = 16_000_000;
export const FETCH_TIMEOUT_MS = 5000;
/** The same address fetched again sooner than this is left without a body, so a page reloading fast doesn't double its load. */
export const MIN_GAP_MS = 1000;
const MAX_REMEMBERED = 500;

/** Gets an address's text, or null when it can't be had. */
export type FetchText = (url: string, signal: AbortSignal) => Promise<string | null>;

export class ManifestBodies {
  private readonly lastFetch = new Map<string, number>();

  constructor(
    private readonly fetchText: FetchText,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** The request with the manifest's text added, when it is a manifest that came back with one and a copy could be had. */
  async withBody(r: NetRequest): Promise<NetRequest> {
    const kind = classifyRequest(r.url, r.mimeType);
    if ((kind !== 'hlsManifest' && kind !== 'dashManifest') || classifyResponse(r) !== 'media' || r.content !== undefined) return r;
    const t = this.now();
    const last = this.lastFetch.get(r.url);
    if (last !== undefined && t - last < MIN_GAP_MS) return r;
    this.lastFetch.delete(r.url);
    this.lastFetch.set(r.url, t);
    while (this.lastFetch.size > MAX_REMEMBERED) this.lastFetch.delete(this.lastFetch.keys().next().value as string);
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), FETCH_TIMEOUT_MS);
    try {
      const text = await this.fetchText(r.url, abort.signal);
      return text !== null && text.length <= MAX_BODY_CHARS ? { ...r, content: text } : r;
    } catch {
      return r;
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Passes each tab's requests on in the order they finished, though a
 * manifest's copy takes a while: a segment never reaches the reading before
 * the playlist that gives its length.
 */
export class TabOrder {
  private readonly tails = new Map<number, Promise<void>>();

  run(tabId: number, work: Promise<NetRequest>, send: (r: NetRequest) => void): void {
    const prev = this.tails.get(tabId) ?? Promise.resolve();
    const next = prev.then(() => work).then(send, () => undefined);
    this.tails.set(tabId, next);
    void next.then(() => {
      if (this.tails.get(tabId) === next) this.tails.delete(tabId);
    });
  }

  drop(tabId: number): void {
    this.tails.delete(tabId);
  }
}
