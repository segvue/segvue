import type { ReadonlySignal } from '@preact/signals';
import type { CmcdProblem, NetworkSummary } from '@segvue/core';
import { assessNetwork, resolveGoal, WATCH, WATCH_DEVTOOLS } from '@segvue/core';
import { memo } from '../lib/memo';
import { goalSetting } from '../lib/settings';
import { networkGroups } from '../lib/stat-items';
import { t, type MessageKey } from '../lib/i18n';
import { GuidePanel } from './GuidePanel';
import { StatGroups } from './Metric';

const CMCD_PROBLEM: Record<CmcdProblem['code'], MessageKey> = {
  malformed: 'cmcdProblemMalformed',
  unknownKey: 'cmcdProblemUnknownKey',
  badValue: 'cmcdProblemBadValue',
  badToken: 'cmcdProblemBadToken',
  tooLong: 'cmcdProblemTooLong',
  wrongHeader: 'cmcdProblemWrongHeader',
  duplicate: 'cmcdProblemDuplicate',
};

function cmcdProblemText(p: CmcdProblem): string {
  return t(CMCD_PROBLEM[p.code], [p.key, p.detail ?? '']);
}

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
      {s.cmcd && s.cmcd.problems.length > 0 && (
        <div class="cmcd-problems">
          <h3>{t('cmcdProblems')}</h3>
          <ul>
            {s.cmcd.problems.map((p) => (
              <li key={`${p.code}:${p.key}`}>{cmcdProblemText(p)}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
});
