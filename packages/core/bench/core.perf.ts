import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Aggregator, NetworkModel, assessPlayback, verdictOf, assessNetwork, networkVerdictOf } from '../src';

const gc = (globalThis as any).gc as (() => void) | undefined;
const heap = () => { gc?.(); gc?.(); return process.memoryUsage().heapUsed; };
const out: Record<string, unknown> = {};

function playerEvents(seconds: number) {
  const ev: any[] = [{ type: 'session', t: 0, url: 'https://cdn.example/live/master.m3u8', protocol: 'hls', engine: 'hls.js' }];
  ev.push({ type: 'manifest', t: 50, tRequest: 0 });
  for (let s = 0; s < seconds; s += 0.5) {
    const t = s * 1000;
    ev.push({ type: 'sample', t, position: s, bufferAhead: 12, playing: true, levelBitrate: 3_200_000, bwEstimate: 9_000_000, droppedFrames: Math.floor(s / 60), totalFrames: Math.floor(s * 30), liveLatency: 8, targetLatency: 6, latencyBasis: 'edge' });
    if (s % 2 === 0) {
      const sn = s / 2;
      ev.push({ type: 'segment', t: t + 400, kind: 'main', level: 3, duration: 2, bytes: 800_000, tRequest: t, tFirstByte: t + 40, tEnd: t + 400, start: s, sn, url: `https://cdn.example/live/v3/${sn}.ts` });
      ev.push({ type: 'segment', t: t + 200, kind: 'audio', level: 0, duration: 2, bytes: 32_000, tRequest: t, tFirstByte: t + 30, tEnd: t + 200, start: s, sn, url: `https://cdn.example/live/a/${sn}.aac` });
      ev.push({ type: 'playlist', t: t + 10, key: 'level:3', live: true, targetDuration: 2, firstSequence: Math.max(0, sn - 5), lastSequence: sn });
    }
    if (s % 600 === 300) ev.push({ type: 'stallStart', t, position: s }, { type: 'stallEnd', t: t + 900, position: s });
  }
  return ev;
}

it('player core: 2 h live', () => {
  for (const hours of [0.5, 2, 8]) {
    const ev = playerEvents(hours * 3600);
    const h0 = heap();
    const agg = new Aggregator();
    const t0 = performance.now();
    // pushed in 250 ms batches as the page does
    let sent: any = null, views = 0, viewMs = 0, viewBytes = 0, assessMs = 0;
    const per = Math.max(1, Math.round(ev.length / (hours * 3600 * 4)));
    for (let i = 0; i < ev.length; i += per) {
      agg.push(ev.slice(i, i + per));
      if ((i / per) % 2 === 0) {
        const v0 = performance.now();
        const view: any = agg.view(sent);
        sent = agg.partVersions;
        const s = agg.summary();
        const a0 = performance.now();
        verdictOf(s, 'live', assessPlayback(s, 'live'));
        assessMs += performance.now() - a0;
        viewMs += performance.now() - v0;
        if (views % 200 === 0) viewBytes += JSON.stringify(view).length;
        views++;
      }
    }
    const total = performance.now() - t0;
    const h1 = heap();
    out[`player_${hours}h`] = { events: ev.length, totalMs: +total.toFixed(0), usPerEvent: +((total - viewMs) * 1000 / ev.length).toFixed(2), views, msPerView: +(viewMs / views).toFixed(3), msPerVerdict: +(assessMs / views).toFixed(3), sampledViewBytes: Math.round(viewBytes / Math.ceil(views / 200)), heapMB: +((h1 - h0) / 1e6).toFixed(1), fullSnapshotKB: Math.round(JSON.stringify(agg.snapshot()).length / 1024) };
    (globalThis as any).keep = agg;
  }
});

it('panel core: HAR', () => { writeFileSync('bench/results-player.json', JSON.stringify(out, null, 1));
  for (const hours of [0.5, 2, 8]) {
    const n = hours * 3600 / 2;
    const h0 = heap();
    const m = new NetworkModel();
    const t0 = performance.now();
    let assessMs = 0, views = 0;
    const playlist = (sn: number) => '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:' + Math.max(0, sn - 5) + '\n' + Array.from({ length: Math.min(6, sn + 1) }, (_, k) => `#EXTINF:2.0,\n${Math.max(0, sn - 5) + k}.ts`).join('\n') + '\n';
    for (let i = 0; i < n; i++) {
      const at = 1_700_000_000_000 + i * 2000;
      const timings = { blocked: 1, dns: -1, connect: -1, ssl: -1, send: 0.2, wait: 40, receive: 300 };
      m.push([
        { url: 'https://cdn.example/live/v3.m3u8', status: 200, mimeType: 'application/vnd.apple.mpegurl', startedAt: at, time: 30, timings, bytes: 400, content: playlist(i), headers: { 'x-cache': 'Hit from cloudfront' } } as any,
        { url: `https://cdn.example/live/v3/${i}.ts`, status: i % 997 === 5 ? 404 : 200, mimeType: 'video/mp2t', startedAt: at + 50, time: 340, timings, bytes: 800_000, headers: { 'x-cache': i % 5 ? 'Hit from cloudfront' : 'Miss from cloudfront', age: '3' } } as any,
      ]);
      if (i % 1 === 0) {
        const a0 = performance.now();
        const snap = m.snapshot();
        networkVerdictOf(snap.summary, assessNetwork(snap.summary), snap.requests);
        assessMs += performance.now() - a0; views++;
      }
    }
    const total = performance.now() - t0;
    const h1 = heap();
    out[`panel_${hours}h`] = { entries: n * 2, usPerEntry: +((total - assessMs) * 1000 / (n * 2)).toFixed(2), msPerSnapshotAndVerdict: +(assessMs / views).toFixed(3), heapMB: +((h1 - h0) / 1e6).toFixed(1), snapshotKB: Math.round(JSON.stringify(m.snapshot()).length / 1024), rows: m.snapshot().requests.length };
    (globalThis as any).keep2 = m;
  }
  writeFileSync('bench/results-core.json', JSON.stringify({ gc: !!gc, ...out }, null, 1));
});
