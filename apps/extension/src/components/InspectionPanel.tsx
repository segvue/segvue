import { memo } from '../lib/memo';
import { useState } from 'preact/hooks';
import { CHECKS, sortFindings, type CheckArg, type Finding, type Inspection, type SegmentReport, type TrackReport, type VariantReport } from '@segvue/core';
import { formatBitrate, formatInt, formatNumber1, formatSeconds, DASH } from '../lib/format';
import { t, type MessageKey } from '../lib/i18n';
import { Icon } from './Icon';

interface Props {
  inspection: Inspection | null;
  /** Findings from the player itself (cross-origin reads), shown with or without a manifest check. */
  extra?: readonly Finding[];
  running: boolean;
  canRun: boolean;
  onRun(): void;
}

const SEVERITY: Record<Finding['severity'], MessageKey> = {
  error: 'severityError',
  warning: 'severityWarning',
  info: 'severityInfo',
};

function variantLabel(v: VariantReport | undefined, index: number, protocol: Inspection['protocol']): string {
  const parts = [v?.height ? `${v.height}p` : null, v?.bandwidth ? formatBitrate(v.bandwidth) : null].filter(Boolean);
  const noun = protocol === 'dash' ? t('inspectRepresentation') : t('inspectVariant');
  return `${noun} ${index + 1}${parts.length ? ` (${parts.join(', ')})` : ''}`;
}

/** A finding's text, from the check table: its message and the values it shows, in order. */
function message(f: Finding, inspection: Inspection | null): string {
  const spec = CHECKS[f.code];
  if (!spec) return f.code;
  const where =
    f.rendition ??
    (f.variant === undefined || !inspection ? t('inspectMaster') : variantLabel(inspection.variants[f.variant], f.variant, inspection.protocol));
  const v = f.values ?? {};
  const args = spec.args.map((arg: CheckArg) => {
    if (arg.kind === 'where') return where;
    const value = v[arg.value];
    if (arg.kind === 'bitrate') return formatBitrate(Number(value));
    if (arg.kind === 'httpStatus') return value ? `HTTP ${value}` : t('networkError');
    return String(value ?? '');
  });
  return t(spec.message as MessageKey, args);
}

const NONE: readonly Finding[] = [];

