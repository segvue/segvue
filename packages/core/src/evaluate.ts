import { assessNetwork, assessPlayback, type Assessment, type Goal, type StatKey } from './diagnosis';
import type { NetworkSummary } from './network';
import type { Summary } from './types';
import { readNetwork, readPlayback, type Verdict, type VerdictRequest } from './verdict';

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
