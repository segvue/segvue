import { memo } from 'preact/compat';
import type { RequestRow } from '@segvue/core';
import { formatBitrate, formatBytes, formatClock, formatMs, formatTimes } from '../lib/format';
import { t } from '../lib/i18n';
import { StatusPill } from './StatusPill';
import { UrlCell } from './UrlCell';

/** The newest rows shown; the CSV export has them all. */
export const SHOW_ROWS = 200;

interface Props {
  requests: RequestRow[];
  /** Re-render on language change. */
  lang: string;
}

/** Segment requests, newest first. */
export const RequestTable = memo(function RequestTable({ requests }: Props) {
  const rows = requests.slice(-SHOW_ROWS).reverse();
  return (
    <div class="scroll">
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
        <thead>
          <tr>
            <th>{t('logTime')}</th>
            <th>URL</th>
            <th>{t('dtStatus')}</th>
            <th class="num">{t('dtSize')}</th>
            <th class="num">{t('dtTtfb')}</th>
            <th class="num">{t('dtDownload')}</th>
            <th class="num">{t('dtThroughput')}</th>
            <th class="num">{t('chartHeadroom')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} class={r.status === 0 || r.status >= 400 || (r.headroom ?? 2) < 1 ? 'warn' : ''}>
              <td class="time">{formatClock(r.t)}</td>
              <UrlCell url={r.url} />
              <td>
                <StatusPill status={r.status} />
              </td>
              <td class="num">{formatBytes(r.bytes)}</td>
              <td class="num">{formatMs(r.ttfbMs)}</td>
              <td class="num">{formatMs(r.downloadMs)}</td>
              <td class="num">{formatBitrate(r.throughputBps)}</td>
              <td class="num">{formatTimes(r.headroom)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
});
