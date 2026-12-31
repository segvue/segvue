/**
 * Streams found on a web page: what the popup offers to open. Pure and
 * DOM-free; the extension gathers the raw facts in the page (video elements
 * and the page's Resource Timing entries) and hands them here.
 */
import { detectProtocol, isStreamUrl } from './detect';
import { classifyRequest } from './network';
import type { StreamProtocol } from './types';

/** A video element as the page shows it. */
export interface PageVideo {
  /** currentSrc, or src when nothing has loaded yet. A blob: address means the page feeds it through MSE. */
  src: string;
  playing: boolean;
  /** Picture size, 0 when unknown. */
  width: number;
  height: number;
}

/** One Resource Timing entry: an address the page loaded, and when (ms since the page started). */
export interface PageResource {
  name: string;
  startTime: number;
}

/** What one frame of the page holds. */
export interface PageScan {
  /** The frame's own address. */
  url: string;
  videos: PageVideo[];
  resources: PageResource[];
}

export interface PageStream {
  url: string;
  protocol: StreamProtocol;
  /** Where it was found: a video element's own source, or a playlist the page loaded. */
  from: 'video' | 'network';
  /** When the page last loaded it (ms since the page started); null for a video source. */
  lastLoaded: number | null;
  /** How many times the page loaded it: a live playlist reloads, a master playlist loads once. */
  loads: number;
  /**
   * The playlist this one most likely belongs to: an HLS playlist loaded once
   * and earlier, from this one's folder or above it, which may be the
   * multivariant playlist that lists it. Only a guess (two separate streams
   * can share a folder), so it is still offered, after the others.
   */
  under?: string;
}

/** How many playlists a network watch reads again from before it started. */
export const MAX_SEEDS = 8;

/**
 * The HLS playlists and DASH MPDs a page loaded (Resource Timing), each once
 * by its full address, in the order first loaded: the multivariant playlist,
 * which a player loads first and once, leads. At most `max`. A network watch
 * that starts after playback began reads these again, since the page won't
 * load them again (a VOD playlist, a live stream's multivariant one).
 */
export function loadedManifests(resources: readonly PageResource[], max: number = MAX_SEEDS): string[] {
  const first = new Map<string, number>();
  for (const r of resources) {
    const kind = classifyRequest(r.name, '');
    if (kind !== 'hlsManifest' && kind !== 'dashManifest') continue;
    const url = key(r.name);
    if (!/^https?:\/\//.test(url)) continue;
    const seen = first.get(url);
    if (seen === undefined || r.startTime < seen) first.set(url, r.startTime);
  }
  return [...first.entries()]
    .sort((a, b) => a[1] - b[1])
    .slice(0, max)
    .map(([url]) => url);
}

/** What the popup reads from the scan. */
export interface PageStreams {
  streams: PageStream[];
  /** Video elements on the page, and how many play through MSE (a blob: source, whose playlist only the network shows). */
  videoCount: number;
  mseVideos: number;
  playing: boolean;
  /**
   * The page's own origin first, then those its stream requests went to
   * (playlists, segments, keys), in the order first seen: the sites to ask
   * for, to see the page's stream requests. At most MAX_PAGE_ORIGINS.
   */
  origins: string[];
}

/** At most this many origins are asked for at once. */
export const MAX_PAGE_ORIGINS = 8;

function originOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}

/** At most this many streams are offered, newest first. */
export const MAX_PAGE_STREAMS = 8;

/** The address without its fragment, so the same playlist isn't listed twice. */
function key(url: string): string {
  const i = url.indexOf('#');
  return i < 0 ? url : url.slice(0, i);
}

/**
 * The HLS and DASH playlists a page plays or loaded, newest first. A playlist
 * that may be one the multivariant playlist lists (loaded later, from its
 * folder or below) comes after the others, marked `under` it: opening the
 * media playlist alone would lose the other renditions, but a separate stream
 * in the same folder (an ad before the feature) must still be found.
 */
export function pageStreams(scans: readonly PageScan[]): PageStreams {
  const found = new Map<string, PageStream>();
  let videoCount = 0;
  let mseVideos = 0;
  let playing = false;
  const origins: string[] = [];
  const addOrigin = (url: string) => {
    const o = originOf(url);
    if (o && !origins.includes(o) && origins.length < MAX_PAGE_ORIGINS) origins.push(o);
  };
  for (const scan of scans) addOrigin(scan.url);
  for (const scan of scans) {
    for (const v of scan.videos) {
      videoCount += 1;
      if (v.playing) playing = true;
      if (v.src.startsWith('blob:')) {
        mseVideos += 1;
        continue;
      }
      const protocol = isStreamUrl(v.src) ? detectProtocol(v.src) : null;
      if (!protocol) continue;
      addOrigin(v.src);
      const k = key(v.src);
      found.set(k, { url: k, protocol, from: 'video', lastLoaded: null, loads: 1 });
    }
    for (const r of scan.resources) {
      if (classifyRequest(r.name, '') !== null) addOrigin(r.name);
      if (!isStreamUrl(r.name)) continue;
      const protocol = detectProtocol(r.name);
      if (!protocol) continue;
      const k = key(r.name);
      const seen = found.get(k);
      if (seen) {
        if (seen.from === 'network') {
          seen.loads += 1;
          seen.lastLoaded = Math.max(seen.lastLoaded ?? 0, r.startTime);
        }
        continue;
      }
      found.set(k, { url: k, protocol, from: 'network', lastLoaded: r.startTime, loads: 1 });
    }
  }
  const all = [...found.values()];
  // An HLS playlist the page loaded once and first is most likely the multivariant one; the
  // playlists it lists sit in its folder or below it and load after it, so they are left out.
  const byTime = all.filter((s) => s.protocol === 'hls' && s.from === 'network').sort((x, y) => (x.lastLoaded ?? 0) - (y.lastLoaded ?? 0));
  for (const [i, top] of byTime.entries()) {
    if (top.under !== undefined || top.loads !== 1) continue;
    const dir = folderOf(top.url);
    for (const later of byTime.slice(i + 1)) if (later.under === undefined && later.url.startsWith(dir)) later.under = top.url;
  }
  const streams = all
    .sort((a, b) => rank(a) - rank(b) || (b.lastLoaded ?? 0) - (a.lastLoaded ?? 0))
    .slice(0, MAX_PAGE_STREAMS);
  return { streams, videoCount, mseVideos, playing, origins };
}

/** A video's own source comes first; then the playlists the network shows; then those that may belong to one of them. */
const rank = (s: PageStream): number => (s.from === 'video' ? 0 : s.under === undefined ? 1 : 2);

/** The folder part of an address, query and file name left out. */
function folderOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname.slice(0, u.pathname.lastIndexOf('/') + 1)}`;
  } catch {
    return url;
  }
}
