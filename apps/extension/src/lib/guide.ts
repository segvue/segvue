import type { NetworkSummary, Summary } from '@segvue/core';
import type { MessageKey } from './i18n';

/**
 * The reading guide: which figures matter for what the viewer is after, the
 * limits each figure should stay within, and notes on what is outside them.
 * Pure, so it can be tested without a page; the components format values.
 */
export type Perspective = 'general' | 'live' | 'vod';
export type PerspectiveChoice = 'auto' | Perspective;
export type Level = 'warn' | 'bad';

export type StatKey =
  | 'startup'
  | 'ttfb'
  | 'ttfbP95'
  | 'p95'
  | 'throughput'
  | 'headroom'
  | 'slowShare'
  | 'bitrateRatio'
  | 'buffer'
  | 'bufferTrend'
  | 'stalls'
  | 'stallTime'
  | 'errors'
  | 'drops'
  | 'abandoned'
  | 'seek'
  | 'playedBitrate'
  | 'switches'
  | 'downswitches'
  | 'manual'
  | 'resolution'
  | 'latency'
  | 'latencyTrend'
  | 'playbackRate'
  | 'playlistLate'
  | 'segments'
  | 'data'
  | 'requests'
  | 'failed'
  | 'queued'
  | 'cached';

/** A value in a note, formatted by the page in the current language. */
export type NoteValue =
  | { duration: number }
  | { seconds: number }
  | { share: number }
  | { times: number }
  | { count: number }
  | { bytes: number }
  | { perMinute: number }
  | { perSecond: number };

export interface Note {
  level: Level | 'info';
  key: StatKey;
  message: MessageKey;
  values: NoteValue[];
}

export interface Assessment {
  levels: Partial<Record<StatKey, Level>>;
  notes: Note[];
}

export function parsePerspective(raw: unknown): PerspectiveChoice {
  return raw === 'general' || raw === 'live' || raw === 'vod' ? raw : 'auto';
}

/** Auto picks low-latency live for a live stream and smooth VOD otherwise; without playback data, general. */
export function resolvePerspective(choice: PerspectiveChoice, live: boolean | null | undefined): Perspective {
  if (choice !== 'auto') return choice;
  if (live === true) return 'live';
  return live === false ? 'vod' : 'general';
}

/** Lines under "What to watch" for each perspective. */
export const WATCH: Record<Perspective, MessageKey[]> = {
  live: ['guideLive1', 'guideLive2', 'guideLive3', 'guideLive4', 'guideLive5'],
  vod: ['guideVod1', 'guideVod2', 'guideVod3', 'guideVod4', 'guideVod5'],
  general: ['guideGeneral1', 'guideGeneral2', 'guideGeneral3'],
};
export const WATCH_DEVTOOLS: MessageKey[] = ['guideDevtools1', 'guideDevtools2', 'guideGeneral2'];

/** Low and high limits: a value past `warn` is worth a look, past `bad` is a problem. */
interface Limit {
  warn: number;
  bad: number;
}

interface Limits {
  startupMs: Limit;
  /** Buffer below these, in seconds, while playing. */
  buffer: Limit;
  /** Buffer falling faster than these, seconds per second (negative). */
  bufferTrend: Limit;
  headroom: Limit;
  slowShare: Limit;
  stalls: Limit;
  dropRate: Limit;
  downswitches: Limit;
  abandoned: Limit;
  ttfbP95Ms: Limit;
  seekMs: Limit;
  /** Latency over target, as a multiple of the target. */
  latencyOverTarget: Limit;
  /** Latency without a target, seconds. */
  latency: Limit;
  latencyTrend: Limit;
  playlistLate: Limit;
  peakBitrate: Limit;
}

const OFF: Limit = { warn: Infinity, bad: Infinity };

