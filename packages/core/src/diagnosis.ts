import { playlistCachedTooLong } from './delivery';
import type { NetworkSummary } from './network';
import type { Summary } from './types';

/**
 * Stream diagnosis: which figures matter for what the viewer is after (the
 * goal), the limits each should stay within, and notes on what is outside
 * them. The rules are data: each names a figure, how to read it, and its
 * limits per goal, so limits can be tuned in one table. Pure and DOM-free,
 * so the extension and other apps share it; message keys are resolved by
 * the app's own translations.
 */
export type Goal = 'general' | 'live' | 'vod';
export type GoalChoice = 'auto' | Goal;
export type Level = 'warn' | 'bad';

export type StatKey =
  | 'startup'
  | 'license'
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
  | 'clockLatency'
  | 'latencyTrend'
  | 'playbackRate'
  | 'playlistLate'
  | 'gaps'
  | 'liveChanges'
  | 'parts'
  | 'tracks'
  | 'trackSwitch'
  | 'ads'
  | 'segments'
  | 'keyFile'
  | 'access'
  | 'data'
  | 'requests'
  | 'failed'
  | 'queued'
  | 'cached'
  | 'cmcdShare'
  | 'cmcdStarvation'
  | 'cmcdInvalid'
  | 'cmcdSessions'
  | 'cacheHit'
  | 'missTtfb'
  | 'playlistCache'
  | 'connections'
  | 'http';

/** A value in a note, formatted by the app in its own language. */
export type NoteValue =
  | { duration: number }
  | { seconds: number }
  | { share: number }
  | { times: number }
  | { count: number }
  | { bytes: number }
  | { perMinute: number };

export interface Note {
  level: Level | 'info';
  key: StatKey;
  /** Message key in the app's translations. */
  message: string;
  values: NoteValue[];
  /**
   * The limit that was crossed, in the same unit as the first value, so the
   * reader can see what the verdict rests on. Absent for fixed verdicts and
   * for notes whose message already names the limit.
   */
  limit?: NoteValue;
}

export interface Assessment {
  levels: Partial<Record<StatKey, Level>>;
  notes: Note[];
}

/** A value past `warn` is worth a look, past `bad` is a problem. */
export interface Limit {
  warn: number;
  bad: number;
}

export interface Rule<S> {
  key: StatKey;
  message: string;
  /** Higher is worse ('above') or lower is worse ('below'). */
  direction: 'above' | 'below';
  /** Limits per goal; a goal left out doesn't check this figure. */
  limits: Partial<Record<Goal, Limit>>;
  /** The figure to judge; null skips the rule. */
  measure(s: S): number | null;
  /** Values for the note, given the limit that applied. */
  values(s: S, limit: Limit): NoteValue[];
  /**
   * The crossed limit as shown to the reader. By default it takes the unit of
   * the note's first value; 'named' means the message already shows it.
   */
  shownLimit?: 'named' | ((limit: number) => NoteValue);
  /** Further figures to mark at the same level. */
  marks?(s: S): StatKey[];
  /** When the rule applies at all, beyond having a value. */
  when?(s: S): boolean;
  /** Skip this rule when an earlier rule with this key already raised a note. */
  unless?: StatKey;
}

/** An unconditional verdict, for states a limit can't express (failed startup, a stall right now). */
export interface FixedRule<S> {
  key: StatKey;
  message: string;
  level: Level | 'info';
  when(s: S, goal: Goal): boolean;
  values(s: S): NoteValue[];
  marks?(s: S): StatKey[];
  /** Rules with these keys are skipped once this one fires. */
  replaces?: StatKey[];
}

export type AnyRule<S> = Rule<S> | FixedRule<S>;

const isFixed = <S>(r: AnyRule<S>): r is FixedRule<S> => 'level' in r;

export function parseGoal(raw: unknown): GoalChoice {
  return raw === 'general' || raw === 'live' || raw === 'vod' ? raw : 'auto';
}

