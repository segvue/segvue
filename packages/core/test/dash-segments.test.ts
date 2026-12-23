import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseMpd } from '../src/dash-mpd';
import { dashSegmentSources, expandTemplate, parseSidx } from '../src/dash-segments';
import { inspectDash, type Fetcher } from '../src/inspect';
import { probeSegment } from '../src/media-probe';
import type { ByteFetcher } from '../src/segment-check';

const dir = fileURLToPath(new URL('./fixtures/dash/', import.meta.url));
const BASE = 'https://cdn.example/d/';
const file = (name: string) => new Uint8Array(readFileSync(dir + name));
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** Serves fixtures by the URL's last path part, honouring byte ranges; records what was asked. */
function server(mpd: string, missing: string[] = []) {
  const asked: string[] = [];
  const fetcher: Fetcher = async () => ({ ok: true, status: 200, text: mpd });
  const fetchBytes: ByteFetcher = async (url, range) => {
    const name = url.slice(url.lastIndexOf('/') + 1);
    asked.push(range ? `${name}@${range.offset}+${range.length}` : name);
    if (missing.includes(name)) return { ok: false, status: 404, bytes: new Uint8Array() };
    try {
      const all = file(name);
      return { ok: true, status: range ? 206 : 200, bytes: range ? all.slice(range.offset, range.offset + range.length) : all };
    } catch {
      return { ok: false, status: 404, bytes: new Uint8Array() };
    }
  };
  return { fetcher, fetchBytes, asked };
}

const single = (segmentInfo: string) => `<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT6S">
  <Period>
    <AdaptationSet contentType="video">
      <Representation id="v" mimeType="video/mp4" codecs="avc1.f4000b" bandwidth="60000" width="160" height="90">
        <BaseURL>single.mp4</BaseURL>
        ${segmentInfo}
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>`;

const segFindings = (findings: { code: string }[]) => findings.filter((f) => f.code.startsWith('seg')).map((f) => f.code);

describe('DASH segment addressing', () => {
  it('fills template identifiers with their widths', () => {
    const rep = { id: 'v1', bandwidth: 800000 };
    expect(expandTemplate('a/$RepresentationID$/$Number%05d$.m4s', rep, 42, 0)).toBe('a/v1/00042.m4s');
    expect(expandTemplate('t_$Time$_$Bandwidth$_$$.m4s', rep, 1, 90000)).toBe('t_90000_800000_$.m4s');
  });

  it('reads a sidx into byte ranges and durations', () => {
    const data = file('single.mp4').slice(798, 874);
    const refs = parseSidx(data, 798);
    expect(refs?.map((r) => [r.range.offset, r.range.length, r.duration])).toEqual([
      [874, 10363 - 874, 2],
      [10363, 21641 - 10363, 2],
      [21641, 34683 - 21641, 2],
    ]);
  });

  it('lists live template segments a little behind the clock', async () => {
    const mpd = parseMpd(
      `<MPD type="dynamic" availabilityStartTime="2026-01-01T00:00:00Z" minimumUpdatePeriod="PT2S">
        <Period start="PT0S"><AdaptationSet contentType="video">
          <Representation id="v" bandwidth="1" codecs="avc1.64001f" width="1" height="1">
            <SegmentTemplate timescale="1000" duration="2000" startNumber="10" media="s_$Number$.m4s" initialization="i.mp4"/>
          </Representation>
        </AdaptationSet></Period>
      </MPD>`,
      BASE + 'live.mpd',
    )!;
    // 61 s after the start: segments 0..29 have ended, so the newest whole one is number 10 + 29 = 39.
    const now = Date.parse('2026-01-01T00:01:01Z');
    const { sources } = await dashSegmentSources(mpd, mpd.representations, now, async () => ({ ok: false, status: 0, bytes: new Uint8Array() }));
    expect(sources[0]!.playlist.mediaSequence).toBe(36);
    expect(sources[0]!.playlist.segments.map((s) => s.uri)).toEqual([36, 37, 38, 39].map((n) => `${BASE}s_${n}.m4s`));
    expect(sources[0]!.playlist.endList).toBe(false);
  });
});

describe('DASH segment checks', () => {
  it('reads template segments of video and audio and finds nothing wrong', async () => {
    const s = server(text(file('template.mpd')));
    const result = await inspectDash(BASE + 'template.mpd', s.fetcher, () => 0, s.fetchBytes);
    expect(segFindings(result.findings)).toEqual([]);
    expect(result.segments?.map((r) => [r.variant, r.sequence, r.container, r.codecs.join(','), r.keyframeStart])).toEqual([
      [0, 1, 'fmp4', 'avc', true],
      [0, 2, 'fmp4', 'avc', true],
      [1, 1, 'fmp4', 'mp4a', null],
      [1, 2, 'fmp4', 'mp4a', null],
    ]);
    expect(result.segments?.[1]?.start).toBe(2);
    expect(s.asked).toContain('chunk-stream0-00002.m4s');
  });

  it('reads SegmentList byte ranges', async () => {
    const s = server(
      single(`<SegmentList timescale="1000" duration="2000">
          <Initialization range="0-797"/>
          <SegmentURL mediaRange="874-10362"/>
          <SegmentURL mediaRange="10363-21640"/>
          <SegmentURL mediaRange="21641-34682"/>
        </SegmentList>`),
    );
    const result = await inspectDash(BASE + 'list.mpd', s.fetcher, () => 0, s.fetchBytes);
    expect(segFindings(result.findings)).toEqual([]);
    expect(result.segments?.map((r) => [r.sequence, r.start, r.duration, r.keyframeStart])).toEqual([
      [1, 0, 2, true],
      [2, 2, 2, true],
    ]);
    expect(s.asked).toEqual(['single.mp4@0+798', 'single.mp4@874+9489', 'single.mp4@10363+11278']);
  });

  it('follows the sidx of a SegmentBase representation', async () => {
    const s = server(single('<SegmentBase indexRange="798-873"><Initialization range="0-797"/></SegmentBase>'));
    const result = await inspectDash(BASE + 'base.mpd', s.fetcher, () => 0, s.fetchBytes);
    expect(segFindings(result.findings)).toEqual([]);
    expect(result.segments?.map((r) => [r.sequence, r.start, r.duration, r.listedDuration])).toEqual([
      [1, 0, 2, 2],
      [2, 2, 2, 2],
    ]);
    expect(s.asked[0]).toBe('single.mp4@798+76');
  });

  it('says so when the segment index cannot be fetched', async () => {
    const s = server(single('<SegmentBase indexRange="798-873"/>'), ['single.mp4']);
    const result = await inspectDash(BASE + 'base.mpd', s.fetcher, () => 0, s.fetchBytes);
    expect(segFindings(result.findings)).toEqual(['segIndexFailed']);
    expect(result.segments).toEqual([]);
  });

  it('names the MPD when a segment is longer than it says', async () => {
    const s = server(
      single(`<SegmentList timescale="1000" duration="4000">
          <Initialization range="0-797"/>
          <SegmentURL mediaRange="874-10362"/>
        </SegmentList>`),
    );
    const result = await inspectDash(BASE + 'list.mpd', s.fetcher, () => 0, s.fetchBytes);
    expect(segFindings(result.findings)).toEqual(['segDurationMismatchMpd']);
  });
});

describe('encrypted segments', () => {
  it('reports the real codec behind an encv sample entry', () => {
    expect(probeSegment(file('cenc.mp4')).codecs).toEqual(['avc']);
  });
});
