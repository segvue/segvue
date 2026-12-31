import type { Inspection, RawPlaylist } from './inspect';
import { cutAddress, sanitizeText, secretForms, secretValues, stripAbsolute } from './sanitize';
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

/**
 * Takes the query and fragment off the addresses in a text, where signed
 * tokens usually sit, by the text's format: an HLS playlist by its lines and
 * tag attributes, an MPD by its XML tokens, anything else where an absolute
 * address appears. An MPD that can't be read safely comes back empty. A token
 * inside the path stays.
 */
export function stripQueries(text: string): string {
  return sanitizeText(text) ?? '';
}

type Doc = Record<string, unknown> & {
  url?: unknown;
  log?: Array<Record<string, unknown>>;
  inspection?: (Partial<Inspection> & { raw?: RawPlaylist[] }) | null;
};

/** Each field of an export that holds an address, relative or not. */
function cutAddressFields(doc: Doc): void {
  const cut = (o: Record<string, unknown> | undefined, key: string) => {
    if (o && typeof o[key] === 'string') o[key] = cutAddress(o[key] as string);
  };
  cut(doc, 'url');
  for (const e of doc.log ?? []) cut(e, 'url');
  const insp = doc.inspection as Record<string, unknown> | null | undefined;
  if (!insp) return;
  cut(insp, 'url');
  for (const v of (insp.variants as Array<Record<string, unknown>> | undefined) ?? []) {
    cut(v, 'url');
    cut(v, 'uri');
  }
  for (const r of (insp.renditions as Array<Record<string, unknown>> | undefined) ?? []) cut(r, 'url');
  for (const r of (insp.raw as Array<Record<string, unknown>> | undefined) ?? []) cut(r, 'url');
  for (const s of (insp.segments as Array<Record<string, unknown>> | undefined) ?? []) cut(s, 'url');
  const licenses = (insp.drm as { licenseUrls?: Record<string, unknown> } | undefined)?.licenseUrls;
  for (const k of Object.keys(licenses ?? {})) cut(licenses, k);
}

type Visit = (s: string, set: (v: string) => void, key: string) => void;

/** Every string in a value, with its holder and the key it sits under (an array's own key for its items), so a found secret can be taken out in place. */
function eachString(value: unknown, visit: Visit, key = ''): void {
  if (Array.isArray(value)) value.forEach((v, i) => (typeof v === 'string' ? visit(v, (n) => (value[i] = n), key) : eachString(v, visit, key)));
  else if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (typeof v === 'string') visit(v, (n) => (o[k] = n), k);
      else eachString(v, visit, k);
    }
  }
}

/**
 * Fields the app writes itself, not the stream: the file's format and
 * version, the app, the times, and values from fixed lists. A secret is never
 * looked for there, so a token that happens to be a common word can't break
 * the file.
 */
const OWN_FIELDS = new Set([
  'format', 'formatVersion', 'app', 'appVersion', 'engine', 'protocol', 'startedAt', 'exportedAt',
  'kind', 'type', 'status', 'severity', 'code', 'mediaKind', 'trackKind', 'phase', 'source', 'direction', 'reason',
  'label', 'container', 'codecs', 'category', 'omitted', 'system', 'systems', 'schemes', 'cache', 'http',
]);

/**
 * A copy of an export with no signed tokens: address fields cut at their
 * query or fragment, playlists sanitized by their format, absolute addresses
 * in every other string. Last, every credential-like query value seen in the
 * session is looked for in the whole result: a playlist that still holds one
 * is left out and marked, and any other string loses it.
 */
export function withoutQueries<T>(value: T): T {
  const original = JSON.parse(JSON.stringify(value)) as Doc;
  const copy = JSON.parse(JSON.stringify(value)) as Doc;
  const raws = copy.inspection?.raw ?? [];
  const texts = raws.map((r) => r.text);
  for (const r of raws) r.text = '';
  cutAddressFields(copy);
  eachString(copy, (s, set) => set(stripAbsolute(s)));
  raws.forEach((r, i) => {
    const clean = sanitizeText(texts[i] ?? '', r.truncated);
    if (clean === null) {
      r.text = '';
      r.omitted = 'unreadable';
    } else r.text = clean;
  });

  const seen: string[] = [];
  eachString(original, (s) => seen.push(s));
  const secrets = secretValues(seen).flatMap(secretForms);
  if (secrets.length) {
    for (const r of raws) {
      if (secrets.some((x) => r.text.includes(x))) {
        r.text = '';
        r.omitted = 'tokenLeft';
      }
    }
    eachString(copy, (s, set, key) => {
      if (OWN_FIELDS.has(key)) return;
      let out = s;
      for (const x of secrets) if (out.includes(x)) out = out.split(x).join('(hidden)');
      if (out !== s) set(out);
    });
  }
  return copy as T;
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

/** CSV of the DevTools panel's stream requests; t_ms counts from `startedAt`, the start of the window they cover. */
export function networkRequestsCsv(rows: ReadonlyArray<{
  at: number;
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
}>, startedAt: number | null, fullUrls = false): ExportFile {
  const base = startedAt ?? (rows.length ? Math.min(...rows.map((r) => r.at)) : 0);
  return {
    kind: 'segmentsCsv',
    mime: 'text/csv',
    suffix: 'requests.csv',
    text: toCsv(
      ['t_ms', 'kind', 'status', 'bytes', 'ttfb_ms', 'download_ms', 'throughput_bps', 'duration_s', 'headroom', 'cdn_cache', 'http', 'url'],
      rows.map((r) => [
        round(r.at - base, 1),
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
        fullUrls ? r.url : cutAddress(r.url),
      ]),
    ),
  };
}
