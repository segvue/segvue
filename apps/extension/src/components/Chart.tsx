import { useEffect, useRef } from 'preact/hooks';
import uPlot, { type AlignedData, type Options } from 'uplot';
import 'uplot/dist/uPlot.min.css';

export interface ChartSeries {
  label: string;
  /** CSS colour. */
  color: string;
  /** Which y scale this series uses. */
  scale: 'y' | 'y2';
  points?: boolean;
  format: (value: number | null) => string;
}

export interface ChartProps {
  title: string;
  series: ChartSeries[];
  /** [x(seconds), ...ys] aligned arrays. */
  data: AlignedData;
  yLabel: string;
  y2Label?: string;
  /** Formats axis ticks for each scale. */
  yTick: (value: number) => string;
  y2Tick?: (value: number) => string;
}

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
}

/** Canvas cannot use CSS variables, so resolve `var(--x)` to its value. */
function resolveColor(color: string): string {
  const match = /^var\((--[\w-]+)\)$/.exec(color);
  return match?.[1] ? cssVar(match[1]) : color;
}

export function Chart({ title, series, data, yLabel, y2Label, yTick, y2Tick }: ChartProps) {
  const host = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const axisColor = cssVar('--muted');
    const gridColor = cssVar('--grid');
    const axis = { stroke: axisColor, grid: { stroke: gridColor, width: 1 }, ticks: { stroke: gridColor } };
    const opts: Options = {
      width: el.clientWidth || 600,
      height: 180,
      legend: { show: true },
      cursor: { drag: { x: true, y: false } },
      scales: { x: { time: false }, y: { range: (_u, _min, max) => [0, Math.max(max, 0) * 1.1 || 1] } },
      axes: [
        { ...axis, values: (_u, ticks) => ticks.map((v) => `${v.toFixed(0)}s`) },
        { ...axis, scale: 'y', label: yLabel, size: 64, values: (_u, ticks) => ticks.map(yTick) },
        ...(y2Label && y2Tick
          ? [{ ...axis, scale: 'y2', side: 1 as const, label: y2Label, size: 56, grid: { show: false }, values: (_u: uPlot, ticks: number[]) => ticks.map(y2Tick) }]
          : []),
      ],
      series: [
        { label: 's' },
        ...series.map((s) => {
          const color = resolveColor(s.color);
          return {
          label: s.label,
          scale: s.scale,
          stroke: color,
          width: 1.5,
          spanGaps: true,
          points: s.points ? { show: true, size: 5, fill: color } : { show: false },
          paths: s.points ? () => null : undefined,
          value: (_u: uPlot, v: number | null) => s.format(v),
          };
        }),
      ],
    };
    if (y2Label) opts.scales!.y2 = { range: (_u, _min, max) => [0, Math.max(max, 1) * 1.1] };
    plot.current = new uPlot(opts, data, el);

    const observer = new ResizeObserver(() => {
      plot.current?.setSize({ width: el.clientWidth, height: 180 });
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      plot.current?.destroy();
      plot.current = null;
    };
    // Series definitions are static per chart; data updates go through setData below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    plot.current?.setData(data);
  }, [data]);

  return (
    <section class="chart">
      <h3>{title}</h3>
      <div ref={host} />
    </section>
  );
}
