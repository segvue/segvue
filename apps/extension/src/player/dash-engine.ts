import { MediaPlayer, type FragmentLoadingAbandonedEvent, type FragmentLoadingCompletedEvent, type FragmentRequest, type MediaType, type QualityChangeRenderedEvent, type Representation } from 'dashjs';
import { EME_KEY_SYSTEM, hasRequestOptions, type MediaKind, type Rendition } from '@segvue/core';
import { isFatalDashError } from './dash-errors';
import type { Engine, EngineContext } from './engine';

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

  let started = false;
  player.on(MediaPlayer.events.STREAM_INITIALIZED, () => {
    started = true;
    readLadder();
  });

  // dash.js 5 sets endDate and representation at run time; its typings still name requestEndDate and representationId.
  type RuntimeRequest = FragmentRequest & { endDate?: Date | null; representation?: { id?: string } | null };
  const endOf = (req: FragmentRequest) => rel((req as RuntimeRequest).endDate ?? req.requestEndDate);
  const repIdOf = (req: FragmentRequest) => (req as RuntimeRequest).representation?.id ?? req.representationId;

  // Downloads that never finished: abandoned for a lower rendition, or failed.
  const abandoned = (req: FragmentRequest, reason: 'aborted' | 'failed') => {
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
    });
  });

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
    const err = (e as { error?: { code?: number | string; message?: string } }).error;
    const code = String(err?.code ?? 'unknown');
    const fatal = isFatalDashError(err?.code, started);
    ctx.emit({ type: 'error', t: ctx.now(), fatal, category: 'dash', code });
    if (fatal) ctx.onFatal(code);
  });
  // The video element itself failed: nothing to recover.
  player.on(MediaPlayer.events.PLAYBACK_ERROR, (e: unknown) => {
    const err = (e as { error?: { code?: number | string } }).error;
    const code = `media-${String(err?.code ?? 'unknown')}`;
    ctx.emit({ type: 'error', t: ctx.now(), fatal: true, category: 'media', code });
    ctx.onFatal(code);
  });

  if (hasRequestOptions(ctx.request)) {
    // Every request dash.js makes (MPD, segments, time sync) gets the stream's headers and cookies.
    player.addRequestInterceptor(async (req) => {
      req.headers = { ...req.headers, ...ctx.request.headers };
      if (ctx.request.cookies) req.credentials = 'include';
      return req;
    });
  }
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
    setLevel(index) {
      const auto = index < 0;
      lockedTo = auto ? null : index;
      player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: auto } } } });
      if (!auto) player.setRepresentationForTypeByIndex('video', index, true);
    },
    destroy() {
      player.destroy();
    },
  };
}
