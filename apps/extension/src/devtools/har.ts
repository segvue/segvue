import { classifyRequest, pickDeliveryHeaders, type NetRequest } from '@segvue/core';
import type { Browser } from 'wxt/browser';

export type HarEntry = Browser.devtools.network.Request;

function getContent(entry: HarEntry): Promise<string | undefined> {
  return new Promise((resolve) => {
    entry.getContent((content: string, encoding: string) => {
      if (!content) return resolve(undefined);
      if (encoding === 'base64') {
        try {
          const bytes = Uint8Array.from(atob(content), (c) => c.charCodeAt(0));
          return resolve(new TextDecoder().decode(bytes));
        } catch {
          return resolve(undefined);
        }
      }
      resolve(content);
    });
  });
}

/**
 * Keeps only stream requests; reads the body of manifests (segments are
 * skipped). `readBody` false skips the body too, for older copies of a playlist.
 */
export async function toNetRequest(entry: HarEntry, readBody = true): Promise<NetRequest | null> {
  const url = entry.request.url;
  const mimeType = entry.response.content?.mimeType ?? '';
  const size = entry.response.content?.size ?? -1;
  const status = entry.response.status;
  const kind = classifyRequest(url, mimeType, size > 0 ? size : undefined);
  // A refused request may be a key the page's playlist names; the model decides, and drops the rest.
  if (!kind && status !== 401 && status !== 403) return null;
  // CMCD sent as headers: keep only those, the rest of the request headers aren't needed.
  const cmcdHeaders = Object.fromEntries((entry.request.headers ?? []).filter((h) => /^cmcd-/i.test(h.name)).map((h) => [h.name, h.value]));
  // Only the response headers about caching and the CDN; cookies and the rest are never kept.
  const responseHeaders = pickDeliveryHeaders(entry.response.headers ?? []);
  const httpVersion = entry.response.httpVersion || undefined;
  // Chrome marks responses from its own cache with _fromCache.
  const fromCache = (entry as { _fromCache?: string })._fromCache !== undefined;
  // A request the page called off shows status 0 with Chrome's net::ERR_ABORTED; it is a cancel, not a failure.
  const cancelled = status === 0 && /ERR_ABORTED/.test(String((entry as { _error?: unknown })._error ?? ''));
  return {
    ...(Object.keys(cmcdHeaders).length ? { cmcdHeaders } : {}),
    ...(Object.keys(responseHeaders).length ? { responseHeaders } : {}),
    ...(httpVersion ? { httpVersion } : {}),
    ...(fromCache ? { fromCache } : {}),
    ...(cancelled ? { cancelled } : {}),
    url,
    status,
    mimeType,
    startedAt: Date.parse(entry.startedDateTime),
    time: entry.time,
    timings: entry.timings,
    bytes: size > 0 ? size : Math.max(0, entry.response.bodySize),
    // Only manifests are read: never a segment, and never a key file, which is a secret.
    content: (kind === 'hlsManifest' || kind === 'dashManifest') && readBody ? await getContent(entry) : undefined,
  };
}

/**
 * For the requests made before the panel opened: the index of the newest entry
 * for each URL. Live playlists reload every few seconds, and only the newest
 * copy of each is worth reading.
 */
export function newestPerUrl(entries: readonly HarEntry[]): Set<number> {
  const newest = new Map<string, number>();
  entries.forEach((entry, i) => newest.set(entry.request.url, i));
  return new Set(newest.values());
}
