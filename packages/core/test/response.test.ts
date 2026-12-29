import { describe, expect, it } from 'vitest';
import { classifyAbandoned, classifyResponse, NetworkModel, RESPONSE_CLASSES, requestFailed, requestSlow, requestTooEarly, type NetRequest, type ResponseClass } from '../src/index';

const expected = (s: number): ResponseClass => {
  if (s === 0) return 'failed';
  if (s < 200) return 'unknown';
  if (s === 204 || s === 205) return 'empty';
  if (s < 300) return 'media';
  if (s === 304) return 'notModified';
  if (s < 400) return 'redirect';
  if (s === 425) return 'tooEarly';
  return 'failed';
};

describe('status table', () => {
  it('gives every status from 0 to 599 one class', () => {
    for (let s = 0; s <= 599; s += 1) expect(classifyResponse({ status: s }), `status ${s}`).toBe(expected(s));
  });

  it('reads a status outside the table, or not a whole number, as unknown', () => {
    for (const status of [-1, 600, 999, 200.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(classifyResponse({ status })).toBe('unknown');
  });

  it('puts a cancel before status 0, and before any status', () => {
    expect(classifyResponse({ status: 0, cancelled: true })).toBe('cancelled');
    expect(classifyResponse({ status: 0 })).toBe('failed');
    expect(classifyResponse({ status: 200, cancelled: true })).toBe('cancelled');
    expect(classifyResponse({ status: 0, cancelled: false })).toBe('failed');
  });

  it('reads a player download that never arrived', () => {
    expect(classifyAbandoned('aborted', 404)).toBe('cancelled');
    expect(classifyAbandoned('failed', undefined)).toBe('failed');
    expect(classifyAbandoned('failed', null)).toBe('failed');
    expect(classifyAbandoned('failed', 425)).toBe('tooEarly');
    expect(classifyAbandoned('failed', 404)).toBe('failed');
    // A player gives up on a 200 whose body broke off: still no media.
    expect(classifyAbandoned('failed', 200)).toBe('failed');
    expect(classifyAbandoned('failed', 204)).toBe('empty');
  });

  it('has the verdict helpers say what the table says', () => {
    for (let status = -1; status <= 700; status += 1) {
      for (const cancelled of [false, true]) {
        const c = classifyResponse({ status, cancelled });
        expect(requestFailed({ status, cancelled })).toBe(c === 'failed');
        expect(requestTooEarly({ status, cancelled })).toBe(c === 'tooEarly');
        // Slow is only ever said of a segment that brought media.
        expect(requestSlow({ status, cancelled, headroom: 0.5, ttfbMs: 0 })).toBe(c === 'media');
      }
    }
  });
});

describe('panel counts by the status table', () => {
  const statuses = [200, 206, 204, 205, 301, 302, 304, 307, 103, 425, 0, 403, 404, 500, 599, 600, -1];
  const requests: NetRequest[] = [...statuses.map((status, i) => ({ status, i, cancelled: false })), { status: 0, i: 99, cancelled: true }].map(({ status, i, cancelled }) => ({
    url: `https://cdn.example/v/seg${i}.ts`,
    status,
    mimeType: 'video/mp2t',
    startedAt: 1_000_000 + i * 1000,
    time: 100,
    timings: { wait: 50, receive: 50 },
    bytes: 1000,
    ...(cancelled ? { cancelled } : {}),
  }));
  const model = new NetworkModel();
  model.push(requests);
  const { summary, requests: rows } = model.snapshot();

  it('adds the answers up to the segment requests', () => {
    const answers = summary.segmentAnswers!;
    expect(Object.keys(answers).sort()).toEqual([...RESPONSE_CLASSES].sort());
    expect(Object.values(answers).reduce((a, b) => a + b, 0)).toBe(requests.length);
    expect(answers.media).toBe(summary.segmentCount);
    expect(answers.failed).toBe(summary.failedCount);
    expect(answers.tooEarly).toBe(summary.tooEarlyCount);
  });

  it('counts a failure, a segment, a timed sample and a row the same way', () => {
    for (const r of rows) {
      const c = classifyResponse(r);
      expect(r.timed, `status ${r.status}`).toBe(c === 'media');
      expect(r.throughputBps !== null, `status ${r.status}`).toBe(c === 'media');
    }
    expect(rows.filter((r) => requestFailed(r)).length).toBe(summary.failedCount);
    expect(rows.filter((r) => classifyResponse(r) === 'media').length).toBe(summary.segmentCount);
    expect(rows.filter((r) => r.cancelled).map((r) => r.status)).toEqual([0]);
    expect((summary.failedStatuses ?? []).map((b) => b.status).sort((a, b) => a - b)).toEqual([0, 403, 404, 500, 599]);
  });
});
