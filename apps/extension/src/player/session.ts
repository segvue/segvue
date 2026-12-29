import { fullUrlsSetting, goalSetting } from '../lib/settings';
import { carryQuery, finding, NO_REQUEST_OPTIONS, type RequestOptions, type Capture, type CheckCode, type ExportFile, type ExportKind, type ExportPurpose, type Finding, type Inspection, type PlayerView, type RawEvent, type StreamProtocol, type ToWorker, type TrackKind } from '@segvue/core';
import { CoreClient } from './core-client';
import { CorsProbe } from './cors-probe';
import { createEngine, type Engine, type EngineTracks } from './engine';

const FLUSH_MS = 250;
const SAMPLE_MS = 500;
/** The playhead standing still this long while it should play counts as a stall. */
const STALL_AFTER_MS = 1000;

export interface SessionCallbacks {
  onView(view: PlayerView): void;
  /** The analysis worker failed a step or was restarted; playback goes on. */
  onCoreError(during: ToWorker['type'], message: string, purpose?: ExportPurpose): void;
  /** The worker was replaced; what it knew so far is gone. */
  onCoreRestart(): void;
  /** The worker stopped for good after repeated crashes. */
  onCoreStopped(): void;
  onFatal(code: string): void;
  onInspecting(): void;
  onInspectCancelled(): void;
  onInspection(inspection: Inspection): void;
  onExport(file: ExportFile, purpose: ExportPurpose): void;
  /** A URL the stream needs can't be read by a web page on another site. */
  onCorsFinding(finding: Finding): void;
  /** The audio and subtitle tracks, or the ones playing, changed. */
  onTracks(tracks: EngineTracks): void;
}

const CORS_CODE: Record<'manifest' | 'playlist' | 'segment' | 'key', CheckCode> = {
  manifest: 'corsManifest',
  playlist: 'corsPlaylist',
  segment: 'corsSegment',
  key: 'corsKey',
};

function bufferAhead(video: HTMLVideoElement): number {
  const pos = video.currentTime;
  const ranges = video.buffered;
  for (let i = 0; i < ranges.length; i += 1) {
    if (ranges.start(i) <= pos + 0.1 && pos <= ranges.end(i)) return ranges.end(i) - pos;
  }
  return 0;
}

/**
 * One playback session. Runs on the UI thread: it only timestamps player and
 * <video> events and forwards them in small batches to the core worker.
 */
/** The page was opened with ?capture, to keep what the core is fed. Read on load, before the page rewrites its address. */
const RECORD = new URLSearchParams(location.search).has('capture');

