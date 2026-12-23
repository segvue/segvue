import type { ReadonlySignal } from '@preact/signals';
import { memo } from '../lib/memo';
import type { MediaKind, Rendition, Summary } from '@segvue/core';
import { formatBitrate, formatFps, formatPercent, DASH } from '../lib/format';
import { kindLabel, t } from '../lib/i18n';

interface Props {
  ladder: ReadonlySignal<Rendition[]>;
  currentLevel: ReadonlySignal<Partial<Record<MediaKind, number>>>;
  locked: ReadonlySignal<number>;
  /** For the time each rendition played. */
  summary: ReadonlySignal<Summary | null>;
  onLock(index: number): void;
}

/** Kinds whose rendition can be locked from the UI. */
const LOCKABLE: MediaKind[] = ['main', 'video'];

function playedShare(times: { index: number; ms: number }[], index: number, total: number): string {
  const ms = times.find((p) => p.index === index)?.ms ?? 0;
  return ms > 0 ? formatPercent(ms / total) : DASH;
}

/** Redraws when the ladder, the playing rendition, the lock or the played times change. Pass a stable `onLock`. */
export const Ladder = memo(function Ladder(props: Props) {
  const { onLock } = props;
  const ladder = props.ladder.value;
  const currentLevel = props.currentLevel.value;
  const locked = props.locked.value;
  const played = props.summary.value?.renditionTime ?? [];
  if (ladder.length === 0) return <p class="muted">{DASH}</p>;
  const kinds = [...new Set(ladder.map((r) => r.kind))];
  return (
    <div class="ladder">
      <p class="hint">{t('ladderLockHint')}</p>
      {kinds.map((kind) => {
        const rows = ladder.filter((r) => r.kind === kind);
        const lockable = LOCKABLE.includes(kind);
        // Many HLS streams leave out FRAME-RATE; hide the column instead of a row of dashes.
        const hasFps = rows.some((r) => r.frameRate);
        const times = played.filter((p) => p.kind === kind);
        const playedTotal = times.reduce((sum, p) => sum + p.ms, 0);
        const hasPlayed = playedTotal > 0;
        const cols = 4 + (hasFps ? 1 : 0) + (hasPlayed ? 1 : 0);
        return (
          <table key={kind}>
            <caption>{kindLabel(kind)}</caption>
            <thead>
              <tr>
                <th>{t('ladderResolution')}</th>
                <th class="num">{t('ladderBitrate')}</th>
                {hasFps && <th class="num">{t('ladderFrameRate')}</th>}
                {hasPlayed && <th class="num">{t('ladderPlayedTime')}</th>}
                <th>{t('ladderCodecs')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lockable && (
                <tr
                  class={locked < 0 ? 'row locked' : 'row'}
                  tabIndex={0}
                  onClick={() => onLock(-1)}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onLock(-1))}
                >
                  <td colSpan={cols} class="res">{t('ladderAuto')}</td>
                </tr>
              )}
              {rows.map((r) => {
                const playing = currentLevel[kind] === r.index;
                const cls = [lockable ? 'row' : '', locked === r.index && lockable ? 'locked' : '', playing ? 'playing' : '']
                  .filter(Boolean)
                  .join(' ');
                return (
                  <tr
                    key={r.index}
                    class={cls}
                    tabIndex={lockable ? 0 : undefined}
                    onClick={lockable ? () => onLock(r.index) : undefined}
                    onKeyDown={lockable ? (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onLock(r.index)) : undefined}
                  >
                    <td class="res">{r.width && r.height ? `${r.width}×${r.height}` : DASH}</td>
                    <td class="num" title={r.averageBitrate ? t('ladderAverageTip') : undefined}>
                      {formatBitrate(r.bitrate)}
                      {r.averageBitrate ? <span class="ladder-avg">{t('ladderAverage', formatBitrate(r.averageBitrate))}</span> : null}
                    </td>
                    {hasFps && <td class="num">{formatFps(r.frameRate)}</td>}
                    {hasPlayed && <td class="num">{playedShare(times, r.index, playedTotal)}</td>}
                    <td class="codecs">{r.codecs ?? DASH}</td>
                    <td class="action">{playing ? <span class="badge">{t('ladderPlaying')}</span> : null}</td>
                  </tr>
                );
              })}
            </tbody>
            {!hasFps && kind !== 'audio' && (
              <tfoot>
                <tr>
                  <td colSpan={cols} class="hint">
                    {t('ladderNoFrameRate')}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        );
      })}
    </div>
  );
});
