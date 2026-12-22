import type { LogEntry, Rendition } from '@segvue/core';
import { formatBitrate, formatClock, formatMs, formatRatio, formatSeconds, DASH } from '../lib/format';
import { kindLabel, t } from '../lib/i18n';

interface Props {
  log: LogEntry[];
  ladder: Rendition[];
  stalled: boolean;
}

function label(entry: LogEntry): string {
  switch (entry.kind) {
    case 'switch':
      return t('logSwitch');
    case 'stall':
      return t('logStall');
    case 'error':
      return entry.fatal ? t('logFatalError') : t('logError');
    case 'lowHeadroom':
      return t('logLowHeadroom');
  }
}

function detail(entry: LogEntry, ladder: Rendition[]): string {
  switch (entry.kind) {
    case 'switch': {
      const describe = (index: number | null) => {
        if (index === null) return DASH;
        const r = ladder.find((x) => x.index === index && x.kind === entry.mediaKind);
        return r?.height ? `${r.height}p ${formatBitrate(r.bitrate)}` : formatBitrate(r?.bitrate);
      };
      return `${kindLabel(entry.mediaKind)} · ${describe(entry.from)} → ${describe(entry.to)}`;
    }
    case 'stall':
      return t('logStallDetail', [formatMs(entry.durationMs), formatSeconds(entry.position)]);
    case 'error':
      return `${entry.category} · ${entry.code}`;
    case 'lowHeadroom':
      return t('logHeadroomDetail', formatRatio(entry.headroom));
  }
}

export function EventLog({ log, ladder, stalled }: Props) {
  if (log.length === 0 && !stalled) return <p class="muted">{t('logEmpty')}</p>;
  const rows = [...log].reverse();
  return (
    <table class="log">
      <thead>
        <tr>
          <th>{t('logTime')}</th>
          <th>{t('logEvent')}</th>
          <th>{t('logDetail')}</th>
        </tr>
      </thead>
      <tbody>
        {stalled && (
          <tr class="warn">
            <td />
            <td>{t('logStall')}</td>
            <td>{t('logStallOngoing')}</td>
          </tr>
        )}
        {rows.map((entry, i) => (
          <tr key={`${entry.t}-${i}`} class={entry.kind === 'error' || entry.kind === 'stall' ? 'warn' : ''}>
            <td class="num">{formatClock(entry.t)}</td>
            <td>{label(entry)}</td>
            <td>{detail(entry, ladder)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
