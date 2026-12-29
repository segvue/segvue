import { assessNetwork, assessPlayback, type Assessment, type Goal, type Note, type StatKey } from './diagnosis';
import type { NetworkSummary } from './network';
import type { Summary } from './types';
import { readNetwork, readPlayback, type Verdict, type VerdictFinding, type VerdictRequest } from './verdict';

/** The notes and the verdict, made in one reading so they can't disagree. */
export interface Evaluation {
  assessment: Assessment;
  verdict: Verdict;
  /** For each finding, in order, the notes it covers: its figures and those of the findings it explains. */
  covers: StatKey[][];
}

/** The player's figures read once: the notes by the rule table, then the verdict over them. */
export function evaluatePlayback(s: Summary, goal: Goal): Evaluation {
  const assessment = assessPlayback(s, goal);
  return { assessment, ...readPlayback(s, goal, assessment) };
}

/** The panel's figures read once, the same way. */
export function evaluateNetwork(s: NetworkSummary, goal: Goal, requests: readonly VerdictRequest[]): Evaluation {
  const assessment = assessNetwork(s, goal);
  return { assessment, ...readNetwork(s, assessment, requests) };
}

/** Notes under the finding they belong to, for the reading guide. */
export interface NoteGroup {
  /** The finding these notes explain, or null for notes no finding takes up (such as info notes). */
  finding: VerdictFinding | null;
  notes: Note[];
}

/**
 * The guide's notes grouped under the verdict's findings, in the verdict's
 * order: each note goes under the first finding that covers its figure, and
 * the rest follow in a group of their own. Every note appears exactly once,
 * in its original order within its group; groups with no note are left out.
 */
export function groupNotes(e: Evaluation): NoteGroup[] {
  const owner = new Map<StatKey, number>();
  e.covers.forEach((keys, i) => {
    for (const k of keys) if (!owner.has(k)) owner.set(k, i);
  });
  const groups: Note[][] = e.verdict.findings.map(() => []);
  const rest: Note[] = [];
  for (const n of e.assessment.notes) {
    const i = owner.get(n.key);
    if (i === undefined) rest.push(n);
    else groups[i]!.push(n);
  }
  const out: NoteGroup[] = [];
  e.verdict.findings.forEach((finding, i) => {
    if (groups[i]!.length) out.push({ finding, notes: groups[i]! });
  });
  if (rest.length) out.push({ finding: null, notes: rest });
  return out;
}
