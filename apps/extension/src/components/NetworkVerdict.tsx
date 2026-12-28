import type { ReadonlySignal, Signal } from '@preact/signals';
import type { NetworkSummary, RequestRow } from '@segvue/core';
import { assessNetwork, networkVerdictOf, requestFailed, requestSlow, resolveGoal } from '@segvue/core';
import { formatBitrate, formatDuration, formatInt, formatPercent, formatTimes } from '../lib/format';
import { t } from '../lib/i18n';
import { memo } from '../lib/memo';
import { fullUrlsSetting, goalSetting } from '../lib/settings';
import { findingsText, VerdictBanner, ViewerKpis } from './Verdict';

export type RequestFilter = 'all' | 'failed' | 'slow' | 'miss';

export const FILTERS: Record<RequestFilter, (r: RequestRow) => boolean> = {
  all: () => true,
  failed: requestFailed,
  slow: requestSlow,
  miss: (r) => r.cache === 'miss',
};

/** The filter a finding's evidence points to, offered as a button on the verdict. */
const FINDING_FILTER: Record<string, RequestFilter> = {
  missesSlow: 'miss',
  hitRatioLow: 'miss',
  failedRequests: 'failed',
  firstByteSlow: 'slow',
  segmentsSlow: 'slow',
};
const FILTER_BUTTON = { miss: 'vShowMisses', failed: 'vShowFailed', slow: 'vShowSlow' } as const;

/** Headroom past 100× says only "plenty"; the exact figure is noise. */
const headroomText = (h: number | null) => (h !== null && h > 100 ? '100×+' : formatTimes(h));

interface Props {
  summary: ReadonlySignal<NetworkSummary | null>;
  requests: ReadonlySignal<RequestRow[]>;
  filter: Signal<RequestFilter>;
  onFigures: () => void;
  onRequests: () => void;
}

/**
 * The panel's verdict over the tab's requests, with four delivery figures
 * under it: the first byte's tail, edge cache hits, headroom and throughput.
 */
export const NetworkVerdict = memo(function NetworkVerdict({ summary, requests, filter, onFigures, onRequests }: Props) {
  const s = summary.value;
  if (!s) return null;
  const assessment = assessNetwork(s, resolveGoal(goalSetting.value.value, null));
  const verdict = networkVerdictOf(s, assessment, requests.value);
  const { levels } = assessment;
  const d = s.delivery;
  const target = verdict.findings[0] ? FINDING_FILTER[verdict.findings[0].id] : undefined;
  const copy = () =>
    [
      `${t('vCopyTitle')} · DevTools · ${new Date().toISOString()}`,
      `${t('dtRequests')}: ${formatInt(s.requestCount)}`,
      '',
      ...findingsText(verdict, fullUrlsSetting.value.value),
      `${t('vCopyFigures')}: ${t('kTtfbP95')} ${formatDuration(s.p95TtfbMs)}, ${t('kHitRatio')} ${formatPercent(d?.hitRatio)}, ${t('kHeadroom')} ${headroomText(s.p10Headroom)}, ${t('kThroughput')} ${formatBitrate(s.avgThroughputBps)}`,
    ].join('\n');
  return (
    <div class="verdict-row">
      <VerdictBanner
        verdict={verdict}
        copyText={copy}
        basis={t('vBasisNetwork')}
        onFigures={onFigures}
        actions={
          target && (
            <button
              type="button"
              class="small"
              onClick={() => {
                filter.value = target;
                onRequests();
              }}
            >
              {t(FILTER_BUTTON[target as Exclude<RequestFilter, 'all'>])}
            </button>
          )
        }
      />
      <ViewerKpis
        items={[
          { id: 'ttfb', label: t('kTtfbP95'), value: formatDuration(s.p95TtfbMs), level: levels.ttfbP95 },
          ...(d?.hitRatio != null
            ? [{ id: 'hit', label: t('kHitRatio'), value: formatPercent(d.hitRatio), sub: t('kHitSub', [formatInt(d.hit + d.stale), formatInt(d.miss)]), level: levels.cacheHit }]
            : []),
          { id: 'headroom', label: t('kHeadroom'), value: headroomText(s.p10Headroom), level: levels.headroom },
          { id: 'throughput', label: t('kThroughput'), value: formatBitrate(s.avgThroughputBps) },
        ]}
      />
    </div>
  );
});

/** Chips over the request list: all, failed, slow, cache misses, each with its count. */
export function FilterChips({ requests, filter }: { requests: ReadonlySignal<RequestRow[]>; filter: Signal<RequestFilter> }) {
  const rows = requests.value;
  const label = { all: 'fAll', failed: 'fFailed', slow: 'fSlow', miss: 'fMiss' } as const;
  return (
    <div class="filter-chips" role="group" aria-label={t('fLabel')}>
      {(Object.keys(FILTERS) as RequestFilter[]).map((f) => {
        const count = f === 'all' ? rows.length : rows.filter(FILTERS[f]).length;
        if (f !== 'all' && count === 0 && filter.value !== f) return null;
        return (
          <button key={f} type="button" class={`chip${filter.value === f ? ' on' : ''}`} aria-pressed={filter.value === f} onClick={() => (filter.value = f)}>
            {t(label[f], formatInt(count))}
          </button>
        );
      })}
    </div>
  );
}
