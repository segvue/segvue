import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { NetworkModel, parseMpd, dashLiveWindows, DashTimeNumbering } from '../src';
it('mpd', () => {
  const res: any = {};
  for (const n of [300, 3000, 30000]) {
    const S = Array.from({ length: n }, (_, i) => `<S t="${i * 2000 + (i % 7)}" d="${2000 - (i % 7) + ((i + 1) % 7)}"/>`).join('');
    const rep = (id: string, bw: number) => `<Representation id="${id}" bandwidth="${bw}" codecs="avc1.4d401f"/>`;
    const mpd = `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="dynamic" availabilityStartTime="2026-01-01T00:00:00Z" minimumUpdatePeriod="PT2S"><Period id="p" start="PT0S"><AdaptationSet id="1" contentType="video" mimeType="video/mp4"><SegmentTemplate timescale="1000" media="v-$RepresentationID$-$Time$.m4s"><SegmentTimeline>${S}</SegmentTimeline></SegmentTemplate>${rep('a',1e6)}${rep('b',2e6)}${rep('c',4e6)}${rep('d',8e6)}</AdaptationSet><AdaptationSet id="2" contentType="audio" mimeType="audio/mp4"><SegmentTemplate timescale="1000" media="a-$Time$.m4s"><SegmentTimeline>${S}</SegmentTimeline></SegmentTemplate>${rep('x',128000)}</AdaptationSet></Period></MPD>`;
    const reps = 20; const num = new DashTimeNumbering();
    const t0 = performance.now();
    for (let k = 0; k < reps; k++) { const m = parseMpd(mpd, 'https://cdn.example/live.mpd')!; dashLiveWindows(m, num); }
    res[`mpd_${n}`] = { kb: Math.round(mpd.length / 1024), msPerParse: +((performance.now() - t0) / reps).toFixed(2) };
  }
  writeFileSync('bench/results-mpd.json', JSON.stringify(res, null, 1));
});
