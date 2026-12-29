import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compareSessions, isSavedSession, savedFromExport, sessionIssues, type SavedSession } from '../src';

/**
 * Files written by 1.1.x must keep opening: a session export someone sent and a
 * session saved in the browser. The fixtures were written by 1.1.2 and are not
 * to be regenerated; a later version that changes the format adds new ones.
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
