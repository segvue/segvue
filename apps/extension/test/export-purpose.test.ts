import type { ExportMeta, FromWorker, ToWorker } from '@segvue/core';
import { describe, expect, it, vi } from 'vitest';

const meta: ExportMeta = { app: 'SegVue', appVersion: 'test', engine: 'hls.js', startedAt: 0, exportedAt: 0, fullUrls: false };

/** Loads the real core worker module against a fake worker scope. */
async function loadWorker() {
  const replies: FromWorker[] = [];
  const scope: { postMessage: (m: FromWorker) => void; onmessage: ((e: { data: ToWorker }) => void) | null } = {
    postMessage: (m) => replies.push(m),
    onmessage: null,
  };
  vi.stubGlobal('self', scope);
  vi.resetModules();
  await import('../src/worker/core.worker');
  const send = (data: ToWorker) => scope.onmessage?.({ data });
  return { replies, send };
}

describe('export purpose', () => {
  it('answers a save and a download sent back to back with their own purpose, in order', async () => {
    const { replies, send } = await loadWorker();
    send({ type: 'export', kind: 'json', meta, purpose: 'save' });
    send({ type: 'export', kind: 'json', meta, purpose: 'download' });
    send({ type: 'export', kind: 'segmentsCsv', meta, purpose: 'download' });
    send({ type: 'export', kind: 'json', meta, purpose: 'save' });
    await vi.waitFor(() => expect(replies.filter((r) => r.type === 'export')).toHaveLength(4));
    const exports = replies.flatMap((r) => (r.type === 'export' ? [[r.purpose, r.file.kind]] : []));
    expect(exports).toEqual([
      ['save', 'json'],
      ['download', 'json'],
      ['download', 'segmentsCsv'],
      ['save', 'json'],
    ]);
    vi.unstubAllGlobals();
  });

  it('marks a DevTools request list as a download', async () => {
    const { replies, send } = await loadWorker();
    send({ type: 'netExport', fullUrls: false });
    await vi.waitFor(() => expect(replies.some((r) => r.type === 'export')).toBe(true));
    const reply = replies.find((r) => r.type === 'export');
    expect(reply?.type === 'export' && reply.purpose).toBe('download');
    vi.unstubAllGlobals();
  });

  it('says which export failed, so a failed download is not taken for a failed save', async () => {
    const { replies, send } = await loadWorker();
    // An exportedAt the file can't print makes the export fail, as any unexpected error would.
    send({ type: 'export', kind: 'json', meta: { ...meta, exportedAt: Number.NaN }, purpose: 'download' });
    send({ type: 'export', kind: 'json', meta, purpose: 'save' });
    await vi.waitFor(() => expect(replies.filter((r) => r.type === 'export' || r.type === 'error')).toHaveLength(2));
    const error = replies.find((r) => r.type === 'error');
    expect(error?.type === 'error' && [error.during, error.purpose]).toEqual(['export', 'download']);
    const ok = replies.find((r) => r.type === 'export');
    expect(ok?.type === 'export' && ok.purpose).toBe('save');
    vi.unstubAllGlobals();
  });
});
