import { useState } from 'preact/hooks';
import type { Assessment, Place, ReportFinding, ReportReading, ShareReport, Summary, Verdict as VerdictData, VerdictFinding as Finding, VerdictLine as Line, VerdictState } from '@segvue/core';
import { rebufferRatio } from '@segvue/core';
import { formatBitrate, formatDuration, formatInt, formatPercent, formatResolution, formatSeconds, splitUnit } from '../lib/format';
import { t, type MessageKey } from '../lib/i18n';
import { formatValue, GOAL_LABEL } from './GuidePanel';
import { Icon } from './Icon';

const PLACE_KEY: Record<Place, MessageKey> = {
  address: 'vPlaceAddress',
  auth: 'vPlaceAuth',
  access: 'vPlaceAccess',
  packager: 'vPlacePackager',
  origin: 'vPlaceOrigin',
  cdn: 'vPlaceCdn',
  network: 'vPlaceNetwork',
  drm: 'vPlaceDrm',
  ads: 'vPlaceAds',
  player: 'vPlacePlayer',
  device: 'vPlaceDevice',
};

export function lineText(line: Line): string {
  return t(line.message as MessageKey, line.values.map(formatValue));
}

const places = (list: readonly Place[]) => list.map((p) => t(PLACE_KEY[p])).join(', ');

/** The headline when nothing was found: waiting, can't tell, or all good. */
const quietKey = (state: VerdictData['state']): MessageKey => (state === 'waiting' ? 'vWaiting' : state === 'unknown' ? 'vUnknown' : 'vAllGood');

/** The chip's words: a live stream about to run dry says so rather than just "problem". */
export function chipKey(state: VerdictData['state'], soon: boolean): MessageKey {
  if (state === 'failed') return 'vStateFailed';
  if (state === 'waiting') return 'vStateWaiting';
  if (state === 'unknown') return 'vStateUnknown';
  if (state === 'ok') return 'vStateOk';
  if (soon) return 'vStateSoon';
  return state === 'bad' ? 'vStateBad' : 'vStateWarn';
}

/** On the player page, a live manifest that stopped while the buffer still plays. */
export const aboutToStall = (verdict: VerdictData, s: Summary): boolean => verdict.findings[0]?.id === 'liveStalled' && s.stallCount === 0 && s.bufferAhead !== null;

