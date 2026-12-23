import { memo } from 'preact/compat';
import type { NetworkSummary } from '@segvue/core';
import { formatInt } from '../lib/format';
import { t } from '../lib/i18n';
import { stat } from '../lib/stat-items';
import { StatGroups } from './Metric';

/** DevTools panel summary. */
export const NetworkStats = memo(function NetworkStats({ summary: s }: { summary: NetworkSummary; /** Re-render on language change. */ lang: string }) {
  return (
    <StatGroups
      groups={[
        { title: t('statGroupTiming'), icon: 'clock', items: [stat.ttfb(s.medianTtfbMs), stat.p95(s.p95DownloadMs)] },
        { title: t('statGroupThroughput'), icon: 'gauge', items: [stat.throughput(s.avgThroughputBps), stat.headroom(s.minHeadroom)] },
        {
          title: t('statGroupStability'),
          icon: 'shield',
          items: [stat.count(t('dtFailed'), s.failedCount, t('tipFailed')), stat.count(t('dtSlow'), s.slowCount, t('tipSlow'))],
        },
        {
          title: t('statGroupData'),
          icon: 'database',
          items: [
            { label: t('dtRequestsTotal'), value: formatInt(s.requestCount), tip: t('tipRequests') },
            stat.segments(s.segmentCount),
            stat.data(s.totalBytes),
          ],
        },
      ]}
    />
  );
}, (a, b) => a.lang === b.lang && (Object.keys(a.summary) as Array<keyof NetworkSummary>).every((k) => a.summary[k] === b.summary[k]));
