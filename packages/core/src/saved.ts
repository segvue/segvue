/**
 * Saved sessions and their comparison. A saved session is a slimmed-down
 * session export (the JSON the player writes), so a file someone sent can be
 * compared just like a session saved in this browser.
 * Pure and DOM-free.
 */
import { sampleColumns } from './columns';
import { resolveGoal, type GoalChoice } from './diagnosis';
import { evaluatePlayback } from './evaluate';
import type { Finding } from './checks';
import type { Rendition, SampleColumns, SamplePoint, StreamProtocol, Summary } from './types';

/** Points kept of each series, enough for a chart and small enough to keep many sessions. */
export const SAVED_MAX_POINTS = 300;

export interface SavedSession {
  id: string;
  url: string | null;
  protocol: StreamProtocol | null;
  engine: string;
  /** Epoch milliseconds. */
  startedAt: number;
  savedAt: number;
  /** Saved from the player in this browser, or read from an exported file. */
  source: 'saved' | 'imported';
  /** Length of the session, from the first to the last sample. */
  durationMs: number | null;
  summary: Summary;
  ladder: Rendition[];
  samples: SampleColumns;
  /** Manifest check results by severity, when the session ran one. */
  findings: { error: number; warning: number; info: number } | null;
}

/** Every n-th point, so a long session keeps its shape in a few hundred points. */
function thin<T>(items: readonly T[], max: number): T[] {
  if (items.length <= max) return [...items];
  const step = items.length / max;
  const out: T[] = [];
  for (let i = 0; i < max; i += 1) out.push(items[Math.floor(i * step)] as T);
  out.push(items[items.length - 1] as T);
  return out;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Reads a session export (format "segvue-session") into a saved session.
 * Returns null for anything else, so a wrong file is turned away rather than half-read.
 */
export function savedFromExport(text: string, options: { id: string; savedAt: number; source: SavedSession['source'] }): SavedSession | null {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(doc) || doc.format !== 'segvue-session' || !isObject(doc.summary)) return null;
  const samples = Array.isArray(doc.samples) ? (doc.samples as SamplePoint[]).filter((s) => isObject(s) && typeof s.t === 'number') : [];
  const startedAt = Date.parse(String(doc.startedAt ?? ''));
  const inspection = isObject(doc.inspection) && Array.isArray(doc.inspection.findings) ? (doc.inspection.findings as Finding[]) : null;
  const count = (severity: string) => inspection?.filter((f) => f?.severity === severity).length ?? 0;
  const first = samples[0]?.t;
  const last = samples[samples.length - 1]?.t;
  return {
    id: options.id,
    url: typeof doc.url === 'string' ? doc.url : null,
    protocol: doc.protocol === 'hls' || doc.protocol === 'dash' ? doc.protocol : null,
    engine: typeof doc.engine === 'string' ? doc.engine : '',
    startedAt: Number.isFinite(startedAt) ? startedAt : options.savedAt,
    savedAt: options.savedAt,
    source: options.source,
    durationMs: first !== undefined && last !== undefined && last > first ? last - first : null,
    summary: doc.summary as unknown as Summary,
    ladder: Array.isArray(doc.ladder) ? (doc.ladder as Rendition[]) : [],
    samples: sampleColumns(thin(samples, SAVED_MAX_POINTS)),
    findings: inspection ? { error: count('error'), warning: count('warning'), info: count('info') } : null,
  };
}

/** True for a stored value that looks like a saved session, so damaged entries are skipped. */
export function isSavedSession(value: unknown): value is SavedSession {
  return isObject(value) && typeof value.id === 'string' && typeof value.savedAt === 'number' && isObject(value.summary) && isObject(value.samples);
}

export type CompareFormat = 'duration' | 'seconds' | 'bitrate' | 'ratio' | 'share' | 'count' | 'bytes' | 'height';

/** One figure across the compared sessions. */
export interface CompareRow {
  key: string;
  /** Message key of the figure's label in the app's translations. */
  label: string;
  format: CompareFormat;
  /** Which way is better; null when neither is (a count of quality changes, say). */
  better: 'lower' | 'higher' | null;
  values: Array<number | null>;
  /** Index of the best and the worst value, when at least two differ. */
  best: number | null;
  worst: number | null;
}

