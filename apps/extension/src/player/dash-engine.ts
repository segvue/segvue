import { MediaPlayer, type FragmentLoadingAbandonedEvent, type FragmentLoadingCompletedEvent, type FragmentRequest, type MediaInfo, type MediaType, type QualityChangeRenderedEvent, type Representation } from 'dashjs';
import { EME_KEY_SYSTEM, carryQuery, hasRequestOptions, type MediaKind, type PlayerTrack, type Rendition, type TrackKind } from '@segvue/core';
import { isFatalDashError } from './dash-errors';
import type { Engine, EngineContext } from './engine';

const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const TRACK_TYPES = ['video', 'audio'] as const;

/** dash.js may hand over frameRate as a number or as the MPD's "30000/1001" text. */
function frameRateOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : undefined;
  if (typeof value === 'string') {
    const [num, den] = value.split('/').map(Number);
    const fps = den ? (num as number) / den : (num as number);
    return Number.isFinite(fps) && fps > 0 ? fps : undefined;
  }
  return undefined;
}

const sniff = new TextDecoder();
/** The text of a response when it is an MPD; segments and anything else give null without being decoded. */
function mpdText(data: unknown): string | null {
  let text: string | null = null;
  if (typeof data === 'string') text = data;
  else if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    if (!/<(?:[\w.-]+:)?MPD[\s>]/.test(sniff.decode(bytes.subarray(0, 2048)))) return null;
    text = new TextDecoder().decode(bytes);
  }
  return text !== null && /<(?:[\w.-]+:)?MPD[\s>]/.test(text.slice(0, 4096)) ? text : null;
}

function kindOf(type: MediaType | string): MediaKind {
  if (type === 'video' || type === 'audio') return type;
  if (type === 'text') return 'subtitle';
  return 'unknown';
}

