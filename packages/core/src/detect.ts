import type { StreamProtocol } from './types';

/**
 * Guesses the stream protocol from a URL's path.
 * Returns null when the path has no known manifest extension.
 */
export function detectProtocol(url: string): StreamProtocol | null {
  let path: string;
  try {
    path = new URL(url).pathname.toLowerCase();
  } catch {
    return null;
  }
  if (path.endsWith('.m3u8') || path.endsWith('.m3u')) return 'hls';
  if (path.endsWith('.mpd')) return 'dash';
  return null;
}

/** True for absolute http(s) URLs. */
export function isStreamUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Origins of the given URLs as host-permission match patterns
 * (e.g. `https://cdn.example.com/*`), de-duplicated, http(s) only.
 */
export function originPatterns(urls: readonly string[]): string[] {
  const out = new Set<string>();
  for (const url of urls) {
    try {
      const u = new URL(url);
      if (u.protocol === 'http:' || u.protocol === 'https:') out.add(`${u.protocol}//${u.hostname}/*`);
    } catch {
      // ignore unparsable URLs
    }
  }
  return [...out];
}
