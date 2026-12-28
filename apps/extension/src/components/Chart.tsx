import { useEffect, useRef, useState } from 'preact/hooks';
import uPlot, { type AlignedData, type Options } from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { lastFinite } from '../lib/series';
import { distinctLabels, logRange } from '../lib/axis';
import { currentTheme } from '../lib/theme';
import { observeWidth } from '../lib/resize';
import { formatSeconds } from '../lib/format';
import { t } from '../lib/i18n';

export interface ChartSeries {
  label: string;
  /** CSS colour. */
  color: string;
  /** Which y scale this series uses. */
  scale: 'y' | 'y2';
  points?: boolean;
  /** Dash pattern, e.g. [6, 4], to tell lines apart beyond colour. */
  dash?: number[];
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
  /**
   * Log scale for the left axis, for series whose values differ by orders of
   * magnitude (e.g. a 2 Mb/s rendition next to a 150 Mb/s bandwidth estimate).
   * Values must be positive; pass null for gaps.
   */
  yLog?: boolean;
}

const HEIGHT = 220;
const FONT_FAMILY = "'SegVue Sans', 'Apple SD Gothic Neo', 'Malgun Gothic', 'Hiragino Sans', 'Yu Gothic UI', system-ui, sans-serif";
const AXIS_FONT = `13px ${FONT_FAMILY}`;
const AXIS_LABEL_FONT = `600 13px ${FONT_FAMILY}`;

/**
 * A token's colour as the canvas needs it. Theme colours are light-dark()
 * pairs, which only an element's computed style resolves, so read it from a
 * hidden probe.
 */
function cssVar(name: string): string {
  const probe = document.createElement('span');
  probe.style.color = `var(${name})`;
  probe.hidden = true;
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color || 'gray';
}

/** Canvas cannot use CSS variables, so resolve `var(--x)` to its value. */
function resolveColor(color: string): string {
  const match = /^var\((--[\w-]+)\)$/.exec(color);
  return match?.[1] ? cssVar(match[1]) : color;
}

function isRoundLogTick(v: number): boolean {
  if (!(v > 0)) return false;
  const mantissa = Math.round((v / 10 ** Math.floor(Math.log10(v) + 1e-9)) * 1000) / 1000;
  return mantissa === 1 || mantissa === 2 || mantissa === 5;
}

/**
 * Legend value: the hovered point, or the latest value when the cursor is off
 * the chart, so the legend always shows something useful.
 */
/**
 * A tooltip next to the hovered point with the time and each series' value.
 * The legend under the chart shows the same values; the tooltip keeps them
 * next to the cursor.
 */
function tooltipPlugin(series: ChartSeries[]): uPlot.Plugin {
  let tip: HTMLDivElement | null = null;
  return {
    hooks: {
      init: (u) => {
        tip = document.createElement('div');
        tip.className = 'chart-tip';
        tip.hidden = true;
        u.over.appendChild(tip);
      },
      setCursor: (u) => {
        if (!tip) return;
        const idx = u.cursor.idx;
        const left = u.cursor.left ?? -1;
        if (idx == null || left < 0) {
          tip.hidden = true;
          return;
        }
        const x = u.data[0][idx];
        const rows = series
          .map((s, i) => ({ s, v: (u.data[i + 1] as ArrayLike<number | null>)[idx] ?? null, color: resolveColor(s.color) }))
          .filter((r) => r.v !== null);
        if (rows.length === 0) {
          tip.hidden = true;
          return;
        }
        tip.replaceChildren();
        const head = document.createElement('div');
        head.className = 'tip-x';
        head.textContent = typeof x === 'number' ? formatSeconds(x) : '';
        tip.appendChild(head);
        for (const r of rows) {
          const row = document.createElement('div');
          row.className = 'tip-row';
          const dot = document.createElement('span');
          dot.className = 'tip-dot';
          dot.style.background = r.color;
          const text = document.createElement('span');
          text.textContent = `${r.s.label} ${r.s.format(r.v)}`;
          row.append(dot, text);
          tip.appendChild(row);
        }
        tip.hidden = false;
        // Keep the tooltip inside the plot: flip to the left near the right edge.
        const top = Math.max(0, (u.cursor.top ?? 0) - tip.offsetHeight - 10);
        const width = tip.offsetWidth;
        const flip = left + 14 + width > u.over.clientWidth;
        tip.style.left = `${flip ? left - width - 14 : left + 14}px`;
        tip.style.top = `${top}px`;
      },
    },
  };
}

function legendValue(u: uPlot, raw: number | null, sidx: number, idx: number | null): number | null {
  return idx === null ? lastFinite(u.data[sidx] as ArrayLike<number | null>) : raw;
}