export function createDashEngine(ctx: EngineContext): Engine {
  const player = MediaPlayer().create();
  // Representation id -> index in getRepresentationsByType(), per media type.
  const indexById = new Map<string, number>();
  const rel = (date: Date | null | undefined) => (date ? date.getTime() - ctx.wallOrigin : null);
  const key = (type: string, id: string) => `${type}:${id}`;

  const readLadder = () => {
    const renditions: Rendition[] = [];
    indexById.clear();
    for (const type of TRACK_TYPES) {
      player.getRepresentationsByType(type).forEach((rep: Representation, index: number) => {
        indexById.set(key(type, rep.id), index);
        renditions.push({
          index,
          kind: type,
          bitrate: rep.bandwidth,
          width: rep.width || undefined,
          height: rep.height || undefined,
          codecs: rep.codecs ?? undefined,
          frameRate: frameRateOf(rep.frameRate),
        });
      });
    }
    ctx.emit({ type: 'ladder', t: ctx.now(), renditions });
  };

  // Audio and subtitle tracks. dash.js shows text tracks by their index in the order it added them.
  const safe = <T,>(fn: () => T, fallback: T): T => {
    try {
      return fn();
    } catch {
      return fallback;
    }
  };
  const labelOf = (info: MediaInfo | null | undefined, id: number) => info?.labels?.[0]?.text || info?.lang || info?.id || `#${id + 1}`;
  const audioInfos = () => safe(() => player.getTracksFor('audio'), [] as MediaInfo[]);
  let textInfos: MediaInfo[] = [];
  const listOf = (kind: TrackKind): PlayerTrack[] =>
    (kind === 'audio' ? audioInfos() : textInfos).map((info, id) => ({
      id,
      kind,
      label: labelOf(info, id),
      language: info.lang ?? null,
      // dash.js lists CEA-608 captions carried in the video (signalled by Accessibility) with the subtitles, so Off turns them off too.
      ...(kind === 'subtitle' && (info as { isEmbedded?: boolean }).isEmbedded ? { captions: true } : {}),
    }));
  const currentAudio = (): number | null => {
    const current = safe(() => player.getCurrentTrackFor('audio'), null);
    if (!current) return null;
    const index = audioInfos().findIndex((info) => info === current || (info.id !== null && info.id === current.id && info.lang === current.lang));
    return index >= 0 ? index : null;
  };
  const currentText = (): number | null => {
    if (!safe(() => player.isTextEnabled(), false)) return null;
    const index = safe(() => player.getCurrentTextTrackIndex(), -1);
    return index >= 0 ? index : null;
  };

  // A subtitle change is done once the text track that shows has cues: at once for a WebVTT file dash.js
  // already read, after its first segment for subtitles in segments. Turning subtitles off is done at once.
  let cueWait: ReturnType<typeof setInterval> | null = null;
  const waitForCues = (label: string | null, on: boolean) => {
    if (cueWait !== null) clearInterval(cueWait);
    cueWait = null;
    const done = () => {
      ctx.emit({ type: 'track', t: ctx.now(), phase: 'switched', kind: 'subtitle', label });
      ctx.onTracks();
    };
    if (!on) return done();
    const hasCues = () => Array.from(ctx.video.textTracks).some((track) => track.mode === 'showing' && (track.cues?.length ?? 0) > 0);
    if (hasCues()) return done();
    let tries = 0;
    cueWait = setInterval(() => {
      tries += 1;
      if (hasCues()) done();
      // Subtitles that bring no cue within 15 seconds leave the change unfinished rather than timed wrongly.
      else if (tries < 150) return;
      if (cueWait !== null) clearInterval(cueWait);
      cueWait = null;
    }, 100);
  };

  let started = false;
  player.on(MediaPlayer.events.STREAM_INITIALIZED, () => {
    started = true;
    readLadder();
    const audio = audioInfos();
    ctx.emit({ type: 'track', t: ctx.now(), phase: 'list', kind: 'audio', count: audio.length });
    const id = currentAudio();
    if (id !== null) ctx.emit({ type: 'track', t: ctx.now(), phase: 'switched', kind: 'audio', label: labelOf(audio[id], id) });
    ctx.onTracks();
  });
  player.on(MediaPlayer.events.TEXT_TRACKS_ADDED, (e: { tracks?: MediaInfo[] }) => {
    textInfos = e.tracks ?? [];
    ctx.emit({ type: 'track', t: ctx.now(), phase: 'list', kind: 'subtitle', count: textInfos.length });
    const id = currentText();
    ctx.emit({ type: 'track', t: ctx.now(), phase: 'switched', kind: 'subtitle', label: id === null ? null : labelOf(textInfos[id], id) });
    ctx.onTracks();
  });
  player.on(MediaPlayer.events.TRACK_CHANGE_RENDERED, (e: { mediaType?: string; newMediaInfo?: MediaInfo }) => {
    if (e.mediaType !== 'audio') return;
    const id = audioInfos().findIndex((info) => info.id === e.newMediaInfo?.id && info.lang === e.newMediaInfo?.lang);
    ctx.emit({ type: 'track', t: ctx.now(), phase: 'switched', kind: 'audio', label: labelOf(e.newMediaInfo, Math.max(0, id)) });
    ctx.onTracks();
  });

  // Period changes: not ad breaks by themselves, but content is often spliced there, so they go to the log and stalls at them are flagged.
  player.on(MediaPlayer.events.PERIOD_SWITCH_COMPLETED, (e: { fromStreamInfo?: { id?: string } | null; toStreamInfo?: { id?: string; start?: number; duration?: number } | null }) => {
    const to = e.toStreamInfo;
    if (!e.fromStreamInfo || !to) return;
    ctx.emit({ type: 'adBreak', t: ctx.now(), id: `period:${to.id ?? to.start}`, start: finite(to.start), duration: null, source: 'period' });
  });

  // Ad breaks: SCTE-35 events from MPD EventStreams and inband emsg boxes, as dash.js receives them.
  const SCTE_SCHEMES = ['urn:scte:scte35:2013:xml', 'urn:scte:scte35:2014:xml+bin', 'urn:scte:scte35:2013:bin', 'urn:scte:scte35:2014:bin'];
  const onEvent = player.on.bind(player) as (type: string, listener: (e: never) => void, scope?: object | null, options?: { mode?: string }) => void;
  for (const scheme of SCTE_SCHEMES) {
    onEvent(
      scheme,
      (e: { event?: { id?: number | string; calculatedPresentationTime?: number; presentationTime?: number; duration?: number; eventStream?: { timescale?: number } } }) => {
        const ev = e.event;
        if (!ev) return;
        const timescale = ev.eventStream?.timescale || 1;
        const start = ev.calculatedPresentationTime ?? (ev.presentationTime !== undefined ? ev.presentationTime / timescale : null);
        const duration = ev.duration !== undefined ? ev.duration / timescale : null;
        ctx.emit({ type: 'adBreak', t: ctx.now(), id: `event:${scheme}:${ev.id ?? start}`, start: start ?? null, duration: duration && Number.isFinite(duration) && duration > 0 ? duration : null, source: 'event' });
      },
      null,
      { mode: 'eventModeOnReceive' },
    );
  }

  // dash.js 5 sets endDate and representation at run time; its typings still name requestEndDate and representationId.
  type RuntimeRequest = FragmentRequest & { endDate?: Date | null; representation?: { id?: string } | null };
  const endOf = (req: FragmentRequest) => rel((req as RuntimeRequest).endDate ?? req.requestEndDate);
  const repIdOf = (req: FragmentRequest) => (req as RuntimeRequest).representation?.id ?? req.representationId;

  // Downloads that never finished: abandoned for a lower rendition, or failed.
  // The last request that failed, so an error dash.js reports without an address still names its host.
  let lastFailed: { url: string; t: number } | null = null;
  let lastStatus: { url: string; status: number; t: number } | null = null;
  const abandoned = (req: FragmentRequest, reason: 'aborted' | 'failed') => {
    if (reason === 'failed' && req.url) lastFailed = { url: req.url, t: ctx.now() };
    // dash.js reports the failure without its status; the response interceptor saw the last answer for this address.
    const status = reason === 'failed' && req.url && lastStatus?.url === req.url && ctx.now() - lastStatus.t < 30_000 ? lastStatus.status : undefined;
    if (req.type !== 'MediaSegment') return;
    const tRequest = rel(req.startDate);
    if (tRequest === null) return;
    const tEnd = endOf(req) ?? ctx.now();
    ctx.emit({
      type: 'segmentAbandoned',
      t: tEnd,
      kind: kindOf(req.mediaType),
      level: indexById.get(key(req.mediaType, repIdOf(req))) ?? null,
      bytes: req.bytesLoaded ?? 0,
      tRequest,
      tEnd,
      reason,
      start: finite(req.startTime),
      duration: finite(req.duration),
      sn: finite(req.index),
      ...(req.url ? { url: req.url } : {}),
      ...(status ? { status } : {}),
    });
  };
  player.on(MediaPlayer.events.FRAGMENT_LOADING_ABANDONED, (e: FragmentLoadingAbandonedEvent) => abandoned(e.request as FragmentRequest, 'aborted'));

  player.on(MediaPlayer.events.FRAGMENT_LOADING_COMPLETED, (e: FragmentLoadingCompletedEvent) => {
    const req = e.request;
    // dash.js reports a failed download here too, with an error.
    if ((e as { error?: unknown }).error) {
      abandoned(req, 'failed');
      return;
    }
    const tRequest = rel(req.startDate);
    const tEnd = endOf(req);
    if (tRequest === null || tEnd === null) return;
    let kbps = NaN;
    try {
      kbps = player.getAverageThroughput(req.mediaType);
    } catch {
      // Throughput is not available before the first measurements.
    }
    if (req.type === 'MediaSegment' && req.url) ctx.sawUrl('segment', req.url);
    const chunked = req.type === 'MediaSegment' && inProgress(req);
    ctx.emit({
      type: 'segment',
      t: tEnd,
      kind: kindOf(req.mediaType),
      level: indexById.get(key(req.mediaType, repIdOf(req))) ?? null,
      duration: req.type === 'MediaSegment' ? req.duration : null,
      bytes: req.bytesLoaded,
      tRequest,
      tFirstByte: rel(req.firstByteDate) ?? tRequest,
      tEnd,
      bwEstimate: Number.isFinite(kbps) && kbps > 0 ? kbps * 1000 : null,
      ...(chunked ? { chunked: true } : {}),
      ...(req.type === 'MediaSegment' ? { start: finite(req.startTime), sn: finite(req.index), ...(req.url ? { url: req.url } : {}) } : {}),
    });
  });

  /**
   * In low-latency mode dash.js asks for a segment while the packager is still
   * making it and reads it in chunks. A request sent before the segment could be
   * whole (its availability plus its own length) is taken as one of those.
   */
  const inProgress = (req: FragmentRequest): boolean => {
    const lowLatency = safe(() => player.isDynamic() && player.getLowLatencyModeEnabled(), false);
    if (!lowLatency) return false;
    const available = Number(req.availabilityStartTime);
    const sent = req.startDate?.getTime();
    // Without a usable availability time, every low-latency segment is counted as in progress.
    if (!Number.isFinite(available) || available < 1e12 || sent === undefined) return true;
    return sent < available + (finite(req.duration) ?? 0) * 1000;
  };

  // A switch to the video rendition the user just locked is manual, not adaptive.
  let lockedTo: number | null = null;
  player.on(MediaPlayer.events.QUALITY_CHANGE_RENDERED, (e: QualityChangeRenderedEvent) => {
    const index = indexById.get(key(e.mediaType, e.newRepresentation.id));
    if (index === undefined) return;
    const manual = e.mediaType === 'video' && lockedTo !== null && index === lockedTo;
    if (manual) lockedTo = null;
    ctx.emit({ type: 'levelSwitch', t: ctx.now(), kind: kindOf(e.mediaType), to: index, manual });
  });

  // dash.js retries most failures itself; only some codes mean playback can't go on.
  player.on(MediaPlayer.events.ERROR, (e: unknown) => {
    const err = (e as { error?: { code?: number | string; message?: string; data?: { request?: { url?: string }; url?: string } } }).error;
    const code = String(err?.code ?? 'unknown');
    const fatal = isFatalDashError(err?.code, started);
    // A failed request reported within the last few seconds is what the error is about.
    const recent = lastFailed && ctx.now() - lastFailed.t < 5000 ? lastFailed.url : undefined;
    const url = err?.data?.request?.url ?? err?.data?.url ?? recent;
    // The HTTP status of that request, when the server answered, tells a missing file from a refused or blocked one.
    const status = lastStatus && ctx.now() - lastStatus.t < 5000 && (!url || lastStatus.url === url) ? lastStatus.status : undefined;
    ctx.emit({ type: 'error', t: ctx.now(), fatal, category: 'dash', code, ...(url ? { url } : {}), ...(status ? { status } : {}) });
    if (fatal) ctx.onFatal(code);
  });
  // The video element itself failed: nothing to recover.
  player.on(MediaPlayer.events.PLAYBACK_ERROR, (e: unknown) => {
    const err = (e as { error?: { code?: number | string } }).error;
    const code = `media-${String(err?.code ?? 'unknown')}`;
    ctx.emit({ type: 'error', t: ctx.now(), fatal: true, category: 'media', code });
    ctx.onFatal(code);
  });

  // When each request went out, by URL, so the MPD's arrival can be timed from its request.
  const sentAt = new Map<string, number>();
  const withOptions = hasRequestOptions(ctx.request);
  player.addRequestInterceptor(async (req) => {
    // Every request dash.js makes (MPD, segments, time sync) gets the stream's headers and cookies.
    if (withOptions) {
      req.headers = { ...req.headers, ...ctx.request.headers };
      if (ctx.request.cookies) req.credentials = 'include';
      if (ctx.request.carryQuery && req.url) req.url = carryQuery(req.url, ctx.url);
    }
    if (req.url) {
      if (sentAt.size > 200) sentAt.clear();
      sentAt.set(req.url, ctx.now());
    }
    return req;
  });
  // The MPD goes to the worker on each load, so a live one can be followed; the first one times the manifest step.
  let manifestSeen = false;
  player.addResponseInterceptor(async (res) => {
    const status = (res as { status?: number }).status;
    if (status !== undefined && status >= 400 && res.request?.url) lastStatus = { url: res.request.url, status, t: ctx.now() };
    // A 401 or 403 means a token, signature or cookie the server no longer accepts; dash.js only reports a failed load.
    if (status === 401 || status === 403) {
      ctx.emit({ type: 'error', t: ctx.now(), fatal: false, category: 'network', code: `http-${status}`, url: res.request?.url, status });
    }
    const url = res.request?.url;
    const text = url && (status === undefined || (status >= 200 && status < 300)) ? mpdText((res as { data?: unknown }).data) : null;
    if (url && text !== null) {
      const t = ctx.now();
      const tRequest = sentAt.get(url);
      if (!manifestSeen && tRequest !== undefined) {
        manifestSeen = true;
        ctx.emit({ type: 'manifest', t, tRequest });
      }
      ctx.emit({ type: 'mpd', t, url: res.url ?? url, text });
    }
    if (url) sentAt.delete(url);
    return res;
  });
  if (ctx.request.cmcd) player.updateSettings({ streaming: { cmcd: { enabled: true, mode: ctx.request.cmcd } } });
  const license = ctx.request.license;
  if (license) {
    player.setProtectionData({ [EME_KEY_SYSTEM[license.system]]: { serverURL: license.url, httpRequestHeaders: license.headers } });
  }
  // DRM: the key system picked, each license request timed from send to answer, and key statuses.
  // dash.js adds these names to MediaPlayer.events only once its protection module starts, so they're spelled out here.
  const DRM_EVENTS = {
    keySystemSelected: 'public_keySystemSelected',
    licenseSending: 'public_licenseRequestSending',
    licenseComplete: 'public_licenseRequestComplete',
    keyStatuses: 'public_keyStatusesChanged',
  } as const;
  const on = player.on.bind(player) as (type: string, listener: (e: never) => void) => void;
  on(DRM_EVENTS.keySystemSelected, (e: { data?: unknown }) => {
    const access = e.data as { keySystem?: { systemString?: string }; selectedSystemString?: string } | null | undefined;
    const system = access?.selectedSystemString ?? access?.keySystem?.systemString;
    if (system) ctx.emit({ type: 'drm', t: ctx.now(), phase: 'keySystem', system });
  });
  const licenseStarts: number[] = [];
  on(DRM_EVENTS.licenseSending, () => licenseStarts.push(ctx.now()));
  on(DRM_EVENTS.licenseComplete, (e: { error?: { code?: number } | null }) => {
    const t = ctx.now();
    const start = licenseStarts.shift();
    if (e.error) ctx.emit({ type: 'drm', t, phase: 'licenseFailed', status: 0 });
    else if (start !== undefined) ctx.emit({ type: 'drm', t, phase: 'license', durationMs: t - start });
  });
  on(DRM_EVENTS.keyStatuses, (e: { data?: { session?: MediaKeySession } }) => {
    e.data?.session?.keyStatuses.forEach((status) => ctx.emit({ type: 'drm', t: ctx.now(), phase: 'keyStatus', status }));
  });

  player.initialize(ctx.video, ctx.url, true);

  return {
    name: `dash.js ${player.getVersion()}`,
    currentBitrate() {
      try {
        return player.getCurrentRepresentationForType('video')?.bandwidth ?? null;
      } catch {
        return null;
      }
    },
    bandwidthEstimate() {
      try {
        const kbps = player.getAverageThroughput('video');
        return Number.isFinite(kbps) && kbps > 0 ? kbps * 1000 : null;
      } catch {
        return null;
      }
    },
    liveLatency() {
      try {
        if (!player.isDynamic()) return null;
        const value = player.getCurrentLiveLatency();
        return Number.isFinite(value) && value > 0 ? value : null;
      } catch {
        return null;
      }
    },
    // dash.js measures against the wall clock, from the MPD's availability times (synced by UTCTiming when present).
    latencyBasis: 'clock',
    clockLatency: () => null,
    // An MPD has no start setting like EXT-X-START: its suggestedPresentationDelay is the target.
    streamStartBehind: () => null,
    targetLatency() {
      try {
        if (!player.isDynamic()) return null;
        const value = player.getTargetLiveDelay();
        return Number.isFinite(value) && value > 0 ? value : null;
      } catch {
        return null;
      }
    },
    isLive() {
      try {
        return started ? player.isDynamic() : null;
      } catch {
        return null;
      }
    },
    tracks() {
      return { audio: listOf('audio'), subtitle: listOf('subtitle'), audioId: currentAudio(), subtitleId: currentText() };
    },
    setTrack(kind, id) {
      const t = ctx.now();
      if (kind === 'audio') {
        const info = audioInfos()[id];
        if (!info) return;
        ctx.emit({ type: 'track', t, phase: 'switching', kind, label: labelOf(info, id), requested: true });
        player.setCurrentTrack(info);
        return;
      }
      if (id >= 0) player.enableText(true);
      player.setTextTrack(id);
      const label = id < 0 ? null : labelOf(textInfos[id], id);
      ctx.emit({ type: 'track', t, phase: 'switching', kind, label, requested: true });
      waitForCues(label, id >= 0);
      ctx.onTracks();
    },
    setLevel(index) {
      const auto = index < 0;
      lockedTo = auto ? null : index;
      player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: auto } } } });
      if (!auto) player.setRepresentationForTypeByIndex('video', index, true);
    },
    destroy() {
      if (cueWait !== null) clearInterval(cueWait);
      player.destroy();
    },
  };
}
