import type { ReadonlySignal } from '@preact/signals';
import type { NetworkSummary } from '@segvue/core';
import { assessNetwork, resolvePerspective, WATCH, WATCH_DEVTOOLS } from '../lib/guide';
import { memo } from '../lib/memo';
import { perspectiveSetting } from '../lib/settings';
import { networkGroups } from '../lib/stat-items';
import { GuidePanel } from './GuidePanel';
import { StatGroups } from './Metric';

/**
 * DevTools panel summary with the reading guide. The panel sees only
 * requests, so auto means general; a picked perspective sets the limits.
 */
export const NetworkStats = memo(function NetworkStats({ summary }: { summary: ReadonlySignal<NetworkSummary | null> }) {
  const s = summary.value;
  const choice = perspectiveSetting.value.value;
  if (!s) return null;
  const perspective = resolvePerspective(choice, null);
  const assessment = assessNetwork(s, perspective);
  const watch = perspective === 'general' ? WATCH_DEVTOOLS : WATCH[perspective];
  return (
    <>
      <GuidePanel
        choice={choice}
        perspective={perspective}
        autoPick="general"
        onChoose={(next) => void perspectiveSetting.save(next)}
        assessment={assessment}
        watch={watch}
        ready={s.segmentCount > 0}
      />
      <StatGroups groups={networkGroups(s)} levels={assessment.levels} />
    </>
  );
});
