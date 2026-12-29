import type { ReadonlySignal } from '@preact/signals';
import type { RefObject } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { entryAnswer, problemCount, problemCountBetween, recoveredBy, timelineProblems, type Inspection, type MediaKind, type Rendition, type SampleColumns, type SegmentReport, type TimelineEntry, type TimelineProblem, type TimelineStall } from '@segvue/core';
import { memo } from '../lib/memo';
import { formatBitrate, formatBytes, formatClock, formatMs, formatRatio, formatSeconds, DASH } from '../lib/format';
import { t } from '../lib/i18n';

interface Props {
  timeline: ReadonlySignal<TimelineEntry[]>;
  stalls: ReadonlySignal<TimelineStall[]>;
  ladder: ReadonlySignal<Rendition[]>;
  samples: ReadonlySignal<SampleColumns>;
  inspection: Inspection | null;
  live: boolean;
  /** The session's stalls were only tiny ones (diagnosis.ts): listed, but not counted as problems. */
  tinyStalls: boolean;
  video: RefObject<HTMLVideoElement>;
  onShowLog(t: number): void;
  onExport(from: number, to: number): void;
}

type Zoom = 30 | 120 | 0;
type Pick = { entry: TimelineEntry } | { stall: TimelineStall } | null;

const isVideo = (kind: MediaKind) => kind === 'video' || kind === 'main' || kind === 'unknown';
const keyOf = (e: TimelineEntry) => `${e.kind}:${e.t}:${e.start}:${e.status}`;
const pos = (s: number) => formatClock(s * 1000);
const end = (e: TimelineEntry) => e.start + e.duration;

/** The playhead, from the video element's own clock. */
function usePlayhead(video: RefObject<HTMLVideoElement>): number | null {
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const tick = () => setAt(Number.isFinite(v.currentTime) ? v.currentTime : null);
    tick();
    v.addEventListener('timeupdate', tick);
    v.addEventListener('seeked', tick);
    return () => {
      v.removeEventListener('timeupdate', tick);
      v.removeEventListener('seeked', tick);
    };
  }, [video]);
  return at;
}

/** Sample value nearest to a session time (seconds), from the chart columns. */
function sampleAt(c: SampleColumns, tSec: number): { buffer: number | null; estimate: number | null } {
  let lo = 0;
  let hi = c.t.length - 1;
  if (hi < 0) return { buffer: null, estimate: null };
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((c.t[mid] as number) <= tSec) lo = mid;
    else hi = mid - 1;
  }
  return { buffer: c.bufferAhead[lo] ?? null, estimate: c.estimateMbps[lo] ?? null };
}

/**
 * The segment timeline: each request on the media timeline by kind and
 * quality, problems marked and reachable one by one, and the record of the
 * one picked. Draws only what lies in the visible span.
 */
