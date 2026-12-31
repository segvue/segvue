import Hls, { type ErrorData, type HlsConfig, type FragLoadedData, type Fragment, type Level, type LoaderStats, type Part } from 'hls.js';
import { EME_KEY_SYSTEM, MEDIA_HOLE_S, carryQuery, hasRequestOptions, setCapped, type MediaKind, type PlayerTrack, type Rendition, type TrackKind } from '@segvue/core';
import type { Engine, EngineContext } from './engine';
import { RetryBudget } from './recovery';

/** Keys remembered at a time, for a stream that rotates them. */
const RECENT_KEYS = 64;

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
    // What hls.js treats as continuous media is the core's hole rule, so the timeline marks no hole the player bridges.
    maxBufferHole: MEDIA_HOLE_S,
    ...(hasRequestOptions(ctx.request)
      ? {
          xhrSetup: (xhr: XMLHttpRequest, url: string) => {
            // Headers can only be set on an opened request; hls.js leaves an opened one as it is.
            xhr.open('GET', ctx.request.carryQuery ? carryQuery(url, ctx.url) : url, true);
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
      ...(isInit ? {} : { start: finite((part ?? frag).start), sn: typeof frag.sn === 'number' ? frag.sn : null, url: (part ?? frag).url }),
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
  const abandoned = (frag: Fragment, stats: LoaderStats | undefined, reason: 'aborted' | 'failed', status?: number, part?: Part | null) => {
    const s = stats ?? (part ?? frag).stats;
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
      ...(typeof frag.sn === 'number'
        ? {
            start: finite((part ?? frag).start),
            duration: finite((part ?? frag).duration),
            sn: frag.sn,
            url: (part ?? frag).url,
            ...(status ? { status } : {}),
            // A part shares its segment's number, so the timeline and the error count must know it is one (attempt.ts).
            ...(part ? { part: true } : {}),
          }
        : {}),
    });
  };
  hls.on(Hls.Events.FRAG_LOAD_EMERGENCY_ABORTED, (_e, data) => abandoned(data.frag, data.stats, 'aborted'));

  // When a request went out, on the session clock; null when the player didn't time it.
  const requested = (stats: LoaderStats | undefined): number | undefined => (stats?.loading.start ? rel(stats.loading.start) : undefined);
  hls.on(Hls.Events.MANIFEST_LOADED, (_e, data) => {
    const tRequest = requested(data.stats);
    if (tRequest !== undefined) ctx.emit({ type: 'manifest', t: data.stats.loading.end ? rel(data.stats.loading.end) : ctx.now(), tRequest });
  });

  // Playlist reloads, so late live updates show up.
  hls.on(Hls.Events.LEVEL_LOADED, (_e, data) => {
    if (data.details.url && data.details.url !== ctx.url) ctx.sawUrl('playlist', data.details.url);
    ctx.emit({
      type: 'playlist',
      t: ctx.now(),
      key: `level:${data.level}`,
      live: data.details.live,
      targetDuration: finite(data.details.targetduration),
      firstSequence: finite(data.details.startSN),
      lastSequence: finite(data.details.endSN),
      partTarget: finite(data.details.partTarget),
      lowLatencyMode: hls.lowLatencyMode,
      tRequest: requested(data.stats),
    });
  });
  hls.on(Hls.Events.AUDIO_TRACK_LOADED, (_e, data) => {
    ctx.emit({
      type: 'playlist',
      t: ctx.now(),
      key: `audio:${data.id}`,
      live: data.details.live,
      targetDuration: finite(data.details.targetduration),
      firstSequence: finite(data.details.startSN),
      lastSequence: finite(data.details.endSN),
      tRequest: requested(data.stats),
    });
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

  // HLS AES-128 key files: timed from the request to the key, once per key. hls.js asks again for
  // every segment and answers from its cache, so keys already reported are skipped; both lists stay
  // small, since a stream that rotates keys never goes back to an old one.
  const keyStarts = new Map<string, number>();
  const keysReported = new Map<string, true>();
  const aesKeyUri = (frag: Fragment | undefined | null): string | null => {
    const key = frag?.decryptdata;
    return key && key.method === 'AES-128' && key.uri && (key.keyFormat || 'identity') === 'identity' ? key.uri : null;
  };
  hls.on(Hls.Events.KEY_LOADING, (_e, data) => {
    const uri = aesKeyUri(data.frag);
    if (uri && !keyStarts.has(uri) && !keysReported.has(uri)) setCapped(keyStarts, uri, ctx.now(), RECENT_KEYS);
  });
  hls.on(Hls.Events.KEY_LOADED, (_e, data) => {
    const uri = aesKeyUri(data.frag);
    const start = uri ? keyStarts.get(uri) : undefined;
    if (!uri || start === undefined) return;
    keyStarts.delete(uri);
    setCapped(keysReported, uri, true, RECENT_KEYS);
    const t = ctx.now();
    ctx.emit({ type: 'drm', t, phase: 'keyFile', durationMs: t - start, url: uri });
    ctx.sawUrl('key', uri);
  });

  hls.on(Hls.Events.ERROR, (_e, data: ErrorData) => {
    // hls.js cancels its own loads (a level switch, a seek): not an error the stream made.
    if (data.details === Hls.ErrorDetails.INTERNAL_ABORTED && !data.fatal) return;
    const code = data.response?.code ?? (data.networkDetails instanceof XMLHttpRequest ? data.networkDetails.status : undefined);
    const status = typeof code === 'number' && code > 0 ? code : undefined;
    if (data.frag && (data.details === Hls.ErrorDetails.FRAG_LOAD_ERROR || data.details === Hls.ErrorDetails.FRAG_LOAD_TIMEOUT)) {
      abandoned(data.frag, data.stats, 'failed', status, data.part);
    }
    if (data.details === Hls.ErrorDetails.KEY_LOAD_ERROR || data.details === Hls.ErrorDetails.KEY_LOAD_TIMEOUT) {
      const uri = aesKeyUri(data.frag);
      if (uri) {
        keyStarts.delete(uri);
        ctx.emit({ type: 'drm', t: ctx.now(), phase: 'keyFileFailed', status: status ?? 0, url: uri });
      }
    }
    trackError(data);
    const keyStatus = KEY_STATUS_ERRORS[String(data.details)];
    if (keyStatus) ctx.emit({ type: 'drm', t: ctx.now(), phase: 'keyStatus', status: keyStatus });
    const recovering = data.fatal && recover(data);
    ctx.emit({
      type: 'error',
      t: ctx.now(),
      fatal: data.fatal && !recovering,
      category: String(data.type),
      code: String(data.details),
      // The same address as the failed download above (a part's own, for a part), so the error report is tied to it.
      url: data.url ?? (data.part ?? data.frag)?.url ?? data.context?.url,
      ...(status ? { status } : {}),
    });
    if (data.fatal && !recovering) ctx.onFatal(String(data.details));
  });

  // Closed captions inside the video (CEA-608/708): hls.js draws them in text tracks of its own,
  // outside its subtitle list, so the subtitle menu lists them after the subtitles and turns them on and off.
  let captionPick: TextTrack | null = null;
  const captionTracks = (): TextTrack[] => {
    const subtitles = new Set(hls.subtitleTracks.map((track) => track.trackNode?.track));
    return Array.from(ctx.video.textTracks).filter((track) => (track.kind === 'captions' || track.kind === 'subtitles') && !subtitles.has(track));
  };
  const showCaptions = (pick: TextTrack | null) => {
    captionPick = pick;
    for (const track of captionTracks()) {
      const mode = track === pick ? 'showing' : 'hidden';
      if (track.mode !== mode) track.mode = mode;
    }
  };
  // One text track shows at a time. A subtitle that shows wins over captions, so captions that come on
  // beside one are hidden again; captions turned on with no subtitle showing (from the video's own
  // captions button) become the pick.
  const onTextTracks = () => {
    const subtitleShowing = hls.subtitleTracks.some((track) => track.trackNode?.track.mode === 'showing');
    const showing = captionTracks().filter((track) => track.mode === 'showing');
    if (subtitleShowing) captionPick = null;
    else if (!captionPick || !showing.includes(captionPick)) captionPick = showing[0] ?? null;
    for (const track of showing) if (track !== captionPick) track.mode = 'hidden';
    ctx.onTracks();
  };
  ctx.video.textTracks.addEventListener('addtrack', onTextTracks);
  ctx.video.textTracks.addEventListener('change', onTextTracks);

  // Audio and subtitle tracks: the lists, the player's pick, and switches timed from the request to the loaded track.
  const listOf = (kind: TrackKind): PlayerTrack[] => {
    const list = (kind === 'audio' ? hls.audioTracks : hls.subtitleTracks).map((track, id) => ({
      id,
      kind,
      label: track.name || track.lang || `#${id + 1}`,
      language: track.lang ?? null,
    }));
    if (kind === 'audio') return list;
    const first = list.length;
    return [
      ...list,
      ...captionTracks().map((track, i) => ({ id: first + i, kind, label: track.label || `CC${i + 1}`, language: track.language || null, captions: true })),
    ];
  };
  const labelOf = (kind: TrackKind, id: number) => (id < 0 ? null : (listOf(kind)[id]?.label ?? null));
  hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_e, data) => {
    ctx.emit({ type: 'track', t: ctx.now(), phase: 'list', kind: 'audio', count: data.audioTracks.length });
    ctx.onTracks();
  });
  hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, (_e, data) => {
    ctx.emit({ type: 'track', t: ctx.now(), phase: 'list', kind: 'subtitle', count: data.subtitleTracks.length });
    ctx.onTracks();
  });
  hls.on(Hls.Events.AUDIO_TRACK_SWITCHING, (_e, data) => {
    ctx.emit({ type: 'track', t: ctx.now(), phase: 'switching', kind: 'audio', label: labelOf('audio', data.id) });
    ctx.onTracks();
  });
  hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, (_e, data) => {
    ctx.emit({ type: 'track', t: ctx.now(), phase: 'switched', kind: 'audio', label: labelOf('audio', data.id) });
    ctx.onTracks();
  });
  // A subtitle switch is done once the new track's playlist has loaded; turning them off is done at once.
  let subtitlePending: number | null = null;
  hls.on(Hls.Events.SUBTITLE_TRACK_SWITCH, (_e, data) => {
    const t = ctx.now();
    if (data.id < 0) {
      subtitlePending = null;
      ctx.emit({ type: 'track', t, phase: 'switched', kind: 'subtitle', label: null });
    } else {
      subtitlePending = data.id;
      ctx.emit({ type: 'track', t, phase: 'switching', kind: 'subtitle', label: labelOf('subtitle', data.id) });
    }
    ctx.onTracks();
  });
  hls.on(Hls.Events.SUBTITLE_TRACK_LOADED, (_e, data) => {
    if (subtitlePending === null || data.id !== subtitlePending) return;
    subtitlePending = null;
    ctx.emit({ type: 'track', t: ctx.now(), phase: 'switched', kind: 'subtitle', label: labelOf('subtitle', data.id) });
  });
  const TRACK_ERRORS: Record<string, TrackKind> = {
    [Hls.ErrorDetails.AUDIO_TRACK_LOAD_ERROR]: 'audio',
    [Hls.ErrorDetails.AUDIO_TRACK_LOAD_TIMEOUT]: 'audio',
    [Hls.ErrorDetails.SUBTITLE_LOAD_ERROR]: 'subtitle',
    [Hls.ErrorDetails.SUBTITLE_TRACK_LOAD_TIMEOUT]: 'subtitle',
  };
  const trackError = (data: ErrorData) => {
    let kind = TRACK_ERRORS[String(data.details)];
    if (!kind && data.frag?.type === 'subtitle' && (data.details === Hls.ErrorDetails.FRAG_LOAD_ERROR || data.details === Hls.ErrorDetails.FRAG_LOAD_TIMEOUT)) kind = 'subtitle';
    if (!kind) return;
    if (kind === 'subtitle') subtitlePending = null;
    const id = kind === 'audio' ? hls.audioTrack : hls.subtitleTrack;
    const status = data.response?.code;
    ctx.emit({ type: 'track', t: ctx.now(), phase: 'failed', kind, label: labelOf(kind, id), detail: status ? `HTTP ${status}` : String(data.details) });
  };

  // Ad breaks: EXT-X-DATERANGE with SCTE-35 or an ad class, and EXT-X-CUE-OUT tags, each once.
  const adBreaks = (details: { dateRanges?: Record<string, { id: string; class: string; startTime: number; duration: number | null; attr: Record<string, unknown> }>; fragments: Fragment[] }) => {
    for (const range of Object.values(details.dateRanges ?? {})) {
      const ad = range.attr['SCTE35-OUT'] !== undefined || range.attr['SCTE35-CMD'] !== undefined || /ad|interstitial/i.test(range.class ?? '');
      if (!ad) continue;
      ctx.emit({ type: 'adBreak', t: ctx.now(), id: `daterange:${range.id}`, start: finite(range.startTime), duration: finite(range.duration), source: 'daterange' });
    }
    for (const frag of details.fragments) {
      const cue = frag.tagList?.find((tag) => tag[0] === 'EXT-X-CUE-OUT');
      if (!cue) continue;
      const value = (cue[1] ?? '').replace(/^DURATION=/, '');
      ctx.emit({ type: 'adBreak', t: ctx.now(), id: `cue:${frag.programDateTime ?? Math.round(frag.start)}`, start: finite(frag.start), duration: finite(Number.parseFloat(value)), source: 'cue' });
    }
  };
  hls.on(Hls.Events.LEVEL_UPDATED, (_e, data) => adBreaks(data.details as unknown as Parameters<typeof adBreaks>[0]));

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
    streamStartBehind() {
      const details = hls.levels[hls.currentLevel]?.details;
      if (!details?.live) return null;
      // EXT-X-START: a positive TIME-OFFSET counts from the start of the window, a negative one back from its end.
      const offset = finite(details.startTimeOffset);
      const window = finite(details.totalduration);
      if (offset === null || window === null || window <= 0) return null;
      return offset >= 0 ? Math.max(0, window - offset) : Math.min(window, -offset);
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
    tracks() {
      return {
        audio: listOf('audio'),
        subtitle: listOf('subtitle'),
        audioId: hls.audioTrack >= 0 ? hls.audioTrack : null,
        subtitleId: hls.subtitleTrack >= 0 ? hls.subtitleTrack : captionPick ? hls.subtitleTracks.length + captionTracks().indexOf(captionPick) : null,
      };
    },
    setTrack(kind, id) {
      ctx.emit({ type: 'track', t: ctx.now(), phase: 'switching', kind, label: labelOf(kind, id), requested: true });
      if (kind === 'audio') {
        hls.audioTrack = id;
        return;
      }
      const caption = id >= hls.subtitleTracks.length ? (captionTracks()[id - hls.subtitleTracks.length] ?? null) : null;
      if (caption) {
        // Captions show at once, from the video itself; no playlist to load.
        hls.subtitleTrack = -1;
        showCaptions(caption);
        ctx.emit({ type: 'track', t: ctx.now(), phase: 'switched', kind, label: labelOf(kind, id) });
        ctx.onTracks();
      } else {
        showCaptions(null);
        hls.subtitleDisplay = true;
        hls.subtitleTrack = id;
      }
    },
    setLevel(index) {
      // currentLevel switches immediately and flushes the buffer; -1 is automatic.
      lockedTo = index >= 0 ? index : null;
      hls.currentLevel = index;
    },
    destroy() {
      if (retryTimer !== null) clearTimeout(retryTimer);
      ctx.video.textTracks.removeEventListener('addtrack', onTextTracks);
      ctx.video.textTracks.removeEventListener('change', onTextTracks);
      hls.destroy();
    },
  };
}
