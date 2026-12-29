import { describe, expect, it } from 'vitest';
import type { NetRequest } from '@segvue/core';
import { RequestTracker } from '../src/lib/web-requests';

function track() {
  const out: Array<[number, NetRequest]> = [];
  const t = new RequestTracker((tab, r) => out.push([tab, r]));
  return { t, out };
}

const base = (id: string, url: string, timeStamp: number) => ({ requestId: id, url, tabId: 3, timeStamp });

describe('webRequest events into one request', () => {
  it('builds the timings, size and delivery headers of a segment', () => {
    const { t, out } = track();
    const url = 'https://cdn.example/live/seg_1.ts';
    t.beforeRequest(base('1', url, 1000));
    t.sendHeaders({ ...base('1', url, 1010), requestHeaders: [{ name: 'Range', value: 'bytes=0-999' }, { name: 'CMCD-Session', value: 'sid="a"' }] });
    t.headersReceived({ ...base('1', url, 1150), statusCode: 206, responseHeaders: [{ name: 'Content-Type', value: 'video/mp2t' }, { name: 'Content-Length', value: '1000' }, { name: 'X-Cache', value: 'HIT' }, { name: 'Set-Cookie', value: 'x' }] });
    t.responseStarted({ ...base('1', url, 1160), statusCode: 206, fromCache: false });
    t.completed({ ...base('1', url, 1400), statusCode: 206, fromCache: false });
    expect(out).toEqual([
      [
        3,
        {
          url,
          status: 206,
          mimeType: 'video/mp2t',
          startedAt: 1000,
          time: 400,
          timings: { blocked: 10, send: 0, wait: 150, receive: 240 },
          bytes: 1000,
          range: { start: 0, end: 999 },
          cmcdHeaders: { 'CMCD-Session': 'sid="a"' },
          responseHeaders: { 'x-cache': 'HIT' },
        },
      ],
    ]);
    expect(t.size).toBe(0);
  });

  it('marks a size it was not told, and leaves out what is not a stream request', () => {
    const { t, out } = track();
    for (const [id, url] of [['1', 'https://cdn.example/a/seg_2.m4s'], ['2', 'https://site.example/logo.png']] as const) {
      t.beforeRequest(base(id, url, 0));
      t.completed({ ...base(id, url, 50), statusCode: 200, fromCache: false });
    }
    expect(out.map(([, r]) => [r.url, r.bytesUnknown])).toEqual([['https://cdn.example/a/seg_2.m4s', true]]);
  });

  it('tells a cancel from a failure, and ends a redirect hop as its own answer', () => {
    const { t, out } = track();
    t.beforeRequest(base('1', 'https://cdn.example/seg_3.ts', 0));
    t.errorOccurred({ ...base('1', 'https://cdn.example/seg_3.ts', 20), error: 'net::ERR_ABORTED' });
    t.beforeRequest(base('2', 'https://cdn.example/seg_4.ts', 0));
    t.errorOccurred({ ...base('2', 'https://cdn.example/seg_4.ts', 20), error: 'net::ERR_CONNECTION_RESET' });
    t.beforeRequest(base('3', 'https://a.example/m.m3u8', 0));
    t.beforeRedirect({ ...base('3', 'https://a.example/m.m3u8', 10), statusCode: 302, redirectUrl: 'https://b.example/m.m3u8', fromCache: false });
    t.completed({ ...base('3', 'https://b.example/m.m3u8', 30), statusCode: 200, fromCache: true });
    expect(out.map(([, r]) => [r.url, r.status, r.cancelled ?? false, r.fromCache ?? false])).toEqual([
      ['https://cdn.example/seg_3.ts', 0, true, false],
      ['https://cdn.example/seg_4.ts', 0, false, false],
      ['https://a.example/m.m3u8', 302, false, false],
      ['https://b.example/m.m3u8', 200, false, true],
    ]);
  });

  it("ignores requests that aren't a tab's, and forgets a tab's on request", () => {
    const { t, out } = track();
    t.beforeRequest({ requestId: '1', url: 'https://cdn.example/seg_5.ts', tabId: -1, timeStamp: 0 });
    t.beforeRequest(base('2', 'https://cdn.example/seg_6.ts', 0));
    t.dropTab(3);
    t.completed({ ...base('1', 'https://cdn.example/seg_5.ts', 9), statusCode: 200, fromCache: false });
    t.completed({ ...base('2', 'https://cdn.example/seg_6.ts', 9), statusCode: 200, fromCache: false });
    expect(out).toEqual([]);
  });
});
