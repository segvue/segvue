import type { ReadonlySignal } from '@preact/signals';
import { memo } from 'preact/compat';
import type { LogEntry, Rendition } from '@segvue/core';
import { formatBitrate, formatClock, formatMs, formatRatio, formatSeconds, DASH } from '../lib/format';
import { kindLabel, t } from '../lib/i18n';

interface Props {
  log: ReadonlySignal<LogEntry[]>;
  ladder: ReadonlySignal<Rendition[]>;
  stalled: ReadonlySignal<boolean>;
}

const PILL: Record<LogEntry['kind'], string> = {
  switch: 'accent',
  stall: 'danger',
  error: 'danger',
  lowHeadroom: 'warn',
};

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

/** Newest first. Redraws only when the log, the ladder or the stall state changes. */
export const EventLog = memo(function EventLog(props: Props) {
  const log = props.log.value;
  const ladder = props.ladder.value;
  const stalled = props.stalled.value;
  if (log.length === 0 && !stalled) return <p class="hint">{t('logEmpty')}</p>;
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
          <tr>
            <td />
            <td>
              <span class="pill danger live">{t('logStall')}</span>
            </td>
            <td>{t('logStallOngoing')}</td>
          </tr>
        )}
        {rows.map((entry) => (
          <tr key={entry.id}>
            <td class="time">{formatClock(entry.t)}</td>
            <td>
              <span class={`pill ${PILL[entry.kind]}`}>{label(entry)}</span>
            </td>
            <td>{detail(entry, ladder)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
});
