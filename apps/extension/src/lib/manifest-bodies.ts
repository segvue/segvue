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
/** The same address fetched again for the same tab sooner than this is left without a body, so a page reloading fast doesn't double its load. */
export const MIN_GAP_MS = 1000;
/** At most this many copies are fetched at once, for all tabs together; more wait their turn. */
export const MAX_CONCURRENT = 4;
/** Requests waiting for a turn beyond this are passed on without a body. */
export const MAX_WAITING = 32;
const MAX_REMEMBERED = 500;

/** Gets an address's text, or null when it can't be had. */
export type FetchText = (url: string, signal: AbortSignal) => Promise<string | null>;

/**
 * Reads a response's text, stopping as soon as it passes `max` characters
 * (null then), so a huge answer is never held whole. A declared length over
 * the limit isn't read at all.
 */
export async function readTextCapped(response: Response, max: number = MAX_BODY_CHARS): Promise<string | null> {
  if (!response.ok) return null;
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max * 4) return null;
  if (!response.body) {
    const text = await response.text();
    return text.length <= max ? text : null;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (text.length > max) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
  }
  text += decoder.decode();
  return text.length <= max ? text : null;
}

export class ManifestBodies {
  /** When each tab last had a copy of each address. */
  private readonly lastFetch = new Map<string, number>();
  private running = 0;
  /** Copies waiting for a turn; `go` false means the tab was dropped while it waited. */
  private readonly waiting: Array<{ tabId: number; go: (run: boolean) => void }> = [];
  /** The copies being fetched, per tab, so a stop or another page cancels them. */
  private readonly inFlight = new Map<number, Set<AbortController>>();
  /** Bumped when a tab is dropped: a copy begun before is never handed on. */
  private readonly generation = new Map<number, number>();

  constructor(
    private readonly fetchText: FetchText,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** The request with the manifest's text added, when it is a manifest that came back with one and a copy could be had. */
  async withBody(r: NetRequest, tabId: number): Promise<NetRequest> {
    const kind = classifyRequest(r.url, r.mimeType);
    if ((kind !== 'hlsManifest' && kind !== 'dashManifest') || classifyResponse(r) !== 'media' || r.content !== undefined) return r;
    // Per tab: another tab's watch reads its own copy, so a page in one tab never keeps another from its first one.
    const key = `${tabId} ${r.url}`;
    const t = this.now();
    const last = this.lastFetch.get(key);
    if (last !== undefined && t - last < MIN_GAP_MS) return r;
    if (this.running >= MAX_CONCURRENT && this.waiting.length >= MAX_WAITING) return r;
    this.lastFetch.delete(key);
    this.lastFetch.set(key, t);
    while (this.lastFetch.size > MAX_REMEMBERED) this.lastFetch.delete(this.lastFetch.keys().next().value as string);
    const gen = this.generation.get(tabId) ?? 0;
    if (!(await this.turn(tabId))) return r;
    // Dropped between the turn being given and now: give the turn back unused.
    if ((this.generation.get(tabId) ?? 0) !== gen) {
      this.release();
      return r;
    }
    const abort = new AbortController();
    const mine = this.inFlight.get(tabId) ?? new Set<AbortController>();
    mine.add(abort);
    this.inFlight.set(tabId, mine);
    const timer = setTimeout(() => abort.abort(), FETCH_TIMEOUT_MS);
    try {
      const text = await this.fetchText(r.url, abort.signal);
      if (abort.signal.aborted || (this.generation.get(tabId) ?? 0) !== gen) return r;
      return text !== null && text.length <= MAX_BODY_CHARS ? { ...r, content: text } : r;
    } catch {
      return r;
    } finally {
      clearTimeout(timer);
      mine.delete(abort);
      if (!mine.size) this.inFlight.delete(tabId);
      this.release();
    }
  }

  /**
   * The tab was stopped, closed or loads another page: its addresses are
   * forgotten, the copies waiting for a turn are never fetched, and those
   * being fetched are cancelled.
   */
  dropTab(tabId: number): void {
    this.generation.set(tabId, (this.generation.get(tabId) ?? 0) + 1);
    const prefix = `${tabId} `;
    for (const key of [...this.lastFetch.keys()]) if (key.startsWith(prefix)) this.lastFetch.delete(key);
    for (let i = this.waiting.length - 1; i >= 0; i -= 1) {
      const w = this.waiting[i]!;
      if (w.tabId !== tabId) continue;
      this.waiting.splice(i, 1);
      w.go(false);
    }
    for (const abort of this.inFlight.get(tabId) ?? []) abort.abort();
  }

  /** Waits for a free slot; false when the tab was dropped while waiting. */
  private turn(tabId: number): Promise<boolean> {
    if (this.running < MAX_CONCURRENT) {
      this.running += 1;
      return Promise.resolve(true);
    }
    return new Promise((resolve) => this.waiting.push({ tabId, go: resolve }));
  }

  /** Hands the slot to the next waiting copy, or frees it. */
  private release(): void {
    const next = this.waiting.shift();
    if (next) next.go(true);
    else this.running -= 1;
  }
}

/**
 * Passes each tab's requests on in the order they finished, though a
 * manifest's copy takes a while: a segment never reaches the reading before
 * the playlist that gives its length. When the tab loads another page
 * (drop), the requests still on their way are the old page's, and none of
 * them is passed on.
 */
export class TabOrder {
  private readonly tails = new Map<number, Promise<void>>();
  private readonly generation = new Map<number, number>();

  run(tabId: number, work: Promise<NetRequest>, send: (r: NetRequest) => void): void {
    const gen = this.generation.get(tabId) ?? 0;
    const prev = this.tails.get(tabId) ?? Promise.resolve();
    const next = prev
      .then(() => work)
      .then(
        (r) => {
          if ((this.generation.get(tabId) ?? 0) === gen) send(r);
        },
        () => undefined,
      );
    this.tails.set(tabId, next);
    void next.then(() => {
      if (this.tails.get(tabId) === next) this.tails.delete(tabId);
    });
  }

  drop(tabId: number): void {
    this.tails.delete(tabId);
    this.generation.set(tabId, (this.generation.get(tabId) ?? 0) + 1);
  }
}
