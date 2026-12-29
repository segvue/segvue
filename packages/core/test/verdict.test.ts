import { describe, expect, it } from 'vitest';
import { assessPlayback } from '../src/diagnosis';
import type { Summary } from '../src/types';
import { failureKind, rebufferRatio, verdictOf } from '../src/verdict';
import { summary } from './summary-fixture';

const judge = (s: Summary, goal: 'live' | 'vod' | 'general' = 'vod') => verdictOf(s, goal, assessPlayback(s, goal));
const failedWith = (status: number | null, code = 'manifestLoadError', category = 'networkError'): Summary =>
  summary({ startupState: 'failed', startupMs: null, segmentCount: 0, fatalErrorCount: 1, fatalError: { t: 100, category, code, url: 'https://cdn.example/live/master.m3u8', status } });

describe('verdict on a failed start', () => {
  it('tells a missing file apart from a blocked request', () => {
    const notFound = judge(failedWith(404));
    expect(notFound.state).toBe('failed');
    expect(notFound.findings[0]).toMatchObject({ id: 'notFound', suspects: ['address', 'origin'], cleared: ['access'] });
    expect(notFound.findings[0]!.headline.values).toEqual([{ count: 404 }]);
    expect(notFound.findings[0]!.evidence).toContainEqual({ message: 'vWhatManifest', values: [] });

    const blocked = judge(failedWith(null));
    expect(blocked.findings[0]).toMatchObject({ id: 'noResponse', suspects: ['access', 'network'] });
  });

  it('reads refused, server and media failures', () => {
    expect(judge(failedWith(403)).findings[0]!.id).toBe('refused');
    expect(judge(failedWith(401)).findings[0]!.suspects).toEqual(['auth']);
    expect(judge(failedWith(503)).findings[0]).toMatchObject({ id: 'serverError', suspects: ['origin', 'cdn'] });
    expect(judge(failedWith(null, 'bufferAppendError', 'mediaError')).findings[0]!.id).toBe('mediaError');
    expect(judge(failedWith(null, 'media-3', 'media')).findings[0]!.id).toBe('mediaError');
  });

  it('puts a license failure before the request it stopped', () => {
    const v = judge({ ...failedWith(null), licenseFailCount: 1, keySystem: 'com.widevine.alpha' });
    expect(v.findings[0]).toMatchObject({ id: 'licenseFailed', suspects: ['drm'] });
  });

  it('classes statuses', () => {
    const e = { t: 0, category: 'x', code: 'y', url: null };
    expect(failureKind({ ...e, status: 410 })).toBe('notFound');
    expect(failureKind({ ...e, status: 429 })).toBe('otherStatus');
    expect(failureKind({ ...e, status: null })).toBe('noResponse');
  });
});

