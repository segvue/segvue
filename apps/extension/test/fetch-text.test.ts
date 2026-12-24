import { describe, expect, it } from 'vitest';
import { fetchBytes, fetchText, TooLargeError } from '../src/worker/fetch-text';

const bodyOf = (text: string, headers: Record<string, string> = {}) => async () => new Response(text, { status: 200, headers });

describe('fetchText', () => {
  it('returns the text of a small response', async () => {
    const res = await fetchText('https://a/x.m3u8', { fetchFn: bodyOf('#EXTM3U') as typeof fetch });
    expect(res).toEqual({ ok: true, status: 200, text: '#EXTM3U', url: 'https://a/x.m3u8' });
  });

  it('gives the address after redirects, for relative links', async () => {
    const fetchFn = (async () => {
      const r = new Response('#EXTM3U');
      Object.defineProperty(r, 'url', { value: 'https://edge/live/x.m3u8' });
      return r;
    }) as typeof fetch;
    expect((await fetchText('https://a/x.m3u8', { fetchFn })).url).toBe('https://edge/live/x.m3u8');
  });

  it('stops a segment past its limit even without a Content-Length', async () => {
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        sent += 1;
        if (sent > 5) c.close();
        else c.enqueue(new Uint8Array(8));
      },
    });
    const fetchFn = (async () => new Response(body)) as typeof fetch;
    await expect(fetchBytes('https://a/s.ts', null, { fetchFn, maxBytes: 8 })).rejects.toBeInstanceOf(TooLargeError);
    expect(sent).toBeLessThan(5);
  });

  it('returns the status of a failed response', async () => {
    const fetchFn = (async () => new Response('', { status: 404 })) as typeof fetch;
    expect(await fetchText('https://a/x.m3u8', { fetchFn })).toEqual({ ok: false, status: 404, text: '' });
  });

  it('stops reading past the size limit', async () => {
    await expect(fetchText('https://a/x.m3u8', { maxBytes: 4, fetchFn: bodyOf('0123456789') as typeof fetch })).rejects.toBeInstanceOf(TooLargeError);
  });

  it('refuses a declared size over the limit before reading', async () => {
    const fetchFn = bodyOf('x', { 'content-length': '999' }) as typeof fetch;
    await expect(fetchText('https://a/x.m3u8', { maxBytes: 10, fetchFn })).rejects.toBeInstanceOf(TooLargeError);
  });

  it('gives up after the timeout', async () => {
    const fetchFn = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))) as typeof fetch;
    await expect(fetchText('https://a/x.m3u8', { timeoutMs: 20, fetchFn })).rejects.toThrow('aborted');
  });
});

describe('fetchText cancel', () => {
  it('stops when the caller cancels', async () => {
    const fetchFn = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('cancelled'))))) as typeof fetch;
    const controller = new AbortController();
    const pending = fetchText('https://a/x.m3u8', { fetchFn, signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toThrow('cancelled');
  });
});
