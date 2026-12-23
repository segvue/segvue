import type { ReadonlySignal } from '@preact/signals';
import type { NetworkSummary } from '@segvue/core';
import { assessNetwork, resolveGoal, WATCH, WATCH_DEVTOOLS } from '@segvue/core';
import { memo } from '../lib/memo';
import { goalSetting } from '../lib/settings';
import { networkGroups } from '../lib/stat-items';
import { t } from '../lib/i18n';
import { GuidePanel } from './GuidePanel';
import { StatGroups } from './Metric';

/**
 * DevTools panel summary with the reading guide. The panel sees only
 * requests, so auto means general; a picked goal sets the limits.
 */
export const NetworkStats = memo(function NetworkStats({ summary }: { summary: ReadonlySignal<NetworkSummary | null> }) {
  const s = summary.value;
  const choice = goalSetting.value.value;
  if (!s) return null;
  const goal = resolveGoal(choice, null);
  const assessment = assessNetwork(s, goal);
  const watch = goal === 'general' ? WATCH_DEVTOOLS : WATCH[goal];
  return (
    <>
      <GuidePanel
        choice={choice}
        goal={goal}
        autoPick="general"
        onChoose={(next) => void goalSetting.save(next)}
        assessment={assessment}
        watch={watch}
        ready={s.segmentCount > 0}
        basis={t('guideBasisNetwork')}
      />
      <StatGroups groups={networkGroups(s)} levels={assessment.levels} />
    </>
  );
});
