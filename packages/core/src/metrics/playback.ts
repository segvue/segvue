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

/** Startup, stalls, seeks, errors and abandoned downloads. */
export class PlaybackCollector {
  private playRequestT: number | null = null;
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
  private lastFailedSegment: { url: string; t: number } | null = null;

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
        if (this.startupMs === null) {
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
        if (!stallRelated && !sameFailure) this.errorCount += 1;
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
        if (e.reason === 'failed' && e.url) this.lastFailedSegment = { url: e.url, t: e.t };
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

  private startupState(): StartupState {
    if (this.startupMs !== null) return 'started';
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
      errorCount: this.errorCount,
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