export const LIMITS: Record<Perspective, Limits> = {
  general: {
    startupMs: { warn: 3000, bad: 8000 },
    buffer: { warn: 4, bad: 2 },
    bufferTrend: { warn: -0.25, bad: -0.5 },
    headroom: { warn: 1.5, bad: 1 },
    slowShare: { warn: 0.1, bad: 0.25 },
    stalls: { warn: 1, bad: 3 },
    dropRate: { warn: 0.01, bad: 0.05 },
    downswitches: { warn: 5, bad: Infinity },
    abandoned: { warn: 3, bad: Infinity },
    ttfbP95Ms: { warn: 1000, bad: 2000 },
    seekMs: { warn: 2000, bad: 5000 },
    latencyOverTarget: { warn: 2, bad: 3 },
    latency: { warn: 10, bad: 20 },
    latencyTrend: { warn: 1, bad: 3 },
    playlistLate: { warn: 1, bad: 5 },
    // A manifest that understates its peak misleads ABR, but playback may be fine: worth a look, not a problem.
    peakBitrate: { warn: 1.1, bad: Infinity },
  },
  live: {
    startupMs: { warn: 3000, bad: 6000 },
    buffer: { warn: 1, bad: 0.5 },
    bufferTrend: { warn: -0.5, bad: -1 },
    headroom: { warn: 1.5, bad: 1.2 },
    slowShare: { warn: 0.02, bad: 0.1 },
    stalls: { warn: 1, bad: 3 },
    dropRate: { warn: 0.01, bad: 0.05 },
    downswitches: { warn: 3, bad: Infinity },
    abandoned: { warn: 1, bad: 5 },
    ttfbP95Ms: { warn: 500, bad: 1000 },
    seekMs: OFF,
    latencyOverTarget: { warn: 1.5, bad: 2 },
    latency: { warn: 5, bad: 10 },
    latencyTrend: { warn: 0.5, bad: 2 },
    playlistLate: { warn: 1, bad: 3 },
    // A manifest that understates its peak misleads ABR, but playback may be fine: worth a look, not a problem.
    peakBitrate: { warn: 1.1, bad: Infinity },
  },
  vod: {
    startupMs: { warn: 2000, bad: 5000 },
    buffer: { warn: 10, bad: 4 },
    bufferTrend: { warn: -0.25, bad: -0.5 },
    headroom: { warn: 1.5, bad: 1 },
    slowShare: { warn: 0.05, bad: 0.2 },
    stalls: { warn: 1, bad: 1 },
    dropRate: { warn: 0.01, bad: 0.05 },
    downswitches: { warn: 3, bad: Infinity },
    abandoned: { warn: 1, bad: 5 },
    ttfbP95Ms: { warn: 1000, bad: 2000 },
    seekMs: { warn: 2000, bad: 5000 },
    latencyOverTarget: OFF,
    latency: OFF,
    latencyTrend: OFF,
    playlistLate: OFF,
    // A manifest that understates its peak misleads ABR, but playback may be fine: worth a look, not a problem.
    peakBitrate: { warn: 1.1, bad: Infinity },
  },
};

/** Higher is worse. */
function above(value: number | null | undefined, limit: Limit): Level | undefined {
  if (value == null || !Number.isFinite(value)) return undefined;
  if (value >= limit.bad) return 'bad';
  return value >= limit.warn ? 'warn' : undefined;
}

/** Lower is worse. */
function below(value: number | null | undefined, limit: Limit): Level | undefined {
  if (value == null || !Number.isFinite(value)) return undefined;
  if (value < limit.bad) return 'bad';
  return value < limit.warn ? 'warn' : undefined;
}

const RANK: Record<Note['level'], number> = { bad: 0, warn: 1, info: 2 };

class Builder {
  readonly levels: Partial<Record<StatKey, Level>> = {};
  readonly notes: Note[] = [];

  flag(key: StatKey, level: Level | undefined, message: MessageKey, values: NoteValue[]): void {
    if (!level) return;
    const prev = this.levels[key];
    if (prev !== 'bad') this.levels[key] = level;
    this.notes.push({ level, key, message, values });
  }

  info(key: StatKey, message: MessageKey, values: NoteValue[]): void {
    this.notes.push({ level: 'info', key, message, values });
  }

  done(): Assessment {
    // Worst first; the order of checks breaks ties.
    const notes = this.notes.map((n, i) => ({ n, i })).sort((a, b) => RANK[a.n.level] - RANK[b.n.level] || a.i - b.i);
    return { levels: this.levels, notes: notes.map((x) => x.n) };
  }
}

