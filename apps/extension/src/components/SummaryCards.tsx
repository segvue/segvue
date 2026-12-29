import type { ReadonlySignal } from '@preact/signals';
import type { Summary } from '@segvue/core';
import { evaluatePlayback, groupNotes, resolveGoal, WATCH } from '@segvue/core';
import { memo } from '../lib/memo';
import { goalSetting } from '../lib/settings';
import { playerGroups } from '../lib/stat-items';
import { t } from '../lib/i18n';
import { GuidePanel } from './GuidePanel';
import { lineText } from './Verdict';
import { StatSummary } from './Metric';

/**
 * Player page figures under the verdict: the figure-by-figure judgment with
 * its goal picker, then every figure, folded so the verdict stays first.
 */
export const SummaryCards = memo(function SummaryCards({
  summary,
  engine,
}: {
  summary: ReadonlySignal<Summary | null>;
  /** The player library and version that produced these figures. */
  engine: ReadonlySignal<string>;
}) {
  const s = summary.value;
  const choice = goalSetting.value.value;
  if (!s) return null;
  const autoPick = resolveGoal('auto', s.live);
  const goal = resolveGoal(choice, s.live);
  const evaluation = evaluatePlayback(s, goal);
  const { assessment } = evaluation;
  const groups = groupNotes(evaluation).map((g) => ({ headline: g.finding ? lineText(g.finding.headline) : null, level: g.finding?.level ?? null, notes: g.notes }));
  const figures = playerGroups(s, goal);
  const count = figures.reduce((n, g) => n + g.items.length, 0);
  return (
    <>
      <GuidePanel
        choice={choice}
        goal={goal}
        autoPick={autoPick}
        onChoose={(next) => void goalSetting.save(next)}
        assessment={assessment}
        watch={WATCH[goal]}
        ready={s.startupState !== 'waiting' || s.segmentCount > 0}
        basis={t('guideBasisPlayer', engine.value || 'SegVue')}
        groups={groups}
      />
      <details class="all-figures">
        <summary>{t('vAllFigures', String(count))}</summary>
        <StatSummary groups={figures} levels={assessment.levels} hero={[]} />
      </details>
    </>
  );
});
