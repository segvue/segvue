import type { ReadonlySignal, Signal } from '@preact/signals';
import type { Inspection, ManifestRow, NetworkSummary, RequestRow } from '@segvue/core';
import { networkReading, readNetwork, requestFailed, requestSlow, shareReport } from '@segvue/core';
import { formatBitrate, formatDuration, formatInt, formatPercent, formatTimes } from '../lib/format';
import { t } from '../lib/i18n';
import { memo } from '../lib/memo';
import { goalSetting } from '../lib/settings';
import { reportText, VerdictBanner, ViewerKpis } from './Verdict';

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

/**
 * Where a finding's button leads: the request list with its filter, the
 * manifest table when the only failed rows kept are manifests, or nowhere
 * when no row kept shows the evidence (the button would open an empty list).
 */
export function findingTarget(id: string | undefined, requests: readonly RequestRow[], manifests: readonly ManifestRow[]): { filter: Exclude<RequestFilter, 'all'> } | 'manifests' | null {
  const filter = id ? FINDING_FILTER[id] : undefined;
  if (!filter || filter === 'all') return null;
  if (requests.some(FILTERS[filter])) return { filter };
  if (filter === 'failed' && manifests.some(requestFailed)) return 'manifests';
  return null;
}

/** Headroom past 100× says only "plenty"; the exact figure is noise. */
const headroomText = (h: number | null) => (h !== null && h > 100 ? '100×+' : formatTimes(h));

interface Props {
  summary: ReadonlySignal<NetworkSummary | null>;
  requests: ReadonlySignal<RequestRow[]>;
  manifests: ReadonlySignal<ManifestRow[]>;
  filter: Signal<RequestFilter>;
  /** The manifest check last made in the panel, for the report. */
  inspection: ReadonlySignal<Inspection | null>;
  onFigures: () => void;
  onRequests: () => void;
  onManifests: () => void;
}

/**
 * The panel's verdict over the tab's requests, with four delivery figures
 * under it: the first byte's tail, edge cache hits, headroom and throughput.
 */
export const NetworkVerdict = memo(function NetworkVerdict({ summary, requests, manifests, filter, inspection, onFigures, onRequests, onManifests }: Props) {
  const s = summary.value;
  if (!s) return null;
  const { goal, evaluation } = readNetwork(s, requests.value, goalSetting.value.value);
  const { assessment, verdict } = evaluation;
  const { levels } = assessment;
  const d = s.delivery;
  const target = findingTarget(verdict.findings[0]?.id, requests.value, manifests.value);
  const copy = () => {
    const rows = requests.value;
    const report = shareReport({
      source: 'devtools',
      engine: 'devtools',
      address: manifests.value[0]?.url ?? null,
      startedAt: null,
      // Request times count from the first request seen.
      spanMs: rows.length ? Math.max(...rows.map((r) => r.t + r.queuedMs + r.downloadMs)) : null,
      readings: [networkReading(s, goal, verdict)],
      inspection: inspection.value,
    });
    return reportText(
      report,
      `${t('vCopyFigures')}: ${t('kTtfbP95')} ${formatDuration(s.p95TtfbMs)}, ${t('kHitRatio')} ${formatPercent(d?.hitRatio)}, ${t('kHeadroom')} ${headroomText(s.p10Headroom)}, ${t('kThroughput')} ${formatBitrate(s.avgThroughputBps)}`,
    );
  };
  return (
    <div class="verdict-row">
      <VerdictBanner
        verdict={verdict}
        copyText={copy}
        basis={t('vBasisNetwork')}
        onFigures={onFigures}
        actions={
          target === 'manifests' ? (
            <button type="button" class="small" onClick={onManifests}>
              {t('vShowFailedManifests')}
            </button>
          ) : target ? (
            <button
              type="button"
              class="small"
              onClick={() => {
                filter.value = target.filter;
                onRequests();
              }}
            >
              {t(FILTER_BUTTON[target.filter])}
            </button>
          ) : (
            // The finding has a list to show, but none of its rows is still kept: say so, not an empty list.
            verdict.findings[0] && FINDING_FILTER[verdict.findings[0].id] && <span class="hint">{t('vEvidenceNotKept')}</span>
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
