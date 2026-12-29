import { parseMpd, type DashManifest } from './dash-mpd';
import { setCapped } from './ring';

/**
 * A live MPD often comes back unchanged every few seconds. Its parse is kept
 * and reused while the text and the address it was read from stay the same;
 * every receipt is still observed by the caller, because when an MPD arrives
 * is what tells a stalled live stream from a running one.
 *
 * - The key is the address: relative segment paths resolve against it, so the
 *   same text from another address is parsed again.
 * - A session reset drops the cache with the rest of the session.
 * - At most `max` addresses are kept, the oldest dropped first.
 * - `enabled` false parses every time, so the reuse can be turned off on its own.
 *
 * The parse it returns is shared: callers read it and never change it.
 */
export class MpdParseCache {
  private readonly entries = new Map<string, { text: string; mpd: DashManifest | null }>();
  private hitCount = 0;

  constructor(
    private readonly enabled = true,
    private readonly max = 8,
  ) {}

  /** Parses `text` read from `url`, or returns the parse of the same text from the same address. Throws as parseMpd does. */
  parse(text: string, url: string): DashManifest | null {
    if (!this.enabled) return parseMpd(text, url);
    const kept = this.entries.get(url);
    if (kept && kept.text === text) {
      this.hitCount += 1;
      setCapped(this.entries, url, kept, this.max);
      return kept.mpd;
    }
    const mpd = parseMpd(text, url);
    setCapped(this.entries, url, { text, mpd }, this.max);
    return mpd;
  }

  /** Receipts answered from the cache, for tests and measurements. */
  get hits(): number {
    return this.hitCount;
  }

  get size(): number {
    return this.entries.size;
  }
}
