import type { NetworkSummary } from '../src/network';
import type { Summary } from '../src/types';
import { describe, expect, it } from 'vitest';
import { assessNetwork, assessPlayback, countLevels, parseGoal, resolveGoal } from '../src/diagnosis';

function summary(over: Partial<Summary> = {}): Summary {
  return {
    segmentCount: 20,
    totalBytes: 1e7,
    avgThroughputBps: 2e7,
    medianTtfbMs: 80,
    p95TtfbMs: 200,
    p95DownloadMs: 400,
    minHeadroom: 3,
    p10Headroom: 4,
    slowShare: 0,
    slowCount: 0,
    startupMs: 900,
    startupState: 'started',
    stallCount: 0,
    totalStallMs: 0,
    currentStallMs: 0,
    seekCount: 0,
    totalSeekMs: 0,
    switchCount: 1,
    downswitchCount: 0,
    manualSwitchCount: 0,
    errorCount: 0,
    fatalErrorCount: 0,
    abandonedCount: 0,
    abandonedBytes: 0,
    abandonedMs: 0,
    droppedFrames: 0,
    totalFrames: 600,
    recentDropRate: 0,
    live: false,
    liveLatency: null,
    targetLatency: null,
    latencyBasis: null,
    clockLatency: null,
    latencyTrend: null,
    playbackRate: 1,
    playlistLateCount: 0,
    maxPlaylistGapMs: null,
    playlistStallCount: 0,
    maxNoNewSegmentMs: null,
    playlistSkippedSegments: 0,
    playlistResetCount: 0,
    bufferAhead: 20,
    bufferTrend: 0.5,
    bufferedToEnd: false,
    avgPlayedBitrate: 3e6,
    renditionTime: [],
    bitrateRatio: 0.95,
    peakBitrateRatio: 0.9,
    videoWidth: 1280,
    videoHeight: 720,
    partCount: 0,
    subtitleSegmentCount: 0,
    audioTrackCount: 0,
    subtitleTrackCount: 0,
    audioTrack: null,
    subtitleTrack: null,
    trackSwitchCount: 0,
    maxTrackSwitchMs: null,
    trackFailCount: 0,
    adBreakCount: 0,
    adBoundaryStallCount: 0,
    partTarget: null,
    lowLatencyMode: null,
    keySystem: null,
    licenseCount: 0,
    licenseMs: null,
    maxLicenseMs: null,
    licenseFailCount: 0,
    keyIssue: null,
    keyFileCount: 0,
    keyFileMs: null,
    maxKeyFileMs: null,
    keyFileFailCount: 0,
    authFailCount: 0,
    authFailStatus: null,
    tokenExpiresAt: null,
    tokenSource: null,
    tokenExpired: false,
    ...over,
  } as Summary;
}

describe('goal', () => {
  it('parses and resolves the choice', () => {
    expect(parseGoal('live')).toBe('live');
    expect(parseGoal('nope')).toBe('auto');
    expect(resolveGoal('auto', true)).toBe('live');
    expect(resolveGoal('auto', false)).toBe('vod');
    expect(resolveGoal('auto', null)).toBe('general');
    expect(resolveGoal('vod', true)).toBe('vod');
  });
});

