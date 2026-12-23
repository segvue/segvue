import type { RequestOptions } from '@segvue/core';

/** Limits for manifest checks, so a slow server or a huge file can't hang one. */
export const FETCH_TIMEOUT_MS = 10_000;
export const MAX_MANIFEST_BYTES = 5 * 1024 * 1024;

export interface FetchedText {
  ok: boolean;
  status: number;
  text: string;
}

export class TooLargeError extends Error {
  constructor() {
    super('response too large');
  }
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
    if (!res.body) return { ok: true, status: res.status, text: await res.text() };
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
    return { ok: true, status: res.status, text: new TextDecoder().decode(bytes) };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}
