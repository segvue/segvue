import type { ReadonlySignal } from '@preact/signals';
import { memo } from 'preact/compat';
import type { Summary } from '@segvue/core';
import { formatDuration, formatInt } from '../lib/format';
import { t } from '../lib/i18n';
import { stat } from '../lib/stat-items';
import { countTone, StatGroups } from './Metric';

/** Player page summary. */
export const SummaryCards = memo(function SummaryCards({ summary }: { summary: ReadonlySignal<Summary | null> }) {
  const s = summary.value;
  if (!s) return null;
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
});