export function Chart({ title, series, data, yLabel, y2Label, yTick, y2Tick, yLog }: ChartProps) {
  const host = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  // uPlot sizes its canvas and fonts for the screen's pixel ratio when it is
  // created. When the ratio changes (browser zoom, moving to another
  // monitor), build the chart again so lines and text stay sharp.
  const [pixelRatio, setPixelRatio] = useState(() => devicePixelRatio);
  useEffect(() => {
    const onChange = () => setPixelRatio(devicePixelRatio);
    // uPlot fires this on window when the ratio changes.
    addEventListener('dppxchange', onChange);
    return () => removeEventListener('dppxchange', onChange);
  }, []);

  // Labels are drawn into the chart when it is built, so build it again when
  // they change, as when the language changes or its text finishes loading.
  const elapsed = t('chartElapsed');
  const labels = [elapsed, yLabel, y2Label ?? '', ...series.map((s) => s.label)].join('\n');
  // Colours are read when the chart is built, so build it again for a new theme.
  const theme = currentTheme.value;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const axisColor = cssVar('--sv-text-muted');
    const gridColor = cssVar('--sv-grid');
    const axis = {
      stroke: axisColor,
      font: AXIS_FONT,
      labelFont: AXIS_LABEL_FONT,
      grid: { stroke: gridColor, width: 1 },
      ticks: { stroke: gridColor },
    };
    // With two y scales, colour each axis like its series so it's clear which
    // axis a line or dot belongs to.
    const scaleColor = (scale: 'y' | 'y2') => {
      if (!y2Label) return axisColor;
      const owners = series.filter((s) => s.scale === scale);
      return owners.length === 1 && owners[0] ? resolveColor(owners[0].color) : axisColor;
    };
    const opts: Options = {
      width: el.clientWidth || 600,
      height: HEIGHT,
      legend: { show: true },
      plugins: [tooltipPlugin(series)],
      cursor: { drag: { x: true, y: false } },
      scales: {
        x: { time: false },
        // A log axis rounds out to whole decades by itself, so a 3 Mb/s line under a 200 Mb/s estimate
        // ends up flat on a 1 kb/s to 1 Gb/s axis. Keep it to the data, a little either side.
        y: yLog ? { distr: 3, log: 10, range: (_u, min, max) => logRange(min, max) } : { range: (_u, _min, max) => [0, Math.max(max, 0) * 1.1 || 1] },
      },
      axes: [
        // Whole seconds only, so a short run doesn't repeat one rounded label.
        { ...axis, incrs: [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200], values: (_u, ticks) => ticks.map((v) => formatSeconds(v)) },
        {
          ...axis,
          scale: 'y',
          stroke: scaleColor('y'),
          label: yLabel,
          size: 72,
          // On a log axis, label only 1, 2 and 5 of each decade so labels don't overlap.
          values: (_u, ticks) => distinctLabels(ticks.map((v) => (yLog && !isRoundLogTick(v) ? '' : yTick(v)))),
        },
        ...(y2Label && y2Tick
          ? [{ ...axis, scale: 'y2', stroke: scaleColor('y2'), side: 1 as const, label: y2Label, size: 60, grid: { show: false }, values: (_u: uPlot, ticks: number[]) => distinctLabels(ticks.map(y2Tick)) }]
          : []),
      ],
      series: [
        { label: elapsed, value: (u, raw, sidx, idx) => {
          const v = legendValue(u, raw, sidx, idx);
          return v === null ? '–' : formatSeconds(v);
        } },
        ...series.map((s) => {
          const color = resolveColor(s.color);
          return {
          label: s.label,
          scale: s.scale,
          stroke: color,
          width: 2,
          dash: s.dash,
          spanGaps: true,
          points: s.points ? { show: true, size: 7, width: 1, stroke: color, fill: color } : { show: false },
          paths: s.points ? () => null : undefined,
          value: (u: uPlot, raw: number | null, sidx: number, idx: number | null) => s.format(legendValue(u, raw, sidx, idx)),
          };
        }),
      ],
    };
    if (y2Label) opts.scales!.y2 = { range: (_u, _min, max) => [0, Math.max(max, 1) * 1.1] };
    plot.current = new uPlot(opts, data, el);

    const stopObserving = observeWidth(el, (width) => {
      const u = plot.current;
      if (u && u.width !== width) u.setSize({ width, height: HEIGHT });
    });
    return () => {
      stopObserving();
      plot.current?.destroy();
      plot.current = null;
    };
    // Rebuilt for a new pixel ratio, labels or theme; data updates go through setData below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pixelRatio, labels, theme]);

  useEffect(() => {
    const u = plot.current;
    if (!u) return;
    u.setData(data);
    // Refresh the legend with the latest values unless the cursor is on a point.
    if (u.cursor.idx == null) u.setLegend({ idxs: u.series.map(() => null) });
  }, [data]);

  return (
    <section class="chart">
      <h3>{title}</h3>
      <div ref={host} />
    </section>
  );
}