/** Auto picks low-latency live for a live stream and smooth VOD otherwise; without playback data, general. */
export function resolveGoal(choice: GoalChoice, live: boolean | null | undefined): Goal {
  if (choice !== 'auto') return choice;
  if (live === true) return 'live';
  return live === false ? 'vod' : 'general';
}

/**
 * The goal for the DevTools panel, which sees only requests: auto takes the
 * live limits once a manifest it read was live, and stays general otherwise
 * (a stream that isn't live may still be a VOD clip or an event in its last
 * minutes, so the panel doesn't pick the stricter VOD limits on its own).
 */
export function resolveNetworkGoal(choice: GoalChoice, streamLive: boolean | null | undefined): Goal {
  return resolveGoal(choice, streamLive === true ? true : null);
}

/** Message keys of the "what to watch" lines for each goal. */
export const WATCH: Record<Goal, string[]> = {
  live: ['guideLive1', 'guideLive2', 'guideLive3', 'guideLive4', 'guideLive5'],
  vod: ['guideVod1', 'guideVod2', 'guideVod3', 'guideVod4', 'guideVod5'],
  general: ['guideGeneral1', 'guideGeneral2', 'guideGeneral3'],
};
export const WATCH_DEVTOOLS: string[] = ['guideDevtools1', 'guideDevtools2', 'guideGeneral2'];

// Typed constructors, so each rule's functions know the summary they read.
const playLimited = (r: Rule<Summary>): AnyRule<Summary> => r;
const playFixed = (r: FixedRule<Summary>): AnyRule<Summary> => r;
const netLimited = (r: Rule<NetworkSummary>): AnyRule<NetworkSummary> => r;
const netFixed = (r: FixedRule<NetworkSummary>): AnyRule<NetworkSummary> => r;

const avgSeek = (s: Summary) => (s.seekCount > 0 ? s.totalSeekMs / s.seekCount : null);
const playingNoStall = (s: Summary) => s.startupState === 'started' && s.currentStallMs === 0;

/** Player page rules, checked in order; worst notes are listed first. */
/** Stalls too short for a viewer to notice (a frame or two while the buffer refills), so no verdict counts them. */
export const TINY_STALL_MS = 250;
export const onlyTinyStalls = (s: Pick<Summary, 'stallCount' | 'totalStallMs'>): boolean =>
  s.stallCount > 0 && s.stallCount <= 2 && s.totalStallMs < TINY_STALL_MS;

