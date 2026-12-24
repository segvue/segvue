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
  /** Keep each address's query and fragment (signed tokens). Off by default, so a shared file carries no tokens. */
  fullUrls?: boolean;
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

/** An absolute http(s) address anywhere in a text, up to a space, quote or bracket. */
const ABSOLUTE = /(https?:\/\/[^\s"'<>?#]*)[?#][^\s"'<>]*/g;

/** HLS playlist text: each URI line, and URI="…" in tags. */
function stripHls(text: string): string {
  return text
    .split('\n')
    .map((raw) => {
      const cr = raw.endsWith('\r') ? '\r' : '';
      const line = cr ? raw.slice(0, -1) : raw;
      const trimmed = line.trim();
      if (!trimmed) return raw;
      if (trimmed.startsWith('#')) return line.replace(/(URI=")([^"?#]*)[?#][^"]*"/gi, '$1$2"') + cr;
      return line.replace(/[?#].*$/, '') + cr;
    })
    .join('\n');
}

/** MPD (XML) text: attribute values in either quote and element text such as BaseURL; the XML declaration stays as it is. */
function stripXml(text: string): string {
  return text
    .replace(/(\s[\w:.-]+\s*=\s*)(["'])([^"'?]*)\?[^"']*\2/g, '$1$2$3$2')
    .replace(/>(\s*)([^<>\s?]*)\?[^<>\s]*(\s*)</g, '>$1$2$3<')
    // A fragment too, but only on addresses: other attributes may hold a # that means something else.
    .replace(/(\s(?:[\w-]+:)?(?:media|initialization|sourceURL|href)\s*=\s*)(["'])([^"'#]*)#[^"']*\2/g, '$1$2$3$2')
    .replace(/(<(?:[\w-]+:)?BaseURL\b[^>]*>\s*)([^<\s#]*)#[^<\s]*/g, '$1$2');
}

/** Fields of an export that hold an address, relative or not. */
const ADDRESS_KEY = /^(uri|url|href|baseUrl|initialization|media)$/i;

/**
 * Takes the query and fragment off the addresses in a text, where signed
 * tokens usually sit: absolute ones anywhere; in an HLS playlist also its URI
 * lines and URI="…"; in an MPD also its attributes and element text. A token
 * inside the path stays.
 */
export function stripQueries(text: string): string {
  const start = text.trimStart();
  const shaped = start.startsWith('#EXT') ? stripHls(text) : start.startsWith('<') ? stripXml(text) : text;
  return shaped.replace(ABSOLUTE, '$1');
}

/** A copy of an export with queries taken off: playlists by their format, every other string as plain text. */
function withoutQueries<T>(value: T): T {
  const copy = JSON.parse(JSON.stringify(value)) as { inspection?: { raw?: Array<{ text?: unknown }> } | null };
  for (const r of copy.inspection?.raw ?? []) if (typeof r.text === 'string') r.text = stripQueries(r.text);
  return JSON.parse(
    JSON.stringify(copy, (k, v: unknown) => {
      if (typeof v !== 'string') return v;
      // An address field can be relative (a variant's URI as the master wrote it): cut it at its query or fragment.
      if (ADDRESS_KEY.test(k) && !/\s/.test(v)) return v.replace(/[?#].*$/, '');
      return v.replace(ABSOLUTE, '$1');
    }),
  ) as T;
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
  return { kind, mime: 'application/json', suffix: 'session.json', text: JSON.stringify(meta.fullUrls ? doc : withoutQueries(doc), null, 2) + '\n' };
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
}>, fullUrls = false): ExportFile {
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
        fullUrls ? r.url : stripQueries(r.url),
      ]),
    ),
  };
}
