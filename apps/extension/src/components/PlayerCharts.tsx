import { memo } from '../lib/memo';
import { useComputed, type ReadonlySignal } from '@preact/signals';
import type { AlignedData } from 'uplot';
import type { SampleColumns, SegmentColumns } from '@segvue/core';
import { formatBitrate, formatSeconds } from '../lib/format';
import { t } from '../lib/i18n';
import { Chart } from './Chart';
import { Icon } from './Icon';
import { SegmentChart } from './SegmentChart';

const mbpsTick = (v: number) => formatBitrate(v * 1_000_000);
const mbpsValue = (v: number | null) => formatBitrate(v === null ? null : v * 1e6);

interface Props {
  /** Chart columns from the worker, ready to draw. */
  samples: ReadonlySignal<SampleColumns>;
  segments: ReadonlySignal<SegmentColumns>;
  /** The DevTools panel shows the segment chart while it is open. */
  panelOpen: boolean;
}

/** Bitrate, buffer, live latency and segment charts of the player page. */
export const PlayerCharts = memo(function PlayerCharts({ samples, segments, panelOpen }: Props) {
  // The worker sends columns ready to draw, so nothing is rebuilt here.
  // Log scale: the estimate can be many times the rendition bitrate; the worker sends null for values that aren't positive.
  const series = useComputed(() => {
    const c = samples.value;
    return {
      bitrate: [c.t, c.levelMbps, c.estimateMbps] as AlignedData,
      buffer: [c.t, c.bufferAhead] as AlignedData,
      // Only a live stream has latency; the chart shows once a value arrives.
      latency: c.latency.some((v) => v !== null) ? ([c.t, c.latency] as AlignedData) : null,
    };
  }).value;

  // Read only while shown, so the segment chart costs nothing while the DevTools panel has it.
  const segmentData = useComputed(() => {
    const c = segments.value;
    return [c.t, c.downloadMs, c.headroom] as AlignedData;
  });

  return (
    <>
      <Chart
        title={t('chartBitrate')}
        data={series.bitrate}
        yLabel="Mbps"
        yLog
        yTick={mbpsTick}
        series={[
          { label: t('chartLevelBitrate'), color: 'var(--series-1)', scale: 'y', format: mbpsValue },
          { label: t('chartBwEstimate'), color: 'var(--series-2)', scale: 'y', dash: [6, 4], format: mbpsValue },
        ]}
      />
      <Chart
        title={t('chartBuffer')}
        data={series.buffer}
        yLabel="s"
        yTick={(v) => formatSeconds(v)}
        series={[{ label: t('chartBuffer'), color: 'var(--series-1)', scale: 'y', format: (v) => formatSeconds(v) }]}
      />
      {series.latency && (
        <Chart
          title={t('chartLatency')}
          data={series.latency}
          yLabel="s"
          yTick={(v) => formatSeconds(v)}
          series={[{ label: t('chartLatency'), color: 'var(--series-2)', scale: 'y', format: (v) => formatSeconds(v) }]}
        />
      )}
      {!panelOpen ? (
        <SegmentChart data={segmentData.value} />
      ) : (
        <section class="chart">
          <h3>{t('chartSegments')}</h3>
          <p class="notice">
            <Icon name="chart" size={16} />
            <span>{t('playerChartInPanel')}</span>
          </p>
        </section>
      )}
    </>
  );
});