function FindingList({ findings, inspection }: { findings: readonly Finding[]; inspection: Inspection | null }) {
  return (
    <ul class="findings">
      {findings.map((f, i) => (
        // Code and variant name a finding; the index only tells apart the rare repeat.
        <li key={`${f.code}:${f.variant ?? 'all'}:${i}`} class={`finding ${f.severity}`}>
          <span class="sev">{t(SEVERITY[f.severity])}</span>
          <span>{message(f, inspection)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Pass a stable `onRun` so the panel skips rendering when nothing it shows changed. */
export const InspectionPanel = memo(function InspectionPanel({ inspection, extra = NONE, running, canRun, onRun }: Props) {
  const findings = sortFindings([...(inspection?.findings ?? []), ...extra]);

  return (
    <div class="inspection">
      <div class="panel-head">
        <h2>{t('sectionInspect')}</h2>
        <button type="button" class="small" disabled={!canRun || running} onClick={onRun}>
          {running ? <span class="spinner" /> : <Icon name={inspection ? 'refresh' : 'search'} size={14} />}
          {running ? t('inspectRunning') : inspection ? t('inspectRerun') : t('inspectRun')}
        </button>
      </div>
      {!inspection && <p class="hint">{t('inspectHint')}</p>}
      {!inspection && findings.length > 0 && <FindingList findings={findings} inspection={null} />}
      {inspection && (
        <>
          {findings.length === 0 ? (
            <p class="check-ok">
              <Icon name="check" />
              {t('inspectNone')}
            </p>
          ) : (
            <FindingList findings={findings} inspection={inspection} />
          )}

          {inspection.variants.length > 0 && (
            <div class="table-wrap">
            <table class="variants">
              <caption>{t('inspectVariants')}</caption>
              <thead>
                <tr>
                  <th class="num">#</th>
                  <th>{t('ladderResolution')}</th>
                  <th class="num">{t('ladderBitrate')}</th>
                  <th class="num">{t('inspectSegments')}</th>
                  <th class="num">{t('inspectLength')}</th>
                  <th class="num">{t('inspectTarget')}</th>
                  <th class="num">{t('inspectMaxSegment')}</th>
                </tr>
              </thead>
              <tbody>
                {inspection.variants.map((v, i) => (
                  <tr key={i} class={v.status === 'failed' ? 'warn' : ''}>
                    <td class="num">{i + 1}</td>
                    <td>{v.width && v.height ? `${v.width}×${v.height}` : DASH}</td>
                    <td class="num">{formatBitrate(v.bandwidth)}</td>
                    <td class="num">
                      {v.status === 'failed' ? t('inspectFailed') : v.segmentCount === null ? DASH : formatInt(v.segmentCount)}
                    </td>
                    <td class="num">{v.live ? t('inspectLive') : formatSeconds(v.totalDuration)}</td>
                    <td class="num">{formatSeconds(v.targetDuration)}</td>
                    <td class="num">{formatSeconds(v.maxSegmentDuration)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}

          {inspection.renditions.length > 0 && (
            <div class="table-wrap">
              <table class="variants">
                <caption>{t('inspectRenditions')}</caption>
                <thead>
                  <tr>
                    <th>{t('inspectRenditionType')}</th>
                    <th>{t('inspectRenditionName')}</th>
                    <th class="num">{t('inspectSegments')}</th>
                    <th class="num">{t('inspectLength')}</th>
                    <th class="num">{t('inspectTarget')}</th>
                  </tr>
                </thead>
                <tbody>
                  {inspection.renditions.map((r) => (
                    <tr key={r.url} class={r.status === 'failed' ? 'warn' : ''}>
                      <td>{r.type}</td>
                      <td>{r.label}</td>
                      <td class="num">{r.status === 'failed' ? t('inspectFailed') : r.segmentCount === null ? DASH : formatInt(r.segmentCount)}</td>
                      <td class="num">{r.live ? t('inspectLive') : formatSeconds(r.totalDuration)}</td>
                      <td class="num">{formatSeconds(r.targetDuration)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {inspection.tracks && inspection.tracks.length > 0 && <TrackTable tracks={inspection.tracks} />}

          {inspection.segments && inspection.segments.length > 0 && <SegmentTable inspection={inspection} segments={inspection.segments} />}

          {/* A new check starts the raw view again at the master playlist. */}
          {inspection.raw.length > 0 && <RawPlaylists key={inspection.checkedAt} inspection={inspection} />}
        </>
      )}
    </div>
  );
});

const TRACK_TYPE: Record<TrackReport['type'], MessageKey> = { audio: 'kindAudio', subtitles: 'trackSubtitles', captions: 'trackCaptions' };

/** Audio, subtitle and caption tracks the manifest lists, with what a player uses to choose among them. */
function TrackTable({ tracks }: { tracks: readonly TrackReport[] }) {
  return (
    <div class="table-wrap">
      <table class="variants tracks-table">
        <caption>{t('inspectTracks')}</caption>
        <thead>
          <tr>
            <th>{t('inspectRenditionType')}</th>
            <th>{t('inspectRenditionName')}</th>
            <th>{t('inspectLanguage')}</th>
            <th>{t('inspectGroup')}</th>
            <th>{t('inspectTrackFlags')}</th>
          </tr>
        </thead>
        <tbody>
          {tracks.map((track, i) => (
            <tr key={i}>
              <td>{t(TRACK_TYPE[track.type])}</td>
              <td>{track.name || DASH}</td>
              <td>{track.language ?? DASH}</td>
              <td class="mono">{track.group}</td>
              <td>
                {[
                  track.default ? t('trackDefault') : null,
                  track.autoselect ? t('trackAutoselect') : null,
                  track.forced ? t('trackForced') : null,
                  track.channels ? t('trackChannels', track.channels) : null,
                  track.format,
                  ...track.roles,
                ]
                  .filter(Boolean)
                  .join(' · ') || DASH}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const CONTAINER: Record<SegmentReport['container'], string> = { ts: 'TS', fmp4: 'fMP4', unknown: DASH };

/** What was really inside the segments that were downloaded. */
function SegmentTable({ inspection, segments }: { inspection: Inspection; segments: readonly SegmentReport[] }) {
  return (
    <div class="table-wrap">
      <table class="variants segments">
        <caption>{t('inspectSegmentsRead')}</caption>
        <thead>
          <tr>
            <th>{inspection.protocol === 'dash' ? t('inspectRepresentation') : t('inspectVariant')}</th>
            <th class="num">{t('inspectSequence')}</th>
            <th>{t('inspectContainer')}</th>
            <th>{t('ladderCodecs')}</th>
            <th class="num">{t('inspectStart')}</th>
            <th class="num">{t('inspectLength')}</th>
            <th>{t('inspectKeyframe')}</th>
          </tr>
        </thead>
        <tbody>
          {segments.map((s) => {
            const off = s.duration !== null && Math.abs(s.duration - s.listedDuration) > Math.max(0.25, s.listedDuration * 0.1);
            return (
              <tr key={`${s.variant}:${s.sequence}`} class={s.status === 'ok' && s.keyframeStart !== false && !off ? '' : 'warn'}>
                <td class="num">{s.variant + 1}</td>
                <td class="num">{s.sequence}</td>
                <td>{s.status === 'failed' ? t('inspectFailed') : CONTAINER[s.container]}</td>
                <td class="codecs">{s.codecs.join(', ') || DASH}</td>
                <td class="num">{s.start === null ? DASH : formatNumber1(s.start)}</td>
                <td class="num" title={t('inspectListedLength', formatSeconds(s.listedDuration))}>
                  {s.duration === null ? DASH : `${formatNumber1(s.duration)} / ${formatNumber1(s.listedDuration)}`}
                </td>
                <td>{s.keyframeStart === null ? DASH : s.keyframeStart ? t('inspectYes') : t('inspectNo')}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The playlists as fetched, one at a time. */
function RawPlaylists({ inspection }: { inspection: Inspection }) {
  const [rawIndex, setRawIndex] = useState(0);
  const raw = inspection.raw[Math.min(rawIndex, inspection.raw.length - 1)];
  if (!raw) return null;
  return (
    <details class="raw">
      <summary>{t('inspectRaw')}</summary>
      {inspection.raw.length > 1 && (
        <select value={rawIndex} onChange={(e) => setRawIndex(Number(e.currentTarget.value))}>
          {inspection.raw.map((r, i) => (
            <option key={i} value={i}>
              {r.label === 'master' ? t('inspectMaster') : variantLabel(inspection.variants[r.label], r.label, inspection.protocol)}
            </option>
          ))}
        </select>
      )}
      <p class="hint raw-url">{raw.url}</p>
      <pre>{raw.text}</pre>
      {raw.truncated && <p class="hint">{t('inspectTruncated')}</p>}
    </details>
  );
}