export class Session {
  private readonly core: CoreClient;
  private readonly perfOrigin = performance.now();
  private readonly wallOrigin = Date.now();
  private queue: RawEvent[] = [];
  private engine: Engine | null = null;
  private timers: number[] = [];
  private started = false;
  private stalled = false;
  private playRequested = false;
  private seekStartT: number | null = null;
  /** Last time the playhead moved, for stalls the video element doesn't report. */
  private lastPosition = -1;
  private lastMoveT = 0;
  private disposed = false;
  private readonly listeners: Array<[string, EventListener]> = [];
  private cors: CorsProbe | null = null;
  /** Which kinds of URL have been probed; one of each is enough. */
  private readonly probed = new Set<keyof typeof CORS_CODE>();
  /** The CDN refused only the CMCD headers; reported once for all kinds of URL. */
  private cmcdBlocked = false;
  /** Events a new worker needs to make sense of what follows: the session, the ladder and the playing renditions. */
  private readonly replay = new Map<string, RawEvent>();

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly url: string,
    private readonly protocol: StreamProtocol,
    private readonly callbacks: SessionCallbacks,
    private readonly request: RequestOptions = NO_REQUEST_OPTIONS,
  ) {
    this.core = new CoreClient({
      onView: callbacks.onView,
      onInspecting: callbacks.onInspecting,
      onInspectCancelled: callbacks.onInspectCancelled,
      onInspection: callbacks.onInspection,
      onExport: callbacks.onExport,
      onError: callbacks.onCoreError,
      onStopped: callbacks.onCoreStopped,
      onRestart: () => {
        callbacks.onCoreRestart();
        this.core.send([...this.replay.values()]);
      },
    }, { record: RECORD });
    // Field runs and bug reports: the page's `capture` parameter keeps the session's input for a replay.
    if (RECORD) (globalThis as { __segvueCapture?: () => Capture | null }).__segvueCapture = () => this.core.capture('player', goalSetting.value.value, browser.runtime.getManifest().version);
    // Read before the first export, so a saved choice to keep full addresses applies to it.
    void fullUrlsSetting.load();
  }

  now = (): number => performance.now() - this.perfOrigin;

  async start(): Promise<void> {
    this.emit({ type: 'session', t: 0, url: this.url, protocol: this.protocol, engine: '' });
    this.probeCors('manifest', this.url);
    // Startup counts from the first play request (autoplay or the user), not from loading the page.
    this.listen('play', () => {
      // Resuming after a pause: the playhead gets a second from now, not from before the pause.
      this.lastMoveT = this.now();
      if (this.playRequested) return;
      this.playRequested = true;
      this.emit({ type: 'playRequest', t: this.now() });
    });
    this.listen('playing', () => {
      // Playback (re)starts now; the playhead gets a second to move before it counts as stuck.
      this.lastMoveT = this.now();
      if (!this.started) {
        this.started = true;
        this.emit({ type: 'startup', t: this.now() });
      }
      if (this.stalled) {
        this.stalled = false;
        this.emit({ type: 'stallEnd', t: this.now(), position: this.video.currentTime });
      }
    });
    this.listen('waiting', () => {
      if (!this.started || this.stalled || this.video.seeking) return;
      this.stalled = true;
      this.emit({ type: 'stallStart', t: this.now(), position: this.video.currentTime });
    });
    // A viewer's pause or the end of the stream closes a stall in progress: waiting after that is not a stall.
    const closeStall = () => {
      if (!this.stalled) return;
      this.stalled = false;
      this.emit({ type: 'stallEnd', t: this.now(), position: this.video.currentTime });
    };
    this.listen('pause', closeStall);
    this.listen('ended', closeStall);
    // A seek replaces any stall in progress; seek buffering is not a stall, it's counted as seek wait.
    this.listen('seeking', () => {
      this.seekStartT ??= this.now();
      if (!this.stalled) return;
      this.stalled = false;
      this.emit({ type: 'stallEnd', t: this.now(), position: this.video.currentTime });
    });
    this.listen('seeked', () => {
      if (this.seekStartT === null) return;
      const t = this.now();
      this.emit({ type: 'seek', t, durationMs: t - this.seekStartT });
      this.seekStartT = null;
      this.lastMoveT = t;
    });

    this.timers.push(window.setInterval(() => this.flush(), FLUSH_MS));
    this.timers.push(window.setInterval(() => this.sample(), SAMPLE_MS));

    const engine = await createEngine(this.protocol, {
      video: this.video,
      url: this.url,
      now: this.now,
      perfOrigin: this.perfOrigin,
      wallOrigin: this.wallOrigin,
      emit: (event) => this.emit(event),
      request: this.request,
      onFatal: (code) => this.callbacks.onFatal(code),
      sawUrl: (kind, url) => this.probeCors(kind, url),
      onTracks: () => {
        // The engine calls this while it is being set up, before it is assigned.
        queueMicrotask(() => {
          if (!this.disposed && this.engine) this.callbacks.onTracks(this.engine.tracks());
        });
      },
    });
    if (this.disposed) {
      engine.destroy();
      return;
    }
    this.engine = engine;
  }

  inspect(): void {
    // Queued events go first: a session start still in the queue would otherwise cancel this check.
    this.flush();
    this.core.inspect(this.url, this.protocol, this.request);
  }

  requestExport(kind: ExportKind, purpose: ExportPurpose = 'download'): void {
    this.flush();
    this.core.requestExport(kind, {
      app: 'SegVue',
      appVersion: browser.runtime.getManifest().version,
      engine: this.engineName,
      startedAt: this.wallOrigin,
      exportedAt: Date.now(),
      fullUrls: fullUrlsSetting.value.value,
    }, purpose);
  }

  get startedAt(): number {
    return this.wallOrigin;
  }

  setLevel(index: number): void {
    this.engine?.setLevel(index);
  }

  setTrack(kind: TrackKind, id: number): void {
    this.engine?.setTrack(kind, id);
  }

  get engineName(): string {
    return this.engine?.name ?? '';
  }

  dispose(): void {
    this.disposed = true;
    this.cors?.dispose();
    this.cors = null;
    for (const id of this.timers) window.clearInterval(id);
    for (const [type, fn] of this.listeners) this.video.removeEventListener(type, fn);
    this.engine?.destroy();
    this.engine = null;
    this.core.terminate();
    this.video.removeAttribute('src');
    this.video.load();
  }

  /**
   * The extension reads streams with its own site permission, which skips
   * CORS. A web player on another site gets no such pass, so ask a page
   * without it whether the manifest, a media playlist and a segment are readable.
   */
  private probeCors(kind: keyof typeof CORS_CODE, url: string): void {
    if (this.disposed || this.probed.has(kind)) return;
    this.probed.add(kind);
    this.cors ??= new CorsProbe(browser.runtime.getURL('/cors-probe.html'));
    const headers = this.request.headers;
    // CMCD headers make the browser ask the server first (preflight), like any custom header.
    const cmcd = this.request.cmcd === 'header';
    const probe = this.cors;
    if (this.request.carryQuery) url = carryQuery(url, this.url);
    probe
      .check(url, cmcd ? { ...headers, 'CMCD-Session': 'sf=h' } : headers)
      .then(async (result) => {
        if (this.disposed || result !== 'blocked') return;
        // Ask again without CMCD: the CDN may refuse only the CMCD headers, which query mode avoids.
        const plain = cmcd ? await probe.check(url, headers) : 'blocked';
        if (plain === 'open') {
          if (!this.disposed && !this.cmcdBlocked) {
            this.cmcdBlocked = true;
            this.callbacks.onCorsFinding(finding('corsCmcdHeader'));
          }
          return;
        }
        if (!this.disposed && plain === 'blocked') this.callbacks.onCorsFinding(finding(CORS_CODE[kind]));
      })
      .catch(() => undefined);
  }

  private listen(type: string, fn: EventListener): void {
    this.video.addEventListener(type, fn);
    this.listeners.push([type, fn]);
  }

  private emit(event: RawEvent): void {
    if (event.type === 'session' || event.type === 'ladder' || event.type === 'playRequest' || event.type === 'startup') this.replay.set(event.type, event);
    else if (event.type === 'levelSwitch') this.replay.set(`level:${event.kind}`, event);
    else if (event.type === 'track' && (event.phase === 'list' || event.phase === 'switched')) this.replay.set(`track:${event.phase}:${event.kind}`, event);
    this.queue.push(event);
  }

  private sample(): void {
    if (!this.engine) return;
    const t = this.now();
    const v = this.video;
    this.checkProgress(t);
    const quality = typeof v.getVideoPlaybackQuality === 'function' ? v.getVideoPlaybackQuality() : null;
    this.emit({
      type: 'sample',
      t,
      position: v.currentTime,
      bufferAhead: bufferAhead(v),
      bufferedToEnd: Number.isFinite(v.duration) && v.duration > 0 && v.currentTime + bufferAhead(v) >= v.duration - 0.5,
      playing: !v.paused && !this.stalled,
      levelBitrate: this.engine.currentBitrate(),
      bwEstimate: this.engine.bandwidthEstimate(),
      droppedFrames: quality?.droppedVideoFrames,
      totalFrames: quality?.totalVideoFrames,
      liveLatency: this.engine.liveLatency(),
      targetLatency: this.engine.targetLatency(),
      latencyBasis: this.engine.latencyBasis,
      clockLatency: this.engine.clockLatency(),
      streamStartBehind: this.engine.streamStartBehind(),
      live: this.engine.isLive(),
      playbackRate: v.playbackRate,
      width: v.videoWidth || undefined,
      height: v.videoHeight || undefined,
    });
  }

  /**
   * The video element doesn't always fire 'waiting' when playback stops (a gap
   * in the buffer, a stuck decoder). If the playhead hasn't moved for a second
   * while it should be playing, count it as a stall until it moves again.
   */
  private checkProgress(t: number): void {
    const v = this.video;
    const position = v.currentTime;
    const moved = position !== this.lastPosition;
    if (moved) {
      this.lastPosition = position;
      this.lastMoveT = t;
      if (this.stalled) {
        this.stalled = false;
        this.emit({ type: 'stallEnd', t, position });
      }
      return;
    }
    const shouldPlay = this.started && !v.paused && !v.ended && !v.seeking;
    if (shouldPlay && !this.stalled && t - this.lastMoveT >= STALL_AFTER_MS) {
      this.stalled = true;
      this.emit({ type: 'stallStart', t: this.lastMoveT, position });
    }
  }

  private flush(): void {
    if (this.queue.length === 0) return;
    const batch = this.queue;
    this.queue = [];
    this.core.send(batch);
  }
}
