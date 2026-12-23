import { memo } from 'preact/compat';
import type { Summary } from '@segvue/core';
import { formatDuration, formatInt } from '../lib/format';
import { t } from '../lib/i18n';
import { stat } from '../lib/stat-items';
import { countTone, StatGroups } from './Metric';

/** Player page summary. */
export const SummaryCards = memo(function SummaryCards({ summary: s }: { summary: Summary; /** Re-render on language change. */ lang: string }) {
  return (
    <StatGroups
      groups={[
        { title: t('statGroupTiming'), icon: 'clock', items: [stat.startup(s.startupMs), stat.ttfb(s.medianTtfbMs), stat.p95(s.p95DownloadMs)] },
        { title: t('statGroupThroughput'), icon: 'gauge', items: [stat.throughput(s.avgThroughputBps), stat.headroom(s.minHeadroom)] },
        {
          title: t('statGroupStability'),
          icon: 'shield',
          items: [
            stat.count(t('summaryStalls'), s.stallCount, t('tipStalls')),
            { label: t('summaryStallTime'), value: formatDuration(s.totalStallMs), tone: countTone(s.totalStallMs), tip: t('tipStallTime') },
            {
              label: t('summaryErrors'),
              value: `${formatInt(s.errorCount)}${s.fatalErrorCount ? ` (${formatInt(s.fatalErrorCount)})` : ''}`,
              tone: countTone(s.errorCount),
              tip: t('tipErrors'),
            },
            { label: t('summarySwitches'), value: formatInt(s.switchCount), tip: t('tipSwitches') },
          ],
        },
        { title: t('statGroupData'), icon: 'database', items: [stat.segments(s.segmentCount), stat.data(s.totalBytes)] },
      ]}
    />
  );
}, sameSummary);

function sameSummary(a: { summary: Summary; lang: string }, b: { summary: Summary; lang: string }): boolean {
  if (a.lang !== b.lang) return false;
  const x = a.summary;
  const y = b.summary;
  return (Object.keys(x) as Array<keyof Summary>).every((k) => x[k] === y[k]);
}
