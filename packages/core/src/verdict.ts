import { classifyResponse } from './response';
import { onlyTinyStalls, type Assessment, type Goal, type Level, type NoteValue, type StatKey } from './diagnosis';
import type { NetworkSummary } from './network';
import type { FatalError, Summary } from './types';

/**
 * The verdict: what is wrong, where in the delivery chain it most likely
 * comes from, the figures that point there, and what to try. The rule
 * table in diagnosis.ts judges one figure at a time; this reads them
 * together, so a stalled live manifest with a full buffer is one finding
 * ("will stall in 6 s, the packager stopped") rather than three notes.
 *
 * Pure and DOM-free like the rest of the core; message keys are resolved by
 * the app's translations.
 */

/** Places a problem can come from, from the stream's source to the screen. */
export type Place = 'address' | 'auth' | 'access' | 'packager' | 'origin' | 'cdn' | 'network' | 'drm' | 'ads' | 'player' | 'device';

export const PLACES: readonly Place[] = ['packager', 'origin', 'cdn', 'network', 'player', 'device'];

export interface VerdictLine {
  message: string;
  values: NoteValue[];
  /** A request address or other text that goes in as it is. */
  text?: string;
}

export interface VerdictFinding {
  id: string;
  level: Level;
  /** One sentence: what happened, with its figures. */
  headline: VerdictLine;
  /** What it means for the viewer, when that isn't the headline itself. */
  impact?: VerdictLine;
  /** Where it most likely comes from, most likely first. */
  suspects: Place[];
  /** Places the figures rule out, so the reader doesn't chase them. */
  cleared: Place[];
  evidence: VerdictLine[];
  /** Message keys of things to try, in order. */
  actions: string[];
  /** Figures this finding rests on, for jumping to them. */
  stats: StatKey[];
}

/** `unknown`: figures came in, but not the ones a healthy verdict needs, so it says it can't tell. */
export type VerdictState = 'waiting' | 'unknown' | 'ok' | 'warn' | 'bad' | 'failed';

export interface Verdict {
  state: VerdictState;
  findings: VerdictFinding[];
}

const LEVEL_ORDER: Record<Level, number> = { bad: 0, warn: 1 };

/** Status classes of a failed request, each with its own cause and fix. */
export type FailureKind = 'notFound' | 'refused' | 'serverError' | 'otherStatus' | 'noResponse' | 'media' | 'drm';

export function failureKind(e: FatalError): FailureKind {
  const s = e.status;
  if (s === 404 || s === 410) return 'notFound';
  if (s === 401 || s === 403) return 'refused';
  if (s !== null && s >= 500) return 'serverError';
  if (s !== null) return 'otherStatus';
  if (/^(media|MEDIA|mediaError)/.test(e.category) || /^media-/.test(e.code) || /bufferAppend|bufferAdd|manifestIncompatible|Parsing|parse|CAPABILITY|unsupported/i.test(e.code)) return 'media';
  if (/key|license|drm|eme/i.test(`${e.category} ${e.code}`)) return 'drm';
  return 'noResponse';
}

/** What the failed request was for, read from the player's error code. */
function requestWhat(e: FatalError): 'manifest' | 'segment' | 'key' | 'other' {
  const c = `${e.code} ${e.url ?? ''}`;
  if (/manifest|level|playlist|\.m3u8|\.mpd|MANIFEST|\b1[01]\b|\b25\b/i.test(c)) return 'manifest';
  if (/frag|segment|\.ts\b|\.m4s|\.mp4/i.test(c)) return 'segment';
  if (/key/i.test(c)) return 'key';
  return 'other';
}

const WHAT_KEY = { manifest: 'vWhatManifest', segment: 'vWhatSegment', key: 'vWhatKey', other: 'vWhatRequest' } as const;