describe('verdict while playing', () => {
  it('is ok for a healthy stream and waits before the first segment', () => {
    expect(judge(summary())).toEqual({ state: 'ok', findings: [] });
    expect(judge(summary({ startupState: 'waiting', startupMs: null, segmentCount: 0 })).state).toBe('waiting');
  });

  it('names the packager when a live manifest stops while delivery is fine', () => {
    const s = summary({ live: true, playlistStallCount: 1, maxNoNewSegmentMs: 13_000, bufferAhead: 5.9, p10Headroom: 4, slowShare: 0, playlistLateCount: 0 });
    const v = judge(s, 'live');
    const f = v.findings[0]!;
    expect(f).toMatchObject({ id: 'liveStalled', level: 'bad', suspects: ['packager', 'origin'] });
    expect(f.cleared).toEqual(['cdn', 'network', 'player']);
    expect(f.evidence).toContainEqual({ message: 'vEvHeadroomFine', values: [{ times: 4 }] });
    expect(f.impact).toEqual({ message: 'vImpactBufferLeft', values: [{ seconds: 5.9 }] });
    // The stalls it causes are part of the same finding, not a second one.
    const stalled = judge({ ...s, stallCount: 2, totalStallMs: 4000 }, 'live');
    expect(stalled.findings.map((x) => x.id)).not.toContain('rebuffering');
    expect(stalled.findings[0]!.impact!.message).toBe('vImpactStalled');
  });

  it('splits stalls by what the figures show', () => {
    const slow = judge(summary({ stallCount: 2, totalStallMs: 3000, p10Headroom: 0.7, slowShare: 0.3, medianTtfbMs: 80 }));
    expect(slow.findings[0]).toMatchObject({ id: 'rebuffering', level: 'bad', suspects: ['network', 'cdn'] });
    const slowFirstByte = judge(summary({ stallCount: 1, totalStallMs: 800, p10Headroom: 0.8, slowShare: 0.2, medianTtfbMs: 900 }));
    expect(slowFirstByte.findings[0]!.suspects[0]).toBe('cdn');
    const device = judge(summary({ stallCount: 1, totalStallMs: 800, droppedFrames: 200, totalFrames: 1000 }));
    expect(device.findings[0]!.suspects[0]).toBe('device');
    const player = judge(summary({ stallCount: 1, totalStallMs: 800 }));
    expect(player.findings[0]).toMatchObject({ suspects: ['player'], cleared: ['network', 'cdn'] });
    const ads = judge(summary({ stallCount: 1, totalStallMs: 800, adBoundaryStallCount: 1 }));
    expect(ads.findings[0]!.suspects).toEqual(['ads']);
  });

  it('uses the rule table for a slow start and points at the license when it took the time', () => {
    const v = judge(summary({ startupMs: 6000, licenseMs: 4000 }));
    expect(v.findings[0]).toMatchObject({ id: 'slowStart', suspects: ['drm'] });
  });

  it('flags declared bitrates the segments exceed', () => {
    expect(judge(summary({ bitrateRatio: 1.5 })).findings[0]).toMatchObject({ id: 'declaredBitrate', suspects: ['packager'], level: 'warn' });
  });

  it('lists problems before things worth a look', () => {
    const v = judge(summary({ bitrateRatio: 1.5, stallCount: 3, totalStallMs: 5000 }));
    expect(v.findings.map((f) => f.level)).toEqual(['bad', 'warn']);
    expect(v.state).toBe('bad');
  });
});

describe('tiny stalls', () => {
  it("leave the verdict alone when one or two stalls are too short to notice", () => {
    expect(judge(summary({ stallCount: 1, totalStallMs: 36 })).state).toBe('ok');
    expect(judge(summary({ stallCount: 2, totalStallMs: 184 })).state).toBe('ok');
    expect(judge(summary({ stallCount: 1, totalStallMs: 400 })).findings.map((f) => f.id)).toContain('rebuffering');
    expect(judge(summary({ stallCount: 3, totalStallMs: 150 })).findings.map((f) => f.id)).toContain('rebuffering');
  });

  it('agree with the guide when a tiny stall falls on an ad or period edge', () => {
    const edge = summary({ stallCount: 1, totalStallMs: 36, adBoundaryStallCount: 1 });
    expect(judge(edge).state).toBe('ok');
    expect(assessPlayback(edge, 'vod').notes.map((n) => n.key)).not.toContain('ads');
    const longer = summary({ stallCount: 1, totalStallMs: 900, adBoundaryStallCount: 1 });
    expect(judge(longer).findings[0]).toMatchObject({ id: 'rebuffering', suspects: ['ads'] });
    expect(assessPlayback(longer, 'vod').notes.map((n) => n.key)).toContain('ads');
  });

  it("don't hide three quality drops", () => {
    const drops = { downswitchCount: 3 };
    expect(judge(summary(drops)).findings.map((f) => f.id)).toEqual(['qualityDrops']);
    expect(judge(summary({ ...drops, stallCount: 1, totalStallMs: 100 })).findings.map((f) => f.id)).toEqual(['qualityDrops']);
    expect(judge(summary({ ...drops, stallCount: 1, totalStallMs: 250 })).findings.map((f) => f.id)).toEqual(['rebuffering']);
  });
});

describe('rebuffering ratio', () => {
  it('is stall time over stall plus played time', () => {
    const s = summary({ totalStallMs: 1000, renditionTime: [{ kind: 'video', index: 0, ms: 9000 }] });
    expect(rebufferRatio(s)).toBeCloseTo(0.1);
    expect(rebufferRatio(summary({ renditionTime: [] }))).toBeNull();
  });
});