export const PLAYBACK_RULES: AnyRule<Summary>[] = [
  playFixed({
    key: 'startup',
    message: 'noteStartupFailed',
    level: 'bad',
    when: (s) => s.startupState === 'failed',
    values: () => [],
    replaces: ['startup'],
  }),
  playLimited({
    key: 'startup',
    message: 'noteStartupSlow',
    direction: 'above',
    limits: { general: { warn: 3000, bad: 8000 }, live: { warn: 3000, bad: 6000 }, vod: { warn: 2000, bad: 5000 } },
    measure: (s) => s.startupMs,
    values: (s) => [{ duration: s.startupMs ?? 0 }],
  }),
  playFixed({
    key: 'license',
    message: 'noteLicenseFailed',
    level: 'bad',
    when: (s) => s.licenseFailCount > 0,
    values: (s) => [{ count: s.licenseFailCount }],
  }),
  // One message per key status, since what to do differs: HDCP, an expired license, a CDM failure.
  playFixed({
    key: 'license',
    message: 'noteKeyOutputRestricted',
    level: 'bad',
    when: (s) => s.keyIssue === 'output-restricted' || s.keyIssue === 'output-downscaled',
    values: () => [],
    replaces: ['license'],
  }),
  playFixed({
    key: 'license',
    message: 'noteKeyExpired',
    level: 'bad',
    when: (s) => s.keyIssue === 'expired',
    values: () => [],
    replaces: ['license'],
  }),
  playFixed({
    key: 'license',
    message: 'noteKeyInternal',
    level: 'bad',
    when: (s) => s.keyIssue === 'internal-error',
    values: () => [],
    replaces: ['license'],
  }),
  // HLS AES-128 without DRM: the player can't decrypt without its key file.
  playFixed({
    key: 'keyFile',
    message: 'noteKeyFileFailed',
    level: 'bad',
    when: (s) => s.keyFileFailCount > 0,
    values: (s) => [{ count: s.keyFileFailCount }],
  }),
  // 401 or 403: the server stopped accepting the token, signature or cookie. A past expiry in the address says which.
  playFixed({
    key: 'access',
    message: 'noteTokenExpired',
    level: 'bad',
    when: (s) => s.authFailCount > 0 && s.tokenExpired,
    values: (s) => [{ count: s.authFailCount }],
  }),
  playFixed({
    key: 'access',
    message: 'noteAuthRefused',
    level: 'bad',
    when: (s) => s.authFailCount > 0 && !s.tokenExpired,
    values: (s) => [{ count: s.authFailCount }],
  }),
  playFixed({
    key: 'tracks',
    message: 'noteTrackFailed',
    level: 'warn',
    when: (s) => s.trackFailCount > 0,
    values: (s) => [{ count: s.trackFailCount }],
  }),
  playLimited({
    key: 'trackSwitch',
    message: 'noteTrackSwitchSlow',
    direction: 'above',
    // A language change the viewer asked for; past a few seconds it reads as broken.
    limits: { general: { warn: 2000, bad: 5000 }, live: { warn: 2000, bad: 5000 }, vod: { warn: 1500, bad: 4000 } },
    measure: (s) => s.maxTrackSwitchMs,
    values: (s) => [{ duration: s.maxTrackSwitchMs ?? 0 }],
  }),
  playFixed({
    key: 'ads',
    message: 'noteAdBoundaryStall',
    level: 'bad',
    // Same as the stalls rule: one or two too short to notice say nothing about the splice.
    when: (s) => s.adBoundaryStallCount > 0 && !onlyTinyStalls(s),
    values: (s) => [{ count: s.adBoundaryStallCount }],
    marks: () => ['stalls'],
  }),
  playLimited({
    key: 'license',
    message: 'noteLicenseSlow',
    direction: 'above',
    // The first license request holds up the start of a protected stream.
    limits: { general: { warn: 1000, bad: 3000 }, live: { warn: 800, bad: 2000 }, vod: { warn: 1500, bad: 4000 } },
    measure: (s) => s.licenseMs,
    values: (s) => [{ duration: s.licenseMs ?? 0 }],
  }),
  playFixed({
    key: 'stallTime',
    message: 'noteStallNow',
    level: 'bad',
    when: (s) => s.currentStallMs > 0,
    values: (s) => [{ duration: s.currentStallMs }],
    marks: () => ['stalls'],
    replaces: ['stalls'],
  }),
  playLimited({
    key: 'stalls',
    message: 'noteStalls',
    direction: 'above',
    limits: { general: { warn: 1, bad: 3 }, live: { warn: 1, bad: 3 }, vod: { warn: 1, bad: 1 } },
    measure: (s) => (onlyTinyStalls(s) ? 0 : s.stallCount),
    values: (s) => [{ count: s.stallCount }, { duration: s.totalStallMs }],
    marks: () => ['stallTime'],
  }),
  playLimited({
    key: 'bufferTrend',
    message: 'noteBufferFalling',
    direction: 'below',
    limits: { general: { warn: -0.25, bad: -0.5 }, live: { warn: -0.5, bad: -1 }, vod: { warn: -0.25, bad: -0.5 } },
    // A full buffer drains while the player waits to fetch more; that only matters when it would run dry soon.
    when: (s) => playingNoStall(s) && !s.bufferedToEnd && emptiesWithin(s, FALLING_HORIZON_S),
    measure: (s) => s.bufferTrend,
    // Shown per minute so the unit reads once (s/min); the limits stay in seconds per second.
    values: (s) => [{ perMinute: (s.bufferTrend ?? 0) * 60 }, { seconds: s.bufferAhead ?? 0 }],
    shownLimit: (n) => ({ perMinute: n * 60 }),
    // A small buffer that is also falling is one problem, shown once.
    marks: (s) => (s.bufferAhead !== null && s.bufferAhead < BUFFER_LOW_FOR_MARK ? ['buffer'] : []),
  }),
  playLimited({
    key: 'buffer',
    message: 'noteBufferLow',
    direction: 'below',
    limits: { general: { warn: 4, bad: 2 }, live: { warn: 1, bad: 0.5 }, vod: { warn: 10, bad: 4 } },
    when: (s) => playingNoStall(s) && !s.bufferedToEnd,
    unless: 'bufferTrend',
    measure: (s) => s.bufferAhead,
    values: (s, limit) => [{ seconds: s.bufferAhead ?? 0 }, { seconds: limit.warn }],
    shownLimit: 'named',
  }),
  playLimited({
    key: 'latency',
    message: 'noteLatencyHigh',
    direction: 'above',
    // Latency over the player's target, as a multiple of it.
    limits: { general: { warn: 2, bad: 3 }, live: { warn: 1.5, bad: 2 } },
    when: (s) => s.live === true && s.targetLatency !== null && s.targetLatency > 0,
    measure: (s) => (s.liveLatency === null || !s.targetLatency ? null : s.liveLatency / s.targetLatency),
    values: (s) => [{ seconds: s.liveLatency ?? 0 }, { seconds: s.targetLatency ?? 0 }],
    // Judged as a multiple of the player's target.
    shownLimit: (n) => ({ times: n }),
  }),
  playLimited({
    key: 'latency',
    message: 'noteLatencyHigh',
    direction: 'above',
    // Without a target, seconds behind live.
    limits: { general: { warn: 10, bad: 20 }, live: { warn: 5, bad: 10 } },
    when: (s) => s.live === true && !s.targetLatency,
    measure: (s) => s.liveLatency,
    values: (s, limit) => [{ seconds: s.liveLatency ?? 0 }, { seconds: limit.warn }],
    shownLimit: 'named',
  }),
  playLimited({
    key: 'latencyTrend',
    message: 'noteLatencyRising',
    direction: 'above',
    limits: { general: { warn: 1, bad: 3 }, live: { warn: 0.5, bad: 2 } },
    when: (s) => s.live === true,
    measure: (s) => s.latencyTrend,
    values: (s) => [{ perMinute: s.latencyTrend ?? 0 }],
  }),
  playLimited({
    key: 'playlistLate',
    message: 'notePlaylistLate',
    direction: 'above',
    limits: { general: { warn: 1, bad: 5 }, live: { warn: 1, bad: 3 } },
    when: (s) => s.live === true,
    measure: (s) => s.playlistLateCount,
    values: (s) => [{ count: s.playlistLateCount }, { duration: s.maxPlaylistGapMs ?? 0 }],
  }),
  // A hole between segments that follow on: media the packager left out, which the player has to skip or stall at.
  // The timeline marks the same holes (MEDIA_HOLE_S), so its count and the notes agree.
  playLimited({
    key: 'gaps',
    message: 'noteMediaGaps',
    direction: 'above',
    limits: { general: { warn: 1, bad: 3 }, vod: { warn: 1, bad: 3 }, live: { warn: 1, bad: 3 } },
    measure: (s) => s.mediaGapCount ?? null,
    values: (s) => [{ count: s.mediaGapCount ?? 0 }, { seconds: s.maxMediaGapS ?? 0 }],
  }),
  // The playlist reloads on time but brings no new segment: the encoder or packager stopped.
  playLimited({
    key: 'liveChanges',
    message: 'notePlaylistStalled',
    direction: 'above',
    limits: { general: { warn: 1, bad: 3 }, live: { warn: 1, bad: 2 } },
    when: (s) => s.live === true,
    measure: (s) => s.playlistStallCount,
    values: (s) => [{ count: s.playlistStallCount }, { duration: s.maxNoNewSegmentMs ?? 0 }],
  }),
  playLimited({
    key: 'liveChanges',
    message: 'notePlaylistSkipped',
    direction: 'above',
    limits: { general: { warn: 1, bad: 5 }, live: { warn: 1, bad: 3 } },
    when: (s) => s.live === true,
    measure: (s) => s.playlistSkippedSegments,
    values: (s) => [{ count: s.playlistSkippedSegments }],
  }),
  playFixed({
    key: 'liveChanges',
    message: 'notePlaylistReset',
    level: 'info',
    when: (s) => s.live === true && s.playlistResetCount > 0,
    values: (s) => [{ count: s.playlistResetCount }],
  }),
  playFixed({
    key: 'playbackRate',
    message: 'noteCatchUp',
    level: 'info',
    when: (s, goal) => goal === 'live' && s.live === true && s.playbackRate !== null && s.playbackRate > 1.01,
    values: (s) => [{ times: s.playbackRate ?? 1 }],
  }),
  playLimited({
    key: 'headroom',
    message: 'noteHeadroomLow',
    direction: 'below',
    limits: { general: { warn: 1.5, bad: 1 }, live: { warn: 1.5, bad: 1.2 }, vod: { warn: 1.5, bad: 1 } },
    measure: (s) => s.p10Headroom,
    values: (s) => [{ times: s.p10Headroom ?? 0 }],
  }),
  playLimited({
    key: 'slowShare',
    message: 'noteSlowShare',
    direction: 'above',
    limits: { general: { warn: 0.1, bad: 0.25 }, live: { warn: 0.02, bad: 0.1 }, vod: { warn: 0.05, bad: 0.2 } },
    when: (s) => s.slowCount > 0,
    measure: (s) => s.slowShare,
    values: (s) => [{ share: s.slowShare ?? 0 }],
  }),
  playLimited({
    key: 'ttfbP95',
    message: 'noteTtfbTail',
    direction: 'above',
    limits: { general: { warn: 1000, bad: 2000 }, live: { warn: 500, bad: 1000 }, vod: { warn: 1000, bad: 2000 } },
    measure: (s) => s.p95TtfbMs,
    values: (s) => [{ duration: s.p95TtfbMs ?? 0 }],
  }),
  playLimited({
    key: 'drops',
    message: 'noteDrops',
    direction: 'above',
    limits: { general: { warn: 0.01, bad: 0.05 }, live: { warn: 0.01, bad: 0.05 }, vod: { warn: 0.01, bad: 0.05 } },
    measure: (s) => s.recentDropRate,
    values: (s) => [{ share: s.recentDropRate ?? 0 }],
  }),
  playLimited({
    key: 'downswitches',
    message: 'noteDownswitches',
    direction: 'above',
    limits: { general: { warn: 5, bad: Infinity }, live: { warn: 3, bad: Infinity }, vod: { warn: 3, bad: Infinity } },
    measure: (s) => s.downswitchCount,
    values: (s) => [{ count: s.downswitchCount }],
  }),
  playLimited({
    key: 'abandoned',
    message: 'noteAbandoned',
    direction: 'above',
    limits: { general: { warn: 3, bad: Infinity }, live: { warn: 1, bad: 5 }, vod: { warn: 1, bad: 5 } },
    measure: (s) => s.abandonedCount,
    values: (s) => [{ count: s.abandonedCount }, { bytes: s.abandonedBytes }],
  }),
  playFixed({
    key: 'errors',
    message: 'noteErrors',
    level: 'bad',
    when: (s) => s.fatalErrorCount > 0,
    values: (s) => [{ count: s.errorCount }, { count: s.fatalErrorCount }],
    replaces: ['errors'],
  }),
  playFixed({
    key: 'errors',
    message: 'noteErrors',
    level: 'warn',
    when: (s) => s.errorCount > 0,
    values: (s) => [{ count: s.errorCount }, { count: s.fatalErrorCount }],
  }),
  playLimited({
    key: 'seek',
    message: 'noteSeekSlow',
    direction: 'above',
    limits: { general: { warn: 2000, bad: 5000 }, vod: { warn: 2000, bad: 5000 } },
    measure: avgSeek,
    values: (s) => [{ duration: avgSeek(s) ?? 0 }],
  }),
  playLimited({
    key: 'bitrateRatio',
    message: 'noteBitratePeak',
    direction: 'above',
    // A manifest that understates its peak misleads ABR, but playback may be fine: worth a look, not a problem.
    limits: { general: { warn: 1.1, bad: Infinity }, live: { warn: 1.1, bad: Infinity }, vod: { warn: 1.1, bad: Infinity } },
    measure: (s) => s.peakBitrateRatio,
    values: (s) => [{ times: s.peakBitrateRatio ?? 0 }],
  }),
];