function failed(s: Summary): VerdictFinding | null {
  const e = s.fatalError;
  if (s.startupState !== 'failed' && !e) return null;
  if (s.licenseFailCount > 0 || s.keyIssue) {
    return {
      id: 'licenseFailed',
      level: 'bad',
      headline: { message: s.keyIssue ? 'vKeyIssue' : 'vLicenseFailed', values: [{ count: s.licenseFailCount }] },
      suspects: ['drm'],
      cleared: [],
      evidence: s.keySystem ? [{ message: 'vEvKeySystem', values: [], text: s.keySystem }] : [],
      actions: s.keyIssue === 'output-restricted' ? ['vActHdcp'] : ['vActLicenseServer', 'vActLicenseHeaders'],
      stats: ['license'],
    };
  }
  if (!e) {
    return { id: 'failed', level: 'bad', headline: { message: 'vFailed', values: [] }, suspects: [], cleared: [], evidence: [], actions: ['vActRetry'], stats: ['errors'] };
  }
  const kind = failureKind(e);
  const what: VerdictLine = { message: WHAT_KEY[requestWhat(e)], values: [] };
  const request: VerdictLine[] = e.url ? [{ message: 'vEvRequest', values: e.status ? [{ count: e.status }] : [], text: e.url }] : [];
  const code: VerdictLine = { message: 'vEvPlayerCode', values: [], text: e.code };
  switch (kind) {
    case 'notFound':
      return {
        id: 'notFound',
        level: 'bad',
        headline: { message: 'vNotFound', values: [{ count: e.status ?? 404 }] },
        impact: { message: 'vNotFoundWhy', values: [] },
        suspects: ['address', 'origin'],
        cleared: ['access'],
        evidence: [what, ...request],
        actions: ['vActCheckPath', 'vActCopyFromSite', 'vActSignedUrl'],
        stats: ['errors'],
      };
    case 'refused':
      return {
        id: 'refused',
        level: 'bad',
        headline: { message: 'vRefused', values: [{ count: e.status ?? 403 }] },
        suspects: ['auth'],
        cleared: ['access'],
        evidence: [what, ...request, ...(s.tokenExpired ? [{ message: 'vEvTokenExpired', values: [] }] : [])],
        actions: s.tokenExpired ? ['vActFreshUrl', 'vActHeaders'] : ['vActHeaders', 'vActFreshUrl', 'vActCarryToken'],
        stats: ['access'],
      };
    case 'serverError':
      return {
        id: 'serverError',
        level: 'bad',
        headline: { message: 'vServerError', values: [{ count: e.status ?? 500 }] },
        suspects: ['origin', 'cdn'],
        cleared: ['access'],
        evidence: [what, ...request],
        actions: ['vActRetryLater', 'vActCheckOrigin'],
        stats: ['errors'],
      };
    case 'otherStatus':
      return {
        id: 'otherStatus',
        level: 'bad',
        headline: { message: 'vOtherStatus', values: [{ count: e.status ?? 0 }] },
        suspects: ['origin', 'cdn'],
        cleared: ['access'],
        evidence: [what, ...request, code],
        actions: ['vActCheckOrigin'],
        stats: ['errors'],
      };
    case 'media':
      return {
        id: 'mediaError',
        level: 'bad',
        headline: { message: 'vMediaError', values: [] },
        suspects: ['packager', 'device'],
        cleared: ['network', 'cdn'],
        evidence: [code, ...request],
        actions: ['vActCheckCodecs', 'vActOtherBrowser'],
        stats: ['errors'],
      };
    case 'drm':
      return {
        id: 'drmError',
        level: 'bad',
        headline: { message: 'vLicenseFailed', values: [{ count: 0 }] },
        suspects: ['drm'],
        cleared: [],
        evidence: [code],
        actions: ['vActLicenseServer'],
        stats: ['license'],
      };
    default:
      return {
        id: 'noResponse',
        level: 'bad',
        headline: { message: 'vNoResponse', values: [] },
        impact: { message: 'vNoResponseWhy', values: [] },
        suspects: ['access', 'network'],
        cleared: [],
        evidence: [what, ...request, code],
        actions: ['vActAllowAccess', 'vActCors', 'vActOpenDirect'],
        stats: ['errors'],
      };
  }
}

/** Fast delivery as evidence; past 10× real time the exact figure says nothing more. */
const headroomFine = (h: number): VerdictLine => (h >= 10 ? { message: 'vEvHeadroomPlenty', values: [] } : { message: 'vEvHeadroomFine', values: [{ times: h }] });

/** Network delivery looks healthy: fast enough segments and no slow share. */
function deliveryHealthy(s: Summary): boolean {
  return s.segmentCount > 0 && (s.p10Headroom === null || s.p10Headroom >= 1.5) && (s.slowShare === null || s.slowShare < 0.05);
}

function liveStalled(s: Summary): VerdictFinding | null {
  if (!s.live || s.playlistStallCount === 0) return null;
  const wait = s.maxNoNewSegmentMs ?? 0;
  const stalledAlready = s.stallCount > 0 && !onlyTinyStalls(s);
  const buffer = s.bufferAhead;
  const cleared: Place[] = [];
  const evidence: VerdictLine[] = [{ message: 'vEvNoNewSegment', values: [{ count: s.playlistStallCount }, { duration: wait }] }];
  if (s.playlistLateCount === 0) {
    cleared.push('cdn');
    evidence.push({ message: 'vEvReloadsOnTime', values: [] });
  }
  if (deliveryHealthy(s)) {
    cleared.push('network');
    if (s.p10Headroom !== null) evidence.push(headroomFine(s.p10Headroom));
  }
  if (buffer !== null) evidence.push({ message: 'vEvBufferLeft', values: [{ seconds: buffer }] });
  return {
    id: 'liveStalled',
    level: stalledAlready || (buffer !== null && buffer < 10) ? 'bad' : 'warn',
    headline: { message: 'vLiveStalled', values: [{ duration: wait }] },
    impact: stalledAlready
      ? { message: 'vImpactStalled', values: [{ count: s.stallCount }, { duration: s.totalStallMs }] }
      : buffer !== null
        ? { message: 'vImpactBufferLeft', values: [{ seconds: buffer }] }
        : undefined,
    suspects: ['packager', 'origin'],
    cleared: [...cleared, 'player'],
    evidence,
    actions: ['vActCheckPackager', 'vActCheckOriginManifest'],
    stats: ['liveChanges', 'buffer', 'playlistLate'],
  };
}