describe('summary figures the verdict reads', () => {
  it('keeps the first fatal error with its status, and the time from opening to the first frame', async () => {
    const { Aggregator } = await import('../src');
    const session = { type: 'session' as const, t: 0, url: 'https://cdn.example/a.m3u8', protocol: 'hls' as const, engine: 'hls.js' };
    const failed = new Aggregator();
    failed.push([
      session,
      { type: 'error', t: 50, fatal: false, category: 'networkError', code: 'fragLoadError', url: 'https://cdn.example/s1.ts', status: 500 },
      { type: 'error', t: 80, fatal: true, category: 'networkError', code: 'manifestLoadError', url: 'https://cdn.example/a.m3u8', status: 404 },
      { type: 'error', t: 90, fatal: true, category: 'networkError', code: 'levelLoadError' },
    ]);
    expect(failed.summary().fatalError).toEqual({ t: 80, category: 'networkError', code: 'manifestLoadError', url: 'https://cdn.example/a.m3u8', status: 404 });
    expect(failed.snapshot().log.find((l) => l.kind === 'error' && l.fatal)).toMatchObject({ status: 404 });

    const preloaded = new Aggregator();
    preloaded.push([session, { type: 'playRequest', t: 3000 }, { type: 'startup', t: 3040 }]);
    expect(preloaded.summary()).toMatchObject({ startupMs: 40, firstFrameMs: 3040 });
  });
});