/** The buffer card is marked with a falling trend only while the buffer is also small. */
const BUFFER_LOW_FOR_MARK = 10;
/** A falling buffer is worth a note when, at this rate, it runs dry within this many seconds. */
const FALLING_HORIZON_S = 60;

function emptiesWithin(s: Summary, seconds: number): boolean {
  if (s.bufferAhead === null || s.bufferTrend === null || s.bufferTrend >= 0) return true;
  return s.bufferAhead / -s.bufferTrend <= seconds;
}

/** DevTools panel rules: only network figures. */
export const NETWORK_RULES: AnyRule<NetworkSummary>[] = [
  // The page's own player reports buffer starvation in CMCD (bs): a stall seen from the player's side.
  netLimited({
    key: 'cmcdStarvation',
    message: 'noteCmcdStarvation',
    direction: 'above',
    limits: { general: { warn: 1, bad: 3 }, live: { warn: 1, bad: 3 }, vod: { warn: 1, bad: 2 } },
    measure: (s) => s.cmcd?.starvation ?? null,
    values: (s) => [{ count: s.cmcd?.starvation ?? 0 }],
  }),
  netFixed({
    key: 'cmcdInvalid',
    message: 'noteCmcdInvalid',
    level: 'warn',
    when: (s) => (s.cmcd?.invalid ?? 0) > 0,
    values: (s) => [{ count: s.cmcd?.invalid ?? 0 }],
  }),
  netFixed({
    key: 'keyFile',
    message: 'noteKeyFileFailed',
    level: 'bad',
    when: (s) => s.keyFailCount > 0,
    values: (s) => [{ count: s.keyFailCount }],
  }),
  netFixed({
    key: 'access',
    message: 'noteAuthRefused',
    level: 'bad',
    when: (s) => s.authFailCount > 0,
    values: (s) => [{ count: s.authFailCount }],
  }),
  netFixed({
    key: 'failed',
    message: 'noteFailed',
    level: 'bad',
    when: (s) => s.failedCount >= 3,
    values: (s) => [{ count: s.failedCount }],
    replaces: ['failed'],
  }),
  netFixed({
    key: 'failed',
    message: 'noteFailed',
    level: 'warn',
    when: (s) => s.failedCount > 0,
    values: (s) => [{ count: s.failedCount }],
  }),
  netLimited({
    key: 'headroom',
    message: 'noteHeadroomLow',
    direction: 'below',
    limits: { general: { warn: 1.5, bad: 1 }, live: { warn: 1.5, bad: 1.2 }, vod: { warn: 1.5, bad: 1 } },
    measure: (s) => s.p10Headroom,
    values: (s) => [{ times: s.p10Headroom ?? 0 }],
  }),
  netLimited({
    key: 'slowShare',
    message: 'noteSlowShare',
    direction: 'above',
    limits: { general: { warn: 0.1, bad: 0.25 }, live: { warn: 0.02, bad: 0.1 }, vod: { warn: 0.05, bad: 0.2 } },
    when: (s) => s.slowCount > 0,
    measure: (s) => s.slowShare,
    values: (s) => [{ share: s.slowShare ?? 0 }],
  }),
  netLimited({
    key: 'ttfbP95',
    message: 'noteTtfbTail',
    direction: 'above',
    limits: { general: { warn: 1000, bad: 2000 }, live: { warn: 500, bad: 1000 }, vod: { warn: 1000, bad: 2000 } },
    measure: (s) => s.p95TtfbMs,
    values: (s) => [{ duration: s.p95TtfbMs ?? 0 }],
  }),
  netLimited({
    key: 'queued',
    message: 'noteQueued',
    direction: 'above',
    limits: { general: { warn: 200, bad: 1000 }, live: { warn: 200, bad: 1000 }, vod: { warn: 200, bad: 1000 } },
    measure: (s) => s.medianQueuedMs,
    values: (s) => [{ duration: s.medianQueuedMs ?? 0 }],
  }),
  netFixed({
    key: 'liveChanges',
    message: 'notePlaylistStalled',
    level: 'warn',
    when: (s) => s.playlistStallCount > 0,
    values: (s) => [{ count: s.playlistStallCount }, { duration: s.maxNoNewSegmentMs ?? 0 }],
  }),
  netFixed({
    key: 'liveChanges',
    message: 'notePlaylistSkipped',
    level: 'warn',
    when: (s) => s.playlistSkippedSegments > 0,
    values: (s) => [{ count: s.playlistSkippedSegments }],
  }),
  netFixed({
    key: 'liveChanges',
    message: 'notePlaylistReset',
    level: 'info',
    when: (s) => s.playlistResetCount > 0,
    values: (s) => [{ count: s.playlistResetCount }],
  }),
  // A live playlist cached past half its target duration reaches players late.
  netFixed({
    key: 'playlistCache',
    message: 'notePlaylistCached',
    level: 'warn',
    when: (s) => (s.delivery ? playlistCachedTooLong(s.delivery) : false),
    values: (s) => [{ seconds: s.delivery?.playlistMaxAge ?? 0 }, { seconds: s.delivery?.playlistTarget ?? 0 }],
  }),
  netLimited({
    key: 'cacheHit',
    message: 'noteCacheHitLow',
    direction: 'below',
    limits: { general: { warn: 0.8, bad: 0.5 }, live: { warn: 0.9, bad: 0.7 }, vod: { warn: 0.8, bad: 0.5 } },
    measure: (s) => s.delivery?.hitRatio ?? null,
    values: (s) => [{ share: s.delivery?.hitRatio ?? 0 }],
  }),
  // Misses that take far longer than hits: the origin, not the edge, is slow.
  netFixed({
    key: 'missTtfb',
    message: 'noteMissSlow',
    level: 'info',
    when: (s) => {
      const d = s.delivery;
      return !!d && d.miss >= 3 && d.medianMissTtfbMs !== null && d.medianHitTtfbMs !== null && d.medianMissTtfbMs >= 300 && d.medianMissTtfbMs >= 3 * d.medianHitTtfbMs;
    },
    values: (s) => [{ duration: s.delivery?.medianMissTtfbMs ?? 0 }, { duration: s.delivery?.medianHitTtfbMs ?? 0 }],
  }),
  // Most requests opening a connection: keep-alive or connection reuse isn't working.
  netFixed({
    key: 'connections',
    message: 'noteNewConnections',
    level: 'warn',
    when: (s) => {
      const d = s.delivery;
      return !!d && d.networkRequests >= 10 && d.newConnections / d.networkRequests > 0.5;
    },
    values: (s) => [{ share: s.delivery && s.delivery.networkRequests ? s.delivery.newConnections / s.delivery.networkRequests : 0 }],
  }),
  netFixed({
    key: 'http',
    message: 'noteHttp1',
    level: 'info',
    when: (s) => s.delivery?.http[0]?.version === 'HTTP/1.1',
    values: () => [],
  }),
  netFixed({
    key: 'cached',
    message: 'noteCached',
    level: 'info',
    when: (s) => s.cachedCount > 0,
    values: (s) => [{ count: s.cachedCount }],
  }),
];