function rebuffering(s: Summary): VerdictFinding | null {
  if (s.stallCount === 0 || onlyTinyStalls(s)) return null;
  const slow = (s.slowShare !== null && s.slowShare >= 0.1) || (s.p10Headroom !== null && s.p10Headroom < 1);
  const evidence: VerdictLine[] = [];
  let suspects: Place[];
  let cleared: Place[] = [];
  let actions: string[];
  const dropShare = s.totalFrames && s.droppedFrames !== null && s.totalFrames > 0 ? s.droppedFrames / s.totalFrames : null;
  if (slow) {
    const slowFirstByte = s.medianTtfbMs !== null && s.medianTtfbMs >= 400;
    suspects = slowFirstByte ? ['cdn', 'origin', 'network'] : ['network', 'cdn'];
    cleared = ['player'];
    if (s.p10Headroom !== null) evidence.push({ message: 'vEvHeadroomLow', values: [{ times: s.p10Headroom }] });
    if (s.slowShare !== null) evidence.push({ message: 'vEvSlowShare', values: [{ share: s.slowShare }] });
    if (slowFirstByte && s.medianTtfbMs !== null) evidence.push({ message: 'vEvTtfbHigh', values: [{ duration: s.medianTtfbMs }] });
    else if (s.avgThroughputBps !== null && s.avgPlayedBitrate !== null) evidence.push({ message: 'vEvThroughput', values: [{ count: Math.round(s.avgThroughputBps / 1000) }, { count: Math.round(s.avgPlayedBitrate / 1000) }] });
    actions = slowFirstByte ? ['vActCheckCdnCache', 'vActLowerRung'] : ['vActLowerRung', 'vActOtherNetwork'];
  } else if (s.adBoundaryStallCount > 0) {
    suspects = ['ads'];
    cleared = deliveryHealthy(s) ? ['network', 'cdn'] : [];
    evidence.push({ message: 'vEvAdBoundary', values: [{ count: s.adBoundaryStallCount }] });
    actions = ['vActAdSplice'];
  } else if (dropShare !== null && dropShare >= 0.05) {
    suspects = ['device', 'player'];
    cleared = deliveryHealthy(s) ? ['network', 'cdn'] : [];
    evidence.push({ message: 'vEvDrops', values: [{ share: dropShare }] });
    actions = ['vActLowerRung', 'vActOtherBrowser'];
  } else {
    suspects = ['player'];
    cleared = deliveryHealthy(s) ? ['network', 'cdn'] : [];
    if (s.p10Headroom !== null) evidence.push(headroomFine(s.p10Headroom));
    actions = ['vActPlayerBuffer'];
  }
  return {
    id: 'rebuffering',
    level: s.totalStallMs >= 2000 || s.stallCount >= 2 ? 'bad' : 'warn',
    headline: { message: 'vRebuffering', values: [{ count: s.stallCount }, { duration: s.totalStallMs }] },
    suspects,
    cleared,
    evidence,
    actions,
    stats: ['stalls', 'stallTime', 'headroom', 'slowShare'],
  };
}

function slowStart(s: Summary, levels: Assessment['levels']): VerdictFinding | null {
  const level = levels.startup;
  if (!level || s.startupMs === null) return null;
  const evidence: VerdictLine[] = [];
  let suspects: Place[] = ['network', 'cdn'];
  let actions = ['vActShortFirstSegment', 'vActCheckCdnCache'];
  if (s.licenseMs !== null && s.licenseMs >= s.startupMs * 0.4) {
    suspects = ['drm'];
    evidence.push({ message: 'vEvLicenseTime', values: [{ duration: s.licenseMs }] });
    actions = ['vActLicenseServer'];
  } else if (s.medianTtfbMs !== null && s.medianTtfbMs >= 400) {
    suspects = ['cdn', 'origin'];
    evidence.push({ message: 'vEvTtfbHigh', values: [{ duration: s.medianTtfbMs }] });
  }
  return {
    id: 'slowStart',
    level,
    headline: { message: 'vSlowStart', values: [{ duration: s.startupMs }] },
    suspects,
    cleared: [],
    evidence,
    actions,
    stats: ['startup', 'license', 'ttfb'],
  };
}

