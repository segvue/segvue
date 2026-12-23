import type { ReadonlySignal } from '@preact/signals';
import type { Summary } from '@segvue/core';
import { assessPlayback, resolvePerspective, WATCH } from '../lib/guide';
import { memo } from '../lib/memo';
import { perspectiveSetting } from '../lib/settings';
import { playerGroups } from '../lib/stat-items';
import { GuidePanel } from './GuidePanel';
import { StatGroups } from './Metric';

/** Player page summary with the reading guide above it. */
export const SummaryCards = memo(function SummaryCards({ summary }: { summary: ReadonlySignal<Summary | null> }) {
  const s = summary.value;
  const choice = perspectiveSetting.value.value;
  if (!s) return null;
  const autoPick = resolvePerspective('auto', s.live);
  const perspective = resolvePerspective(choice, s.live);
  const assessment = assessPlayback(s, perspective);
  return (
    <>
      <GuidePanel
        choice={choice}
        perspective={perspective}
        autoPick={autoPick}
        onChoose={(next) => void perspectiveSetting.save(next)}
        assessment={assessment}
        watch={WATCH[perspective]}
        ready={s.startupState !== 'waiting' || s.segmentCount > 0}
      />
      <StatGroups groups={playerGroups(s, perspective)} levels={assessment.levels} />
    </>
  );
});
