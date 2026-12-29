import type { LatencyBasis, PlayerTrack, RawEvent, RequestOptions, StreamProtocol, TrackKind } from '@segvue/core';

export interface EngineContext {
  video: HTMLVideoElement;
  url: string;
  /** Milliseconds since the session started (UI-thread clock). */
  now(): number;
  /** performance.now() value at session start. */
  perfOrigin: number;
  /** Date.now() value at session start. */
  wallOrigin: number;
  emit(event: RawEvent): void;
  /** Headers and cookies the stream's requests need. */
  request: RequestOptions;
  /** Called when the player gives up and playback cannot continue. */
  onFatal(code: string): void;
  /** Reports a media playlist, media segment or AES-128 key URL the player loaded. */
  sawUrl(kind: 'playlist' | 'segment' | 'key', url: string): void;
  /** The track list or the playing tracks changed; read them again with tracks(). */
  onTracks(): void;
}

/** Audio and subtitle tracks the player offers, and the ones playing (subtitle null when off). */
export interface EngineTracks {
  audio: PlayerTrack[];
  subtitle: PlayerTrack[];
  audioId: number | null;
  subtitleId: number | null;
}

export const NO_TRACKS: EngineTracks = { audio: [], subtitle: [], audioId: null, subtitleId: null };

/** Thin wrapper around hls.js or dash.js that turns player events into RawEvents. */
export interface Engine {
  readonly name: string;
  /** Bitrate of the video (or main) rendition playing now, bits per second. */
  currentBitrate(): number | null;
  /** Player bandwidth estimate, bits per second. */
  bandwidthEstimate(): number | null;
  /** Lock the video (or main) rendition; -1 returns to automatic selection. */
  setLevel(index: number): void;
  /** Live streams: seconds behind the live edge, and the player's target; null for VOD or unknown. */
  liveLatency(): number | null;
  /** What liveLatency and targetLatency are measured from. */
  readonly latencyBasis: LatencyBasis;
  /** Wall-clock latency from the stream's own dates (HLS PROGRAM-DATE-TIME), when it has them. */
  clockLatency(): number | null;
  /** Live HLS with EXT-X-START: seconds behind live that the playlist's own start position puts a player; null when it sets none. */
  streamStartBehind(): number | null;
  targetLatency(): number | null;
  /** True for live streams, false for VOD, null while unknown. */
  isLive(): boolean | null;
  tracks(): EngineTracks;
  /** Plays another audio track, or shows another subtitle track; -1 turns subtitles off. */
  setTrack(kind: TrackKind, id: number): void;
  destroy(): void;
}

export type EngineFactory = (ctx: EngineContext) => Engine;

export async function createEngine(protocol: StreamProtocol, ctx: EngineContext): Promise<Engine> {
  if (protocol === 'hls') {
    const { createHlsEngine } = await import('./hls-engine');
    return createHlsEngine(ctx);
  }
  const { createDashEngine } = await import('./dash-engine');
  return createDashEngine(ctx);
}
