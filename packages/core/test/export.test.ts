import { describe, expect, it } from 'vitest';
import { Aggregator, buildExport, toCsv } from '../src';

describe('toCsv', () => {
  it('quotes cells that need it and leaves nulls empty', () => {
    expect(toCsv(['a', 'b'], [['x,y', null], ['say "hi"', 1.5]])).toBe('a,b\r\n"x,y",\r\n"say ""hi""",1.5\r\n');
  });
});

describe('buildExport', () => {
  const agg = new Aggregator();
  agg.push([
    { type: 'session', t: 0, url: 'https://cdn.example/a.m3u8', protocol: 'hls', engine: '' },
    { type: 'segment', t: 1000, kind: 'main', level: 0, duration: 4, bytes: 500_000, tRequest: 0, tFirstByte: 40, tEnd: 1000 },
    { type: 'sample', t: 500, position: 0, bufferAhead: 3.21, playing: true, levelBitrate: 800_000, bwEstimate: 4_000_000 },
  ]);
  const meta = { app: 'SegVue', appVersion: '0.1.0', engine: 'hls.js 1.7.5', startedAt: 0, exportedAt: 1000 };

  it('writes segment rows', () => {
    const file = buildExport('segmentsCsv', agg.snapshot(), meta, null);
    const lines = file.text.trim().split('\r\n');
    expect(lines[0]).toBe('t_ms,kind,level,bytes,ttfb_ms,download_ms,throughput_bps,headroom,bw_estimate_bps');
    expect(lines[1]).toBe('1000,main,0,500000,40,1000,4000000,4,');
    expect(file.suffix).toBe('segments.csv');
  });

  it('writes sample rows', () => {
    const file = buildExport('samplesCsv', agg.snapshot(), meta, null);
    expect(file.text.trim().split('\r\n')[1]).toBe('500,3.21,800000,4000000');
  });

  it('writes a JSON document with everything', () => {
    const doc = JSON.parse(buildExport('json', agg.snapshot(), meta, null).text);
    expect(doc).toMatchObject({
      format: 'segvue-session',
      formatVersion: 1,
      url: 'https://cdn.example/a.m3u8',
      protocol: 'hls',
      engine: 'hls.js 1.7.5',
      exportedAt: '1970-01-01T00:00:01.000Z',
      inspection: null,
    });
    expect(doc.segments).toHaveLength(1);
  });
});
