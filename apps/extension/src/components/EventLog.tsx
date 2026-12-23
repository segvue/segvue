import type { ReadonlySignal } from '@preact/signals';
import { memo } from '../lib/memo';
import { emeSystemName, type LogEntry, type Rendition } from '@segvue/core';
import { formatBitrate, formatBytes, formatClock, formatDuration, formatMs, formatRatio, formatSeconds, formatSignedSeconds, DASH } from '../lib/format';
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
  abandoned: 'warn',
  seek: '',
  bufferFalling: 'warn',
  playlistLate: 'warn',
  license: '',
  licenseFailed: 'danger',
  keyStatus: 'danger',
};

function pill(entry: LogEntry): string {
  if (entry.kind === 'switch' && entry.direction === 'down' && !entry.manual) return 'warn';
  if (entry.kind === 'error' && entry.stallRelated) return 'warn';
  return PILL[entry.kind];
}

function label(entry: LogEntry): string {
  switch (entry.kind) {
    case 'switch':
      return t('logSwitch');
    case 'stall':
      return t('logStall');
    case 'error':
      if (entry.fatal) return t('logFatalError');
      return entry.stallRelated ? t('logStallReport') : t('logError');
    case 'lowHeadroom':
      return t('logLowHeadroom');
    case 'abandoned':
      return t('logAbandoned');
    case 'seek':
      return t('logSeek');
    case 'bufferFalling':
      return t('logBufferFalling');
    case 'playlistLate':
      return t('logPlaylistLate');
    case 'license':
      return t('logLicense');
    case 'licenseFailed':
      return t('logLicenseFailed');
    case 'keyStatus':
      return t('logKeyStatus');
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
      const arrow = entry.direction === 'down' ? '↓' : entry.direction === 'up' ? '↑' : '→';
      const manual = entry.manual ? ` · ${t('logSwitchManual')}` : '';
      return `${kindLabel(entry.mediaKind)} · ${describe(entry.from)} ${arrow} ${describe(entry.to)}${manual}`;
    }
    case 'stall':
      return t('logStallDetail', [formatMs(entry.durationMs), formatSeconds(entry.position)]);
    case 'error':
      return `${entry.category} · ${entry.code}`;
    case 'lowHeadroom':
      return t('logHeadroomDetail', [formatRatio(entry.headroom), formatSeconds(entry.bufferAhead)]);
    case 'abandoned':
      return t('logAbandonedDetail', [
        kindLabel(entry.mediaKind),
        entry.reason === 'aborted' ? t('abandonedAborted') : t('abandonedFailed'),
        formatDuration(entry.durationMs),
        formatBytes(entry.bytes),
      ]);
    case 'seek':
      return t('logSeekDetail', formatDuration(entry.durationMs));
    case 'bufferFalling':
      return t('logBufferFallingDetail', [formatSeconds(entry.bufferAhead), t('perMinute', formatSignedSeconds(entry.trend * 60))]);
    case 'playlistLate':
      return t('logPlaylistLateDetail', [formatDuration(entry.gapMs), formatDuration(entry.targetMs)]);
    case 'license':
      return [entry.system ? emeSystemName(entry.system) : null, formatDuration(entry.durationMs)].filter(Boolean).join(' · ');
    case 'licenseFailed':
      return [entry.system ? emeSystemName(entry.system) : null, entry.status ? `HTTP ${entry.status}` : t('licenseNoAnswer')].filter(Boolean).join(' · ');
    case 'keyStatus':
      return entry.status;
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
              <span class={`pill ${pill(entry)}`}>{label(entry)}</span>
            </td>
            <td>{detail(entry, ladder)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
});
