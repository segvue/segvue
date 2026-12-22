import {
  NotHlsError,
  parseHlsPlaylist,
  type HlsMasterPlaylist,
  type HlsMediaPlaylist,
  type HlsVariant,
} from './hls-playlist';
import type { StreamProtocol } from './types';

export type Severity = 'error' | 'warning' | 'info';

/**
 * One check result. The core returns codes and values only; the UI turns
 * them into text. `variant` is an index into `Inspection.variants`.
 */
export interface Finding {
  code: string;
  severity: Severity;
  variant?: number;
  values?: Record<string, number | string>;
}

export interface VariantReport extends HlsVariant {
  /** Absolute playlist URL. */
  url: string;
  status: 'ok' | 'failed';
  httpStatus?: number;
  targetDuration: number | null;
  segmentCount: number | null;
  totalDuration: number | null;
  maxSegmentDuration: number | null;
  live: boolean | null;
}

export interface RawPlaylist {
  label: 'master' | number;
  url: string;
  text: string;
  truncated: boolean;
}

export interface Inspection {
  url: string;
  protocol: StreamProtocol;
  checkedAt: number;
  findings: Finding[];
  variants: VariantReport[];
  raw: RawPlaylist[];
}

export type Fetcher = (url: string) => Promise<{ ok: boolean; status: number; text: string }>;

const RAW_LIMIT = 200_000;
const MAX_VARIANTS = 24;