describe('network verdict', () => {
  const net = async () => (await import('../src')) as typeof import('../src');
  const base = (over: Record<string, unknown> = {}) => ({
    requestCount: 9, segmentCount: 8, failedCount: 0, totalBytes: 1, avgThroughputBps: 8e6, medianTtfbMs: 60, p95TtfbMs: 2600, medianQueuedMs: 0,
    p95DownloadMs: 300, minHeadroom: 1.5, p10Headroom: 1.5, slowShare: 0, slowCount: 0, cachedCount: 0, cmcd: null, keyCount: 0, keyFailCount: 0, authFailCount: 0,
    playlistStallCount: 0, maxNoNewSegmentMs: null, playlistSkippedSegments: 0, playlistResetCount: 0,
    delivery: { cdns: ['CloudFront'], hit: 5, miss: 2, stale: 0, unknown: 0, hitRatio: 5 / 7, medianHitTtfbMs: 60, medianMissTtfbMs: 1750, playlistMaxAge: null, playlistTarget: null, http: [], newConnections: 0, networkRequests: 8, medianDnsMs: null, medianConnectMs: null, medianTlsMs: null, medianWaitMs: null, medianReceiveMs: null },
    ...over,
  });
  const row = (i: number, over: Record<string, unknown> = {}) => ({ url: `https://cdn.example/seg${i}.ts`, status: 200, kind: 'segment', ttfbMs: 60, headroom: 5, cached: false, cache: 'hit' as const, ...over });

  it('ties slow first bytes to cache misses and keeps a lone failure second', async () => {
    const { assessNetwork, networkVerdictOf } = await net();
    const s = base({ failedCount: 1 }) as never;
    const requests = [row(0), row(1), row(2), row(3, { ttfbMs: 2600, cache: 'miss' }), row(4), row(5, { ttfbMs: 900, cache: 'miss' }), row(6, { status: 404 }), row(7)];
    const v = networkVerdictOf(s, assessNetwork(s), requests);
    expect(v.findings.map((f) => f.id)).toEqual(['missesSlow', 'failedRequests']);
    expect(v.findings[0]).toMatchObject({ level: 'bad', suspects: ['origin', 'cdn'], cleared: ['network'] });
    expect(v.findings[0]!.evidence).toContainEqual({ message: 'vEvSlowestMiss', values: [{ duration: 2600 }], text: 'https://cdn.example/seg3.ts' });
    expect(v.findings[1]).toMatchObject({ level: 'warn', headline: { message: 'vReqFailedOne', values: [{ count: 404 }] } });
  });

  it('reads failures by their status and waits before any request', async () => {
    const { assessNetwork, networkVerdictOf } = await net();
    const fast = base({ p95TtfbMs: 80, delivery: null }) as never;
    const refused = networkVerdictOf(fast, assessNetwork(fast), [0, 1, 2].map((i) => row(i, { status: 403 })));
    expect(refused.findings[0]).toMatchObject({ id: 'failedRequests', level: 'bad', suspects: ['auth'] });
    const blocked = networkVerdictOf(fast, assessNetwork(fast), [row(0, { status: 0, kind: 'hlsManifest' })]);
    expect(blocked.findings[0]!.headline.message).toBe('vReqFailedNoAnswer');
    const empty = base({ requestCount: 0, segmentCount: 0 }) as never;
    expect(networkVerdictOf(empty, assessNetwork(empty), []).state).toBe('waiting');
  });
  it('reads failure statuses from the whole session, not only the rows still listed', async () => {
    const { assessNetwork, networkVerdictOf, NetworkModel } = await net();
    const model = new NetworkModel({ maxRequests: 50 });
    const at = (i: number, status: number) => ({ url: `https://cdn.example/seg${i}.ts`, status, mimeType: 'video/mp2t', startedAt: 1_000_000 + i * 10, time: 50, timings: { blocked: -1, dns: -1, connect: -1, ssl: -1, send: 1, wait: 20, receive: 29 }, bytes: 1000 });
    model.push([at(0, 403), ...Array.from({ length: 60 }, (_, i) => at(i + 1, 200))]);
    const { summary: s, requests } = model.snapshot();
    expect(requests.some((r) => r.status === 403)).toBe(false);
    const f = networkVerdictOf(s, assessNetwork(s), requests).findings.find((x) => x.id === 'failedRequests')!;
    expect(f).toMatchObject({ headline: { message: 'vReqFailedOne', values: [{ count: 403 }] }, suspects: ['auth'] });
  });

  it('says the statuses are mixed when none holds most failures, whatever order they came in', async () => {
    const { assessNetwork, networkVerdictOf } = await net();
    const judgeRows = (statuses: number[]) => {
      const s = base({ failedCount: statuses.length, p95TtfbMs: 80, delivery: null }) as never;
      return networkVerdictOf(s, assessNetwork(s), statuses.map((status, i) => row(i, { status }))).findings[0]!;
    };
    const noAnswerTie = judgeRows([0, 404]);
    expect(noAnswerTie.headline).toEqual({ message: 'vReqFailedMixed', values: [{ count: 2 }, { count: 2 }] });
    expect(noAnswerTie.suspects).toEqual(['origin', 'packager', 'network', 'cdn']);
    const pick = (f: ReturnType<typeof judgeRows>) => ({ headline: f.headline, suspects: f.suspects, actions: f.actions });
    expect(pick(judgeRows([404, 500]))).toEqual(pick(judgeRows([500, 404])));
    expect(judgeRows([404, 404, 500]).headline).toEqual({ message: 'vReqFailed', values: [{ count: 3 }, { count: 404 }] });
    const mostlyNoAnswer = judgeRows([0, 0, 403]);
    expect(mostlyNoAnswer.headline).toEqual({ message: 'vReqFailedMostNoAnswer', values: [{ count: 3 }, { count: 2 }] });
    expect(mostlyNoAnswer.evidence).toContainEqual({ message: 'vEvFailedWith', values: [{ count: 1 }, { count: 403 }] });
    expect(pick(judgeRows([403, 0, 0]))).toEqual(pick(mostlyNoAnswer));
  });

  it("doesn't count 425 (Too Early) from a live DASH edge as a failure", async () => {
    const { assessNetwork, networkVerdictOf, NetworkModel } = await net();
    const model = new NetworkModel();
    const at = (i: number, status: number) => ({ url: `https://live.example/chunk-${i}.m4s`, status, mimeType: 'video/mp4', startedAt: 1_000_000 + i * 10, time: 50, timings: { blocked: -1, dns: -1, connect: -1, ssl: -1, send: 1, wait: 20, receive: 29 }, bytes: status === 425 ? 0 : 1000 });
    model.push([at(0, 200), at(1, 425), at(2, 200)]);
    const { summary: s, requests } = model.snapshot();
    expect(s.failedCount).toBe(0);
    // Nor as a segment: it brought none, so it stays out of the count and the speed.
    expect(s.segmentCount).toBe(2);
    expect(requests.find((r) => r.status === 425)?.throughputBps).toBeNull();
    expect(networkVerdictOf(s, assessNetwork(s), requests).findings.map((f) => f.id)).not.toContain('failedRequests');
  });

  describe('425 (Too Early)', () => {
    const at = (i: number, status: number, wait = 20) => ({ url: `https://cdn.example/seg${i}.ts`, status, mimeType: 'video/mp2t', startedAt: 1_000_000 + i * 10, time: wait + 30, timings: { blocked: -1, dns: -1, connect: -1, ssl: -1, send: 1, wait, receive: 29 }, bytes: status === 425 ? 0 : 1_000_000 });
    const judgeModel = async (entries: object[]) => {
      const { assessNetwork, networkVerdictOf, NetworkModel } = await net();
      const model = new NetworkModel();
      model.push(entries as never);
      const { summary: s, requests } = model.snapshot();
      return networkVerdictOf(s, assessNetwork(s), requests);
    };

    it("waits instead of calling it healthy while only 425s have come, and turns ok once a segment arrives", async () => {
      expect(await judgeModel([at(0, 425), at(1, 425)])).toEqual({ state: 'waiting', findings: [] });
      expect((await judgeModel([at(0, 425), at(1, 425), at(2, 200)])).state).toBe('ok');
    });

    it('says so when 425 keeps coming with no segment between', async () => {
      const none = await judgeModel([at(0, 425), at(1, 425), at(2, 425)]);
      expect(none.state).toBe('warn');
      expect(none.findings[0]).toMatchObject({ id: 'tooEarly', headline: { message: 'vTooEarlyNoMedia', values: [{ count: 3 }] }, suspects: ['player', 'packager'] });
      const later = await judgeModel([at(0, 200), at(1, 425), at(2, 425), at(3, 425)]);
      expect(later.findings[0]?.headline).toEqual({ message: 'vTooEarlyRepeat', values: [{ count: 3 }] });
      // One 425 before each segment is a live player at the edge, not a problem.
      expect((await judgeModel([at(0, 425), at(1, 200), at(2, 425), at(3, 200), at(4, 425), at(5, 200)])).state).toBe('ok');
    });

    it('reads 425 on a stream that is not live as the CDN refusing early data', async () => {
      const vod = { url: 'https://cdn.example/index.m3u8', status: 200, mimeType: 'application/vnd.apple.mpegurl', startedAt: 999_000, time: 30, timings: { blocked: -1, dns: -1, connect: -1, ssl: -1, send: 1, wait: 20, receive: 9 }, bytes: 200, content: '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nseg0.ts\n#EXTINF:4,\nseg1.ts\n#EXT-X-ENDLIST\n' };
      const v = await judgeModel([vod, at(0, 200), at(1, 425), at(2, 200)]);
      expect(v.findings[0]).toMatchObject({ id: 'tooEarly', headline: { message: 'vTooEarlyNotLive', values: [{ count: 1 }] }, actions: ['vActEarlyData'] });
    });

    it('names the slowest request among those the first-byte figures counted', async () => {
      const v = await judgeModel([...[0, 1, 2, 3, 4].map((i) => at(i, 200, 1500)), at(5, 425, 5000)]);
      const slowest = v.findings.find((f) => f.id === 'firstByteSlow')!.evidence.find((e) => e.message === 'vEvSlowest')!;
      expect(slowest.text).not.toBe('https://cdn.example/seg5.ts');
      expect(slowest.values).toEqual([{ duration: 1501 }]);
    });

    it("doesn't list a 425 as slow", async () => {
      const { requestSlow } = await net();
      expect(requestSlow({ status: 425, ttfbMs: 5000, headroom: null })).toBe(false);
    });
  });
});
