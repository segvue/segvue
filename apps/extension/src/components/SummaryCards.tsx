import type { Summary } from '@segvue/core';
import { formatBitrate, formatBytes, formatDuration, formatInt, formatTimes } from '../lib/format';
import { t } from '../lib/i18n';
import { countTone, headroomTone, StatGroups, type StatGroup } from './Metric';

export function SummaryCards({ summary: s }: { summary: Summary }) {
  const groups: StatGroup[] = [
    {
      title: t('statGroupTiming'),
      icon: 'clock',
      items: [
        { label: t('summaryStartup'), value: formatDuration(s.startupMs), tip: t('tipStartup') },
        { label: t('summaryTtfb'), value: formatDuration(s.medianTtfbMs), tip: t('tipTtfb') },
        { label: t('summaryP95Download'), value: formatDuration(s.p95DownloadMs), tip: t('tipP95') },
      ],
    },
    {
      title: t('statGroupThroughput'),
      icon: 'gauge',
      items: [
        { label: t('summaryThroughput'), value: formatBitrate(s.avgThroughputBps), tip: t('tipThroughput') },
        {
          label: t('summaryMinHeadroom'),
          value: formatTimes(s.minHeadroom),
          tone: headroomTone(s.minHeadroom),
          tip: s.minHeadroom === null ? t('tipHeadroomNone') : t('tipHeadroom'),
        },
      ],
    },
    {
      title: t('statGroupStability'),
      icon: 'shield',
      items: [
        { label: t('summaryStalls'), value: formatInt(s.stallCount), tone: countTone(s.stallCount), tip: t('tipStalls') },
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
    {
      title: t('statGroupData'),
      icon: 'database',
      items: [
        { label: t('summarySegments'), value: formatInt(s.segmentCount), tip: t('tipSegments') },
        { label: t('summaryData'), value: formatBytes(s.totalBytes), tip: t('tipData') },
      ],
    },
  ];
  return <StatGroups groups={groups} />;
}
