import { memo } from 'preact/compat';
import { useComputed, type ReadonlySignal } from '@preact/signals';
import type { AlignedData } from 'uplot';
import type { SamplePoint, SegmentPoint } from '@segvue/core';
import { formatBitrate, formatSeconds } from '../lib/format';
import { t } from '../lib/i18n';
import { positiveOrNull } from '../lib/series';
import { Chart } from './Chart';
import { Icon } from './Icon';
import { SegmentChart } from './SegmentChart';

const mbps = (bps: number | null) => (bps === null ? null : bps / 1_000_000);
const mbpsTick = (v: number) => formatBitrate(v * 1_000_000);
const mbpsValue = (v: number | null) => formatBitrate(v === null ? null : v * 1e6);

interface Props {
  samples: ReadonlySignal<SamplePoint[]>;
  segments: ReadonlySignal<SegmentPoint[]>;
  /** The DevTools panel shows the segment chart while it is open. */
  panelOpen: boolean;
}

/** Bitrate, buffer and segment charts of the player page. */
export const PlayerCharts = memo(function PlayerCharts({ samples, segments, panelOpen }: Props) {
  const series = useComputed(() => {
    const list = samples.value;
    const xs = list.map((s) => s.t / 1000);
    return {
      // Log scale: the estimate can be many times the rendition bitrate.
      bitrate: [xs, list.map((s) => positiveOrNull(mbps(s.levelBitrate))), list.map((s) => positiveOrNull(mbps(s.bwEstimate)))] as AlignedData,
      buffer: [xs, list.map((s) => s.bufferAhead)] as AlignedData,
    };
  }).value;

  // Worked out only while shown: a computed value runs when it is read.
  const segmentData = useComputed(() => {
    const video = segments.value.filter((s) => s.kind !== 'audio' && s.kind !== 'subtitle');
    return [video.map((s) => s.t / 1000), video.map((s) => s.downloadMs), video.map((s) => s.headroom)] as AlignedData;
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
