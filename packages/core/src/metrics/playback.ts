import { canTie, sameSegment, type SegmentAttempt } from '../attempt';
import { classifyAbandoned } from '../response';
import type { FatalError, RawEvent, StartupState, Summary } from '../types';
import type { MetricContext } from './context';

/** hls.js reports these while the buffer runs dry; they are stalls, already counted as such. */
export const STALL_CODES = new Set(['bufferStalledError', 'bufferNudgeOnStall', 'bufferSeekOverHole']);

type PlaybackFigures = Pick<
  Summary,
  | 'startupMs'
  | 'firstFrameMs'
  | 'fatalError'
  | 'startupState'
  | 'stallCount'
  | 'totalStallMs'
  | 'currentStallMs'
  | 'seekCount'
  | 'totalSeekMs'
  | 'errorCount'
  | 'authFailCount'
  | 'authFailStatus'
  | 'fatalErrorCount'
  | 'abandonedCount'
  | 'abandonedBytes'
  | 'abandonedMs'
  | 'tooEarlyCount'
>;

/** An error report this close to a failed download of the same address is that failure, not another. */
const SAME_FAILURE_MS = 1000;
/** Failed segments waiting for a retry, at most; the oldest stay counted as errors when dropped. */
const MAX_HELD_ERRORS = 200;

/** An error held for a failed attempt, until a retry of the same segment (attempt.ts) arrives. */
interface HeldError {
  attempt: SegmentAttempt;
  count: number;
}

/** Startup, stalls, seeks, errors and abandoned downloads. */
export class PlaybackCollector {
  private playRequestT: number | null = null;
  /** Watching began mid-play: started, with no start-up time. */
  private joined = false;
  private startupMs: number | null = null;
  private firstFrameMs: number | null = null;
  private fatalError: FatalError | null = null;
  private stallStartT: number | null = null;
  private stallStartPos = 0;
  private stallCount = 0;
  private totalStallMs = 0;
  private seekCount = 0;
  private totalSeekMs = 0;
  private errorCount = 0;
  private authFailCount = 0;
  private authFailStatus: number | null = null;
  private fatalErrorCount = 0;
  private abandonedCount = 0;
  private abandonedBytes = 0;
  private abandonedMs = 0;
  private tooEarlyCount = 0;
  /** The last segment download the player reported as failed: its error report is the same failure, counted once. */
  private lastFailedSegment: { url: string; t: number; attempt: SegmentAttempt | null } | null = null;
  /**
   * Error reports set aside because they were a failed segment's, by segment.
   * A retry that brings the segment drops them; one that never comes leaves
   * them counted, so a segment lost for good is still an error from the first.
   */
  private readonly heldErrors: HeldError[] = [];

  constructor(private readonly ctx: MetricContext) {}

  get stalled(): boolean {
    return this.stallStartT !== null;
  }

