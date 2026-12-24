import type { RequestOptions } from '@segvue/core';

/** Limits for manifest checks, so a slow server or a huge file can't hang one. */
export const FETCH_TIMEOUT_MS = 10_000;
export const MAX_MANIFEST_BYTES = 5 * 1024 * 1024;

export interface FetchedText {
  ok: boolean;
  status: number;
  text: string;
  /** Where the response came from after redirects. */
  url?: string;
}

export class TooLargeError extends Error {
  constructor() {
    super('response too large');
  }
}

/** Reads a body, stopping as soon as more than `maxBytes` arrive, also when no Content-Length says so ahead. */
async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array> {
  if (!res.body) {
    const all = new Uint8Array(await res.arrayBuffer());
    if (all.byteLength > maxBytes) throw new TooLargeError();
    return all;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new TooLargeError();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Fetches a manifest as text, giving up after `timeoutMs` or once more than
 * `maxBytes` arrive, or when `signal` aborts. Rejects on a timeout, a
 * cancel, a network failure or a body over the limit.
 */
export async function fetchText(
  url: string,
  {
    timeoutMs = FETCH_TIMEOUT_MS,
    maxBytes = MAX_MANIFEST_BYTES,
    fetchFn = fetch,
    signal,
    request,
  }: { timeoutMs?: number; maxBytes?: number; fetchFn?: typeof fetch; signal?: AbortSignal; request?: RequestOptions } = {},
): Promise<FetchedText> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  // A newer check cancels this one's requests.
  const cancel = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener('abort', cancel);
  try {
    const res = await fetchFn(url, {
      cache: 'no-store',
      credentials: request?.cookies ? 'include' : 'omit',
      headers: request?.headers,
      signal: controller.signal,
    });
    if (!res.ok) return { ok: false, status: res.status, text: '' };
    const declared = Number(res.headers.get('content-length'));
    if (declared > maxBytes) throw new TooLargeError();
    const final = res.url || url;
    const bytes = await readCapped(res, maxBytes);
    return { ok: true, status: res.status, text: new TextDecoder().decode(bytes), url: final };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

/** Segments for the segment check: larger than manifests, so their own limits. */
export const SEGMENT_TIMEOUT_MS = 20_000;
export const MAX_SEGMENT_BYTES = 40 * 1024 * 1024;

/**
 * Fetches a segment (or a byte range of one) for the segment check, with the
 * stream's headers. Gives up past `maxBytes`, so one huge file can't hold the check.
 */
export async function fetchBytes(
  url: string,
  range: { length: number; offset: number } | null,
  { signal, request, fetchFn = fetch, maxBytes = MAX_SEGMENT_BYTES }: { signal?: AbortSignal; request?: RequestOptions; fetchFn?: typeof fetch; maxBytes?: number } = {},
): Promise<{ ok: boolean; status: number; bytes: Uint8Array }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEGMENT_TIMEOUT_MS);
  const cancel = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener('abort', cancel);
  try {
    const headers: Record<string, string> = { ...(request?.headers ?? {}) };
    if (range) headers.Range = `bytes=${range.offset}-${range.offset + range.length - 1}`;
    const res = await fetchFn(url, { cache: 'no-store', credentials: request?.cookies ? 'include' : 'omit', headers, signal: controller.signal });
    if (!res.ok) return { ok: false, status: res.status, bytes: new Uint8Array() };
    if (Number(res.headers.get('content-length')) > maxBytes) throw new TooLargeError();
    const buf = await readCapped(res, maxBytes);
    // A server that ignores Range sends the whole file; keep the part that was asked for.
    const bytes = range && res.status === 200 && buf.byteLength >= range.offset + range.length ? buf.subarray(range.offset, range.offset + range.length) : buf;
    return { ok: true, status: res.status, bytes };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}
