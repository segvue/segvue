import { memo } from '../lib/memo';
import { useState } from 'preact/hooks';
import { sortFindings, type Finding, type Inspection, type VariantReport } from '@segvue/core';
import { formatBitrate, formatInt, formatSeconds, DASH } from '../lib/format';
import { t, type MessageKey } from '../lib/i18n';
import { Icon } from './Icon';

interface Props {
  inspection: Inspection | null;
  running: boolean;
  canRun: boolean;
  onRun(): void;
}

const MESSAGE: Record<string, MessageKey> = {
  fetchFailed: 'checkFetchFailed',
  hlsNotPlaylist: 'checkHlsNotPlaylist',
  hlsNoVariants: 'checkHlsNoVariants',
  hlsMissingCodecs: 'checkHlsMissingCodecs',
  hlsMissingResolution: 'checkHlsMissingResolution',
  hlsMissingBandwidth: 'checkHlsMissingBandwidth',
  hlsAverageAboveBandwidth: 'checkHlsAverageAboveBandwidth',
  hlsDuplicateBandwidth: 'checkHlsDuplicateBandwidth',
  hlsNoIndependentSegments: 'checkHlsNoIndependentSegments',
  hlsTooManyVariants: 'checkHlsTooManyVariants',
  hlsMissingTargetDuration: 'checkHlsMissingTargetDuration',
  hlsEmptyPlaylist: 'checkHlsEmptyPlaylist',
  hlsSegmentOverTarget: 'checkHlsSegmentOverTarget',
  hlsTargetDurationMismatch: 'checkHlsTargetDurationMismatch',
  hlsSegmentCountMismatch: 'checkHlsSegmentCountMismatch',
  hlsDurationMismatch: 'checkHlsDurationMismatch',
  hlsMissingMediaGroup: 'checkHlsMissingMediaGroup',
  hlsIframeNotIframesOnly: 'checkHlsIframeNotIframesOnly',
  hlsRenditionDurationMismatch: 'checkHlsRenditionDurationMismatch',
  dashNotMpd: 'checkDashNotMpd',
  dashNoRepresentations: 'checkDashNoRepresentations',
  dashMissingCodecs: 'checkDashMissingCodecs',
  dashMissingBandwidth: 'checkDashMissingBandwidth',
  dashMissingResolution: 'checkDashMissingResolution',
  dashNoSegmentTemplate: 'checkDashNoSegmentTemplate',
  dashDuplicateBandwidth: 'checkDashDuplicateBandwidth',
  dashSegmentDurationMismatch: 'checkDashSegmentDurationMismatch',
  dashMultiPeriod: 'checkDashMultiPeriod',
  dashLiveNoAvailabilityStart: 'checkDashLiveNoAvailabilityStart',
  dashLiveNoUtcTiming: 'checkDashLiveNoUtcTiming',
  dashLiveNoUpdatePeriod: 'checkDashLiveNoUpdatePeriod',
  dashLiveDelay: 'checkDashLiveDelay',
};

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

function message(f: Finding, inspection: Inspection): string {
  const key = MESSAGE[f.code];
  if (!key) return f.code;
  const where =
    f.rendition ?? (f.variant === undefined ? t('inspectMaster') : variantLabel(inspection.variants[f.variant], f.variant, inspection.protocol));
  const v = f.values ?? {};
  switch (f.code) {
    case 'fetchFailed':
      return t(key, [where, v.status ? `HTTP ${v.status}` : t('networkError')]);
    case 'hlsDuplicateBandwidth':
      return t(key, [String(v.count), formatBitrate(Number(v.bandwidth))]);
    case 'hlsTooManyVariants':
      return t(key, [String(v.checked), String(v.total)]);
    case 'hlsSegmentOverTarget':
      return t(key, [where, String(v.count), String(v.target), String(v.max)]);
    case 'hlsTargetDurationMismatch':
      return t(key, String(v.values));
    case 'hlsSegmentCountMismatch':
      return t(key, [String(v.min), String(v.max)]);
    case 'hlsDurationMismatch':
      return t(key, String(v.diff));
    case 'hlsMissingMediaGroup':
      return t(key, [where, String(v.group)]);
    case 'hlsRenditionDurationMismatch':
      return t(key, [where, String(v.diff)]);
    case 'dashDuplicateBandwidth':
      return t(key, [String(v.count), formatBitrate(Number(v.bandwidth))]);
    case 'dashSegmentDurationMismatch':
      return t(key, String(v.values));
    case 'dashMultiPeriod':
      return t(key, String(v.count));
    case 'dashLiveDelay':
      return t(key, String(v.delay));
    default:
      return t(key, where);
  }
}

/** Pass a stable `onRun` so the panel skips rendering when nothing it shows changed. */
export const InspectionPanel = memo(function InspectionPanel({ inspection, running, canRun, onRun }: Props) {
  const findings = inspection ? sortFindings(inspection.findings) : [];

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
      {inspection && (
        <>
          {findings.length === 0 ? (
            <p class="check-ok">
              <Icon name="check" />
              {t('inspectNone')}
            </p>
          ) : (
            <ul class="findings">
              {findings.map((f, i) => (
                // Code and variant name a finding; the index only tells apart the rare repeat.
                <li key={`${f.code}:${f.variant ?? 'all'}:${i}`} class={`finding ${f.severity}`}>
                  <span class="sev">{t(SEVERITY[f.severity])}</span>
                  <span>{message(f, inspection)}</span>
                </li>
              ))}
            </ul>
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

          {/* A new check starts the raw view again at the master playlist. */}
          {inspection.raw.length > 0 && <RawPlaylists key={inspection.checkedAt} inspection={inspection} />}
        </>
      )}
    </div>
  );
});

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
