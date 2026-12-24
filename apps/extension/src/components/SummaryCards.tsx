import type { ReadonlySignal } from '@preact/signals';
import type { Summary, WaterfallStep } from '@segvue/core';
import { useState } from 'preact/hooks';
import { assessPlayback, resolveGoal, WATCH } from '@segvue/core';
import { memo } from '../lib/memo';
import { goalSetting } from '../lib/settings';
import { PLAYER_HERO, playerGroups } from '../lib/stat-items';
import { t } from '../lib/i18n';
import { GuidePanel } from './GuidePanel';
import { Waterfall } from './Waterfall';
import { pickHero, StatSummary } from './Metric';

/** Player page summary with the reading guide above it. */
export const SummaryCards = memo(function SummaryCards({
  summary,
  engine,
  waterfall,
}: {
  summary: ReadonlySignal<Summary | null>;
  /** Steps to the first frame, opened from the start-up figure. */
  waterfall?: ReadonlySignal<WaterfallStep[]>;
  /** The player library and version that produced these figures. */
  engine: ReadonlySignal<string>;
}) {
  const s = summary.value;
  const choice = goalSetting.value.value;
  const [open, setOpen] = useState(false);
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
        basis={t('guideBasisPlayer', engine.value || 'SegVue')}
      />
      {(() => {
        const steps = waterfall?.value ?? [];
        const groups = playerGroups(s, goal).map((g) => ({
          ...g,
          items: g.items.map((i) =>
            i.stat === 'startup' && steps.length > 0
              ? { ...i, action: { label: open ? t('wfHide') : t('wfShow'), expanded: open, controls: 'startup-steps', onToggle: () => setOpen(!open) } }
              : i,
          ),
        }));
        return (
          <StatSummary
            groups={groups}
            levels={assessment.levels}
            hero={pickHero(groups, assessment.levels, PLAYER_HERO[goal])}
            after={open && steps.length > 0 ? <Waterfall steps={steps} id="startup-steps" /> : undefined}
          />
        );
      })()}
    </>
  );
});
