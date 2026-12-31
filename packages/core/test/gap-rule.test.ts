import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MEDIA_HOLE_S, parseCapture, problemCount, Session, timelineProblems, type PlayerCapture, type RawEvent } from '../src';

const REAL = fileURLToPath(new URL('./captures/real/', import.meta.url));
const load = (name: string) => parseCapture(readFileSync(`${REAL}${name}`, 'utf8')) as PlayerCapture;

/** The timeline's count and the verdict's notes from one session. */
function read(events: RawEvent[]) {
  const s = new Session();
  s.addEvents(events);
  const view = s.playerView();
  const problems = timelineProblems(view.timeline ?? [], view.stalls ?? []);
  const { summary, evaluation } = s.readPlayer('auto');
  const gapNote = evaluation.assessment.notes.find((n) => n.message === 'noteMediaGaps') ?? null;
  return { counted: problemCount(problems), gaps: problems.filter((p) => p.kind === 'gap').length, summary, gapNote, state: evaluation.verdict.state };
}

const seg = (sn: number, start: number, duration: number): RawEvent => ({
  type: 'segment', t: 100 + sn, kind: 'main', level: 0, duration, bytes: 1000, tRequest: sn, tFirstByte: sn + 10, tEnd: 100 + sn, bwEstimate: 1e6, start, sn,
}) as RawEvent;
const start: RawEvent = { type: 'session', t: 0, url: 'https://cdn.example/l.m3u8', protocol: 'hls', engine: '' };

describe('one rule for a hole in the media timeline', () => {
  it('MPEG-TS timestamps rounding to audio frames are no hole (Apple bipbop, field run 1.3.0)', () => {
    const r = read(load('field131-apple-bipbop-ts-player.json').events);
    // Before: 50–54 ms differences counted as 4 problems while the verdict said it plays well.
    expect([r.gaps, r.counted, r.summary.mediaGapCount, r.gapNote]).toEqual([0, 0, 0, null]);
    expect(r.state).toBe('ok');
  });

  it('a real hole is on the timeline and in the notes alike (iReplay live, 3.3 s of audio missing)', () => {
    const r = read(load('field131-ireplay-hls-live-player.json').events);
    expect(r.gaps).toBe(1);
    expect(r.summary.mediaGapCount).toBe(1);
    expect(r.summary.maxMediaGapS).toBeCloseTo(3.32, 2);
    expect(r.gapNote).toMatchObject({ level: 'warn', key: 'gaps', values: [{ count: 1 }, { seconds: r.summary.maxMediaGapS }] });
  });

  it('the timeline and the summary count the same holes, at the edge of the rule too', () => {
    for (const hole of [0, 0.05, MEDIA_HOLE_S, MEDIA_HOLE_S + 0.001, 0.5, 2]) {
      const r = read([start, seg(1, 0, 4), seg(2, 4 + hole, 4), seg(3, 8 + hole, 4)]);
      const expected = hole > MEDIA_HOLE_S ? 1 : 0;
      expect([r.gaps, r.summary.mediaGapCount, r.gapNote === null ? 0 : 1]).toEqual([expected, expected, expected]);
    }
  });
});
