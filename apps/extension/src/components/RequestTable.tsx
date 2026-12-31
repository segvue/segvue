import { useComputed, type ReadonlySignal } from '@preact/signals';
import { memo } from '../lib/memo';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Observed, RequestPhases, RequestRow } from '@segvue/core';
import { requestFailed } from '@segvue/core';
import { formatBitrate, formatBytes, formatClock, formatMs, formatTimes, sinceStart } from '../lib/format';
import { t } from '../lib/i18n';
import { fitColumns, TABLE_MIN_WIDTH } from '../lib/table-columns';
import { visibleRange } from '../lib/virtual';
import { StatusPill } from './StatusPill';
import { UrlCell } from './UrlCell';

const PHASES: Array<{ key: keyof RequestPhases; label: () => string }> = [
  { key: 'dns', label: () => 'DNS' },
  { key: 'connect', label: () => t('dtPhaseConnect') },
  { key: 'tls', label: () => 'TLS' },
  { key: 'send', label: () => t('dtPhaseSend') },
  { key: 'wait', label: () => t('dtPhaseWait') },
  { key: 'receive', label: () => t('dtPhaseReceive') },
];

/** The request's phases as one bar, each phase its share of the request; the numbers on hover. */
function PhaseBar({ phases }: { phases: RequestPhases | undefined }) {
  if (!phases) return <td class="phases" />;
  const shown = PHASES.filter((p) => phases[p.key] > 0);
  const total = shown.reduce((sum, p) => sum + phases[p.key], 0);
  if (total <= 0) return <td class="phases" />;
  const tip = shown.map((p) => `${p.label()} ${formatMs(phases[p.key])}`).join(' · ');
  return (
    <td class="phases" title={tip}>
      <span class="phase-bar" aria-label={tip}>
        {shown.map((p) => (
          <span key={p.key} class={`phase ph-${p.key}`} style={{ width: `${(phases[p.key] / total) * 100}%` }} />
        ))}
      </span>
    </td>
  );
}

const CACHE_PILL: Record<NonNullable<RequestRow['cache']>, string> = { hit: 'HIT', miss: 'MISS', stale: 'STALE' };

/** Must match `.requests tbody tr.row` in panel.css. */
const ROW_HEIGHT = 36;

interface Props {
  requests: ReadonlySignal<RequestRow[]>;
  /** The window the requests cover: times show from its start. */
  observed: ReadonlySignal<Observed | null>;
}

/**
 * Segment requests, newest first. All rows are kept (up to the model's
 * limit), but only those in view are drawn, so long sessions stay light.
 */
export const RequestTable = memo(function RequestTable({ requests, observed }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLTableSectionElement>(null);
  const [view, setView] = useState({ top: 0, height: 420, width: 1200 });
  const rows = useComputed(() => requests.value.slice().reverse()).value;

  // Redraw on scroll and resize, at most once per frame.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const headHeight = head.current?.offsetHeight ?? 0;
      setView({ top: Math.max(0, el.scrollTop - headHeight), height: el.clientHeight - headHeight, width: el.clientWidth });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    el.addEventListener('scroll', schedule, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(el);
    return () => {
      el.removeEventListener('scroll', schedule);
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  // New rows go on top. When the reader has scrolled down, push the scroll
  // position down by the same amount so the rows they are reading stay put.
  const newestId = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    const previous = newestId.current;
    newestId.current = rows[0]?.id ?? null;
    if (!el || previous === null || el.scrollTop === 0) return;
    const added = rows.findIndex((r) => r.id === previous);
    if (added > 0) el.scrollTop += added * ROW_HEIGHT;
    // `rows` is a new array each time requests change; the signal object itself never does.
  }, [rows]);

  const range = visibleRange(view.top, view.height, ROW_HEIGHT, rows.length);
  // On a narrow panel the URL keeps its room and the least needed figures go.
  const cols = fitColumns(view.width);
  const span = 5 + cols.size;

  return (
    <div class="scroll" ref={scroller}>
      <table class="requests" style={{ minWidth: `${TABLE_MIN_WIDTH}px` }}>
        {/* Fixed widths for the figures; the URL takes what is left, so the table never scrolls sideways.
            Figures that would squeeze the URL below its minimum are left out; on a panel too narrow
            even for the rest, the table keeps a minimum width and scrolls sideways in its box. */}
        <colgroup>
          <col class="c-time" />
          <col />
          <col class="c-status" />
          <col class="c-size" />
          <col class="c-ms" />
          {cols.has('download') && <col class="c-ms" />}
          {cols.has('rate') && <col class="c-rate" />}
          {cols.has('ratio') && <col class="c-ratio" />}
          {cols.has('phase') && <col class="c-phase" />}
        </colgroup>
        <thead ref={head}>
          <tr>
            <th>{t('logTime')}</th>
            <th>URL</th>
            <th>{t('dtStatus')}</th>
            <th class="num">{t('dtSize')}</th>
            <th class="num" title={t('dtTtfb')}>{t('dtTtfb')}</th>
            {cols.has('download') && <th class="num">{t('dtDownload')}</th>}
            {cols.has('rate') && <th class="num">{t('dtThroughput')}</th>}
            {cols.has('ratio') && (
              <th class="num" title={t('chartHeadroom')}>
                {t('dtHeadroom')}
              </th>
            )}
            {cols.has('phase') && <th title={t('dtPhasesTip')}>{t('dtPhases')}</th>}
          </tr>
        </thead>
        <tbody>
          {range.padTop > 0 && (
            <tr class="spacer" aria-hidden="true">
              <td colSpan={span} style={{ height: `${range.padTop}px` }} />
            </tr>
          )}
          {rows.slice(range.start, range.end).map((r) => (
            <tr key={r.id} class={requestFailed(r) || (r.headroom ?? 2) < 1 ? 'row warn' : 'row'}>
              <td class="time">{formatClock(sinceStart(r.at, observed.value))}</td>
              <UrlCell url={r.url} />
              <td>
                <StatusPill status={r.status} cancelled={r.cancelled} />
                {r.cached && <span class="pill cache-mark" title={t('dtCached')}>{t('dtCachedMark')}</span>}
                {!r.cached && r.cache && (
                  <span class={`pill cdn-mark ${r.cache}`} title={t('dtCdnCacheTip')}>
                    {CACHE_PILL[r.cache]}
                  </span>
                )}
                {r.cmcd && (
                  <span class={`pill cmcd-mark${r.cmcd.problems ? ' warn' : ''}`} title={r.cmcd.text}>
                    CMCD
                  </span>
                )}
              </td>
              <td class="num">{formatBytes(r.bytes)}</td>
              <td class="num" title={r.queuedMs >= 1 ? t('dtTtfbTip', formatMs(r.queuedMs)) : undefined}>
                {formatMs(r.ttfbMs)}
                {r.queuedMs >= 50 && <span class="queued-mark">+{formatMs(r.queuedMs)}</span>}
              </td>
              {cols.has('download') && <td class="num">{formatMs(r.downloadMs)}</td>}
              {cols.has('rate') && <td class="num">{formatBitrate(r.throughputBps)}</td>}
              {cols.has('ratio') && <td class="num">{formatTimes(r.headroom)}</td>}
              {cols.has('phase') && <PhaseBar phases={r.phases} />}
            </tr>
          ))}
          {range.padBottom > 0 && (
            <tr class="spacer" aria-hidden="true">
              <td colSpan={span} style={{ height: `${range.padBottom}px` }} />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
});
