import type { ReadonlySignal } from '@preact/signals';
import type { CmcdProblem, NetworkSummary, RequestRow, StatKey } from '@segvue/core';
import { assessNetwork, evaluateNetwork, groupNotes, resolveNetworkGoal, WATCH, WATCH_DEVTOOLS } from '@segvue/core';
import { memo } from '../lib/memo';
import { goalSetting } from '../lib/settings';
import { deliveryGroups, networkGroups } from '../lib/stat-items';
import { t, type MessageKey } from '../lib/i18n';
import { GuidePanel, NoteList } from './GuidePanel';
import { lineText } from './Verdict';
import { StatSummary } from './Metric';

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
 * requests, so auto means general, or live once a live manifest was read; a
 * picked goal sets the limits.
 */
export const NetworkStats = memo(function NetworkStats({ summary, requests }: { summary: ReadonlySignal<NetworkSummary | null>; requests: ReadonlySignal<RequestRow[]> }) {
  const s = summary.value;
  const choice = goalSetting.value.value;
  if (!s) return null;
  const goal = resolveNetworkGoal(choice, s.streamLive);
  const evaluation = evaluateNetwork(s, goal, requests.value);
  const { assessment } = evaluation;
  const groups = groupNotes(evaluation).map((g) => ({ headline: g.finding ? lineText(g.finding.headline) : null, level: g.finding?.level ?? null, notes: g.notes }));
  const watch = goal === 'general' ? WATCH_DEVTOOLS : WATCH[goal];
  return (
    <>
      <GuidePanel
        choice={choice}
        goal={goal}
        autoPick={resolveNetworkGoal('auto', s.streamLive)}
        onChoose={(next) => void goalSetting.save(next)}
        assessment={assessment}
        watch={watch}
        ready={s.segmentCount > 0}
        basis={t('guideBasisNetwork')}
        groups={groups}
      />
      {(() => {
        const groups = networkGroups(s);
        return (
          <details class="all-figures">
            <summary>{t('vAllFigures', String(groups.reduce((n, g) => n + g.items.length, 0)))}</summary>
            <StatSummary groups={groups} levels={assessment.levels} hero={[]} />
          </details>
        );
      })()}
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

/** Figures that only the network log has; the rest SegVue's player page already shows. */
const DELIVERY_KEYS = new Set<StatKey>(['cacheHit', 'missTtfb', 'playlistCache', 'connections', 'http']);

/**
 * On SegVue's own player tab: only how the stream was delivered (CDN, cache,
 * connection phases), since the page shows the download figures and diagnosis.
 */
export const DeliveryStats = memo(function DeliveryStats({ summary }: { summary: ReadonlySignal<NetworkSummary | null> }) {
  const s = summary.value;
  const choice = goalSetting.value.value;
  if (!s?.delivery) return null;
  const assessment = assessNetwork(s, resolveNetworkGoal(choice, s.streamLive));
  const notes = assessment.notes.filter((n) => DELIVERY_KEYS.has(n.key));
  return (
    <>
      <div class="panel-head">
        <h2>{t('dtDeliveryTitle')}</h2>
        <span class="hint">{t('dtDeliveryHint')}</span>
      </div>
      {notes.length > 0 && <NoteList notes={notes} />}
      {(() => {
        const groups = deliveryGroups(s.delivery);
        return (
          <details class="all-figures">
            <summary>{t('vAllFigures', String(groups.reduce((n, g) => n + g.items.length, 0)))}</summary>
            <StatSummary groups={groups} levels={assessment.levels} hero={[]} />
          </details>
        );
      })()}
    </>
  );
});
