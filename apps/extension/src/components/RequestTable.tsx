import { useComputed, type ReadonlySignal } from '@preact/signals';
import { memo } from '../lib/memo';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { RequestRow } from '@segvue/core';
import { formatBitrate, formatBytes, formatClock, formatMs, formatTimes } from '../lib/format';
import { t } from '../lib/i18n';
import { visibleRange } from '../lib/virtual';
import { StatusPill } from './StatusPill';
import { UrlCell } from './UrlCell';

/** Must match `.requests tbody tr.row` in panel.css. */
const ROW_HEIGHT = 36;

interface Props {
  requests: ReadonlySignal<RequestRow[]>;
}

/**
 * Segment requests, newest first. All rows are kept (up to the model's
 * limit), but only those in view are drawn, so long sessions stay light.
 */
export const RequestTable = memo(function RequestTable({ requests }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLTableSectionElement>(null);
  const [view, setView] = useState({ top: 0, height: 420 });
  const rows = useComputed(() => requests.value.slice().reverse()).value;

  // Redraw on scroll and resize, at most once per frame.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const headHeight = head.current?.offsetHeight ?? 0;
      setView({ top: Math.max(0, el.scrollTop - headHeight), height: el.clientHeight - headHeight });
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
  }, [requests]);

  const range = visibleRange(view.top, view.height, ROW_HEIGHT, rows.length);

  return (
    <div class="scroll" ref={scroller}>
      <table class="requests">
        {/* Fixed widths for the figures; the URL takes what is left, so the table never scrolls sideways. */}
        <colgroup>
          <col class="c-time" />
          <col />
          <col class="c-status" />
          <col class="c-size" />
          <col class="c-ms" />
          <col class="c-ms" />
          <col class="c-rate" />
          <col class="c-ratio" />
        </colgroup>
        <thead ref={head}>
          <tr>
            <th>{t('logTime')}</th>
            <th>URL</th>
            <th>{t('dtStatus')}</th>
            <th class="num">{t('dtSize')}</th>
            <th class="num" title={t('dtTtfb')}>{t('dtTtfb')}</th>
            <th class="num">{t('dtDownload')}</th>
            <th class="num">{t('dtThroughput')}</th>
            <th class="num" title={t('chartHeadroom')}>{t('dtHeadroom')}</th>
          </tr>
        </thead>
        <tbody>
          {range.padTop > 0 && (
            <tr class="spacer" aria-hidden="true">
              <td colSpan={8} style={{ height: `${range.padTop}px` }} />
            </tr>
          )}
          {rows.slice(range.start, range.end).map((r) => (
            <tr key={r.id} class={r.status === 0 || r.status >= 400 || (r.headroom ?? 2) < 1 ? 'row warn' : 'row'}>
              <td class="time">{formatClock(r.t)}</td>
              <UrlCell url={r.url} />
              <td>
                <StatusPill status={r.status} />
                {r.cached && <span class="pill cache-mark">{t('dtCachedMark')}</span>}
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
              <td class="num">{formatMs(r.downloadMs)}</td>
              <td class="num">{formatBitrate(r.throughputBps)}</td>
              <td class="num">{formatTimes(r.headroom)}</td>
            </tr>
          ))}
          {range.padBottom > 0 && (
            <tr class="spacer" aria-hidden="true">
              <td colSpan={8} style={{ height: `${range.padBottom}px` }} />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
});