/** Player page: what is outside the perspective's limits. */
export function assessPlayback(s: Summary, p: Perspective): Assessment {
  const L = LIMITS[p];
  const b = new Builder();
  const started = s.startupState === 'started';

  if (s.startupState === 'failed') b.flag('startup', 'bad', 'noteStartupFailed', []);
  else b.flag('startup', above(s.startupMs, L.startupMs), 'noteStartupSlow', [{ duration: s.startupMs ?? 0 }]);

  if (s.currentStallMs > 0) {
    b.flag('stallTime', 'bad', 'noteStallNow', [{ duration: s.currentStallMs }]);
    b.levels.stalls = 'bad';
  } else {
    b.flag('stalls', above(s.stallCount, L.stalls), 'noteStalls', [{ count: s.stallCount }, { duration: s.totalStallMs }]);
    if (s.stallCount > 0) b.levels.stallTime = b.levels.stalls;
  }

  if (started && s.currentStallMs === 0) {
    const trend = below(s.bufferTrend, L.bufferTrend);
    if (trend) {
      b.flag('bufferTrend', trend, 'noteBufferFalling', [{ perSecond: s.bufferTrend ?? 0 }, { seconds: s.bufferAhead ?? 0 }]);
      if (below(s.bufferAhead, L.buffer)) b.levels.buffer = trend;
    } else {
      b.flag('buffer', below(s.bufferAhead, L.buffer), 'noteBufferLow', [{ seconds: s.bufferAhead ?? 0 }, { seconds: L.buffer.warn }]);
    }
  }

  if (s.live) {
    if (s.liveLatency !== null) {
      const over = s.targetLatency ? above(s.liveLatency / s.targetLatency, L.latencyOverTarget) : above(s.liveLatency, L.latency);
      b.flag('latency', over, 'noteLatencyHigh', [{ seconds: s.liveLatency }, { seconds: s.targetLatency ?? L.latency.warn }]);
    }
    b.flag('latencyTrend', above(s.latencyTrend, L.latencyTrend), 'noteLatencyRising', [{ perMinute: s.latencyTrend ?? 0 }]);
    b.flag('playlistLate', above(s.playlistLateCount, L.playlistLate), 'notePlaylistLate', [
      { count: s.playlistLateCount },
      { duration: s.maxPlaylistGapMs ?? 0 },
    ]);
    if (p === 'live' && s.playbackRate !== null && s.playbackRate > 1.01) b.info('playbackRate', 'noteCatchUp', [{ times: s.playbackRate }]);
  }

  b.flag('headroom', below(s.p10Headroom, L.headroom), 'noteHeadroomLow', [{ times: s.p10Headroom ?? 0 }]);
  if (s.slowShare !== null && s.slowCount > 0) b.flag('slowShare', above(s.slowShare, L.slowShare), 'noteSlowShare', [{ share: s.slowShare }]);
  b.flag('ttfbP95', above(s.p95TtfbMs, L.ttfbP95Ms), 'noteTtfbTail', [{ duration: s.p95TtfbMs ?? 0 }]);
  b.flag('drops', above(s.recentDropRate, L.dropRate), 'noteDrops', [{ share: s.recentDropRate ?? 0 }]);
  b.flag('downswitches', above(s.downswitchCount, L.downswitches), 'noteDownswitches', [{ count: s.downswitchCount }]);
  b.flag('abandoned', above(s.abandonedCount, L.abandoned), 'noteAbandoned', [{ count: s.abandonedCount }, { bytes: s.abandonedBytes }]);

  if (s.errorCount > 0) b.flag('errors', s.fatalErrorCount > 0 ? 'bad' : 'warn', 'noteErrors', [{ count: s.errorCount }, { count: s.fatalErrorCount }]);
  if (s.seekCount > 0) b.flag('seek', above(s.totalSeekMs / s.seekCount, L.seekMs), 'noteSeekSlow', [{ duration: s.totalSeekMs / s.seekCount }]);
  b.flag('bitrateRatio', above(s.peakBitrateRatio, L.peakBitrate), 'noteBitratePeak', [{ times: s.peakBitrateRatio ?? 0 }]);

  return b.done();
}

/** DevTools panel: only network figures, judged by the perspective's limits for downloads. */
export function assessNetwork(s: NetworkSummary, p: Perspective = 'general'): Assessment {
  const L = LIMITS[p];
  const b = new Builder();
  if (s.failedCount > 0) b.flag('failed', s.failedCount >= 3 ? 'bad' : 'warn', 'noteFailed', [{ count: s.failedCount }]);
  b.flag('headroom', below(s.p10Headroom, L.headroom), 'noteHeadroomLow', [{ times: s.p10Headroom ?? 0 }]);
  if (s.slowShare !== null && s.slowCount > 0) b.flag('slowShare', above(s.slowShare, L.slowShare), 'noteSlowShare', [{ share: s.slowShare }]);
  b.flag('ttfbP95', above(s.p95TtfbMs, L.ttfbP95Ms), 'noteTtfbTail', [{ duration: s.p95TtfbMs ?? 0 }]);
  b.flag('queued', above(s.medianQueuedMs, { warn: 200, bad: 1000 }), 'noteQueued', [{ duration: s.medianQueuedMs ?? 0 }]);
  if (s.cachedCount > 0) b.info('cached', 'noteCached', [{ count: s.cachedCount }]);
  return b.done();
}

/** Counts by level for a section's badge. */
export function countLevels(levels: Partial<Record<StatKey, Level>>, keys: readonly StatKey[]): { warn: number; bad: number } {
  let warn = 0;
  let bad = 0;
  for (const k of keys) {
    if (levels[k] === 'bad') bad++;
    else if (levels[k] === 'warn') warn++;
  }
  return { warn, bad };
}
