import type { WaterfallStep, WaterfallStepId } from '@segvue/core';
import { formatMs } from '../lib/format';
import { t, type MessageKey } from '../lib/i18n';

const NAME: Record<WaterfallStepId, MessageKey> = {
  manifest: 'wfManifest',
  playlist: 'wfPlaylist',
  audioPlaylist: 'wfAudioPlaylist',
  key: 'wfKey',
  license: 'wfLicense',
  init: 'wfInit',
  firstVideo: 'wfFirstVideo',
  firstAudio: 'wfFirstAudio',
  playRequest: 'wfPlayRequest',
  firstFrame: 'wfFirstFrame',
};

/** Points in time, not spans: drawn as a mark. */
const POINT: ReadonlySet<WaterfallStepId> = new Set(['playRequest', 'firstFrame']);

/** The steps from the session start to the first frame, as bars in the order they started. */
export function Waterfall({ steps, id }: { steps: WaterfallStep[]; id: string }) {
  const firstFrame = steps.find((s) => s.id === 'firstFrame')?.end ?? null;
  const ends = steps.map((s) => s.end ?? 0);
  const total = Math.max(1, firstFrame ?? 0, ...ends);
  const ordered = [...steps].sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity));
  const ticks = [0, 1 / 3, 2 / 3, 1].map((f) => formatMs(total * f));
  return (
    <div class="waterfall" id={id}>
      <div class="wf-head">
        <strong>{t('wfTitle')}</strong>
        {firstFrame !== null && <span>{t('wfTotal', formatMs(firstFrame))}</span>}
      </div>
      <div class="wf-scroll">
        <div class="wf-table">
          <div class="wf-row wf-axis">
            <span />
            <div class="wf-ticks">
              {ticks.map((x, i) => (
                <span key={i}>{x}</span>
              ))}
            </div>
            <span />
          </div>
          {ordered.map((s) => {
            const measured = s.start !== null && s.end !== null;
            const point = POINT.has(s.id);
            const left = measured ? ((s.start as number) / total) * 100 : 0;
            const width = measured ? Math.max(0.6, (((s.end as number) - (s.start as number)) / total) * 100) : 0;
            return (
              <div class="wf-row" key={s.id}>
                <span class="wf-name">{t(NAME[s.id])}</span>
                <div class="wf-track">
                  {measured ? (
                    <div class={`wf-bar wf-${s.id}${point ? ' wf-point' : ''}`} style={{ left: `${left}%`, width: point ? undefined : `${width}%` }} />
                  ) : (
                    <div class="wf-bar wf-missing" />
                  )}
                </div>
                <span class={`wf-value${measured ? '' : ' muted'}`}>
                  {s.none ? t('wfNone') : !measured ? t('wfUnmeasured') : point ? formatMs(s.end) : formatMs((s.end as number) - (s.start as number))}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <p class="hint">{t('wfNote')}</p>
    </div>
  );
}
