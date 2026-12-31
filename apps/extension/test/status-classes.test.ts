import { classifyResponse, RESPONSE_TONE, type RequestRow } from '@segvue/core';
import { describe, expect, it } from 'vitest';
import { FILTERS } from '../src/components/NetworkVerdict';

const row = (status: number, cancelled = false): RequestRow =>
  ({ id: 1, at: 0, kind: 'segment', url: 'https://cdn.example/s.ts', status, bytes: 1, ttfbMs: 0, queuedMs: 0, downloadMs: 10, throughputBps: null, duration: 4, headroom: 0.5, cached: false, timed: true, ...(cancelled ? { cancelled: true } : {}) }) as RequestRow;

describe('the panel colours and filters by the core status table', () => {
  it('shows red and filters as failed exactly what the table calls a failure', () => {
    for (let status = -1; status <= 700; status += 1) {
      for (const cancelled of [false, true]) {
        const c = classifyResponse({ status, cancelled });
        expect(FILTERS.failed(row(status, cancelled)), `status ${status}`).toBe(c === 'failed');
        expect(RESPONSE_TONE[c] === 'danger', `status ${status}`).toBe(c === 'failed');
        expect(FILTERS.slow(row(status, cancelled)), `status ${status}`).toBe(c === 'media');
      }
    }
  });

  it('colours each class the same way: media, 304 and redirects green, the rest that bring no media amber', () => {
    expect(RESPONSE_TONE).toEqual({ media: 'ok', notModified: 'ok', redirect: 'ok', empty: 'warn', tooEarly: 'warn', cancelled: 'warn', unknown: 'warn', failed: 'danger' });
  });
});