function authLater(s: Summary): VerdictFinding | null {
  if (s.authFailCount === 0 || s.startupState === 'failed') return null;
  return {
    id: 'authLater',
    level: 'bad',
    headline: { message: 'vAuthLater', values: [{ count: s.authFailCount }, { count: s.authFailStatus ?? 403 }] },
    suspects: ['auth'],
    cleared: ['access'],
    evidence: s.tokenExpired ? [{ message: 'vEvTokenExpired', values: [] }] : [],
    actions: ['vActCarryToken', 'vActFreshUrl'],
    stats: ['access'],
  };
}

function quality(s: Summary): VerdictFinding | null {
  // Stalls a viewer noticed explain the drops: the rebuffering finding does, by the EXPLAINS table.
  if (s.downswitchCount < 3) return null;
  return {
    id: 'qualityDrops',
    level: 'warn',
    headline: { message: 'vQualityDrops', values: [{ count: s.downswitchCount }] },
    suspects: ['network', 'cdn'],
    cleared: [],
    evidence: s.p10Headroom !== null ? [{ message: 'vEvHeadroomLow', values: [{ times: s.p10Headroom }] }] : [],
    actions: ['vActLowerRung'],
    stats: ['downswitches', 'headroom'],
  };
}

function declaredBitrate(s: Summary): VerdictFinding | null {
  const over = s.bitrateRatio !== null && s.bitrateRatio >= 1.3;
  const peak = s.peakBitrateRatio !== null && s.peakBitrateRatio >= 1.2;
  if (!over && !peak) return null;
  return {
    id: 'declaredBitrate',
    level: 'warn',
    headline: { message: over ? 'vBitrateOver' : 'vPeakOver', values: [{ times: over ? s.bitrateRatio! : s.peakBitrateRatio! }] },
    suspects: ['packager'],
    cleared: [],
    evidence: [],
    actions: ['vActFixDeclared'],
    stats: ['bitrateRatio'],
  };
}

/**
 * Whether the live latency is mostly where the playlist's EXT-X-START put the
 * player: that start alone accounts for at least half of it, and it is well
 * past the player's own target.
 */
export function fromStreamStart(s: Pick<Summary, 'liveLatency' | 'targetLatency' | 'streamStartBehind'>): boolean {
  const behind = s.streamStartBehind ?? null;
  if (behind === null || s.liveLatency === null || s.liveLatency <= 0) return false;
  return behind >= s.liveLatency * 0.5 && behind > (s.targetLatency ?? 0) * 1.5;
}

function latency(s: Summary, goal: Goal, levels: Assessment['levels']): VerdictFinding | null {
  if (!s.live || goal !== 'live' || !levels.latency || s.liveLatency === null) return null;
  const evidence: VerdictLine[] = [];
  if (s.targetLatency !== null) evidence.push({ message: 'vEvTarget', values: [{ seconds: s.targetLatency }] });
  if (s.latencyTrend !== null && s.latencyTrend > 0.5) evidence.push({ message: 'vEvLatencyRising', values: [{ perMinute: s.latencyTrend }] });
  // The playlist's own start setting (EXT-X-START) asks players to start this far back: the stream's choice, not slow delivery.
  if (fromStreamStart(s)) {
    return {
      id: 'latency',
      level: 'warn',
      headline: { message: 'vLatencyStreamStart', values: [{ seconds: s.liveLatency }, { seconds: s.streamStartBehind! }] },
      suspects: ['packager'],
      cleared: ['network', 'cdn', 'player'],
      evidence,
      actions: ['vActStreamStart'],
      stats: ['latency', 'latencyTrend'],
    };
  }
  return {
    id: 'latency',
    level: levels.latency,
    headline: { message: 'vLatency', values: [{ seconds: s.liveLatency }] },
    suspects: s.playlistStallCount > 0 ? ['packager', 'player'] : ['player'],
    cleared: [],
    evidence,
    actions: ['vActLiveSync'],
    stats: ['latency', 'latencyTrend'],
  };
}

/**
 * Reads the summary as a whole. `assessment` is the rule table's judgment of
 * the same summary, reused for the limits it already knows (startup, latency).
 */
export function verdictOf(s: Summary, goal: Goal, assessment: Assessment): Verdict {
  return readPlayback(s, goal, assessment).verdict;
}

/** The verdict, with the notes each finding covers (its own figures and those of the findings it explains). */
export interface Reading {
  verdict: Verdict;
  /** One list per finding, in the verdict's order. */
  covers: StatKey[][];
}