interface RowSpec {
  key: string;
  label: string;
  format: CompareFormat;
  better: CompareRow['better'];
  value(s: SavedSession): number | null;
  /** Shown only when some session has a value. */
  optional?: boolean;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const field = (key: keyof Summary) => (s: SavedSession) => num(s.summary[key]);

const ROWS: RowSpec[] = [
  { key: 'startup', label: 'summaryStartup', format: 'duration', better: 'lower', value: field('startupMs') },
  { key: 'ttfb', label: 'summaryTtfb', format: 'duration', better: 'lower', value: field('medianTtfbMs') },
  { key: 'license', label: 'summaryLicense', format: 'duration', better: 'lower', value: field('licenseMs'), optional: true },
  { key: 'throughput', label: 'summaryThroughput', format: 'bitrate', better: 'higher', value: field('avgThroughputBps') },
  { key: 'headroom', label: 'summaryHeadroomP10', format: 'ratio', better: 'higher', value: field('p10Headroom') },
  { key: 'slowShare', label: 'summarySlowShare', format: 'share', better: 'lower', value: field('slowShare') },
  { key: 'stalls', label: 'summaryStalls', format: 'count', better: 'lower', value: field('stallCount') },
  { key: 'stallTime', label: 'summaryStallTime', format: 'duration', better: 'lower', value: field('totalStallMs') },
  { key: 'errors', label: 'summaryErrors', format: 'count', better: 'lower', value: field('errorCount') },
  {
    key: 'drops',
    label: 'summaryDropRate',
    format: 'share',
    better: 'lower',
    // The whole session's share; the summary's own figure covers only the last ten seconds.
    value: (s) => {
      const dropped = num(s.summary.droppedFrames);
      const total = num(s.summary.totalFrames);
      return dropped !== null && total ? dropped / total : null;
    },
  },
  { key: 'playedBitrate', label: 'summaryPlayedBitrate', format: 'bitrate', better: 'higher', value: field('avgPlayedBitrate') },
  { key: 'resolution', label: 'summaryResolution', format: 'height', better: 'higher', value: field('videoHeight') },
  { key: 'switches', label: 'summarySwitches', format: 'count', better: null, value: field('switchCount') },
  { key: 'downswitches', label: 'summaryDownswitches', format: 'count', better: 'lower', value: field('downswitchCount') },
  { key: 'trackSwitch', label: 'summaryTrackSwitch', format: 'duration', better: 'lower', value: field('maxTrackSwitchMs'), optional: true },
  { key: 'latency', label: 'summaryLatency', format: 'seconds', better: 'lower', value: field('liveLatency'), optional: true },
  { key: 'length', label: 'compareLength', format: 'duration', better: null, value: (s) => s.durationMs },
  { key: 'segments', label: 'summarySegments', format: 'count', better: null, value: field('segmentCount') },
  { key: 'data', label: 'summaryData', format: 'bytes', better: null, value: field('totalBytes') },
];

/** The figures of a few sessions side by side, with the best and worst of each marked. */
export function compareSessions(sessions: readonly SavedSession[]): CompareRow[] {
  const rows: CompareRow[] = [];
  for (const spec of ROWS) {
    const values = sessions.map((s) => spec.value(s));
    if (spec.optional && values.every((v) => v === null)) continue;
    let best: number | null = null;
    let worst: number | null = null;
    const known = values.map((v, i) => [v, i] as const).filter((p): p is readonly [number, number] => p[0] !== null);
    if (spec.better && known.length >= 2 && new Set(known.map((p) => p[0])).size > 1) {
      const sorted = [...known].sort((a, b) => (spec.better === 'lower' ? a[0] - b[0] : b[0] - a[0]));
      best = (sorted[0] as readonly [number, number])[1];
      worst = (sorted[sorted.length - 1] as readonly [number, number])[1];
    }
    rows.push({ key: spec.key, label: spec.label, format: spec.format, better: spec.better, values, best, worst });
  }
  return rows;
}

/**
 * What the player's verdict found in a saved session, by level: the same
 * findings the player showed, for the goal the user picked (not the figure
 * levels, which a finding may explain away or a note may raise without one).
 * A session that failed to start counts as one bad finding.
 */
export function sessionIssues(s: SavedSession, goal: GoalChoice = 'auto'): { warn: number; bad: number } {
  try {
    const { verdict } = evaluatePlayback(s.summary, resolveGoal(goal, s.summary.live));
    const levels = verdict.findings.map((f) => f.level);
    const bad = levels.filter((l) => l === 'bad').length;
    return { warn: levels.filter((l) => l === 'warn').length, bad: verdict.state === 'failed' && bad === 0 ? 1 : bad };
  } catch {
    // A file from another version may lack figures the rules read.
    return { warn: 0, bad: 0 };
  }
}
