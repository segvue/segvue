import type { ReadonlySignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { memo } from '../lib/memo';
import { emeSystemName, recoveredLogIds, type LogEntry, type Rendition, type TimelineEntry } from '@segvue/core';
import { formatBitrate, formatBytes, formatClock, formatDuration, formatInt, formatMs, formatRatio, formatSeconds, formatSignedSeconds, DASH } from '../lib/format';
import { kindLabel, t } from '../lib/i18n';

interface Props {
  log: ReadonlySignal<LogEntry[]>;
  ladder: ReadonlySignal<Rendition[]>;
  stalled: ReadonlySignal<boolean>;
  /** The timeline's attempts, to mark the error lines of a segment a retry brought after all. */
  timeline?: ReadonlySignal<TimelineEntry[]>;
  /** A session time (ms) to bring into view, from the timeline; `n` changes with each request. */
  focus?: ReadonlySignal<{ t: number; n: number } | null>;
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
  playlistStalled: 'warn',
  playlistSkipped: 'warn',
  playlistReset: '',
  license: '',
  licenseFailed: 'danger',
  keyStatus: 'danger',
  keyFile: '',
  keyFileFailed: 'danger',
  authRefused: 'danger',
  trackSwitch: 'accent',
  trackFailed: 'danger',
  adBreak: '',
  periodChange: '',
};

/** The file name at the end of a URL, enough to tell a key from a segment. */
function shortPath(url: string): string {
  try {
    return new URL(url).pathname.split('/').filter(Boolean).pop() ?? url;
  } catch {
    return url;
  }
}

const AD_SOURCE: Record<Extract<LogEntry, { kind: 'adBreak' }>['source'], string> = { daterange: 'DATERANGE', cue: 'CUE-OUT', event: 'SCTE-35' };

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
    case 'playlistStalled':
      return t('logPlaylistStalled');
    case 'playlistSkipped':
      return t('logPlaylistSkipped');
    case 'playlistReset':
      return t('logPlaylistReset');
    case 'license':
      return t('logLicense');
    case 'licenseFailed':
      return t('logLicenseFailed');
    case 'keyStatus':
      return t('logKeyStatus');
    case 'keyFile':
      return t('logKeyFile');
    case 'keyFileFailed':
      return t('logKeyFileFailed');
    case 'authRefused':
      return t('logAuthRefused');
    case 'trackSwitch':
      return t('logTrackSwitch');
    case 'trackFailed':
      return t('logTrackFailed');
    case 'adBreak':
      return t('logAdBreak');
    case 'periodChange':
      return t('logPeriodChange');
  }
}

function detail(entry: LogEntry, ladder: Rendition[]): string {
  switch (entry.kind) {
    case 'switch': {
      const describe = (index: number | null) => {
        if (index === null) return DASH;
        const r = ladder.find((x) => x.index === index && x.kind === entry.mediaKind);
        if (r?.height) return `${r.height}p ${formatBitrate(r.bitrate)}`;
        // A media playlist alone has no resolution or bitrate: name the rendition by its place.
        return r?.bitrate ? formatBitrate(r.bitrate) : `#${index + 1}`;
      };
      const arrow = entry.direction === 'down' ? '↓' : entry.direction === 'up' ? '↑' : '→';
      const manual = entry.manual ? ` · ${t('logSwitchManual')}` : '';
      return `${kindLabel(entry.mediaKind)} · ${describe(entry.from)} ${arrow} ${describe(entry.to)}${manual}`;
    }
    case 'stall':
      return t('logStallDetail', [formatMs(entry.durationMs), formatSeconds(entry.position)]);
    case 'error':
      return `${entry.category} · ${entry.code}${entry.status ? ` · HTTP ${entry.status}` : ''}`;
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
    case 'playlistStalled':
      return t('logPlaylistStalledDetail', [formatInt(entry.sequence), formatDuration(entry.stalledMs)]);
    case 'playlistSkipped':
      return t('logPlaylistSkippedDetail', [formatInt(entry.count), formatInt(entry.from), formatInt(entry.to)]);
    case 'playlistReset':
      return t('logPlaylistResetDetail', [formatInt(entry.from), formatInt(entry.to)]);
    case 'license':
      return [entry.system ? emeSystemName(entry.system) : null, formatDuration(entry.durationMs)].filter(Boolean).join(' · ');
    case 'licenseFailed':
      return [entry.system ? emeSystemName(entry.system) : null, entry.status ? `HTTP ${entry.status}` : t('licenseNoAnswer')].filter(Boolean).join(' · ');
    case 'keyStatus':
      return entry.status;
    case 'keyFile':
      return [t('logKeyFileDetail', formatInt(entry.index)), formatDuration(entry.durationMs)].join(' · ');
    case 'keyFileFailed':
      return entry.status ? `HTTP ${entry.status}` : t('licenseNoAnswer');
    case 'authRefused':
      return [`HTTP ${entry.status}`, entry.url ? shortPath(entry.url) : null].filter(Boolean).join(' · ');
    case 'trackSwitch':
      return [kindLabel(entry.trackKind), entry.label ?? t('subtitlesOff'), entry.durationMs === null ? null : formatDuration(entry.durationMs)].filter(Boolean).join(' · ');
    case 'trackFailed':
      return [kindLabel(entry.trackKind), entry.label, entry.detail].filter(Boolean).join(' · ');
    case 'adBreak':
      return [AD_SOURCE[entry.source], t('logAdBreakDetail', [formatSeconds(entry.start), entry.duration === null ? DASH : formatSeconds(entry.duration)])].join(' · ');
    case 'periodChange':
      return t('logPeriodChangeDetail', formatSeconds(entry.start));
  }
}

/** Newest first. Redraws only when the log, the ladder, the stall state or the timeline changes. */
export const EventLog = memo(function EventLog(props: Props) {
  const log = props.log.value;
  const ladder = props.ladder.value;
  const stalled = props.stalled.value;
  const focus = props.focus?.value ?? null;
  // Lines about a failed attempt that a retry brought: shown as recovered, as the error count leaves them out.
  const recovered = props.timeline ? recoveredLogIds(log, props.timeline.value) : new Set<number>();
  // The entry closest in time to the one asked for.
  let focusedId: number | null = null;
  if (focus) {
    let best = Infinity;
    for (const e of log) {
      const d = Math.abs(e.t - focus.t);
      if (d < best) {
        best = d;
        focusedId = e.id;
      }
    }
  }
  useEffect(() => {
    if (focusedId === null) return;
    document.getElementById(`log-${focusedId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [focus?.n]);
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
          <tr key={entry.id} id={`log-${entry.id}`} class={entry.id === focusedId ? 'focused' : undefined}>
            <td class="time">{formatClock(entry.t)}</td>
            <td>
              <span class={`pill ${recovered.has(entry.id) ? '' : pill(entry)}`}>{label(entry)}</span>
              {recovered.has(entry.id) && <span class="pill ok log-recovered">{t('logRecovered')}</span>}
            </td>
            <td>{detail(entry, ladder)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
});
