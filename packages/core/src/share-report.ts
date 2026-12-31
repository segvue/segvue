import type { Goal } from './diagnosis';
import type { Inspection } from './inspect';
import type { NetworkSummary } from './network';
import type { Observed, Summary } from './types';
import { elapsedOf } from './window';
import { cutAddress, stripAbsolute } from './sanitize';
import type { Place, Verdict, VerdictLine, VerdictState } from './verdict';

/** Where the figures of a report were observed. */
export type ReportSource = 'player' | 'page' | 'devtools';

/** A line of a finding, as a report carries it: no address with its query or fragment. */
export type ReportLine = VerdictLine;

export interface ReportFinding {
  id: string;
  level: 'warn' | 'bad';
  headline: ReportLine;
  impact?: ReportLine;
  evidence: ReportLine[];
  suspects: Place[];
  cleared: Place[];
  /** Message keys of things to try, in order. */
  actions: string[];
}

/** One reading in a report: the player's figures or the stream requests', against a goal. */
export interface ReportReading {
  kind: 'playback' | 'network';
  goal: Goal;
  state: VerdictState;
  /** What the verdict is read from: how much was seen. Requests are counted for the network reading only, stalls for playback. */
  basis: { segments: number; requests?: number; stalls?: number };
  /** The window this reading covers, as the session measured it from the data it took in. */
  observed: Observed | null;
  findings: ReportFinding[];
}

/**
 * A report to share: what was observed, where and over how much, and each
 * verdict with the evidence it rests on. It carries no overall score (a
 * verdict is a reading against a goal, not a grade) and no address with its
 * query or fragment, where signed tokens sit.
 */
export interface ShareReport {
  version: 1;
  source: ReportSource;
  /** The player library, or "page" for a site's own player. */
  engine: string;
  /** The stream address (the player), the page address (a site's page), or null (DevTools before a manifest). */
  address: string | null;
  /**
   * From the earliest start to the latest end of the readings whose start is known (wall-clock ms since 1970), gaps
   * between them included, never a clock read when the report is made; null when no reading's start is known. Each
   * reading's own window is in its `observed`.
   */
  startedAt: number | null;
  elapsedMs: number | null;
  /** The player's reading, the requests' reading, or both (a site's page with its network watch on). */
  readings: ReportReading[];
  /** The manifest check of this session, by severity, with how many segments it downloaded and read; null when none was made. */
  check: { checkedAt: number; errors: number; warnings: number; info: number; segments: number } | null;
}

const clean = (line: VerdictLine): ReportLine => ({ message: line.message, values: line.values, ...(line.text !== undefined ? { text: stripAbsolute(cutAddress(line.text)) } : {}) });

/** The verdict's findings as a report keeps them: their evidence's addresses without query or fragment. */
export function reportFindings(verdict: Verdict): ReportFinding[] {
  return verdict.findings.map((f) => ({
    id: f.id,
    level: f.level,
    headline: clean(f.headline),
    ...(f.impact ? { impact: clean(f.impact) } : {}),
    evidence: f.evidence.map(clean),
    suspects: [...f.suspects],
    cleared: [...f.cleared],
    actions: [...f.actions],
  }));
}

/** The manifest check by severity. */
export function reportCheck(inspection: Inspection | null): ShareReport['check'] {
  if (!inspection) return null;
  const count = (s: string) => inspection.findings.filter((f) => f.severity === s).length;
  return { checkedAt: inspection.checkedAt, errors: count('error'), warnings: count('warning'), info: count('info'), segments: inspection.segments?.length ?? 0 };
}

/** An address as a report shows it, without query or fragment; null stays null. */
export const reportAddress = (url: string | null | undefined): string | null => (url ? stripAbsolute(cutAddress(url)) : null);

/** The player's reading, as a report carries it. */
export function playbackReading(summary: Summary, goal: Goal, verdict: Verdict, observed: Observed | null): ReportReading {
  return { kind: 'playback', goal, state: verdict.state, basis: { segments: summary.segmentCount, stalls: summary.stallCount }, observed: observed ? { ...observed } : null, findings: reportFindings(verdict) };
}

/** The stream requests' reading, as a report carries it. */
export function networkReading(summary: NetworkSummary, goal: Goal, verdict: Verdict, observed: Observed | null): ReportReading {
  return { kind: 'network', goal, state: verdict.state, basis: { segments: summary.segmentCount, requests: summary.requestCount }, observed: observed ? { ...observed } : null, findings: reportFindings(verdict) };
}

/**
 * A report from its parts; every address in it loses its query and fragment. When and how long comes from the
 * readings' own windows, so a report made later about an observation that ended says the same, and the elapsed time
 * takes in every reading whose start is known.
 */
export function shareReport(parts: { source: ReportSource; engine: string; address: string | null; readings: ReportReading[]; inspection: Inspection | null }): ShareReport {
  const elapsed = elapsedOf(parts.readings.map((r) => r.observed));
  return {
    version: 1,
    source: parts.source,
    engine: parts.engine,
    address: reportAddress(parts.address),
    startedAt: elapsed?.startedAt ?? null,
    elapsedMs: elapsed?.elapsedMs ?? null,
    readings: parts.readings,
    check: reportCheck(parts.inspection),
  };
}
