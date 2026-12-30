import { describe, expect, it } from 'vitest';
import type { NetRequest } from '@segvue/core';
import { ManifestBodies, MAX_BODY_CHARS, MAX_CONCURRENT, readTextCapped, TabOrder } from '../src/lib/manifest-bodies';

const req = (url: string, over: Partial<NetRequest> = {}): NetRequest => ({ url, status: 200, mimeType: '', startedAt: 0, time: 10, timings: {}, bytes: 0, ...over });

describe('copies of the manifests a page loads', () => {
  it('adds the text of a playlist or an MPD, and of nothing else', async () => {
    const asked: string[] = [];
    let t = 0;
    const b = new ManifestBodies(async (url) => (asked.push(url), `#EXTM3U ${url}`), () => t);
    expect((await b.withBody(req('https://cdn.example/a/index.m3u8'), 1)).content).toBe('#EXTM3U https://cdn.example/a/index.m3u8');
    t = 5000;
    expect((await b.withBody(req('https://cdn.example/a/manifest.mpd'), 1)).content).toBeDefined();
    expect((await b.withBody(req('https://cdn.example/a/seg_1.ts'), 1)).content).toBeUndefined();
    expect((await b.withBody(req('https://cdn.example/a/other.m3u8', { status: 404 }), 1)).content).toBeUndefined();
    expect(asked).toEqual(['https://cdn.example/a/index.m3u8', 'https://cdn.example/a/manifest.mpd']);
  });

  it('fetches the same address at most once a second, and gives up quietly', async () => {
    let t = 0;
    let n = 0;
    const b = new ManifestBodies(async () => {
      n += 1;
      if (n === 3) throw new Error('refused');
      return n === 4 ? 'x'.repeat(MAX_BODY_CHARS + 1) : 'text';
    }, () => t);
    const url = 'https://cdn.example/live/index.m3u8';
    expect((await b.withBody(req(url), 1)).content).toBe('text');
    t = 500;
    expect((await b.withBody(req(url), 1)).content).toBeUndefined();
    t = 1500;
    expect((await b.withBody(req(url), 1)).content).toBe('text');
    t = 3000;
    expect((await b.withBody(req(url), 1)).content).toBeUndefined();
    t = 4500;
    expect((await b.withBody(req(url), 1)).content).toBeUndefined();
    expect(n).toBe(4);
  });

  it('keeps each tab apart: the same address in another tab gets its own first copy', async () => {
    const b = new ManifestBodies(async () => 'text', () => 0);
    const url = 'https://cdn.example/vod/master.m3u8';
    const [one, two] = await Promise.all([b.withBody(req(url), 1), b.withBody(req(url), 2)]);
    expect([one.content, two.content]).toEqual(['text', 'text']);
    expect((await b.withBody(req(url), 1)).content).toBeUndefined();
    b.dropTab(1);
    expect((await b.withBody(req(url), 1)).content).toBe('text');
  });

  it('fetches only a few copies at once; the rest wait their turn', async () => {
    let running = 0;
    let most = 0;
    const releases: Array<() => void> = [];
    const b = new ManifestBodies(
      () =>
        new Promise<string>((done) => {
          running += 1;
          most = Math.max(most, running);
          releases.push(() => {
            running -= 1;
            done('text');
          });
        }),
      () => 0,
    );
    const all = Array.from({ length: MAX_CONCURRENT + 3 }, (_, i) => b.withBody(req(`https://cdn.example/s${i}/index.m3u8`), 1));
    for (let i = 0; i < 20; i += 1) {
      await new Promise((r) => setTimeout(r, 0));
      releases.shift()?.();
    }
    const done = await Promise.all(all);
    expect(done.every((r) => r.content === 'text')).toBe(true);
    expect(most).toBe(MAX_CONCURRENT);
  });
});

describe('a stop or another page', () => {
  it('drops the copies waiting for a turn and cancels those being fetched', async () => {
    let calls = 0;
    const signals: AbortSignal[] = [];
    const releases: Array<() => void> = [];
    const b = new ManifestBodies(
      (_url, signal) =>
        new Promise<string>((done) => {
          calls += 1;
          signals.push(signal);
          releases.push(() => done('text'));
        }),
      () => 0,
    );
    const r = (i: number) => ({ url: `https://cdn.example/s${i}/index.m3u8`, status: 200, mimeType: '', startedAt: 0, time: 1, timings: {}, bytes: 0 });
    const all = Array.from({ length: MAX_CONCURRENT + 1 }, (_, i) => b.withBody(r(i), 7));
    // Another tab's copy waits too, and is not touched.
    const other = b.withBody(r(99), 8);
    await new Promise((x) => setTimeout(x, 0));
    expect(calls).toBe(MAX_CONCURRENT);
    b.dropTab(7);
    expect(signals.every((s) => s.aborted)).toBe(true);
    releases.splice(0).forEach((f) => f());
    const done = await Promise.all(all);
    await new Promise((x) => setTimeout(x, 0));
    // Only the other tab's copy was fetched after the drop.
    expect(calls).toBe(MAX_CONCURRENT + 1);
    expect(done.every((x) => x.content === undefined)).toBe(true);
    releases.splice(0).forEach((f) => f());
    expect((await other).content).toBe('text');
  });
});

describe('reading a copy', () => {
  const body = (chunks: string[], headers: Record<string, string> = {}) =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(c) {
          for (const x of chunks) c.enqueue(new TextEncoder().encode(x));
          c.close();
        },
      }),
      { headers },
    );

  it('reads the whole text when it fits', async () => {
    expect(await readTextCapped(body(['#EXTM3U\n', '#EXT-X-VERSION:3\n']), 100)).toBe('#EXTM3U\n#EXT-X-VERSION:3\n');
  });

  it('stops as soon as the text is too long, and skips an answer that says it is', async () => {
    expect(await readTextCapped(body(['x'.repeat(60), 'x'.repeat(60), 'never read']), 100)).toBeNull();
    expect(await readTextCapped(body(['x'], { 'content-length': '999999' }), 100)).toBeNull();
    expect(await readTextCapped(new Response('gone', { status: 404 }), 100)).toBeNull();
  });
});

describe('the order requests reach a tab in', () => {
  it('keeps the finish order while a copy is being fetched', async () => {
    const order = new TabOrder();
    const sent: string[] = [];
    let release!: (r: NetRequest) => void;
    const slow = new Promise<NetRequest>((done) => (release = done));
    order.run(1, slow, (r) => sent.push(r.url));
    order.run(1, Promise.resolve(req('seg_0.ts')), (r) => sent.push(r.url));
    order.run(2, Promise.resolve(req('other-tab.ts')), (r) => sent.push(r.url));
    await new Promise((r) => setTimeout(r, 0));
    expect(sent).toEqual(['other-tab.ts']);
    release(req('index.m3u8'));
    await new Promise((r) => setTimeout(r, 0));
    expect(sent).toEqual(['other-tab.ts', 'index.m3u8', 'seg_0.ts']);
  });

  it('passes on nothing of the page before, once the tab loads another', async () => {
    const order = new TabOrder();
    const sent: string[] = [];
    let release!: (r: NetRequest) => void;
    order.run(1, new Promise<NetRequest>((done) => (release = done)), (r) => sent.push(r.url));
    order.drop(1);
    order.run(1, Promise.resolve(req('new-page.m3u8')), (r) => sent.push(r.url));
    await new Promise((r) => setTimeout(r, 0));
    release(req('old-page.m3u8'));
    await new Promise((r) => setTimeout(r, 0));
    expect(sent).toEqual(['new-page.m3u8']);
  });
});
