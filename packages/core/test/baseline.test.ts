import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { diffReplays, parseCapture, replayCapture, type Capture, type Replay, type ReplayDiff } from '../src';
import { syntheticCases } from './captures/synthetic';

/**
 * The baseline: what SegVue 1.1.2 made of each capture, kept in test/baseline.
 * A change to the core that alters a figure, a note or the verdict fails here
 * until the change is listed in test/baseline/allowed.json with a reason, or
 * the baseline is recorded again on purpose (UPDATE_BASELINE=1 pnpm test).
 * Summary figures a later version adds are not differences.
 */

const DIR = fileURLToPath(new URL('.', import.meta.url));
const REAL = `${DIR}captures/real/`;
const BASELINE = `${DIR}baseline/`;
const UPDATE = process.env.UPDATE_BASELINE === '1';

interface Allowed {
  /** Capture name, or * for every capture. */
  case: string;
  /** A path as diffReplays gives it; a trailing * matches every path that starts with the rest. */
  path: string;
  /** Why the new result is the right one. */
  reason: string;
}

function realCases(): Record<string, Capture> {
  if (!existsSync(REAL)) return {};
  const out: Record<string, Capture> = {};
  for (const file of readdirSync(REAL).filter((f) => f.endsWith('.json')).sort()) {
    const capture = parseCapture(readFileSync(REAL + file, 'utf8'));
    if (!capture) throw new Error(`${file} is not a capture this version reads`);
    out[`real-${file.replace(/\.json$/, '')}`] = capture;
  }
  return out;
}

const allowed: Allowed[] = existsSync(`${BASELINE}allowed.json`) ? (JSON.parse(readFileSync(`${BASELINE}allowed.json`, 'utf8')) as Allowed[]) : [];
const matches = (a: Allowed, name: string, d: ReplayDiff) => (a.case === '*' || a.case === name) && (a.path.endsWith('*') ? d.path.startsWith(a.path.slice(0, -1)) : d.path === a.path);
const cases = { ...syntheticCases(), ...realCases() };
const used = new Set<Allowed>();

describe('baseline', () => {
  for (const [name, capture] of Object.entries(cases)) {
    it(name, () => {
      const now = replayCapture(capture);
      // The same capture always gives the same result, with the MPD parse reused or not.
      expect(replayCapture(capture)).toEqual(now);
      expect(replayCapture(capture, { reuseMpdParse: false })).toEqual(now);
      const file = `${BASELINE}${name}.json`;
      if (UPDATE || !existsSync(file)) {
        if (!UPDATE) throw new Error(`No baseline for ${name}: record it with UPDATE_BASELINE=1`);
        mkdirSync(BASELINE, { recursive: true });
        writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
        return;
      }
      const before = JSON.parse(readFileSync(file, 'utf8')) as Replay;
      const unexplained: string[] = [];
      for (const d of diffReplays(before, now)) {
        const allowance = allowed.find((a) => matches(a, name, d));
        if (allowance) used.add(allowance);
        else unexplained.push(`${d.path}: ${JSON.stringify(d.before)} → ${JSON.stringify(d.after)}`);
      }
      expect(unexplained, `${name} differs from the baseline`).toEqual([]);
    });
  }

  it('lists no allowed difference that no longer happens', () => {
    if (UPDATE) return;
    const stale = allowed.filter((a) => !used.has(a)).map((a) => `${a.case} ${a.path}`);
    expect(stale).toEqual([]);
  });
});
