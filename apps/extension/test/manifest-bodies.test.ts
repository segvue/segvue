import { describe, expect, it } from 'vitest';
import type { NetRequest } from '@segvue/core';
import { ManifestBodies, MAX_BODY_CHARS, TabOrder } from '../src/lib/manifest-bodies';

const req = (url: string, over: Partial<NetRequest> = {}): NetRequest => ({ url, status: 200, mimeType: '', startedAt: 0, time: 10, timings: {}, bytes: 0, ...over });

describe('copies of the manifests a page loads', () => {
  it('adds the text of a playlist or an MPD, and of nothing else', async () => {
    const asked: string[] = [];
    let t = 0;
    const b = new ManifestBodies(async (url) => (asked.push(url), `#EXTM3U ${url}`), () => t);
    expect((await b.withBody(req('https://cdn.example/a/index.m3u8'))).content).toBe('#EXTM3U https://cdn.example/a/index.m3u8');
    t = 5000;
    expect((await b.withBody(req('https://cdn.example/a/manifest.mpd'))).content).toBeDefined();
    expect((await b.withBody(req('https://cdn.example/a/seg_1.ts'))).content).toBeUndefined();
    expect((await b.withBody(req('https://cdn.example/a/other.m3u8', { status: 404 }))).content).toBeUndefined();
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
    expect((await b.withBody(req(url))).content).toBe('text');
    t = 500;
    expect((await b.withBody(req(url))).content).toBeUndefined();
    t = 1500;
    expect((await b.withBody(req(url))).content).toBe('text');
    t = 3000;
    expect((await b.withBody(req(url))).content).toBeUndefined();
    t = 4500;
    expect((await b.withBody(req(url))).content).toBeUndefined();
    expect(n).toBe(4);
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
});
