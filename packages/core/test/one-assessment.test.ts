import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  Aggregator,
  resolveGoal,
  resolveNetworkGoal,
  type Capture,
  EXPLAINS,
  FINDING_IDS,
  NETWORK_RULES,
  NetworkModel,
  PLAYBACK_RULES,
  evaluateNetwork,
  evaluatePlayback,
  parseCapture,
  replayCapture,
  type Evaluation,
  type NetRequest,
  type StatKey,
  type Summary,
} from '../src/index';
import { syntheticCases } from './captures/synthetic';
import { summary } from './summary-fixture';

function coversOf(c: Capture): StatKey[][] {
  if (c.source === 'player') {
    const agg = new Aggregator();
    agg.push(c.events);
    const s = agg.summary();
    return evaluatePlayback(s, resolveGoal(c.goal, s.live)).covers;
  }
  const model = new NetworkModel();
  model.push(c.requests);
  const { summary: s, requests } = model.snapshot();
  return evaluateNetwork(s, resolveNetworkGoal(c.goal, s.streamLive), requests).covers;
}

/** What a reading must hold: never healthy beside a warning, and every warning in the verdict somewhere. */
function holds(e: Evaluation, label: string): void {
  const loud = e.assessment.notes.filter((n) => n.level !== 'info');
  if (e.verdict.state === 'ok') expect(loud, `${label}: healthy beside a warning`).toEqual([]);
  const covered = new Set<StatKey>(e.covers.flat());
  expect(e.covers.length).toBe(e.verdict.findings.length);
  if (e.verdict.state !== 'waiting') for (const n of loud) expect(covered.has(n.key), `${label}: note ${n.key} in no finding`).toBe(true);
}

describe('the explanation table', () => {
  const noteKeys = new Set<string>([...PLAYBACK_RULES, ...NETWORK_RULES].map((r) => r.key));

  it('names only findings and notes that exist', () => {
    for (const [id, e] of Object.entries(EXPLAINS)) {
      expect(FINDING_IDS, id).toContain(id);
      for (const f of e.findings ?? []) expect(FINDING_IDS, `${id} → ${f}`).toContain(f);
      for (const k of e.notes ?? []) expect(noteKeys.has(k), `${id} → note ${k}`).toBe(true);
    }
  });

  it('has no cycle, so no finding hides itself', () => {
    const visit = (id: string, path: string[]): void => {
      expect(path, `cycle ${[...path, id].join(' → ')}`).not.toContain(id);
      for (const f of EXPLAINS[id]?.findings ?? []) visit(f, [...path, id]);
    };
    for (const id of Object.keys(EXPLAINS)) visit(id, []);
  });

  it('lists every finding id a capture gives', () => {
    const cases = { ...syntheticCases() };
    for (const c of Object.values(cases)) for (const f of replayCapture(c).verdict.findings) expect(FINDING_IDS).toContain(f.id);
  });
});

describe('one reading: a healthy verdict has no warning beside it', () => {
  it('holds for every capture', () => {
    const real = 'test/captures/real/';
    const captures = { ...syntheticCases() } as Record<string, ReturnType<typeof parseCapture> & object>;
    for (const f of readdirSync(real).filter((x) => x.endsWith('.json'))) captures[f] = parseCapture(readFileSync(real + f, 'utf8'))!;
    for (const [name, c] of Object.entries(captures)) {
      // The replay keeps only what the baselines compare, so read the capture again for the covers.
      const r = replayCapture(c);
      holds({ assessment: r.assessment, verdict: r.verdict, covers: coversOf(c) }, name);
    }
  });

  it('holds for player figures across their ranges', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const pick = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)] as T;
    for (let i = 0; i < 3000; i += 1) {
      const s: Summary = summary({
        live: pick([true, false, null]),
        segmentCount: pick([0, 1, 20, 200]),
        startupMs: pick([null, 300, 2500, 9000]),
        startupState: pick(['started', 'loading', 'waiting'] as const),
        stallCount: pick([0, 1, 2, 3, 8]),
        totalStallMs: pick([0, 100, 249, 250, 900, 12_000]),
        adBoundaryStallCount: pick([0, 0, 1]),
        errorCount: pick([0, 0, 1, 4]),
        abandonedCount: pick([0, 1, 3, 6]),
        downswitchCount: pick([0, 2, 3, 6]),
        peakBitrateRatio: pick([null, 1.0, 1.1, 1.25]),
        bitrateRatio: pick([null, 0.9, 1.3]),
        p10Headroom: pick([null, 0.6, 1.2, 4]),
        slowShare: pick([null, 0, 0.2]),
        bufferAhead: pick([null, 2, 30]),
        recentDropRate: pick([null, 0, 0.2]),
        playlistStallCount: pick([0, 0, 2]),
        maxNoNewSegmentMs: pick([null, 0, 20_000]),
      });
      for (const goal of ['live', 'vod', 'general'] as const) holds(evaluatePlayback(s, goal), `player #${i} ${goal}`);
    }
  });

  it('holds for panel sessions across statuses and timings', () => {
    let seed = 11;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let n = 0; n < 300; n += 1) {
      const model = new NetworkModel();
      const requests: NetRequest[] = Array.from({ length: 1 + Math.floor(rnd() * 30) }, (_, i) => {
        const r = rnd();
        const status = r < 0.6 ? 200 : r < 0.7 ? 403 : r < 0.75 ? 0 : r < 0.8 ? 304 : r < 0.85 ? 425 : r < 0.9 ? 204 : 503;
        const wait = Math.floor(rnd() * 3000);
        return { url: `https://cdn.example/v/seg${i}.ts`, status, mimeType: 'video/mp2t', startedAt: 1_000_000 + i * 4000, time: wait + Math.floor(rnd() * 6000), timings: { wait, receive: 100 }, bytes: 200_000, responseHeaders: (rnd() < 0.5 ? { 'x-cache': rnd() < 0.5 ? 'HIT' : 'MISS' } : {}) as Record<string, string> };
      });
      model.push(requests);
      const { summary: s, requests: rows } = model.snapshot();
      holds(evaluateNetwork(s, 'general', rows), `panel #${n}`);
    }
  });
});