  apply(e: RawEvent): void {
    switch (e.type) {
      case 'playRequest':
        if (this.playRequestT === null) this.playRequestT = e.t;
        return;
      case 'startup':
        if (e.joined) {
          this.joined = true;
          return;
        }
        if (this.startupMs === null && !this.joined) {
          this.startupMs = Math.max(0, e.t - (this.playRequestT ?? 0));
          this.firstFrameMs = Math.max(0, e.t);
        }
        return;
      case 'seek': {
        const durationMs = Math.max(0, e.durationMs);
        this.seekCount += 1;
        this.totalSeekMs += durationMs;
        this.ctx.log({ kind: 'seek', t: e.t, durationMs });
        return;
      }
      case 'stallStart':
        if (this.stallStartT !== null) return;
        this.stallStartT = e.t;
        this.stallStartPos = e.position;
        this.stallCount += 1;
        return;
      case 'stallEnd': {
        if (this.stallStartT === null) return;
        const durationMs = Math.max(0, e.t - this.stallStartT);
        this.totalStallMs += durationMs;
        this.ctx.log({ kind: 'stall', t: this.stallStartT, position: this.stallStartPos, durationMs });
        this.stallStartT = null;
        return;
      }
      case 'error': {
        const stallRelated = STALL_CODES.has(e.code);
        // hls.js reports a failed segment twice, as a failed download and as an error; the download already counts it.
        const sameFailure = !e.fatal && e.url !== undefined && this.lastFailedSegment?.url === e.url && Math.abs(e.t - this.lastFailedSegment.t) <= SAME_FAILURE_MS;
        if (!stallRelated) {
          const attempt = sameFailure ? this.lastFailedSegment!.attempt : null;
          if (!sameFailure) this.errorCount += 1;
          // With nothing to tie a retry to, the error report stands.
          else if (attempt === null) this.errorCount += 1;
          else this.holdError(attempt);
        }
        if (e.fatal) {
          this.fatalErrorCount += 1;
          this.fatalError ??= { t: e.t, category: e.category, code: e.code, url: e.url ?? null, status: e.status && e.status > 0 ? e.status : null };
        }
        this.ctx.log({ kind: 'error', t: e.t, fatal: e.fatal, category: e.category, code: e.code, stallRelated, ...(e.url ? { url: e.url } : {}), ...(e.status ? { status: e.status } : {}) });
        // 401 and 403 mean the server refused the request: a token, signature or cookie it no longer accepts.
        if (e.status === 401 || e.status === 403) {
          if (this.authFailCount === 0 || this.authFailStatus !== e.status) this.ctx.log({ kind: 'authRefused', t: e.t, status: e.status, ...(e.url ? { url: e.url } : {}) });
          this.authFailCount += 1;
          this.authFailStatus = e.status;
        }
        return;
      }
      case 'segmentAbandoned': {
        const durationMs = Math.max(0, e.tEnd - e.tRequest);
        const bytes = Math.max(0, e.bytes);
        if (e.reason === 'failed' && e.url) {
          const attempt: SegmentAttempt = { kind: e.kind, sn: e.sn, start: e.start, ...(e.part ? { part: true } : {}) };
          this.lastFailedSegment = { url: e.url, t: e.t, attempt: canTie(attempt) ? attempt : null };
        }
        if (classifyAbandoned(e.reason, e.status) === 'tooEarly') {
          this.tooEarlyCount += 1;
          return;
        }
        this.abandonedCount += 1;
        this.abandonedBytes += bytes;
        this.abandonedMs += durationMs;
        this.ctx.log({ kind: 'abandoned', t: e.t, mediaKind: e.kind, level: e.level, reason: e.reason, bytes, durationMs });
        return;
      }
      default:
        return;
    }
  }

  private holdError(attempt: SegmentAttempt): void {
    const held = this.heldErrors.find((h) => sameSegment(h.attempt, attempt));
    if (held) {
      held.count += 1;
      return;
    }
    this.heldErrors.push({ attempt, count: 1 });
    // Past the limit the oldest stop waiting and count as errors, so none is lost.
    while (this.heldErrors.length > MAX_HELD_ERRORS) this.errorCount += this.heldErrors.shift()!.count;
  }

  /** A segment arrived: an error held for an earlier failed attempt at it was a retry that worked. */
  segmentArrived(e: SegmentAttempt): void {
    for (let i = this.heldErrors.length - 1; i >= 0; i--) if (sameSegment(this.heldErrors[i]!.attempt, e)) this.heldErrors.splice(i, 1);
  }

  private startupState(): StartupState {
    if (this.startupMs !== null || this.joined) return 'started';
    if (this.fatalErrorCount > 0) return 'failed';
    return this.playRequestT === null ? 'waiting' : 'loading';
  }

  figures(): PlaybackFigures {
    const currentStallMs = this.stallStartT === null ? 0 : Math.max(0, this.ctx.now() - this.stallStartT);
    return {
      startupMs: this.startupMs,
      firstFrameMs: this.firstFrameMs,
      fatalError: this.fatalError,
      startupState: this.startupState(),
      stallCount: this.stallCount,
      totalStallMs: this.totalStallMs + currentStallMs,
      currentStallMs,
      seekCount: this.seekCount,
      totalSeekMs: this.totalSeekMs,
      errorCount: this.errorCount + this.heldErrors.reduce((n, h) => n + h.count, 0),
      authFailCount: this.authFailCount,
      authFailStatus: this.authFailStatus,
      fatalErrorCount: this.fatalErrorCount,
      abandonedCount: this.abandonedCount,
      abandonedBytes: this.abandonedBytes,
      abandonedMs: this.abandonedMs,
      tooEarlyCount: this.tooEarlyCount,
    };
  }
}