export function readPlayback(s: Summary, goal: Goal, assessment: Assessment): Reading {
  const fail = failed(s);
  if (fail) return explainAll([fail], assessment, 'failed');
  if (s.startupState !== 'started' && s.segmentCount === 0) return { verdict: { state: 'waiting', findings: [] }, covers: [] };
  const candidates = [liveStalled(s), authLater(s), rebuffering(s), slowStart(s, assessment.levels), latency(s, goal, assessment.levels), quality(s), declaredBitrate(s)];
  // Started, but no segment ever reported: nothing to judge the playback by, so it isn't called healthy.
  return explainAll(candidates, assessment, s.segmentCount === 0 ? 'unknown' : 'ok');
}

/**
 * What each finding explains: other findings, which then aren't shown on
 * their own, and notes beyond the figures in its `stats`. A finding explains
 * only when it is there itself, and through what it explains it explains
 * further (a stalled live manifest explains the stalls, which explain the
 * quality drops). Checked for unknown ids and cycles in the tests.
 */
export const EXPLAINS: Readonly<Record<string, { findings?: readonly string[]; notes?: readonly StatKey[] }>> = {
  liveStalled: { findings: ['rebuffering'], notes: ['stalls', 'stallTime', 'bufferTrend', 'latency', 'latencyTrend'] },
  rebuffering: { findings: ['qualityDrops'], notes: ['downswitches', 'ads'] },
  missesSlow: { findings: ['hitRatioLow'] },
  failedRequests: { notes: ['access'] },
  refused: { notes: ['startup', 'access'] },
  notFound: { notes: ['startup'] },
  serverError: { notes: ['startup'] },
  otherStatus: { notes: ['startup'] },
  noResponse: { notes: ['startup'] },
  mediaError: { notes: ['startup'] },
  drmError: { notes: ['startup', 'license'] },
  licenseFailed: { notes: ['startup'] },
  failed: { notes: ['startup'] },
  authLater: { notes: ['errors'] },
};

/** Every finding id the verdicts can give, for checking the EXPLAINS table. */
export const FINDING_IDS: readonly string[] = [
  'licenseFailed', 'failed', 'notFound', 'refused', 'serverError', 'otherStatus', 'mediaError', 'drmError', 'noResponse',
  'liveStalled', 'rebuffering', 'slowStart', 'authLater', 'qualityDrops', 'declaredBitrate', 'latency',
  'failedRequests', 'missesSlow', 'firstByteSlow', 'tooEarly', 'hitRatioLow', 'segmentsSlow', 'playlistCached',
  'note',
];

/** The findings `id` explains, directly or through them. */
function explainedFindings(id: string, present: ReadonlySet<string>, seen = new Set<string>()): Set<string> {
  for (const f of EXPLAINS[id]?.findings ?? []) {
    if (!present.has(f) || seen.has(f)) continue;
    seen.add(f);
    explainedFindings(f, present, seen);
  }
  return seen;
}

/**
 * One reading of the findings and the notes together: a finding another one
 * explains isn't shown, and a warning or problem note that no finding
 * explains becomes a finding of its own, so the verdict is never "healthy"
 * beside a note that says otherwise. With nothing found, `quiet` is the state.
 */
function explainAll(candidates: ReadonlyArray<VerdictFinding | null>, assessment: Assessment, quiet: VerdictState): Reading {
  const all = candidates.filter((f): f is VerdictFinding => f !== null);
  const present = new Set(all.map((f) => f.id));
  const byId = new Map(all.map((f) => [f.id, f]));
  const own = (f: VerdictFinding): StatKey[] => [...f.stats, ...(EXPLAINS[f.id]?.notes ?? [])];
  const hidden = new Set<string>();
  const covering = new Map<VerdictFinding, Set<StatKey>>();
  for (const f of all) {
    const covers = new Set(own(f));
    for (const x of explainedFindings(f.id, present)) {
      hidden.add(x);
      for (const k of own(byId.get(x)!)) covers.add(k);
    }
    covering.set(f, covers);
  }
  const explainedNotes = new Set<StatKey>();
  for (const c of covering.values()) for (const k of c) explainedNotes.add(k);
  const findings = all.filter((f) => !hidden.has(f.id));
  for (const n of assessment.notes) {
    if (n.level === 'info' || explainedNotes.has(n.key)) continue;
    explainedNotes.add(n.key);
    const f: VerdictFinding = { id: 'note', level: n.level, headline: { message: n.message, values: n.values }, suspects: [], cleared: [], evidence: [], actions: [], stats: [n.key] };
    covering.set(f, new Set([n.key]));
    findings.push(f);
  }
  findings.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
  const covers = findings.map((f) => [...covering.get(f)!]);
  const state: VerdictState = quiet === 'failed' ? 'failed' : findings.some((f) => f.level === 'bad') ? 'bad' : findings.length > 0 ? 'warn' : quiet;
  return { verdict: { state, findings }, covers };
}

/** Played time in milliseconds, from the time spent on each video rendition. */
export function playedMs(s: Summary): number {
  const video = s.renditionTime.filter((r) => r.kind === 'video');
  return (video.length > 0 ? video : s.renditionTime).reduce((sum, r) => sum + r.ms, 0);
}