describe("can't tell, rather than healthy", () => {
  it('says so when the player started but no segment was reported', () => {
    const v = evaluatePlayback(summary({ startupState: 'started', startupMs: 400, segmentCount: 0 }), 'vod').verdict;
    expect(v.state).toBe('unknown');
  });

  it('says so when the panel saw segment answers but none brought media', () => {
    const model = new NetworkModel();
    model.push([304, 304, 204].map((status, i) => ({ url: `https://cdn.example/v/seg${i}.ts`, status, mimeType: 'video/mp2t', startedAt: 1_000_000 + i * 1000, time: 50, timings: { wait: 20 }, bytes: 0 })));
    const { summary: s, requests } = model.snapshot();
    expect(evaluateNetwork(s, 'general', requests).verdict.state).toBe('unknown');
  });

  it('waits when the panel has only manifests so far', () => {
    const model = new NetworkModel();
    model.push([{ url: 'https://cdn.example/v/index.m3u8', status: 200, mimeType: 'application/vnd.apple.mpegurl', startedAt: 1_000_000, time: 50, timings: { wait: 20 }, bytes: 200, content: '#EXTM3U\n#EXT-X-TARGETDURATION:4\n' }]);
    const { summary: s, requests } = model.snapshot();
    expect(evaluateNetwork(s, 'general', requests).verdict.state).toBe('waiting');
  });
});

describe('a stalled live manifest explains what follows from it', () => {
  it('covers the live delay that grows while no segment comes, instead of listing it as another problem', () => {
    const s = summary({
      live: true,
      startupState: 'started',
      segmentCount: 20,
      playlistStallCount: 1,
      maxNoNewSegmentMs: 12_000,
      stallCount: 2,
      totalStallMs: 5800,
      bufferAhead: 0,
      latencyTrend: 2.2,
    });
    const e = evaluatePlayback(s, 'live');
    expect(e.verdict.findings[0]?.id).toBe('liveStalled');
    expect(e.assessment.notes.some((n) => n.key === 'latencyTrend')).toBe(true);
    expect(e.verdict.findings.map((f) => f.id)).not.toContain('note');
  });
});

describe('a live latency the playlist itself asks for (EXT-X-START)', () => {
  const live = (over: Partial<Summary>) => summary({ live: true, startupState: 'started', segmentCount: 40, liveLatency: 1501, targetLatency: 21, latencyBasis: 'edge', ...over } as Partial<Summary>);

  it('names the stream start setting, not slow delivery, when it explains the latency', () => {
    const e = evaluatePlayback(live({ streamStartBehind: 1506 }), resolveGoal('live', true));
    const f = e.verdict.findings.find((x) => x.id === 'latency');
    expect(f?.headline.message).toBe('vLatencyStreamStart');
    expect(f?.level).toBe('warn');
    expect(f?.suspects).toEqual(['packager']);
    expect(f?.cleared).toContain('network');
    holds(e, 'stream start');
  });

  it('keeps the usual reading when the start setting explains little or nothing', () => {
    for (const over of [{ streamStartBehind: null }, { streamStartBehind: undefined }, { streamStartBehind: 30 }]) {
      const e = evaluatePlayback(live(over as Partial<Summary>), resolveGoal('live', true));
      expect(e.verdict.findings.find((x) => x.id === 'latency')?.headline.message).toBe('vLatency');
    }
  });
});
