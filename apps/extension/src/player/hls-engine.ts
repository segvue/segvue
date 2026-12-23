import Hls, { type ErrorData, type FragLoadedData, type Level } from 'hls.js';
import type { MediaKind, Rendition } from '@segvue/core';
import type { Engine, EngineContext } from './engine';
import { RetryBudget } from './recovery';

/** Media kept behind the playhead, in seconds; older media is freed so long sessions don't fill memory. */
const BACK_BUFFER_S = 60;

function kindOf(type: string): MediaKind {
  if (type === 'main' || type === 'audio') return type;
  if (type === 'subtitle') return 'subtitle';
  return 'unknown';
}

function toRendition(level: Level, index: number): Rendition {
  const codecs = [level.videoCodec, level.audioCodec].filter(Boolean).join(', ');
  return {
    index,
    kind: 'main',
    bitrate: level.bitrate,
    width: level.width || undefined,
    height: level.height || undefined,
    codecs: codecs || undefined,
    frameRate: level.frameRate || undefined,
  };
}

export function createHlsEngine(ctx: EngineContext): Engine {
  const hls = new Hls({
    enableWorker: true,
    // MV3 pages cannot start blob: workers; load the bundled worker file instead.
    workerPath: browser.runtime.getURL('/hls.worker.js'),
    backBufferLength: BACK_BUFFER_S,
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
    });
  });

  hls.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => {
    ctx.emit({ type: 'levelSwitch', t: ctx.now(), kind: 'main', to: data.level });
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
      const level = hls.levels[hls.currentLevel];
      return level ? level.bitrate : null;
    },
    bandwidthEstimate() {
      const value = hls.bandwidthEstimate;
      return Number.isFinite(value) ? value : null;
    },
    setLevel(index) {
      // currentLevel switches immediately and flushes the buffer; -1 is automatic.
      hls.currentLevel = index;
    },
    destroy() {
      if (retryTimer !== null) clearTimeout(retryTimer);
      hls.destroy();
    },
  };
}
