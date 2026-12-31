import { describe, expect, it } from 'vitest';
import type { ManifestRow, RequestRow } from '@segvue/core';
import { findingTarget } from '../src/components/NetworkVerdict';

const row = (status: number, extra: Partial<RequestRow> = {}) => ({ id: status, at: 0, kind: 'segment', url: `https://cdn.example/${status}.ts`, status, bytes: 1000, ttfbMs: 50, queuedMs: 0, downloadMs: 100, throughputBps: null, duration: 4, headroom: 20, cached: false, cache: 'unknown', ...extra }) as unknown as RequestRow;
const manifest = (status: number): ManifestRow => ({ id: status, at: 0, kind: 'hlsManifest', url: 'https://cdn.example/index.m3u8', status, bytes: 0, playlistType: 'master' });

describe('the verdict button leads to rows that exist (EVALUATION 23.1)', () => {
  it('opens failed segments when there are some', () => {
    expect(findingTarget('failedRequests', [row(200), row(503)], [])).toEqual({ filter: 'failed' });
  });

  it('opens the manifest table when only a manifest failed', () => {
    expect(findingTarget('failedRequests', [row(200), row(200)], [manifest(404)])).toBe('manifests');
  });

  it('offers nothing when no kept row shows the failure', () => {
    expect(findingTarget('failedRequests', [row(200)], [manifest(200)])).toBeNull();
    expect(findingTarget('missesSlow', [row(200)], [])).toBeNull();
  });

  it('offers nothing for a finding with no list', () => {
    expect(findingTarget('networkLive', [row(503)], [])).toBeNull();
    expect(findingTarget(undefined, [row(503)], [])).toBeNull();
  });
});
