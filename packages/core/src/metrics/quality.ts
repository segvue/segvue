import { RollingValues } from '../stats';
import type { MediaKind, RawEvent, Rendition, RenditionTime, Summary } from '../types';
import type { MetricContext } from './context';

const isVideo = (kind: MediaKind) => kind === 'main' || kind === 'video';

type QualityFigures = Pick<
  Summary,
  'switchCount' | 'downswitchCount' | 'manualSwitchCount' | 'avgPlayedBitrate' | 'renditionTime' | 'bitrateRatio' | 'peakBitrateRatio'
>;

/** The ladder, the rendition playing, switches, time per rendition and actual vs declared bitrate. */
export class QualityCollector {
  ladder: Rendition[] = [];
  currentLevel: Partial<Record<MediaKind, number>> = {};
  private switchCount = 0;
  private downswitchCount = 0;
  private manualSwitchCount = 0;
  private renditionMs = new Map<string, RenditionTime>();
  private playedMs = 0;
  private playedBits = 0;
  private bitrateRatios: RollingValues;
  private peakBitrateRatio: number | null = null;

  constructor(private readonly ctx: MetricContext) {
    this.bitrateRatios = new RollingValues(ctx.opts.maxStats);
  }

  setLadder(renditions: readonly Rendition[]): void {
    this.ladder = [...renditions].sort((a, b) => (a.kind === b.kind ? b.bitrate - a.bitrate : a.kind.localeCompare(b.kind)));
    this.ctx.changed('ladder');
  }

  switchTo(e: Extract<RawEvent, { type: 'levelSwitch' }>): void {
    const from = this.currentLevel[e.kind] ?? null;
    if (from === e.to) return;
    this.currentLevel[e.kind] = e.to;
    this.ctx.changed('ladder');
    const bitrate = this.find(e.kind, e.to)?.bitrate ?? null;
    const before = from === null ? null : (this.find(e.kind, from)?.bitrate ?? null);
    const direction = before === null || bitrate === null || before === bitrate ? null : bitrate < before ? 'down' : 'up';
    const manual = e.manual === true;
    // The first selection is not a switch.
    if (from !== null) {
      if (manual) this.manualSwitchCount += 1;
      else {
        this.switchCount += 1;
        if (direction === 'down') this.downswitchCount += 1;
      }
    }
    this.ctx.log({ kind: 'switch', t: e.t, mediaKind: e.kind, from, to: e.to, bitrate, manual, direction });
  }

  /** Adds `dt` of playback at the video rendition playing now, at `bitrate`. */
  played(dt: number, bitrate: number | null): void {
    const level = this.currentLevel.video ?? this.currentLevel.main;
    if (level !== undefined) {
      const kind: MediaKind = this.currentLevel.video !== undefined ? 'video' : 'main';
      const key = `${kind}:${level}`;
      const entry = this.renditionMs.get(key) ?? { kind, index: level, ms: 0 };
      entry.ms += dt;
      this.renditionMs.set(key, entry);
    }
    if (bitrate !== null) {
      this.playedMs += dt;
      this.playedBits += (bitrate * dt) / 1000;
    }
  }

  /** Actual segment bitrate against the declared one, for video renditions the ladder describes. */
  segmentBitrate(kind: MediaKind, level: number | null, bitrateBps: number): void {
    if (level === null || !isVideo(kind)) return;
    const rendition = this.find(kind, level);
    if (!rendition || rendition.bitrate <= 0) return;
    this.bitrateRatios.push(bitrateBps / (rendition.averageBitrate ?? rendition.bitrate));
    const peak = bitrateBps / rendition.bitrate;
    this.peakBitrateRatio = this.peakBitrateRatio === null ? peak : Math.max(this.peakBitrateRatio, peak);
  }

  find(kind: MediaKind, index: number): Rendition | undefined {
    return (
      this.ladder.find((r) => r.kind === kind && r.index === index) ??
      this.ladder.find((r) => r.index === index && (r.kind === 'main' || kind === 'main'))
    );
  }

  figures(): QualityFigures {
    return {
      switchCount: this.switchCount,
      downswitchCount: this.downswitchCount,
      manualSwitchCount: this.manualSwitchCount,
      avgPlayedBitrate: this.playedMs > 0 ? (this.playedBits * 1000) / this.playedMs : null,
      renditionTime: [...this.renditionMs.values()].map((r) => ({ ...r })).sort((a, b) => b.ms - a.ms),
      bitrateRatio: this.bitrateRatios.percentile(50),
      peakBitrateRatio: this.peakBitrateRatio,
    };
  }
}