/** Stall time as a share of stall plus played time, the usual rebuffering ratio; null before anything played. */
export function rebufferRatio(s: Summary): number | null {
  const played = playedMs(s);
  if (played + s.totalStallMs <= 0) return null;
  return s.totalStallMs / (played + s.totalStallMs);
}

// ---------------------------------------------------------------------------
// DevTools panel: the same reading over the tab's network requests.

/** The requests a network verdict needs: status, timing and cache, as the panel lists them. */
export interface VerdictRequest {
  url: string;
  status: number;
  cancelled?: boolean;
  kind: string;
  ttfbMs: number;
  headroom: number | null;
  cached: boolean;
  /** Counted in the timing figures; rows from older exports don't say. */
  timed?: boolean;
  cache?: 'hit' | 'miss' | 'stale';
}

/** A request that got no answer or an error: the status table in response.ts decides. 425, 204, 304, other 3xx and a cancel aren't failures. */
export const requestFailed = (r: Pick<VerdictRequest, 'status' | 'cancelled'>): boolean => classifyResponse(r) === 'failed';
/** 425 (Too Early): not a failure, but it brought no media either. */
export const requestTooEarly = (r: Pick<VerdictRequest, 'status' | 'cancelled'>): boolean => classifyResponse(r) === 'tooEarly';
/** A segment that brought media and came slower than it plays, or waited a second for its first byte. */
export const requestSlow = (r: Pick<VerdictRequest, 'headroom' | 'ttfbMs' | 'status' | 'cancelled'>): boolean =>
  classifyResponse(r) === 'media' && ((r.headroom !== null && r.headroom < 1) || r.ttfbMs >= 1000);
/** The same rows the timing figures count, so evidence never names a request the figures left out. */
const requestTimed = (r: VerdictRequest): boolean => r.kind === 'segment' && (r.timed ?? (classifyResponse(r) === 'media' && !r.cached));
/** 425s in a row, with no segment between, before the panel says so. */
const TOO_EARLY_RUN = 3;

function failureSuspects(status: number): { suspects: Place[]; actions: string[] } {
  if (status === 401 || status === 403) return { suspects: ['auth'], actions: ['vActFreshUrl', 'vActCarryToken'] };
  if (status === 404 || status === 410) return { suspects: ['origin', 'packager'], actions: ['vActCheckOrigin', 'vActCheckPackager'] };
  if (status >= 500) return { suspects: ['origin', 'cdn'], actions: ['vActRetryLater', 'vActCheckOrigin'] };
  return { suspects: ['network', 'cdn'], actions: ['vActOpenDirect', 'vActOtherNetwork'] };
}

function failedRequests(s: NetworkSummary, requests: readonly VerdictRequest[]): VerdictFinding | null {
  const failed = requests.filter(requestFailed);
  // Counts by status come from the whole session; the request list keeps only the newest rows.
  let byStatus = s.failedStatuses;
  if (!byStatus) {
    const counts = new Map<number, number>();
    for (const r of failed) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
    byStatus = [...counts.entries()].map(([status, count]) => ({ status, count }));
  }
  // Most first; on a tie, an answered status before no answer, then the lower status, so the order of arrival never decides.
  const ranked = [...byStatus].filter((b) => b.count > 0).sort((a, b) => b.count - a.count || (a.status === 0 ? 1 : 0) - (b.status === 0 ? 1 : 0) || a.status - b.status);
  const count = Math.max(s.failedCount, ranked.reduce((n, b) => n + b.count, 0), failed.length);
  const top = ranked[0];
  if (count === 0 || !top) return null;
  // One status has to hold most failures to speak for them all.
  const mixed = top.count * 2 <= count;
  const lead = mixed ? (ranked.find((b) => b.status !== 0) ?? top) : top;
  const last = [...failed].reverse().find((r) => r.status === lead.status);
  const evidence: VerdictLine[] = [];
  if (last) evidence.push({ message: 'vEvFailedExample', values: lead.status ? [{ count: lead.status }] : [], text: last.url });
  if (ranked.length > 1) {
    evidence.push({ message: 'vEvFailedMixed', values: [{ count: ranked.length }] });
    // The rest by status, so a majority never hides what the others got back.
    for (const b of ranked.filter((x) => x !== lead).slice(0, 3)) {
      evidence.push(b.status ? { message: 'vEvFailedWith', values: [{ count: b.count }, { count: b.status }] } : { message: 'vEvFailedNoAnswerCount', values: [{ count: b.count }] });
    }
  }
  const { suspects, actions } = failureSuspects(lead.status);
  if (mixed) {
    for (const b of ranked.slice(0, 3)) for (const p of failureSuspects(b.status).suspects) if (!suspects.includes(p)) suspects.push(p);
  }
  const total = Math.max(s.requestCount, requests.length);
  const share = total > 0 ? count / total : 1;
  const headline: VerdictLine = mixed
    ? { message: 'vReqFailedMixed', values: [{ count }, { count: ranked.length }] }
    : lead.status
      ? count === 1
        ? { message: 'vReqFailedOne', values: [{ count: lead.status }] }
        : { message: 'vReqFailed', values: [{ count }, { count: lead.status }] }
      : lead.count < count
        ? { message: 'vReqFailedMostNoAnswer', values: [{ count }, { count: lead.count }] }
        : { message: 'vReqFailedNoAnswer', values: [{ count }] };
  return {
    id: 'failedRequests',
    level: count >= 3 || share >= 0.2 || failed.some((r) => r.kind !== 'segment') ? 'bad' : 'warn',
    headline,
    suspects,
    cleared: [],
    evidence,
    actions,
    stats: ['failed'],
  };
}

