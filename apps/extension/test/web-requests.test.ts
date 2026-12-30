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

describe('only the requests of a watched tab', () => {
  it('keeps nothing of a tab not watched, and passes on the network watch a request started under', () => {
    const out: Array<[number, string, string]> = [];
    const gens = new Map<number, string | null | undefined>([[3, null], [4, 'w2']]);
    const t = new RequestTracker((tab, r, gen) => out.push([tab, r.url, gen]), (tab) => gens.get(tab));
    const seg = (id: string, tabId: number, ts: number) => ({ requestId: id, url: `https://cdn.example/s/seg_${id}.ts`, tabId, timeStamp: ts });
    t.beforeRequest(seg('1', 3, 0));
    expect(t.size).toBe(0);
    t.beforeRequest(seg('2', 4, 0));
    // Watching starts on tab 3 while its request was already on its way: still left out.
    gens.set(3, 'w7');
    for (const [id, tab] of [['1', 3], ['2', 4]] as const) {
      t.headersReceived({ ...seg(id, tab, 10), statusCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'video/mp2t' }] });
      t.completed({ ...seg(id, tab, 20), statusCode: 200, fromCache: false });
    }
    expect(out).toEqual([[4, 'https://cdn.example/s/seg_2.ts', 'w2']]);
  });
});

describe('requests started while the background read its state', () => {
  const seg = (id: string, tabId: number, ts: number) => ({ requestId: id, url: `https://cdn.example/s/seg_${id}.ts?token=SECRET`, tabId, timeStamp: ts });

  it('keeps only their timings, no address or header, until it is known whether the tab is watched', () => {
    const out: Array<[number, NetRequest, string]> = [];
    let ready = false;
    const t = new RequestTracker((tab, r, gen) => out.push([tab, r, gen]), (tab) => (!ready ? undefined : tab === 4 ? 'w1' : null));
    t.beforeRequest(seg('1', 3, 0));
    t.beforeRequest(seg('2', 4, 0));
    t.sendHeaders({ ...seg('2', 4, 5), requestHeaders: [{ name: 'Cookie', value: 'c=1' }] });
    expect(JSON.stringify((t as unknown as { pending: Map<string, unknown> }).pending.get('2'))).not.toContain('SECRET');
    ready = true;
    for (const [id, tab] of [['1', 3], ['2', 4]] as const) {
      t.headersReceived({ ...seg(id, tab, 10), statusCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'video/mp2t' }] });
      t.completed({ ...seg(id, tab, 20), statusCode: 200, fromCache: false });
    }
    // The watched tab's request is kept from its next event, with its timings; the other one is gone.
    expect(out.map(([tab, r, gen]) => [tab, r.url, r.startedAt, r.timings.blocked, gen])).toEqual([[4, 'https://cdn.example/s/seg_2.ts?token=SECRET', 0, 5, 'w1']]);
    expect(t.size).toBe(0);
  });

  it('drops a request that ends before it can be told', () => {
    const out: unknown[] = [];
    const t = new RequestTracker(() => out.push(1), () => undefined);
    t.beforeRequest(seg('1', 4, 0));
    t.completed({ ...seg('1', 4, 20), statusCode: 200, fromCache: false });
    expect([out.length, t.size]).toEqual([0, 0]);
  });

  it('drops those of tabs not watched once the state is known', () => {
    const t = new RequestTracker(() => undefined, () => undefined);
    t.beforeRequest(seg('1', 3, 0));
    t.beforeRequest(seg('2', 4, 0));
    expect(t.size).toBe(2);
    t.retain((tab) => tab === 4);
    expect(t.size).toBe(1);
  });
});