function raw(label: RawPlaylist['label'], url: string, text: string): RawPlaylist {
  return {
    label,
    url,
    text: text.length > RAW_LIMIT ? text.slice(0, RAW_LIMIT) : text,
    truncated: text.length > RAW_LIMIT,
  };
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const round3 = (x: number) => Math.round(x * 1000) / 1000;

/** Checks on one media playlist. */
export function checkMediaPlaylist(p: HlsMediaPlaylist, variant?: number): Finding[] {
  const out: Finding[] = [];
  const at = variant === undefined ? {} : { variant };
  if (p.targetDuration === null) out.push({ code: 'hlsMissingTargetDuration', severity: 'error', ...at });
  if (p.segments.length === 0) {
    out.push({ code: 'hlsEmptyPlaylist', severity: 'error', ...at });
    return out;
  }
  if (p.targetDuration !== null) {
    // RFC 8216 4.3.3.1: each EXTINF, rounded to the nearest integer, must not exceed the target duration.
    const over = p.segments.filter((s) => Math.round(s.duration) > (p.targetDuration as number));
    if (over.length > 0) {
      out.push({
        code: 'hlsSegmentOverTarget',
        severity: 'error',
        ...at,
        values: {
          count: over.length,
          target: p.targetDuration,
          max: round3(Math.max(...over.map((s) => s.duration))),
        },
      });
    }
  }
  return out;
}

/** Checks on a master playlist's variant list. */
export function checkMasterPlaylist(p: HlsMasterPlaylist): Finding[] {
  const out: Finding[] = [];
  if (p.variants.length === 0) {
    out.push({ code: 'hlsNoVariants', severity: 'error' });
    return out;
  }
  p.variants.forEach((v, variant) => {
    if (!v.codecs) out.push({ code: 'hlsMissingCodecs', severity: 'warning', variant });
    const isVideo = !v.codecs || /avc|hvc|hev|av01|vp0?9|dvh/i.test(v.codecs);
    if (isVideo && (v.width === null || v.height === null)) {
      out.push({ code: 'hlsMissingResolution', severity: 'info', variant });
    }
    if (v.bandwidth === null) out.push({ code: 'hlsMissingBandwidth', severity: 'error', variant });
    if (v.bandwidth !== null && v.averageBandwidth !== null && v.averageBandwidth > v.bandwidth) {
      out.push({ code: 'hlsAverageAboveBandwidth', severity: 'warning', variant });
    }
  });
  const seen = new Map<number, number>();
  for (const v of p.variants) if (v.bandwidth !== null) seen.set(v.bandwidth, (seen.get(v.bandwidth) ?? 0) + 1);
  for (const [bandwidth, n] of seen) {
    if (n > 1) out.push({ code: 'hlsDuplicateBandwidth', severity: 'warning', values: { bandwidth, count: n } });
  }
  if (!p.independentSegments) out.push({ code: 'hlsNoIndependentSegments', severity: 'info' });
  return out;
}

/** Checks that compare variants with each other (VOD only for counts and durations). */
export function checkAcrossVariants(reports: VariantReport[]): Finding[] {
  const out: Finding[] = [];
  const ok = reports.filter((r) => r.status === 'ok' && r.segmentCount !== null);
  if (ok.length < 2) return out;

  const targets = [...new Set(ok.map((r) => r.targetDuration).filter((t): t is number => t !== null))];
  if (targets.length > 1) {
    out.push({
      code: 'hlsTargetDurationMismatch',
      severity: 'info',
      values: { values: targets.sort((a, b) => a - b).join(', ') },
    });
  }

  const vod = ok.filter((r) => r.live === false);
  if (vod.length >= 2) {
    const counts = vod.map((r) => r.segmentCount as number);
    const min = Math.min(...counts);
    const max = Math.max(...counts);
    if (min !== max) out.push({ code: 'hlsSegmentCountMismatch', severity: 'warning', values: { min, max } });
    const durations = vod.map((r) => r.totalDuration as number);
    const diff = Math.max(...durations) - Math.min(...durations);
    if (diff > 1) out.push({ code: 'hlsDurationMismatch', severity: 'warning', values: { diff: round3(diff) } });
  }
  return out;
}

function summarize(v: HlsVariant, url: string, p: HlsMediaPlaylist): VariantReport {
  const durations = p.segments.map((s) => s.duration);
  return {
    ...v,
    url,
    status: 'ok',
    targetDuration: p.targetDuration,
    segmentCount: p.segments.length,
    totalDuration: round3(sum(durations)),
    maxSegmentDuration: durations.length ? round3(Math.max(...durations)) : null,
    live: !(p.endList || p.playlistType === 'VOD'),
  };
}

const emptyVariant = (uri: string): HlsVariant => ({
  uri,
  bandwidth: null,
  averageBandwidth: null,
  width: null,
  height: null,
  codecs: null,
  frameRate: null,
});

/**
 * Loads an HLS master (or media) playlist and every variant playlist, then runs the checks.
 * `fetcher` is injected so tests and other hosts can supply their own.
 */
export async function inspectHls(url: string, fetcher: Fetcher, now: () => number = Date.now): Promise<Inspection> {
  const result: Inspection = { url, protocol: 'hls', checkedAt: now(), findings: [], variants: [], raw: [] };
  let top: Awaited<ReturnType<Fetcher>>;
  try {
    top = await fetcher(url);
  } catch {
    result.findings.push({ code: 'fetchFailed', severity: 'error', values: { status: 0 } });
    return result;
  }
  if (!top.ok) {
    result.findings.push({ code: 'fetchFailed', severity: 'error', values: { status: top.status } });
    return result;
  }
  result.raw.push(raw('master', url, top.text));

  let parsed;
  try {
    parsed = parseHlsPlaylist(top.text);
  } catch (err) {
    if (err instanceof NotHlsError) {
      result.findings.push({ code: 'hlsNotPlaylist', severity: 'error' });
      return result;
    }
    throw err;
  }

  if (parsed.type === 'media') {
    // A single media playlist with no master.
    result.variants.push(summarize(emptyVariant(url), url, parsed));
    result.findings.push(...checkMediaPlaylist(parsed, 0));
    return result;
  }

  result.findings.push(...checkMasterPlaylist(parsed));
  const variants = parsed.variants.slice(0, MAX_VARIANTS);
  if (parsed.variants.length > MAX_VARIANTS) {
    result.findings.push({ code: 'hlsTooManyVariants', severity: 'info', values: { checked: MAX_VARIANTS, total: parsed.variants.length } });
  }

  const reports = await Promise.all(
    variants.map(async (v, index): Promise<{ report: VariantReport; findings: Finding[]; text?: string }> => {
      let abs: string;
      try {
        abs = new URL(v.uri, url).toString();
      } catch {
        return { report: { ...v, url: v.uri, status: 'failed', targetDuration: null, segmentCount: null, totalDuration: null, maxSegmentDuration: null, live: null }, findings: [{ code: 'fetchFailed', severity: 'error', variant: index, values: { status: 0 } }] };
      }
      const failed = (status: number) => ({
        report: { ...v, url: abs, status: 'failed' as const, httpStatus: status, targetDuration: null, segmentCount: null, totalDuration: null, maxSegmentDuration: null, live: null },
        findings: [{ code: 'fetchFailed', severity: 'error' as const, variant: index, values: { status } }],
      });
      let res: Awaited<ReturnType<Fetcher>>;
      try {
        res = await fetcher(abs);
      } catch {
        return failed(0);
      }
      if (!res.ok) return failed(res.status);
      let media;
      try {
        media = parseHlsPlaylist(res.text);
      } catch {
        return { ...failed(res.status), findings: [{ code: 'hlsNotPlaylist', severity: 'error', variant: index }] };
      }
      if (media.type !== 'media') {
        return { ...failed(res.status), findings: [{ code: 'hlsNotPlaylist', severity: 'error', variant: index }] };
      }
      return { report: summarize(v, abs, media), findings: checkMediaPlaylist(media, index), text: res.text };
    }),
  );

  reports.forEach((r, index) => {
    result.variants.push(r.report);
    result.findings.push(...r.findings);
    if (r.text !== undefined) result.raw.push(raw(index, r.report.url, r.text));
  });
  result.findings.push(...checkAcrossVariants(result.variants));
  return result;
}

/** DASH: raw MPD only for now; detailed checks come later. */
export async function inspectDash(url: string, fetcher: Fetcher, now: () => number = Date.now): Promise<Inspection> {
  const result: Inspection = { url, protocol: 'dash', checkedAt: now(), findings: [], variants: [], raw: [] };
  try {
    const res = await fetcher(url);
    if (!res.ok) {
      result.findings.push({ code: 'fetchFailed', severity: 'error', values: { status: res.status } });
      return result;
    }
    result.raw.push(raw('master', url, res.text));
    if (!/<MPD[\s>]/.test(res.text)) result.findings.push({ code: 'dashNotMpd', severity: 'error' });
    else result.findings.push({ code: 'dashChecksLater', severity: 'info' });
  } catch {
    result.findings.push({ code: 'fetchFailed', severity: 'error', values: { status: 0 } });
  }
  return result;
}

const SEVERITY_ORDER: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}
