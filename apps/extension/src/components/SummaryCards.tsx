import type { Summary } from '@segvue/core';
import { formatBitrate, formatBytes, formatInt, formatMs, formatRatio } from '../lib/format';
import { t, type MessageKey } from '../lib/i18n';

export function SummaryCards({ summary }: { summary: Summary }) {
  const items: Array<[MessageKey, string, boolean?]> = [
    ['summaryStartup', formatMs(summary.startupMs)],
    ['summaryThroughput', formatBitrate(summary.avgThroughputBps)],
    ['summaryTtfb', formatMs(summary.medianTtfbMs)],
    ['summaryP95Download', formatMs(summary.p95DownloadMs)],
    ['summaryMinHeadroom', summary.minHeadroom === null ? '–' : `${formatRatio(summary.minHeadroom)}×`, (summary.minHeadroom ?? 2) < 1],
    ['summaryStalls', formatInt(summary.stallCount), summary.stallCount > 0],
    ['summaryStallTime', formatMs(summary.totalStallMs), summary.totalStallMs > 0],
    ['summarySwitches', formatInt(summary.switchCount)],
    ['summaryErrors', `${formatInt(summary.errorCount)}${summary.fatalErrorCount ? ` (${formatInt(summary.fatalErrorCount)})` : ''}`, summary.errorCount > 0],
    ['summarySegments', formatInt(summary.segmentCount)],
    ['summaryData', formatBytes(summary.totalBytes)],
  ];
  return (
    <dl class="cards">
      {items.map(([key, value, warn]) => (
        <div key={key} class={warn ? 'card warn' : 'card'}>
          <dt>{t(key)}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