describe('assessPlayback', () => {
  it('finds nothing in a healthy VOD session', () => {
    const a = assessPlayback(summary(), 'vod');
    expect(a.notes).toEqual([]);
    expect(a.levels).toEqual({});
  });

  it('treats any stall as a problem for VOD but only worth a look in general', () => {
    const s = summary({ stallCount: 1, totalStallMs: 1200 });
    expect(assessPlayback(s, 'vod').levels.stalls).toBe('bad');
    expect(assessPlayback(s, 'general').levels.stalls).toBe('warn');
    expect(assessPlayback(s, 'vod').levels.stallTime).toBe('bad');
  });

  it('flags a stall in progress first', () => {
    const a = assessPlayback(summary({ currentStallMs: 2500, totalStallMs: 2500, slowShare: 0.5, slowCount: 10 }), 'vod');
    expect(a.notes[0]?.message).toBe('noteStallNow');
    expect(a.levels.stallTime).toBe('bad');
  });

  it('judges buffer size by perspective', () => {
    const s = summary({ bufferAhead: 2, bufferTrend: 0 });
    expect(assessPlayback(s, 'vod').levels.buffer).toBe('bad');
    expect(assessPlayback(s, 'live').levels.buffer).toBeUndefined();
  });

  it('prefers the falling-buffer note over the small-buffer one', () => {
    const a = assessPlayback(summary({ bufferAhead: 6, bufferTrend: -0.6 }), 'vod');
    expect(a.levels.bufferTrend).toBe('bad');
    expect(a.levels.buffer).toBe('bad');
    expect(a.notes.map((n) => n.message)).toEqual(['noteBufferFalling']);
  });

  it('leaves a large buffer that drains while the player waits', () => {
    // 560 s ahead, falling at playback speed: nine minutes from running dry.
    const a = assessPlayback(summary({ bufferAhead: 560, bufferTrend: -1 }), 'vod');
    expect(a.levels.bufferTrend).toBeUndefined();
    // The same fall with 20 s left is a problem.
    expect(assessPlayback(summary({ bufferAhead: 20, bufferTrend: -1 }), 'vod').levels.bufferTrend).toBe('bad');
  });

  it('shows the crossed limit in the unit of the note', () => {
    const falling = assessPlayback(summary({ bufferAhead: 6, bufferTrend: -0.6 }), 'vod').notes[0];
    // The trend is judged in s/s but read per minute, so the limit is too.
    expect(falling?.limit).toEqual({ perMinute: -30 });
    const slow = assessPlayback(summary({ startupMs: 3000 }), 'vod').notes.find((n) => n.key === 'startup');
    expect(slow?.limit).toEqual({ duration: 2000 });
    // The small-buffer note already names its limit in the message.
    const small = assessPlayback(summary({ bufferAhead: 2, bufferTrend: 0 }), 'vod').notes.find((n) => n.key === 'buffer');
    expect(small?.limit).toBeUndefined();
    // Against the target, the limit is a multiple of it.
    const late = assessPlayback(summary({ live: true, liveLatency: 7, targetLatency: 3 }), 'live').notes.find((n) => n.key === 'latency');
    expect(late?.limit).toEqual({ times: 2 });
  });

  it('checks latency against the target for live', () => {
    const live = summary({ live: true, liveLatency: 7, targetLatency: 3, latencyTrend: 1, playbackRate: 1.1, bufferAhead: 2 });
    const a = assessPlayback(live, 'live');
    expect(a.levels.latency).toBe('bad');
    expect(a.levels.latencyTrend).toBe('warn');
    expect(a.notes.some((n) => n.message === 'noteCatchUp' && n.level === 'info')).toBe(true);
    // Live checks are off for VOD.
    expect(assessPlayback(live, 'vod').levels.latency).toBeUndefined();
  });

  it('marks failed startup and fatal errors as problems', () => {
    const a = assessPlayback(summary({ startupState: 'failed', startupMs: null, errorCount: 2, fatalErrorCount: 1 }), 'general');
    expect(a.levels.startup).toBe('bad');
    expect(a.levels.errors).toBe('bad');
  });

  it('ignores the buffer before playback starts', () => {
    const a = assessPlayback(summary({ startupState: 'waiting', startupMs: null, bufferAhead: 0 }), 'vod');
    expect(a.levels.buffer).toBeUndefined();
  });
});

describe('assessNetwork', () => {
  const net: NetworkSummary = {
    requestCount: 30,
    segmentCount: 25,
    failedCount: 0,
    totalBytes: 1e7,
    avgThroughputBps: 1e7,
    medianTtfbMs: 60,
    p95TtfbMs: 150,
    medianQueuedMs: 5,
    p95DownloadMs: 300,
    minHeadroom: 2,
    p10Headroom: 3,
    slowShare: 0,
    slowCount: 0,
    cachedCount: 0,
    cmcd: null,
    delivery: null,
    keyCount: 0,
    keyFailCount: 0,
    authFailCount: 0,
    playlistStallCount: 0,
    maxNoNewSegmentMs: null,
    playlistSkippedSegments: 0,
    playlistResetCount: 0,
  };

  it('flags failures, a long queue and a TTFB tail', () => {
    const a = assessNetwork({ ...net, failedCount: 4, medianQueuedMs: 400, p95TtfbMs: 1500 });
    expect(a.levels).toMatchObject({ failed: 'bad', queued: 'warn', ttfbP95: 'warn' });
  });

  it('uses the stricter live limits when picked', () => {
    expect(assessNetwork({ ...net, p95TtfbMs: 600 }, 'general').levels.ttfbP95).toBeUndefined();
    expect(assessNetwork({ ...net, p95TtfbMs: 600 }, 'live').levels.ttfbP95).toBe('warn');
  });

  it('notes cached responses without flagging them', () => {
    const a = assessNetwork({ ...net, cachedCount: 3 });
    expect(a.levels).toEqual({});
    expect(a.notes[0]).toMatchObject({ level: 'info', key: 'cached' });
  });
});

describe('countLevels', () => {
  it('counts the flags of a section', () => {
    expect(countLevels({ stalls: 'bad', errors: 'warn', drops: 'warn', buffer: 'bad' }, ['stalls', 'errors', 'drops'])).toEqual({ warn: 2, bad: 1 });
  });
});

describe('a stream buffered to its end', () => {
  it('does not flag the buffer draining once nothing is left to load', () => {
    expect(assessPlayback(summary({ bufferAhead: 3, bufferTrend: -1 }), 'vod').levels.bufferTrend).toBe('bad');
    const done = assessPlayback(summary({ bufferAhead: 3, bufferTrend: -1, bufferedToEnd: true }), 'vod');
    expect(done.levels.bufferTrend).toBeUndefined();
    expect(done.levels.buffer).toBeUndefined();
  });
});
