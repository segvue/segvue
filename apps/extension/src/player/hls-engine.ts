import Hls, { type ErrorData, type HlsConfig, type FragLoadedData, type Fragment, type Level, type LoaderStats } from 'hls.js';
import { EME_KEY_SYSTEM, hasRequestOptions, type MediaKind, type Rendition } from '@segvue/core';
import type { Engine, EngineContext } from './engine';
import { RetryBudget } from './recovery';

/** Media kept behind the playhead, in seconds; older media is freed so long sessions don't fill memory. */
const BACK_BUFFER_S = 60;

function kindOf(type: string): MediaKind {
  if (type === 'main' || type === 'audio') return type;
  if (type === 'subtitle') return 'subtitle';
  return 'unknown';
}

/** AVERAGE-BANDWIDTH as the manifest declares it; hls.js's own average falls back to measured values. */
function declaredAverage(level: Level): number | undefined {
  const value = Number(level.attrs?.['AVERAGE-BANDWIDTH']);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

const finite = (value: number | null | undefined): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

function toRendition(level: Level, index: number): Rendition {
  const codecs = [level.videoCodec, level.audioCodec].filter(Boolean).join(', ');
  return {
    index,
    kind: 'main',
    bitrate: level.maxBitrate || level.bitrate,
    averageBitrate: declaredAverage(level),
    width: level.width || undefined,
    height: level.height || undefined,
    codecs: codecs || undefined,
    frameRate: level.frameRate || undefined,
  };
}

/** hls.js EME settings for the license server the user gave; each request is timed. */
function licenseConfig(ctx: EngineContext): Partial<HlsConfig> {
  const license = ctx.request.license;
  if (!license) return {};
  const keySystem = EME_KEY_SYSTEM[license.system];
  let announced = false;
  return {
    emeEnabled: true,
    drmSystems: { [keySystem]: { licenseUrl: license.url } },
    licenseXhrSetup(xhr: XMLHttpRequest, url: string, context: { keySystem?: string }) {
      if (!announced) {
        announced = true;
        ctx.emit({ type: 'drm', t: ctx.now(), phase: 'keySystem', system: context.keySystem ?? keySystem });
      }
      xhr.open('POST', url, true);
      for (const [name, value] of Object.entries(license.headers)) xhr.setRequestHeader(name, value);
      const start = ctx.now();
      xhr.addEventListener('loadend', () => {
        const t = ctx.now();
        if (xhr.status === 200) ctx.emit({ type: 'drm', t, phase: 'license', durationMs: t - start });
        else ctx.emit({ type: 'drm', t, phase: 'licenseFailed', status: xhr.status });
      });
    },
  };
}

/** hls.js reports blocking key statuses as errors; they also go to the DRM figures. */
const KEY_STATUS_ERRORS: Record<string, string> = {
  keySystemStatusOutputRestricted: 'output-restricted',
  keySystemStatusInternalError: 'internal-error',
};

export function createHlsEngine(ctx: EngineContext): Engine {
  const hls = new Hls({
    ...licenseConfig(ctx),
    ...(ctx.request.cmcd ? { cmcd: { useHeaders: ctx.request.cmcd === 'header' } } : {}),
    enableWorker: true,
    // MV3 pages cannot start blob: workers; load the bundled worker file instead.
    workerPath: browser.runtime.getURL('/hls.worker.js'),
    backBufferLength: BACK_BUFFER_S,
    ...(hasRequestOptions(ctx.request)
      ? {
          xhrSetup: (xhr: XMLHttpRequest, url: string) => {
            // Headers can only be set on an opened request; hls.js leaves an opened one as it is.
            xhr.open('GET', url, true);
            xhr.withCredentials = ctx.request.cookies;
            for (const [name, value] of Object.entries(ctx.request.headers)) xhr.setRequestHeader(name, value);
          },
        }
      : {}),
  });
  const rel = (perfTime: number) => perfTime - ctx.perfOrigin;

  let parsed = false;
  hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
    parsed = true;
    ctx.emit({ type: 'ladder', t: ctx.now(), renditions: data.levels.map(toRendition) });
  });

  hls.on(Hls.Events.FRAG_LOADED, (_e, data: FragLoadedData) => {
    const { frag, part } = data;
    const stats = (part ?? frag).stats;
    const loading = stats.loading;
    if (!loading.end) return;
    const isInit = frag.sn === 'initSegment';
    if (!isInit && frag.url) ctx.sawUrl('segment', frag.url);
    ctx.emit({
      type: 'segment',
      t: rel(loading.end),
      kind: kindOf(frag.type),
      level: Number.isInteger(frag.level) ? frag.level : null,
      duration: isInit ? null : (part?.duration ?? frag.duration),
      bytes: stats.loaded,
      tRequest: rel(loading.start),
      tFirstByte: rel(loading.first || loading.start),
      tEnd: rel(loading.end),
      bwEstimate: Number.isFinite(hls.bandwidthEstimate) ? hls.bandwidthEstimate : null,
      ...(part ? { part: true } : {}),
    });
  });

  // A switch to the rendition the user just locked is manual, not adaptive.
  let lockedTo: number | null = null;
  hls.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => {
    const manual = lockedTo !== null && data.level === lockedTo;
    if (manual) lockedTo = null;
    ctx.emit({ type: 'levelSwitch', t: ctx.now(), kind: 'main', to: data.level, manual });
  });

  // Downloads that never finished: given up for a faster rendition, or failed before a retry.
  const abandoned = (frag: Fragment, stats: LoaderStats | undefined, reason: 'aborted' | 'failed') => {
    const s = stats ?? frag.stats;
    const start = s.loading.start;
    if (!start) return;
    const end = rel(s.loading.end || performance.now());
    ctx.emit({
      type: 'segmentAbandoned',
      t: end,
      kind: kindOf(frag.type),
      level: Number.isInteger(frag.level) ? frag.level : null,
      bytes: s.loaded,
      tRequest: rel(start),
      tEnd: end,
      reason,
    });
  };
  hls.on(Hls.Events.FRAG_LOAD_EMERGENCY_ABORTED, (_e, data) => abandoned(data.frag, data.stats, 'aborted'));

  // Playlist reloads, so late live updates show up.
  hls.on(Hls.Events.LEVEL_LOADED, (_e, data) => {
    if (data.details.url && data.details.url !== ctx.url) ctx.sawUrl('playlist', data.details.url);
    ctx.emit({
      type: 'playlist',
      t: ctx.now(),
      key: `level:${data.level}`,
      live: data.details.live,
      targetDuration: finite(data.details.targetduration),
      partTarget: finite(data.details.partTarget),
      lowLatencyMode: hls.lowLatencyMode,
    });
  });
  hls.on(Hls.Events.AUDIO_TRACK_LOADED, (_e, data) => {
    ctx.emit({ type: 'playlist', t: ctx.now(), key: `audio:${data.id}`, live: data.details.live, targetDuration: finite(data.details.targetduration) });
  });

  // hls.js retries single requests itself; these budgets cover errors it reports as fatal.
  const networkRetries = new RetryBudget(3, 30_000);
  const mediaRetries = new RetryBudget(3, 60_000);
  let lastMediaRecovery = -Infinity;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  /** What to do about a fatal error: retry loading, recover the decoder, or give up. */
  const recover = (data: ErrorData): boolean => {
    // Before the manifest is read, a failure is usually access or a wrong URL: report it at once.
    if (data.type === Hls.ErrorTypes.NETWORK_ERROR && parsed && networkRetries.take()) {
      const delay = 1000 * 2 ** (networkRetries.used - 1);
      retryTimer = setTimeout(() => hls.startLoad(), delay);
      return true;
    }
    if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries.take()) {
      // A second media error soon after the first is often an audio codec mismatch.
      if (ctx.now() - lastMediaRecovery < 3000) hls.swapAudioCodec();
      lastMediaRecovery = ctx.now();
      hls.recoverMediaError();
      return true;
    }
    return false;
  };

  hls.on(Hls.Events.ERROR, (_e, data: ErrorData) => {
    if (data.frag && (data.details === Hls.ErrorDetails.FRAG_LOAD_ERROR || data.details === Hls.ErrorDetails.FRAG_LOAD_TIMEOUT)) {
      abandoned(data.frag, data.stats, 'failed');
    }
    const keyStatus = KEY_STATUS_ERRORS[String(data.details)];
    if (keyStatus) ctx.emit({ type: 'drm', t: ctx.now(), phase: 'keyStatus', status: keyStatus });
    const recovering = data.fatal && recover(data);
    ctx.emit({
      type: 'error',
      t: ctx.now(),
      fatal: data.fatal && !recovering,
      category: String(data.type),
      code: String(data.details),
      url: data.url ?? data.frag?.url ?? data.context?.url,
    });
    if (data.fatal && !recovering) ctx.onFatal(String(data.details));
  });

  hls.loadSource(ctx.url);
  hls.attachMedia(ctx.video);

  return {
    name: `hls.js ${Hls.version}`,
    currentBitrate() {
      // The declared average when the manifest gives one: BANDWIDTH is a peak.
      const level = hls.levels[hls.currentLevel];
      return level ? (declaredAverage(level) ?? level.bitrate) : null;
    },
    liveLatency() {
      if (!hls.levels[hls.currentLevel]?.details?.live) return null;
      const value = finite(hls.latency);
      return value !== null && value > 0 ? value : null;
    },
    // hls.js measures from the newest segment in the playlist, not from a clock.
    latencyBasis: 'edge',
    clockLatency() {
      if (!hls.levels[hls.currentLevel]?.details?.live) return null;
      const date = hls.playingDate;
      if (!date) return null;
      const value = (Date.now() - date.getTime()) / 1000;
      // A date in the future or hours old means the clocks disagree, not a real latency.
      return Number.isFinite(value) && value > 0 && value < 3600 ? value : null;
    },
    targetLatency() {
      if (!hls.levels[hls.currentLevel]?.details?.live) return null;
      return finite(hls.targetLatency);
    },
    isLive() {
      const details = hls.levels[hls.currentLevel]?.details;
      return details ? details.live : null;
    },
    bandwidthEstimate() {
      const value = hls.bandwidthEstimate;
      return Number.isFinite(value) ? value : null;
    },
    setLevel(index) {
      // currentLevel switches immediately and flushes the buffer; -1 is automatic.
      lockedTo = index >= 0 ? index : null;
      hls.currentLevel = index;
    },
    destroy() {
      if (retryTimer !== null) clearTimeout(retryTimer);
      hls.destroy();
    },
  };
}