function firstByte(s: NetworkSummary, levels: Assessment['levels'], requests: readonly VerdictRequest[]): VerdictFinding | null {
  const d = s.delivery;
  const slowTail = levels.ttfbP95 ?? levels.ttfb;
  const hit = d?.medianHitTtfbMs ?? null;
  const miss = d?.medianMissTtfbMs ?? null;
  const missesSlow = d !== null && d.miss >= 2 && hit !== null && miss !== null && miss >= 300 && miss >= 3 * hit;
  if (!slowTail && !missesSlow) return null;
  const timed = requests.filter(requestTimed);
  const slowest = timed.reduce<VerdictRequest | null>((a, r) => (a === null || r.ttfbMs > a.ttfbMs ? r : a), null);
  if (missesSlow && d) {
    const evidence: VerdictLine[] = [];
    if (d.hitRatio !== null) evidence.push({ message: 'vEvHitRatio', values: [{ share: d.hitRatio }, { count: d.miss }, { count: d.hit + d.stale + d.miss }] });
    if (slowest?.cache === 'miss') evidence.push({ message: 'vEvSlowestMiss', values: [{ duration: slowest.ttfbMs }], text: slowest.url });
    if (s.p95TtfbMs !== null) evidence.push({ message: 'vEvTtfbP95', values: [{ duration: s.p95TtfbMs }] });
    return {
      id: 'missesSlow',
      level: slowTail ?? 'warn',
      headline: { message: 'vMissSlow', values: [] },
      impact: { message: 'vMissSlowImpact', values: [{ duration: miss! }, { duration: hit! }] },
      suspects: ['origin', 'cdn'],
      cleared: ['network'],
      evidence,
      actions: ['vActOriginTime', 'vActCacheKey'],
      stats: ['missTtfb', 'cacheHit', 'ttfbP95'],
    };
  }
  const evidence: VerdictLine[] = [];
  if (s.medianTtfbMs !== null) evidence.push({ message: 'vEvTtfbHigh', values: [{ duration: s.medianTtfbMs }] });
  if (slowest) evidence.push({ message: 'vEvSlowest', values: [{ duration: slowest.ttfbMs }], text: slowest.url });
  return {
    id: 'firstByteSlow',
    level: slowTail!,
    headline: { message: 'vTtfbSlow', values: [{ duration: s.p95TtfbMs ?? 0 }] },
    suspects: hit !== null && hit >= 300 ? ['cdn', 'network'] : ['network', 'cdn'],
    cleared: [],
    evidence,
    actions: ['vActCheckCdnCache', 'vActOtherNetwork'],
    stats: ['ttfbP95', 'ttfb'],
  };
}

function tooEarly(s: NetworkSummary): VerdictFinding | null {
  const count = s.tooEarlyCount ?? 0;
  if (count === 0) return null;
  // 425 means "not yet": a live DASH player asked ahead of the edge. Anywhere else it is the CDN refusing TLS early data.
  if (s.streamLive === false) {
    return {
      id: 'tooEarly',
      level: 'warn',
      headline: { message: 'vTooEarlyNotLive', values: [{ count }] },
      suspects: ['cdn', 'origin'],
      cleared: [],
      evidence: [],
      actions: ['vActEarlyData'],
      stats: [],
    };
  }
  const run = s.tooEarlyRun ?? 0;
  if (run < TOO_EARLY_RUN) return null;
  return {
    id: 'tooEarly',
    level: 'warn',
    headline: { message: s.segmentCount === 0 ? 'vTooEarlyNoMedia' : 'vTooEarlyRepeat', values: [{ count: run }] },
    suspects: ['player', 'packager'],
    cleared: [],
    evidence: [],
    actions: ['vActLiveSync', 'vActClockSync'],
    stats: [],
  };
}

