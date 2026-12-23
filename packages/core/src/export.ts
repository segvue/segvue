import type { Inspection } from './inspect';
import type { Snapshot } from './types';

export const EXPORT_FORMAT_VERSION = 1;

export interface ExportMeta {
  app: string;
  appVersion: string;
  engine: string;
  /** Epoch milliseconds when the session started. */
  startedAt: number;
  exportedAt: number;
}

export type ExportKind = 'json' | 'segmentsCsv' | 'samplesCsv';

export interface ExportFile {
  kind: ExportKind;
  mime: string;
  /** Suffix for the file name, e.g. `segments.csv`. */
  suffix: string;
  text: string;
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const s = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

const round = (x: number | null, digits = 3) => (x === null ? null : Math.round(x * 10 ** digits) / 10 ** digits);

export function buildExport(kind: ExportKind, snapshot: Snapshot, meta: ExportMeta, inspection: Inspection | null): ExportFile {
  if (kind === 'segmentsCsv') {
    return {
      kind,
      mime: 'text/csv',
      suffix: 'segments.csv',
      text: toCsv(
        ['t_ms', 'kind', 'level', 'bytes', 'ttfb_ms', 'download_ms', 'throughput_bps', 'headroom', 'bw_estimate_bps'],
        snapshot.segments.map((s) => [
          round(s.t, 1),
          s.kind,
          s.level,
          s.bytes,
          round(s.ttfbMs, 1),
          round(s.downloadMs, 1),
          round(s.throughputBps, 0),
          round(s.headroom),
          round(s.bwEstimate, 0),
        ]),
      ),
    };
  }
  if (kind === 'samplesCsv') {
    return {
      kind,
      mime: 'text/csv',
      suffix: 'samples.csv',
      text: toCsv(
        ['t_ms', 'buffer_ahead_s', 'level_bitrate_bps', 'bw_estimate_bps'],
        snapshot.samples.map((s) => [round(s.t, 1), round(s.bufferAhead), s.levelBitrate, round(s.bwEstimate, 0)]),
      ),
    };
  }
  const doc = {
    format: 'segvue-session',
    formatVersion: EXPORT_FORMAT_VERSION,
    app: meta.app,
    appVersion: meta.appVersion,
    engine: meta.engine,
    url: snapshot.session?.url ?? null,
    protocol: snapshot.session?.protocol ?? null,
    startedAt: new Date(meta.startedAt).toISOString(),
    exportedAt: new Date(meta.exportedAt).toISOString(),
    summary: snapshot.summary,
    ladder: snapshot.ladder,
    log: snapshot.log,
    segments: snapshot.segments,
    samples: snapshot.samples,
    inspection,
  };
  return { kind, mime: 'application/json', suffix: 'session.json', text: JSON.stringify(doc, null, 2) + '\n' };
}

/** CSV of the DevTools panel's stream requests. */
export function networkRequestsCsv(rows: ReadonlyArray<{
  t: number;
  kind: string;
  url: string;
  status: number;
  bytes: number;
  ttfbMs: number;
  downloadMs: number;
  throughputBps: number | null;
  duration: number | null;
  headroom: number | null;
  cache?: string;
  http?: string;
}>): ExportFile {
  return {
    kind: 'segmentsCsv',
    mime: 'text/csv',
    suffix: 'requests.csv',
    text: toCsv(
      ['t_ms', 'kind', 'status', 'bytes', 'ttfb_ms', 'download_ms', 'throughput_bps', 'duration_s', 'headroom', 'cdn_cache', 'http', 'url'],
      rows.map((r) => [
        round(r.t, 1),
        r.kind,
        r.status,
        r.bytes,
        round(r.ttfbMs, 1),
        round(r.downloadMs, 1),
        round(r.throughputBps, 0),
        r.duration,
        round(r.headroom),
        r.cache ?? '',
        r.http ?? '',
        r.url,
      ]),
    ),
  };
}