function judge(value: number, limit: Limit, direction: Rule<unknown>['direction']): Level | undefined {
  if (!Number.isFinite(value)) return undefined;
  if (direction === 'above') {
    if (value >= limit.bad) return 'bad';
    return value >= limit.warn ? 'warn' : undefined;
  }
  if (value < limit.bad) return 'bad';
  return value < limit.warn ? 'warn' : undefined;
}

const RANK: Record<Note['level'], number> = { bad: 0, warn: 1, info: 2 };

/** Runs `rules` for `goal`: the level of each flagged figure, and notes, worst first. */
/** A limit in the unit of a note value. */
function sameUnit(v: NoteValue | undefined, n: number): NoteValue | undefined {
  if (!v || !Number.isFinite(n)) return undefined;
  const kind = Object.keys(v)[0] as keyof NoteValue | undefined;
  return kind ? ({ [kind]: n } as unknown as NoteValue) : undefined;
}

export function assess<S>(s: S, goal: Goal, rules: readonly AnyRule<S>[]): Assessment {
  const levels: Partial<Record<StatKey, Level>> = {};
  const notes: Note[] = [];
  const raised = new Set<StatKey>();
  const replaced = new Set<StatKey>();
  const mark = (key: StatKey, level: Level) => {
    if (levels[key] !== 'bad') levels[key] = level;
  };

  for (const rule of rules) {
    if (replaced.has(rule.key)) continue;
    if (isFixed(rule)) {
      if (!rule.when(s, goal)) continue;
      notes.push({ level: rule.level, key: rule.key, message: rule.message, values: rule.values(s) });
      raised.add(rule.key);
      for (const k of rule.replaces ?? []) replaced.add(k);
      if (rule.level !== 'info') {
        mark(rule.key, rule.level);
        for (const k of rule.marks?.(s) ?? []) mark(k, rule.level);
      }
      continue;
    }
    const limit = rule.limits[goal];
    if (!limit || (rule.unless && raised.has(rule.unless)) || (rule.when && !rule.when(s))) continue;
    const value = rule.measure(s);
    if (value === null) continue;
    const level = judge(value, limit, rule.direction);
    if (!level) continue;
    const values = rule.values(s, limit);
    const crossed = level === 'bad' ? limit.bad : limit.warn;
    const shown = rule.shownLimit === 'named' ? undefined : rule.shownLimit ? rule.shownLimit(crossed) : sameUnit(values[0], crossed);
    notes.push({ level, key: rule.key, message: rule.message, values, ...(shown ? { limit: shown } : {}) });
    raised.add(rule.key);
    mark(rule.key, level);
    for (const k of rule.marks?.(s) ?? []) mark(k, level);
  }

  const order = notes.map((n, i) => ({ n, i })).sort((a, b) => RANK[a.n.level] - RANK[b.n.level] || a.i - b.i);
  return { levels, notes: order.map((x) => x.n) };
}

export const assessPlayback = (s: Summary, goal: Goal): Assessment => assess(s, goal, PLAYBACK_RULES);
export const assessNetwork = (s: NetworkSummary, goal: Goal = 'general'): Assessment => assess(s, goal, NETWORK_RULES);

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
