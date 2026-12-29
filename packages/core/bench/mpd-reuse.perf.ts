import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { NetworkModel, Aggregator, type NetRequest, type RawEvent } from '../src';

/** A live MPD that comes back unchanged 30 times, then moves on: the panel and the player with the parse reused and not. */
it('mpd reuse', () => {
  const res: Record<string, unknown> = {};
  for (const n of [300, 3000]) {
    const S = Array.from({ length: n }, (_, i) => `<S t="${i * 2000 + (i % 7)}" d="${2000 - (i % 7) + ((i + 1) % 7)}"/>`).join('');
    const rep = (id: string, bw: number) => `<Representation id="${id}" bandwidth="${bw}" codecs="avc1.4d401f"/>`;
    const mpd = `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="dynamic" availabilityStartTime="2026-01-01T00:00:00Z" minimumUpdatePeriod="PT2S"><Period id="p" start="PT0S"><AdaptationSet id="1" contentType="video" mimeType="video/mp4"><SegmentTemplate timescale="1000" media="v-$RepresentationID$-$Time$.m4s"><SegmentTimeline>${S}</SegmentTimeline></SegmentTemplate>${rep('a', 1e6)}${rep('b', 2e6)}${rep('c', 4e6)}${rep('d', 8e6)}</AdaptationSet></Period></MPD>`;
    const url = 'https://cdn.example/live.mpd';
    const requests: NetRequest[] = Array.from({ length: 30 }, (_, i) => ({ url, status: 200, mimeType: 'application/dash+xml', startedAt: 1_000_000 + i * 2000, time: 50, timings: { wait: 20 }, bytes: mpd.length, content: mpd }));
    const events: RawEvent[] = [{ type: 'session', t: 0, url, protocol: 'dash', engine: 'dash.js' }, ...requests.map((_, i): RawEvent => ({ type: 'mpd', t: i * 2000, url, text: mpd }))];
    const time = (f: () => void) => {
      const t0 = performance.now();
      for (let k = 0; k < 5; k++) f();
      return +((performance.now() - t0) / 5 / 30).toFixed(3);
    };
    res[`mpd_${Math.round(mpd.length / 1024)}kb`] = {
      panelMsPerReceipt: { reuse: time(() => new NetworkModel().push(requests)), parseEach: time(() => new NetworkModel({ reuseMpdParse: false }).push(requests)) },
      playerMsPerReceipt: { reuse: time(() => new Aggregator().push(events)), parseEach: time(() => new Aggregator({ reuseMpdParse: false }).push(events)) },
    };
  }
  writeFileSync('bench/results-mpd-reuse.json', JSON.stringify(res, null, 1));
});