/** The findings part of a report's text: what, where, why, what to try. */
export function findingsText(verdict: { state: VerdictState; findings: ReadonlyArray<Finding | ReportFinding> }, fullUrls: boolean): string[] {
  const lines: string[] = [];
  if (verdict.findings.length === 0) lines.push(t(quietKey(verdict.state)), '');
  for (const f of verdict.findings) {
    lines.push(`[${t(f.level === 'bad' ? 'vStateBad' : 'vStateWarn')}] ${lineText(f.headline)}`);
    if (f.impact) lines.push(lineText(f.impact));
    if (f.suspects.length) lines.push(t('vSuspects', places(f.suspects)));
    if (f.cleared.length) lines.push(t('vCleared', places(f.cleared)));
    for (const e of f.evidence) lines.push(`- ${lineText(e)}${e.text ? `: ${fullUrls ? e.text : e.text.replace(/[?#].*$/, '')}` : ''}`);
    if (f.actions.length) lines.push(`${t('vTry')}:`, ...f.actions.map((a, i) => `${i + 1}. ${t(a as MessageKey)}`));
    lines.push('');
  }
  return lines;
}

const CHIP_TONE: Record<VerdictData['state'], string> = { failed: 'danger', bad: 'danger', warn: 'warn', ok: '', waiting: '', unknown: 'warn' };

const SOURCE_LINE = (r: ShareReport): string => (r.source === 'player' ? t('rpSourcePlayer', r.engine || 'SegVue') : r.source === 'page' ? t('rpSourcePage') : t('rpSourceDevtools'));

const readingTitle = (r: ReportReading): string => t(r.kind === 'playback' ? 'rpPlayback' : 'rpNetwork', t(GOAL_LABEL[r.goal]));

/** The window a reading covers, as its own line: when it began and over how long, or how long only when its start isn't known. */
const windowLine = (r: ReportReading): string[] =>
  r.observed === null ? [] : [r.observed.startedAt !== null ? t('rpSpan', [new Date(r.observed.startedAt).toISOString(), formatDuration(r.observed.spanMs)]) : t('rpSpanOnly', formatDuration(r.observed.spanMs))];

const basisLine = (r: ReportReading): string =>
  r.kind === 'playback' ? t('rpBasisPlayback', [formatInt(r.basis.segments), formatInt(r.basis.stalls ?? 0)]) : t('rpBasisNetwork', [formatInt(r.basis.requests ?? 0), formatInt(r.basis.segments)]);

/**
 * A report as plain text to share (a ticket, a chat): where it was observed, each verdict with the window it covers, the
 * goal it was read against and the evidence it rests on, the manifest check, and `figures` (a line of key figures, when
 * the page has one). No address in it keeps its query or fragment, and it gives no overall score.
 */
export function reportText(r: ShareReport, figures?: string): string {
  const lines = [`${t('rpTitle')} · ${new Date().toISOString()}`, SOURCE_LINE(r)];
  if (r.address) lines.push(t('rpAddress', r.address));
  // With one reading its own window says it all; with more, the time from the first start to the last end comes first.
  const placed = r.readings.filter((reading) => reading.observed?.startedAt != null).length;
  if (placed > 1 && r.startedAt !== null && r.elapsedMs !== null) lines.push(t('rpElapsed', [new Date(r.startedAt).toISOString(), formatDuration(r.elapsedMs)]));
  for (const reading of r.readings) lines.push('', `## ${readingTitle(reading)}`, ...windowLine(reading), basisLine(reading), '', ...findingsText(reading, false));
  if (figures) lines.push(figures, '');
  lines.push(
    r.check
      ? t('rpCheck', [new Date(r.check.checkedAt).toISOString(), formatInt(r.check.errors), formatInt(r.check.warnings), formatInt(r.check.info), formatInt(r.check.segments)])
      : t('rpNoCheck'),
    t('rpNoScore'),
  );
  return lines.join('\n');
}

/** The player page's key figures, one line, for its report. */
export function playerFigures(s: Summary): string {
  const ratio = rebufferRatio(s);
  return `${t('vCopyFigures')}: ${t('kFirstFrame')} ${formatDuration(s.startupMs)}, ${t('kStalls')} ${s.stallCount} (${formatDuration(s.totalStallMs)}${ratio !== null ? `, ${formatPercent(ratio)}` : ''}), ${t('kQuality')} ${formatResolution(s.videoWidth, s.videoHeight)} ${formatBitrate(s.avgPlayedBitrate)}${s.live ? `, ${t('kLatency')} ${formatSeconds(s.liveLatency)}` : ''}`;
}

function FindingBody({ f }: { f: Finding }) {
  return (
    <>
      {f.impact && <p class="verdict-impact">{lineText(f.impact)}</p>}
      {(f.suspects.length > 0 || f.cleared.length > 0) && (
        <p class="verdict-places">
          {f.suspects.length > 0 && <span class="suspects">{t('vSuspects', places(f.suspects))}</span>}
          {f.cleared.length > 0 && <span class="cleared">{t('vCleared', places(f.cleared))}</span>}
        </p>
      )}
      {f.evidence.length > 0 && (
        <ul class="verdict-evidence">
          {f.evidence.map((e) => (
            <li key={e.message}>
              {lineText(e)}
              {e.text && <code>{e.text}</code>}
            </li>
          ))}
        </ul>
      )}
      {f.actions.length > 0 && (
        <div class="verdict-try">
          <h4>{t('vTry')}</h4>
          <ol>
            {f.actions.map((a) => (
              <li key={a}>{t(a as MessageKey)}</li>
            ))}
          </ol>
        </div>
      )}
    </>
  );
}

interface Props {
  verdict: VerdictData;
  /** The evidence as plain text, built when Copy is pressed. */
  copyText: () => string;
  /** What the verdict rests on, under it. */
  basis: string;
  soon?: boolean;
  /** Shown inside the verdict when the failure needs SegVue to be allowed on a site. */
  access?: preact.ComponentChildren;
  /** More buttons beside Copy, such as a request filter. */
  actions?: preact.ComponentChildren;
  onTimeline?: () => void;
  onFigures?: () => void;
}

/**
 * The verdict first: one sentence on what is wrong, where it likely comes
 * from, the figures that point there and what to try.
 */
export function VerdictBanner({ verdict, copyText, basis, soon = false, access, actions, onTimeline, onFigures }: Props) {
  const [copied, setCopied] = useState(false);
  const [top, ...rest] = verdict.findings;
  const tone = CHIP_TONE[verdict.state];
  const copy = () => {
    void navigator.clipboard.writeText(copyText()).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };
  return (
    <section class={`verdict${tone ? ` verdict-${tone}` : ''}`} aria-label={t('guideTitle')} aria-live="polite">
      <span class={`pill${tone ? ` ${tone}` : ''} verdict-chip`}>
        {verdict.state === 'ok' ? <Icon name="check" size={12} /> : verdict.state !== 'waiting' && <Icon name="alert" size={12} />}
        {t(chipKey(verdict.state, soon))}
      </span>
      <h2 class="verdict-headline">{top ? lineText(top.headline) : t(quietKey(verdict.state))}</h2>
      {top && <FindingBody f={top} />}
      {access}
      {rest.length > 0 && (
        <div class="verdict-other">
          <h4>{t('vOther')}</h4>
          {rest.map((f) => (
            <details key={f.id} class="verdict-more">
              <summary>
                <span class={`pill ${f.level === 'bad' ? 'danger' : 'warn'}`}>{t(f.level === 'bad' ? 'vStateBad' : 'vStateWarn')}</span>
                {lineText(f.headline)}
              </summary>
              <FindingBody f={f} />
            </details>
          ))}
        </div>
      )}
      <div class="verdict-actions">
        {verdict.state !== 'waiting' && (
          <button type="button" class="small primary" onClick={copy}>
            <Icon name="copy" size={14} />
            {copied ? t('vCopied') : t('vCopy')}
          </button>
        )}
        {actions}
        {onTimeline && verdict.state !== 'failed' && verdict.state !== 'waiting' && (
          <button type="button" class="small" onClick={onTimeline}>
            {t('vShowTimeline')}
          </button>
        )}
        {onFigures && (
          <button type="button" class="small ghost" onClick={onFigures}>
            {t('vWhy')}
          </button>
        )}
      </div>
      <p class="verdict-basis">{basis}</p>
    </section>
  );
}

interface Kpi {
  id: string;
  label: string;
  value: string;
  /** Shown as one piece, not split into number and unit. */
  whole?: boolean;
  sub?: string;
  level?: 'warn' | 'bad';
}

/** What the viewer got: the first frame, stalls, the picture, and live delay or buffer. */
export function viewerKpis(s: Summary, verdict: VerdictData, levels: Assessment['levels']): Kpi[] {
  const out: Kpi[] = [];
  const preloaded = s.startupMs !== null && s.firstFrameMs !== null && s.firstFrameMs - s.startupMs > 500;
  out.push({
    id: 'startup',
    label: t('kFirstFrame'),
    value: s.startupMs === null ? (s.startupState === 'waiting' ? t('startupWaiting') : '–') : formatDuration(s.startupMs),
    whole: s.startupMs === null,
    // A few milliseconds means the picture was already buffered when Play was pressed, not a fast server.
    sub: preloaded ? t('kFirstFrameLoaded', formatDuration(s.firstFrameMs)) : s.startupMs !== null && s.startupMs < 50 ? t('kFirstFrameReady') : undefined,
    level: levels.startup,
  });
  const soon = verdict.findings.find((f) => f.id === 'liveStalled');
  if (soon && s.stallCount === 0 && s.bufferAhead !== null) {
    out.push({ id: 'stalls', label: t('kStallIn'), value: formatSeconds(s.bufferAhead), sub: t('kStallInSub'), level: soon.level });
  } else {
    const ratio = rebufferRatio(s);
    out.push({
      id: 'stalls',
      label: t('kStalls'),
      value: String(s.stallCount),
      sub: s.stallCount > 0 ? t('kStallsSub', [formatDuration(s.totalStallMs), formatPercent(ratio)]) : undefined,
      level: levels.stalls ?? levels.stallTime,
    });
  }
  out.push({
    id: 'quality',
    label: t('kQuality'),
    value: s.videoHeight ? `${s.videoHeight}p` : formatResolution(s.videoWidth, s.videoHeight),
    whole: true,
    sub: s.avgPlayedBitrate !== null ? formatBitrate(s.avgPlayedBitrate) : undefined,
    level: levels.downswitches ?? levels.playedBitrate,
  });
  if (s.live) {
    out.push({
      id: 'latency',
      label: t('kLatency'),
      value: formatSeconds(s.liveLatency),
      sub: s.targetLatency !== null ? t('kLatencyTarget', formatSeconds(s.targetLatency)) : undefined,
      level: levels.latency,
    });
  } else {
    out.push({ id: 'buffer', label: t('kBuffer'), value: formatSeconds(s.bufferAhead), level: levels.buffer });
  }
  return out;
}

export function ViewerKpis({ items, startupAction }: { items: Kpi[]; startupAction?: preact.ComponentChildren }) {
  return (
    <dl class="kpis">
      {items.map((k) => {
        const { number, unit } = k.whole ? { number: k.value, unit: '' } : splitUnit(k.value);
        return (
          <div key={k.id} class={`kpi${k.level ? ` kpi-${k.level}` : ''}`} id={`kpi-${k.id}`}>
            <dt>
              {k.level && <Icon name="alert" size={12} />}
              {k.label}
            </dt>
            <dd class="kpi-value">
              <span class={`metric-value${k.whole && k.id === 'startup' ? ' kpi-word' : ''}`}>{number}</span>
              {unit && <span class="metric-unit">{unit}</span>}
            </dd>
            {k.sub && <dd class="kpi-sub">{k.sub}</dd>}
            {k.id === 'startup' && startupAction && <dd class="metric-action">{startupAction}</dd>}
          </div>
        );
      })}
    </dl>
  );
}
