import type { AlignedData } from 'uplot';
import { formatMs, formatRatio, formatTimes } from '../lib/format';
import { t } from '../lib/i18n';
import { Chart } from './Chart';

/** Segment download time (left axis) and download headroom (right axis), as dots. Shared by the player page and the DevTools panel. */
export function SegmentChart({ data }: { data: AlignedData }) {
  return (
    <Chart
      title={t('chartSegments')}
      data={data}
      yLabel="ms"
      y2Label="×"
      yTick={(v) => formatMs(v)}
      y2Tick={(v) => formatRatio(v)}
      series={[
        { label: t('chartDownloadTime'), color: 'var(--sv-series-1)', scale: 'y', points: true, format: (v) => formatMs(v) },
        { label: t('chartHeadroom'), color: 'var(--sv-series-3)', scale: 'y2', points: true, format: (v) => formatTimes(v) },
      ]}
    />
  );
}
