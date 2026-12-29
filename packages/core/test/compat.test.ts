import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compareSessions, isSavedSession, savedFromExport, sessionIssues, type SavedSession } from '../src';

/**
 * Files written by 1.1.x must keep opening: a session export someone sent and a
 * session saved in the browser. The fixtures were written by 1.1.2 and are not
 * to be regenerated; a later version that changes the format adds new ones.
 *
 * The 1.2.0 files were written by 1.2.0 and opened by the 1.1.2 code itself
 * (savedFromExport, isSavedSession, compareSessions, sessionIssues) before the
 * release, so going back to 1.1.2 (now as 1.2.2) keeps every file readable; 1.2.0
 * only added optional figures (tooEarlyCount, segmentAnswers), and 1.2.1 one
 * more (streamStartBehind), which 1.1.2 ignores (a 1.2.1 export was opened
 * with the 1.1.2 code the same way before 1.2.1 was released).
 */
const DIR = fileURLToPath(new URL('./fixtures/compat/', import.meta.url));
const read = (name: string) => readFileSync(DIR + name, 'utf8');

describe('files from 1.1.x', () => {
  it('opens a session export', () => {
    const s = savedFromExport(read('session-export-1.1.2.json'), { id: 'x', savedAt: 1, source: 'imported' });
    expect(s).not.toBeNull();
    expect(s!.summary.stallCount).toBe(3);
    expect(s!.protocol).toBe('hls');
    expect(s!.samples.t.length).toBeGreaterThan(0);
  });

  it('opens a saved session and compares it with an imported one', () => {
    const saved = JSON.parse(read('saved-session-1.1.2.json')) as SavedSession;
    expect(isSavedSession(saved)).toBe(true);
    const imported = savedFromExport(read('session-export-1.1.2.json'), { id: 'y', savedAt: 2, source: 'imported' })!;
    const rows = compareSessions([saved, imported]);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.values.length === 2)).toBe(true);
    expect(sessionIssues(saved).bad).toBeGreaterThan(0);
  });
});

describe('files from 1.2.0', () => {
  const v112 = JSON.parse(read('session-export-1.1.2.json')) as { summary: Record<string, unknown> };

  it('opens its own exports and saved sessions, and compares them with 1.1.2 ones', () => {
    const a = savedFromExport(read('session-export-1.2.0.json'), { id: 'a', savedAt: 1, source: 'imported' });
    const b = savedFromExport(read('session-export-1.2.0-dash-425.json'), { id: 'b', savedAt: 2, source: 'imported' });
    const saved = JSON.parse(read('saved-session-1.2.0.json')) as SavedSession;
    expect(a).not.toBeNull();
    expect(b?.summary.tooEarlyCount).toBe(2);
    expect(isSavedSession(saved)).toBe(true);
    const old = savedFromExport(read('session-export-1.1.2.json'), { id: 'c', savedAt: 3, source: 'imported' })!;
    expect(compareSessions([saved, a!, b!, old]).every((r) => r.values.length === 4)).toBe(true);
  });

  it('keeps every 1.1.2 figure, with the same type, and only adds new ones', () => {
    const now = JSON.parse(read('session-export-1.2.0.json')) as { summary: Record<string, unknown> };
    for (const [key, value] of Object.entries(v112.summary)) {
      expect(key in now.summary, key).toBe(true);
      expect(typeof now.summary[key], key).toBe(typeof value);
    }
  });
});