function hitRatioLow(s: NetworkSummary, levels: Assessment['levels']): VerdictFinding | null {
  const d = s.delivery;
  if (!levels.cacheHit || !d || d.hitRatio === null) return null;
  return {
    id: 'hitRatioLow',
    level: levels.cacheHit,
    headline: { message: 'vHitRatioLow', values: [{ share: d.hitRatio }] },
    suspects: ['cdn'],
    cleared: [],
    evidence: [{ message: 'vEvHitRatio', values: [{ share: d.hitRatio }, { count: d.miss }, { count: d.hit + d.stale + d.miss }] }],
    actions: ['vActCacheKey', 'vActCacheTtl'],
    stats: ['cacheHit'],
  };
}

function networkSlow(s: NetworkSummary, levels: Assessment['levels']): VerdictFinding | null {
  const level = levels.slowShare ?? levels.headroom;
  if (!level) return null;
  const slowFirstByte = s.medianTtfbMs !== null && s.medianTtfbMs >= 400;
  const evidence: VerdictLine[] = [];
  const slow = (s.slowShare ?? 0) > 0;
  if (slow && s.p10Headroom !== null) evidence.push({ message: 'vEvHeadroomLow', values: [{ times: s.p10Headroom }] });
  if (slowFirstByte && s.medianTtfbMs !== null) evidence.push({ message: 'vEvTtfbHigh', values: [{ duration: s.medianTtfbMs }] });
  return {
    id: 'segmentsSlow',
    level,
    headline: slow ? { message: 'vSegmentsSlow', values: [{ share: s.slowShare ?? 0 }] } : { message: 'vSegmentsTight', values: [{ times: s.p10Headroom ?? 0 }] },
    suspects: slowFirstByte ? ['cdn', 'origin', 'network'] : ['network', 'cdn'],
    cleared: [],
    evidence,
    actions: slowFirstByte ? ['vActCheckCdnCache', 'vActLowerRung'] : ['vActLowerRung', 'vActOtherNetwork'],
    stats: ['headroom', 'slowShare'],
  };
}

function networkLive(s: NetworkSummary): VerdictFinding | null {
  if (s.playlistStallCount > 0) {
    const cleared: Place[] = deliveryOk(s) ? ['network'] : [];
    return {
      id: 'liveStalled',
      level: 'warn',
      headline: { message: 'vLiveStalled', values: [{ duration: s.maxNoNewSegmentMs ?? 0 }] },
      suspects: ['packager', 'origin'],
      cleared,
      evidence: [{ message: 'vEvNoNewSegment', values: [{ count: s.playlistStallCount }, { duration: s.maxNoNewSegmentMs ?? 0 }] }],
      actions: ['vActCheckPackager', 'vActCheckOriginManifest'],
      stats: ['liveChanges'],
    };
  }
  const d = s.delivery;
  if (d && d.playlistMaxAge !== null && d.playlistTarget !== null && d.playlistMaxAge > d.playlistTarget / 2) {
    return {
      id: 'playlistCached',
      level: 'warn',
      headline: { message: 'vPlaylistCached', values: [{ seconds: d.playlistMaxAge }, { seconds: d.playlistTarget }] },
      suspects: ['cdn', 'origin'],
      cleared: [],
      evidence: [],
      actions: ['vActPlaylistTtl'],
      stats: ['playlistCache'],
    };
  }
  return null;
}

const deliveryOk = (s: NetworkSummary) => s.segmentCount > 0 && (s.p10Headroom === null || s.p10Headroom >= 1.5) && (s.slowShare === null || s.slowShare < 0.05);

/**
 * The panel's verdict over what the tab requested: failures by status, slow
 * first bytes tied to cache misses, a low hit ratio, slow segments and live
 * manifests that stop or are cached too long.
 */
export function networkVerdictOf(s: NetworkSummary, assessment: Assessment, requests: readonly VerdictRequest[]): Verdict {
  return readNetwork(s, assessment, requests).verdict;
}

export function readNetwork(s: NetworkSummary, assessment: Assessment, requests: readonly VerdictRequest[]): Reading {
  if (s.requestCount === 0 && requests.length === 0) return { verdict: { state: 'waiting', findings: [] }, covers: [] };
  const byte = firstByte(s, assessment.levels, requests);
  const candidates = [failedRequests(s, requests), networkLive(s), tooEarly(s), byte, hitRatioLow(s, assessment.levels), networkSlow(s, assessment.levels)];
  // No segment has brought media yet: only 425s means the player waits for the edge; answers with no media (304, 204, a cancel) mean the panel can't tell.
  let quiet: VerdictState = 'ok';
  if (s.segmentCount === 0) {
    const answered = Object.values(s.segmentAnswers ?? {}).reduce((a, b) => a + b, 0);
    quiet = (s.tooEarlyCount ?? 0) > 0 || answered === 0 ? 'waiting' : 'unknown';
  }
  return explainAll(candidates, assessment, quiet);
}