export const TimelinePanel = memo(function TimelinePanel(props: Props) {
  const entries = props.timeline.value;
  const stalls = props.stalls.value;
  const ladder = props.ladder.value;
  const playhead = usePlayhead(props.video);
  const [zoom, setZoom] = useState<Zoom>(30);
  const [follow, setFollow] = useState(true);
  const [anchor, setAnchor] = useState(0);
  const [split, setSplit] = useState(false);
  const [only, setOnly] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [copied, setCopied] = useState(false);

  const problems = useMemo(() => timelineProblems(entries, stalls, { tinyStalls: props.tinyStalls }), [entries, stalls, props.tinyStalls]);
  const checked = useMemo(() => {
    const m = new Map<string, SegmentReport>();
    for (const s of props.inspection?.segments ?? []) if (s.status === 'ok') m.set(s.url, s);
    return m;
  }, [props.inspection]);

  // Video renditions, highest first, for row order, labels and shades.
  const videoLevels = useMemo(() => ladder.filter((r) => isVideo(r.kind)).sort((a, b) => b.bitrate - a.bitrate), [ladder]);
  const levelName = (level: number | null): string => {
    const r = ladder.find((x) => x.index === level);
    if (!r) return level === null ? DASH : `#${level + 1}`;
    return r.height ? `${r.height}p` : formatBitrate(r.bitrate);
  };
  const shade = (level: number | null): string => {
    const rank = videoLevels.findIndex((r) => r.index === level);
    if (rank < 0 || videoLevels.length < 2) return 'tl-q1';
    const share = rank / (videoLevels.length - 1);
    return share < 0.34 ? 'tl-q1' : share < 0.67 ? 'tl-q2' : 'tl-q3';
  };

  if (entries.length === 0) return <p class="hint">{t('tlEmpty')}</p>;

  // The whole session and the visible span, in media seconds.
  let first = Infinity;
  let last = -Infinity;
  for (const e of entries) {
    first = Math.min(first, e.start);
    last = Math.max(last, end(e));
  }
  // A span longer than the session shows the session.
  const span = zoom === 0 ? Math.max(1, last - first) : Math.min(zoom, Math.max(1, last - first));
  const followEnd = props.live || playhead === null ? last : Math.min(last, Math.max(playhead + span * 0.3, first + span));
  const to = zoom === 0 ? last : Math.min(last, Math.max(first + span, follow ? followEnd : anchor));
  const from = zoom === 0 ? first : to - span;
  const pct = (s: number) => ((s - from) / span) * 100;
  const visible = (a: number, b: number) => b > from && a < to;

  const go = (n: number) => {
    const p = problems[(n + problems.length) % problems.length];
    if (!p) return;
    const z = zoom === 0 ? 30 : zoom;
    setZoom(z);
    setFollow(false);
    setAnchor(p.at + z / 2);
    setPick(p.kind === 'stall' ? `stall:${p.stall.t}` : keyOf(p.entry));
    setSheet(true);
  };
  const current = problems.findIndex((p) => (p.kind === 'stall' ? `stall:${p.stall.t}` : keyOf(p.entry)) === pick);

  const cell = (e: TimelineEntry, extra: string) => {
    const k = keyOf(e);
    const isChecked = e.status === 'ok' && e.url !== null && checked.has(e.url);
    // A 425 the player gave up on asked ahead of the edge: no media, but not an error.
    const early = entryAnswer(e) === 'tooEarly';
    const cls = ['tl-cell', early ? 'tl-aborted' : `tl-${e.status}`, e.status === 'ok' ? (isVideo(e.kind) ? shade(e.level) : 'tl-q2') : '', isChecked ? 'tl-checked' : '', extra, k === pick ? 'picked' : '', only && e.status === 'ok' ? 'dim' : '']
      .filter(Boolean)
      .join(' ');
    const label = zoom === 30 && isVideo(e.kind) && e.status === 'ok' && !split ? levelName(e.level).replace(/p$/, '') : '';
    const mark = e.status === 'failed' && !early ? '✕' : isChecked ? '✓' : '';
    const stateName = early ? t('tlTooEarly') : e.status === 'failed' ? t('tlFailed') : e.status === 'aborted' ? t('tlAborted') : isChecked ? t('tlChecked') : t('tlStatusOk');
    return (
      <button
        key={k}
        type="button"
        class={cls}
        style={{ left: `${pct(Math.max(e.start, from))}%`, width: `${Math.max(0.4, pct(Math.min(end(e), to)) - pct(Math.max(e.start, from)))}%` }}
        aria-label={`${isVideo(e.kind) ? levelName(e.level) : ''} ${pos(e.start)} ${stateName}`}
        onClick={() => {
          setPick(k);
          setSheet(true);
        }}
      >
        {[label, mark].filter(Boolean).join(' ')}
      </button>
    );
  };
  const gapCell = (e: TimelineEntry) =>
    e.gapBefore !== null && visible(e.start - e.gapBefore, e.start) ? (
      <button
        key={`gap:${keyOf(e)}`}
        type="button"
        class={`tl-cell tl-gap${pick === `gap:${keyOf(e)}` ? ' picked' : ''}`}
        style={{ left: `${pct(Math.max(e.start - e.gapBefore, from))}%`, width: `${Math.max(0.6, (e.gapBefore / span) * 100)}%` }}
        aria-label={`${pos(e.start - e.gapBefore)} ${t('tlGap')}`}
        onClick={() => {
          setPick(`gap:${keyOf(e)}`);
          setSheet(true);
        }}
      />
    ) : null;

  // Rows: video merged (failed and abandoned requests as a strip at its foot) or one per quality, then audio and subtitles.
  const inView = entries.filter((e) => visible(e.start, end(e)));
  const rows: Array<{ name: string; sub: string; cells: preact.JSX.Element[] }> = [];
  const video = inView.filter((e) => isVideo(e.kind));
  if (!split) {
    rows.push({
      name: t('tlVideo'),
      sub: t('tlVideoSub'),
      cells: [
        ...video.filter((e) => e.status === 'ok').flatMap((e) => [gapCell(e), cell(e, '')]),
        ...video.filter((e) => e.status !== 'ok').map((e) => cell(e, 'tl-foot')),
      ].filter((c): c is preact.JSX.Element => c !== null),
    });
  } else {
    for (const r of videoLevels) {
      const mine = video.filter((e) => e.level === r.index);
      if (mine.length === 0) continue;
      rows.push({ name: levelName(r.index), sub: formatBitrate(r.bitrate), cells: mine.flatMap((e) => [gapCell(e), cell(e, '')]).filter((c): c is preact.JSX.Element => c !== null) });
    }
  }
  for (const [kind, name] of [['audio', t('tlAudio')], ['subtitle', t('tlSubtitles')]] as const) {
    const mine = inView.filter((e) => e.kind === kind);
    if (mine.length) rows.push({ name, sub: '', cells: mine.flatMap((e) => [gapCell(e), cell(e, e.status === 'ok' ? '' : 'tl-foot')]).filter((c): c is preact.JSX.Element => c !== null) });
  }

  // Lines: quality changes along the played video, stalls, and the playhead.
  const lines: Array<{ at: number; label: string; cls: string }> = [];
  const played = entries.filter((e) => isVideo(e.kind) && e.status === 'ok').sort((a, b) => a.start - b.start);
  for (let i = 1; i < played.length; i += 1) {
    const a = played[i - 1] as TimelineEntry;
    const b = played[i] as TimelineEntry;
    if (a.level !== b.level && b.start >= end(a) - 0.5 && visible(b.start, b.start)) lines.push({ at: b.start, label: t('tlFlagSwitch', levelName(b.level)), cls: 'tl-line-switch' });
  }
  for (const s of stalls) if (visible(s.position, s.position)) lines.push({ at: s.position, label: t('tlFlagStall', s.durationMs === null ? '…' : formatSeconds(s.durationMs / 1000)), cls: 'tl-line-stall' });
  if (playhead !== null && visible(playhead, playhead)) lines.push({ at: playhead, label: t('tlFlagNow'), cls: 'tl-line-now' });
  const showFlags = zoom !== 0 || span <= 180;

  const step = span <= 12 ? 2 : span <= 40 ? 10 : span <= 150 ? 30 : span <= 600 ? 60 : 300;
  const ticks: number[] = [];
  for (let x = Math.ceil(from / step) * step; x <= to; x += step) ticks.push(x);

  // The visible span in numbers, and the whole session with its problems.
  const visVideo = video.filter((e) => e.status === 'ok' && !e.part);
  const heads = visVideo.map(headroomOf).filter((h): h is number => h !== null);
  const avgHead = heads.length ? heads.reduce((a, b) => a + b, 0) / heads.length : null;
  const visProblems = problemCountBetween(problems, from, to);
  const whole = Math.max(1, last - first);

  // The record of the one picked.
  const picked: Pick = (() => {
    if (!pick) return null;
    if (pick.startsWith('stall:')) {
      const s = stalls.find((x) => `stall:${x.t}` === pick);
      return s ? { stall: s } : null;
    }
    const k = pick.startsWith('gap:') ? pick.slice(4) : pick;
    const e = entries.find((x) => keyOf(x) === k);
    return e ? { entry: e } : null;
  })();

  return (
    <div class="timeline">
      <div class="tl-toolbar">
        <div class="tl-seg" role="group" aria-label={t('tlZoom')}>
          {([30, 120, 0] as const).map((z) => (
            <button key={z} type="button" aria-pressed={zoom === z} class={zoom === z ? 'on' : ''} onClick={() => setZoom(z)}>
              {z === 30 ? t('tlZoom30') : z === 120 ? t('tlZoom120') : t('tlZoomAll')}
            </button>
          ))}
        </div>
        <button
          type="button"
          class={`tl-chip${follow ? ' on' : ''}`}
          aria-pressed={follow}
          onClick={() => {
            // Stopping keeps the span in view where it is.
            if (follow) setAnchor(to);
            setFollow(!follow);
          }}
        >
          {props.live ? t('tlFollowLive') : t('tlFollowPlay')}
        </button>
        {!follow && zoom !== 0 && (
          <span class="tl-pan">
            <button type="button" aria-label={t('tlEarlier')} onClick={() => setAnchor(Math.max(first + span, to - span / 2))}>
              ◀
            </button>
            <button type="button" aria-label={t('tlLater')} onClick={() => setAnchor(Math.min(last, to + span / 2))}>
              ▶
            </button>
          </span>
        )}
        <button type="button" class={`tl-chip${split ? ' on' : ''}`} aria-pressed={split} onClick={() => setSplit(!split)}>
          {split ? t('tlMerge') : t('tlSplit')}
        </button>
        <button type="button" class={`tl-chip${only ? ' on' : ''}`} aria-pressed={only} onClick={() => setOnly(!only)}>
          {t('tlOnlyProblems')}
        </button>
        <button type="button" class="small" onClick={() => props.onExport(from, to)}>
          {t('tlExport')}
        </button>
      </div>

      <div class="tl-overview">
        <div class="tl-overview-head">
          <strong>{t('tlSession', [pos(whole).replace(/\.\d$/, ''), String(problemCount(problems))])}</strong>
          <span class="tl-nav">
            <button type="button" class="small" disabled={problems.length === 0} onClick={() => go(current < 0 ? problems.length - 1 : current - 1)}>
              ◀ {t('tlPrev')}
            </button>
            <button type="button" class="small" disabled={problems.length === 0} onClick={() => go(current < 0 ? 0 : current + 1)}>
              {t('tlNext')} ▶
            </button>
          </span>
        </div>
        <div class="tl-strip">
          <div class="tl-window" style={{ left: `${((from - first) / whole) * 100}%`, width: `${Math.min(100, (span / whole) * 100)}%` }} aria-hidden="true" />
          {problems.map((p, n) => (
            <button
              key={`${p.kind}:${p.at}:${n}`}
              type="button"
              class={`tl-mark tl-mark-${p.kind}${'minor' in p && p.minor ? ' minor' : ''}`}
              style={{ left: `calc(${((p.at - first) / whole) * 100}% - 6px)` }}
              aria-label={`${problemName(p)} ${pos(p.at)}`}
              onClick={() => go(n)}
            />
          ))}
        </div>
        <div class="tl-range">{t('tlRange', [`${pos(from)}–${pos(to)}`, String(visVideo.length), String(visProblems), formatRatio(avgHead)])}</div>
      </div>

      <div class="tl-body">
        <div class="tl-main">
          <ul class="tl-legend">
            <li><span class="tl-sw tl-ok tl-q1" />{t('tlGot')}</li>
            <li><span class="tl-sw tl-ok tl-q1 tl-checked">✓</span>{t('tlChecked')}</li>
            <li><span class="tl-sw tl-failed">✕</span>{t('tlFailed')}</li>
            <li><span class="tl-sw tl-aborted" />{t('tlAborted')}</li>
            <li><span class="tl-sw tl-gap" />{t('tlGap')}</li>
            <li><span class="tl-sw tl-blank" />{t('tlBlank')}</li>
          </ul>
          <div class="tl-grid">
            <div class="tl-row tl-flags">
              <span class="tl-axis-label">{`${pos(from)}–${pos(to)}`}</span>
              <div class="tl-track-flags">
                {showFlags &&
                  lines.map((l) => (
                    // Near an edge the label leans inward so it isn't cut off.
                    <span
                      key={`${l.cls}:${l.at}`}
                      class={`tl-flag ${l.cls}`}
                      style={{ left: `${pct(l.at)}%`, transform: `translateX(${pct(l.at) > 88 ? -100 : pct(l.at) < 12 ? 0 : -50}%)` }}
                    >
                      {l.label}
                    </span>
                  ))}
              </div>
            </div>
            <div class="tl-rows">
              {rows.map((r) => (
                <div class="tl-row" key={r.name}>
                  <div class="tl-name">
                    {r.name}
                    {r.sub && <small>{r.sub}</small>}
                  </div>
                  <div class="tl-track">{r.cells}</div>
                </div>
              ))}
              <div class="tl-lines" aria-hidden="true">
                {lines.map((l) => (
                  <div key={`${l.cls}:${l.at}`} class={`tl-line ${l.cls}`} style={{ left: `${pct(l.at)}%` }} />
                ))}
              </div>
            </div>
            <div class="tl-row tl-ticks">
              <span />
              <div class="tl-track-ticks">
                {ticks.map((x) => (
                  <span key={x} style={{ left: `${pct(x)}%` }}>
                    {pos(x).replace(/\.\d$/, '')}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>

        <aside class={`tl-detail${sheet ? '' : ' closed'}`} aria-label={t('tlPick')}>
          {picked ? (
            <Detail
              picked={picked}
              gap={pick?.startsWith('gap:') ?? false}
              entries={entries}
              problems={problems}
              samples={props.samples.value}
              checked={checked}
              levelName={levelName}
              copied={copied}
              onCopy={(url) => {
                void navigator.clipboard?.writeText(url).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                });
              }}
              onShowLog={props.onShowLog}
              onClose={() => setSheet(false)}
            />
          ) : (
            <p class="hint">{t('tlPick')}</p>
          )}
        </aside>
      </div>
    </div>
  );
});

function problemName(p: TimelineProblem): string {
  return p.kind === 'tooEarly' ? t('tlTooEarly') : p.kind === 'failed' ? t('tlFailed') : p.kind === 'aborted' ? t('tlAborted') : p.kind === 'gap' ? t('tlGap') : t('tlStatusStall');
}

function Detail(props: {
  picked: NonNullable<Pick>;
  gap: boolean;
  entries: TimelineEntry[];
  problems: TimelineProblem[];
  samples: SampleColumns;
  checked: Map<string, SegmentReport>;
  levelName(level: number | null): string;
  copied: boolean;
  onCopy(url: string): void;
  onShowLog(t: number): void;
  onClose(): void;
}) {
  const { picked, levelName } = props;
  const at = 'stall' in picked ? picked.stall.t : picked.entry.t;
  const then = sampleAt(props.samples, at / 1000);
  const close = (
    <button type="button" class="tl-sheet-close" aria-label={t('tlClose')} onClick={props.onClose}>
      ✕
    </button>
  );
  const context = [
    { k: t('tlBuffer'), v: formatSeconds(then.buffer) },
    { k: t('tlEstimate'), v: formatBitrate(then.estimate === null ? null : then.estimate * 1e6) },
  ];

  if ('stall' in picked) {
    const s = picked.stall;
    const before = props.problems.filter((p) => p.kind !== 'stall' && p.at <= s.position && p.at >= s.position - 10).map(problemName);
    return (
      <>
        <div class="tl-detail-head">
          <strong>{t('tlDetailStall', [pos(s.position), s.durationMs === null ? '…' : formatSeconds(s.durationMs / 1000)])}</strong>
          {close}
        </div>
        <span class="pill warn">{t('tlStatusStall')}</span>
        <dl class="tl-facts">
          {context.map((f) => (
            <div key={f.k}>
              <dt>{f.k}</dt>
              <dd>{f.v}</dd>
            </div>
          ))}
        </dl>
        <p class="tl-note">
          {t('tlNoteStall')} {before.length > 0 && t('tlNoteBefore', [...new Set(before)].join(', '))}
        </p>
        <p class="tl-url muted">{t('tlNoUrl')}</p>
        <div class="tl-actions">
          <button type="button" class="primary" onClick={() => props.onShowLog(s.t)}>
            {t('tlShowLog')}
          </button>
        </div>
      </>
    );
  }

  const e = picked.entry;
  const kind = isVideo(e.kind) ? levelName(e.level) : e.kind === 'audio' ? t('tlAudio') : t('tlSubtitles');
  const report = e.url ? props.checked.get(e.url) : undefined;
  const retried = recoveredBy(e, props.entries);
  const badge = props.gap
    ? { cls: '', text: t('tlStatusGap', formatSeconds(e.gapBefore)) }
    : entryAnswer(e) === 'tooEarly'
      ? { cls: 'warn', text: t('tlStatusHttp', String(e.httpStatus)) }
      : e.status === 'failed'
      ? { cls: 'danger', text: e.httpStatus ? t('tlStatusHttp', String(e.httpStatus)) : t('tlStatusFailed') }
      : e.status === 'aborted'
        ? { cls: 'warn', text: t('tlStatusAborted') }
        : { cls: 'ok', text: report ? t('tlChecked') : t('tlStatusOk') };
  const note = props.gap
    ? t('tlNoteGap', formatSeconds(e.gapBefore))
    : e.status !== 'ok'
      ? retried
        ? t('tlNoteRetried', isVideo(retried.kind) ? levelName(retried.level) : kind)
        : t('tlNoteNotRetried')
      : report
        ? report.keyframeStart === false
          ? t('tlNoteCheckedNoKey')
          : t('tlNoteChecked')
        : t('tlNoteUnchecked');
  const facts = [
    { k: t('tlSize'), v: formatBytes(e.bytes) },
    { k: t('tlTtfb'), v: formatMs(e.ttfbMs) },
    { k: t('tlDownload'), v: formatMs(e.downloadMs) },
    { k: t('tlHeadroom'), v: headroomOf(e) !== null ? formatRatio(headroomOf(e) as number) : DASH },
    ...context,
  ];
  return (
    <>
      <div class="tl-detail-head">
        <strong>{t('tlDetailTitle', [kind, e.sn === null ? DASH : String(e.sn), pos(e.start), formatSeconds(e.duration)])}</strong>
        {close}
      </div>
      <span class={`pill ${badge.cls}`}>{badge.text}</span>
      <dl class="tl-facts">
        {facts.map((f) => (
          <div key={f.k}>
            <dt>{f.k}</dt>
            <dd>{f.v}</dd>
          </div>
        ))}
      </dl>
      <p class="tl-note">{note}</p>
      {e.url && (
        <code class="tl-url" title={e.url}>
          {e.url}
        </code>
      )}
      <div class="tl-actions">
        {e.url && (
          <button type="button" onClick={() => props.onCopy(e.url as string)}>
            {props.copied ? t('tlCopied') : t('tlCopy')}
          </button>
        )}
        <button type="button" class="primary" onClick={() => props.onShowLog(e.t)}>
          {t('tlShowLog')}
        </button>
      </div>
    </>
  );
}

/** The segment's headroom as the summary counts it; sessions exported earlier carry none, so it is worked out the old way. */
function headroomOf(e: TimelineEntry): number | null {
  if (e.headroom !== undefined) return e.headroom;
  return e.status === 'ok' && !e.part && e.downloadMs > 0 ? (e.duration * 1000) / e.downloadMs : null;
}
