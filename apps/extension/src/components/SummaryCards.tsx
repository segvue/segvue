import type { ReadonlySignal } from '@preact/signals';
import type { Summary } from '@segvue/core';
import { assessPlayback, resolveGoal, WATCH } from '@segvue/core';
import { memo } from '../lib/memo';
import { goalSetting } from '../lib/settings';
import { playerGroups } from '../lib/stat-items';
import { GuidePanel } from './GuidePanel';
import { StatGroups } from './Metric';

/** Player page summary with the reading guide above it. */
export const SummaryCards = memo(function SummaryCards({ summary }: { summary: ReadonlySignal<Summary | null> }) {
  const s = summary.value;
  const choice = goalSetting.value.value;
  if (!s) return null;
  const autoPick = resolveGoal('auto', s.live);
  const goal = resolveGoal(choice, s.live);
  const assessment = assessPlayback(s, goal);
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
      />
      <StatGroups groups={playerGroups(s, goal)} levels={assessment.levels} />
    </>
  );
});
