import { parseMpd, typicalSegmentDuration, type DashManifest, type DashRepresentation } from './dash-mpd';
import { dashSegmentSources } from './dash-segments';
import { checkDrmSummary, dashDrm, hlsDrm, mpdKid, mpdScheme, systemOfId, type DrmSummary } from './drm';
import {
  NotHlsError,
  parseHlsPlaylist,
  type HlsMasterPlaylist,
  type HlsMediaPlaylist,
  type HlsMediaRendition,
  type HlsVariant,
} from './hls-playlist';
import type { StreamProtocol } from './types';
import { checkSegments, type ByteFetcher, type SegmentReport, type SegmentSource } from './segment-check';

import { finding, type Finding, type Severity } from './checks';

export type { Finding, Severity } from './checks';

/** An alternate rendition (EXT-X-MEDIA) or I-frame playlist that was checked. */
export interface RenditionReport {
  type: string;
  label: string;
  url: string;
  status: 'ok' | 'failed';
  targetDuration: number | null;
  segmentCount: number | null;
  totalDuration: number | null;
  live: boolean | null;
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
  renditions: RenditionReport[];
  raw: RawPlaylist[];
  /** Segments downloaded and read, when the host can fetch bytes. */
  segments?: SegmentReport[];
  /** DRM the manifest signals, when it signals any. */
  drm?: DrmSummary;
}

export type Fetcher = (url: string) => Promise<{ ok: boolean; status: number; text: string }>;

const RAW_LIMIT = 200_000;
const MAX_VARIANTS = 24;
const MAX_RENDITIONS = 12;
const MAX_IFRAMES = 4;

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
  if (p.targetDuration === null) out.push(finding('hlsMissingTargetDuration', { ...at }));
  if (p.segments.length === 0) {
    out.push(finding('hlsEmptyPlaylist', { ...at }));
    return out;
  }
  if (p.targetDuration !== null) {
    // RFC 8216 4.3.3.1: each EXTINF, rounded to the nearest integer, must not exceed the target duration.
    const over = p.segments.filter((s) => Math.round(s.duration) > (p.targetDuration as number));
    if (over.length > 0) {
      out.push(finding('hlsSegmentOverTarget', { ...at, values: { count: over.length, target: p.targetDuration, max: round3(Math.max(...over.map((s) => s.duration))), } }));
    }
  }
  return out;
}

/** Checks on a master playlist's variant list. */
export function checkMasterPlaylist(p: HlsMasterPlaylist): Finding[] {
  const out: Finding[] = [];
  if (p.variants.length === 0) {
    out.push(finding('hlsNoVariants'));
    return out;
  }
  p.variants.forEach((v, variant) => {
    if (!v.codecs) out.push(finding('hlsMissingCodecs', { variant }));
    const isVideo = !v.codecs || /avc|hvc|hev|av01|vp0?9|dvh/i.test(v.codecs);
    if (isVideo && (v.width === null || v.height === null)) {
      out.push(finding('hlsMissingResolution', { variant }));
    }
    if (v.bandwidth === null) out.push(finding('hlsMissingBandwidth', { variant }));
    if (v.bandwidth !== null && v.averageBandwidth !== null && v.averageBandwidth > v.bandwidth) {
      out.push(finding('hlsAverageAboveBandwidth', { variant }));
    }
  });
  // Every AUDIO or SUBTITLES group a variant names must be defined by EXT-X-MEDIA.
  const groups = new Set(p.media.map((m) => `${m.type}:${m.groupId}`));
  p.variants.forEach((v, variant) => {
    if (v.audio && !groups.has(`AUDIO:${v.audio}`)) out.push(finding('hlsMissingMediaGroup', { variant, values: { group: v.audio } }));
    if (v.subtitles && !groups.has(`SUBTITLES:${v.subtitles}`)) out.push(finding('hlsMissingMediaGroup', { variant, values: { group: v.subtitles } }));
  });
  const seen = new Map<number, number>();
  for (const v of p.variants) if (v.bandwidth !== null) seen.set(v.bandwidth, (seen.get(v.bandwidth) ?? 0) + 1);
  for (const [bandwidth, n] of seen) {
    if (n > 1) out.push(finding('hlsDuplicateBandwidth', { values: { bandwidth, count: n } }));
  }
  if (!p.independentSegments) out.push(finding('hlsNoIndependentSegments'));
  return out;
}

/** Checks that compare variants with each other (VOD only for counts and durations). */
export function checkAcrossVariants(reports: VariantReport[]): Finding[] {
  const out: Finding[] = [];
  const ok = reports.filter((r) => r.status === 'ok' && r.segmentCount !== null);
  if (ok.length < 2) return out;

  const targets = [...new Set(ok.map((r) => r.targetDuration).filter((t): t is number => t !== null))];
  if (targets.length > 1) {
    out.push(finding('hlsTargetDurationMismatch', { values: { values: targets.sort((a, b) => a - b).join(', ') } }));
  }

  const vod = ok.filter((r) => r.live === false);
  if (vod.length >= 2) {
    const counts = vod.map((r) => r.segmentCount as number);
    const min = Math.min(...counts);
    const max = Math.max(...counts);
    if (min !== max) out.push(finding('hlsSegmentCountMismatch', { values: { min, max } }));
    const durations = vod.map((r) => r.totalDuration as number);
    const diff = Math.max(...durations) - Math.min(...durations);
    if (diff > 1) out.push(finding('hlsDurationMismatch', { values: { diff: round3(diff) } }));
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
export async function inspectHls(url: string, fetcher: Fetcher, now: () => number = Date.now, fetchBytes?: ByteFetcher): Promise<Inspection> {
  const result: Inspection = { url, protocol: 'hls', checkedAt: now(), findings: [], variants: [], renditions: [], raw: [] };
  let top: Awaited<ReturnType<Fetcher>>;
  try {
    top = await fetcher(url);
  } catch {
    result.findings.push(finding('fetchFailed', { values: { status: 0 } }));
    return result;
  }
  if (!top.ok) {
    result.findings.push(finding('fetchFailed', { values: { status: top.status } }));
    return result;
  }
  result.raw.push(raw('master', url, top.text));

  let parsed;
  try {
    parsed = parseHlsPlaylist(top.text);
  } catch (err) {
    if (err instanceof NotHlsError) {
      result.findings.push(finding('hlsNotPlaylist'));
      return result;
    }
    throw err;
  }

  if (parsed.type === 'media') {
    // A single media playlist with no master.
    result.variants.push(summarize(emptyVariant(url), url, parsed));
    result.findings.push(...checkMediaPlaylist(parsed, 0));
    addDrm(result, hlsDrm(parsed.keys));
    if (fetchBytes) {
      await sampleSegments([{ variant: 0, url, codecs: null, playlist: parsed }], fetchBytes, result);
      checkUnsignalled(result, (variant) => variant === 0 && parsed.keys.length > 0);
    }
    return result;
  }

  result.findings.push(...checkMasterPlaylist(parsed));
  const variants = parsed.variants.slice(0, MAX_VARIANTS);
  if (parsed.variants.length > MAX_VARIANTS) {
    result.findings.push(finding('hlsTooManyVariants', { values: { checked: MAX_VARIANTS, total: parsed.variants.length } }));
  }

  const reports = await Promise.all(
    variants.map(async (v, index): Promise<{ report: VariantReport; findings: Finding[]; text?: string; media?: HlsMediaPlaylist }> => {
      let abs: string;
      try {
        abs = new URL(v.uri, url).toString();
      } catch {
        return { report: { ...v, url: v.uri, status: 'failed', targetDuration: null, segmentCount: null, totalDuration: null, maxSegmentDuration: null, live: null }, findings: [finding('fetchFailed', { variant: index, values: { status: 0 } })] };
      }
      const failed = (status: number) => ({
        report: { ...v, url: abs, status: 'failed' as const, httpStatus: status, targetDuration: null, segmentCount: null, totalDuration: null, maxSegmentDuration: null, live: null },
        findings: [finding('fetchFailed', { variant: index, values: { status } })],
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
        return { ...failed(res.status), findings: [finding('hlsNotPlaylist', { variant: index })] };
      }
      if (media.type !== 'media') {
        return { ...failed(res.status), findings: [finding('hlsNotPlaylist', { variant: index })] };
      }
      return { report: summarize(v, abs, media), findings: checkMediaPlaylist(media, index), text: res.text, media };
    }),
  );

  reports.forEach((r, index) => {
    result.variants.push(r.report);
    result.findings.push(...r.findings);
    if (r.text !== undefined) result.raw.push(raw(index, r.report.url, r.text));
  });
  result.findings.push(...checkAcrossVariants(result.variants));
  addDrm(result, hlsDrm([...parsed.sessionKeys, ...reports.flatMap((r) => r.media?.keys ?? [])]));
  await checkRenditions(parsed, url, fetcher, result);
  if (fetchBytes) {
    const sources = reports.flatMap((r, index): SegmentSource[] =>
      r.media ? [{ variant: index, url: r.report.url, codecs: r.report.codecs, playlist: r.media }] : [],
    );
    await sampleSegments(sources, fetchBytes, result);
    checkUnsignalled(result, (variant) => (reports[variant]?.media?.keys.length ?? 0) > 0);
  }
  return result;
}

function addDrm(result: Inspection, drm: DrmSummary): void {
  if (!drm.systems.length && !drm.schemes.length) return;
  result.drm = drm;
  result.findings.push(...checkDrmSummary(drm));
}

/** Encrypted segments in a variant whose manifest names no key: players won't set up decryption. */
function checkUnsignalled(result: Inspection, signalled: (variant: number) => boolean): void {
  const seen = new Set<number>();
  for (const r of result.segments ?? []) {
    if (seen.has(r.variant) || !(r.protection?.scheme || r.protection?.kid) || signalled(r.variant)) continue;
    seen.add(r.variant);
    result.findings.push(finding('drmUnsignalled', { variant: r.variant }));
  }
}

/** Per representation: the MPD's KID, scheme and pssh against the init segment that was read. */
function checkDashProtection(result: Inspection, reps: DashRepresentation[]): void {
  const done = new Set<number>();
  for (const r of result.segments ?? []) {
    const rep = reps[r.variant];
    if (!rep || done.has(r.variant) || r.status !== 'ok' || r.container !== 'fmp4') continue;
    done.add(r.variant);
    const where = { variant: r.variant };
    const found = r.protection;
    const encrypted = !!(found?.scheme || found?.kid);
    if (!rep.protection.length) {
      if (encrypted) result.findings.push(finding('drmUnsignalled', where));
      continue;
    }
    if (!encrypted) continue;
    const kid = mpdKid(rep);
    if (kid && found?.kid && kid !== found.kid) result.findings.push(finding('drmKidMismatch', { ...where, values: { listed: kid, found: found.kid } }));
    const scheme = mpdScheme(rep);
    if (scheme && found?.scheme && scheme !== found.scheme) result.findings.push(finding('drmSchemeMismatch', { ...where, values: { listed: scheme, found: found.scheme } }));
    // Widevine and PlayReady build their license request from a pssh: in the MPD or in the init segment.
    const needs = rep.protection.map((p) => systemOfId(p.schemeIdUri)).filter((sys) => sys === 'widevine' || sys === 'playready');
    const inMpd = rep.protection.some((p) => p.pssh);
    if (needs.length && !inMpd && !needs.some((sys) => found?.pssh.includes(sys!))) result.findings.push(finding('drmNoPssh', where));
  }
}

async function sampleSegments(sources: SegmentSource[], fetchBytes: ByteFetcher, result: Inspection): Promise<void> {
  const { reports, findings } = await checkSegments(sources, fetchBytes);
  result.segments = reports;
  result.findings.push(...findings);
}

const renditionLabel = (m: HlsMediaRendition) => [m.type, m.name || m.groupId, m.language].filter(Boolean).join(' ');

/** Loads alternate renditions and I-frame playlists and checks them like variants. */
async function checkRenditions(master: HlsMasterPlaylist, url: string, fetcher: Fetcher, result: Inspection): Promise<void> {
  const targets = [
    ...master.media
      .filter((m): m is HlsMediaRendition & { uri: string } => m.uri !== null)
      .slice(0, MAX_RENDITIONS)
      .map((m) => ({ type: m.type, label: renditionLabel(m), uri: m.uri, iframe: false })),
    ...master.iframes.slice(0, MAX_IFRAMES).map((f, i) => ({ type: 'I-FRAME', label: `I-FRAME ${i + 1}`, uri: f.uri, iframe: true })),
  ];
  const reports = await Promise.all(
    targets.map(async (target) => {
      const base: RenditionReport = { type: target.type, label: target.label, url: target.uri, status: 'failed', targetDuration: null, segmentCount: null, totalDuration: null, live: null };
      const findings: Finding[] = [];
      let abs: string;
      try {
        abs = new URL(target.uri, url).toString();
      } catch {
        return { report: base, findings: [finding('fetchFailed', { rendition: target.label, values: { status: 0 } })] };
      }
      base.url = abs;
      let res: Awaited<ReturnType<Fetcher>>;
      try {
        res = await fetcher(abs);
      } catch {
        return { report: base, findings: [finding('fetchFailed', { rendition: target.label, values: { status: 0 } })] };
      }
      if (!res.ok) return { report: base, findings: [finding('fetchFailed', { rendition: target.label, values: { status: res.status } })] };
      let media;
      try {
        media = parseHlsPlaylist(res.text);
      } catch {
        return { report: base, findings: [finding('hlsNotPlaylist', { rendition: target.label })] };
      }
      if (media.type !== 'media') return { report: base, findings: [finding('hlsNotPlaylist', { rendition: target.label })] };
      for (const f of checkMediaPlaylist(media)) findings.push({ ...f, rendition: target.label });
      if (target.iframe && !media.iframesOnly) findings.push(finding('hlsIframeNotIframesOnly', { rendition: target.label }));
      const durations = media.segments.map((s) => s.duration);
      return {
        report: {
          ...base,
          status: 'ok' as const,
          targetDuration: media.targetDuration,
          segmentCount: media.segments.length,
          totalDuration: round3(sum(durations)),
          live: !(media.endList || media.playlistType === 'VOD'),
        },
        findings,
      };
    }),
  );
  // A VOD audio or subtitle track much shorter or longer than the video ends early or plays on in silence.
  const video = result.variants.find((v) => v.status === 'ok' && v.live === false && v.totalDuration !== null);
  for (const r of reports) {
    result.renditions.push(r.report);
    result.findings.push(...r.findings);
    const rep = r.report;
    if (video && rep.status === 'ok' && rep.live === false && rep.type !== 'I-FRAME' && rep.totalDuration !== null) {
      const diff = Math.abs(rep.totalDuration - (video.totalDuration as number));
      if (diff > 1) result.findings.push(finding('hlsRenditionDurationMismatch', { rendition: rep.label, values: { diff: round3(diff) } }));
    }
  }
}

/** Checks on an MPD: representations, segment information and live settings. */
export function checkMpd(mpd: DashManifest): Finding[] {
  const out: Finding[] = [];
  const reps = mpd.representations.filter((r) => r.contentType === 'video' || r.contentType === 'audio' || r.contentType === 'other');
  if (reps.length === 0) {
    out.push(finding('dashNoRepresentations'));
    return out;
  }
  reps.forEach((r, variant) => {
    if (!r.codecs) out.push(finding('dashMissingCodecs', { variant }));
    if (r.bandwidth === null) out.push(finding('dashMissingBandwidth', { variant }));
    if (r.contentType === 'video' && (r.width === null || r.height === null)) out.push(finding('dashMissingResolution', { variant }));
  });
  for (const type of ['video', 'audio'] as const) {
    const seen = new Map<number, number>();
    for (const r of reps) if (r.contentType === type && r.bandwidth !== null) seen.set(r.bandwidth, (seen.get(r.bandwidth) ?? 0) + 1);
    for (const [bandwidth, count] of seen) if (count > 1) out.push(finding('dashDuplicateBandwidth', { values: { bandwidth, count } }));
  }
  const durations = [...new Set(reps.filter((r) => r.contentType === 'video').map(typicalSegmentDuration).filter((d): d is number => d !== null).map(round3))];
  if (durations.length > 1) out.push(finding('dashSegmentDurationMismatch', { values: { values: durations.sort((a, b) => a - b).join(', ') } }));
  if (mpd.periodCount > 1) out.push(finding('dashMultiPeriod', { values: { count: mpd.periodCount } }));
  if (mpd.type === 'dynamic') {
    if (!mpd.availabilityStartTime) out.push(finding('dashLiveNoAvailabilityStart'));
    if (!mpd.hasUtcTiming) out.push(finding('dashLiveNoUtcTiming'));
    if (mpd.minimumUpdatePeriod === null) out.push(finding('dashLiveNoUpdatePeriod'));
    if (mpd.suggestedPresentationDelay !== null) out.push(finding('dashLiveDelay', { values: { delay: round3(mpd.suggestedPresentationDelay) } }));
  }
  return out;
}

/** Loads an MPD and checks it; representations fill the variant table. */
export async function inspectDash(url: string, fetcher: Fetcher, now: () => number = Date.now, fetchBytes?: ByteFetcher): Promise<Inspection> {
  const result: Inspection = { url, protocol: 'dash', checkedAt: now(), findings: [], variants: [], renditions: [], raw: [] };
  let text: string;
  try {
    const res = await fetcher(url);
    if (!res.ok) {
      result.findings.push(finding('fetchFailed', { values: { status: res.status } }));
      return result;
    }
    text = res.text;
  } catch {
    result.findings.push(finding('fetchFailed', { values: { status: 0 } }));
    return result;
  }
  result.raw.push(raw('master', url, text));
  const mpd = /<(?:\w+:)?MPD[\s>]/.test(text) ? parseMpd(text, url) : null;
  if (!mpd) {
    result.findings.push(finding('dashNotMpd'));
    return result;
  }
  const shown = mpd.representations.filter((rep) => rep.contentType === 'video' || rep.contentType === 'audio' || rep.contentType === 'other');
  for (const r of shown) {
    const segment = typicalSegmentDuration(r);
    const max = r.timeline.length ? Math.max(...r.timeline.map((e) => e.d)) / r.timescale : segment;
    result.variants.push({
      uri: r.id,
      url: r.media ?? url,
      bandwidth: r.bandwidth,
      averageBandwidth: null,
      width: r.width,
      height: r.height,
      codecs: r.codecs,
      frameRate: r.frameRate,
      status: 'ok',
      targetDuration: segment === null ? null : round3(segment),
      segmentCount: r.timeline.length || (segment && mpd.mediaPresentationDuration ? Math.ceil(mpd.mediaPresentationDuration / segment) : null),
      totalDuration: mpd.mediaPresentationDuration === null ? null : round3(mpd.mediaPresentationDuration),
      maxSegmentDuration: max === null ? null : round3(max),
      live: mpd.type === 'dynamic',
    });
  }
  result.findings.push(...checkMpd(mpd));
  addDrm(result, dashDrm(shown));
  // Clear and protected video side by side: a switch between them can stall on the key session.
  const video = shown.filter((r) => r.contentType !== 'audio');
  const protectedCount = video.filter((r) => r.protection.length).length;
  if (protectedCount && protectedCount < video.length) result.findings.push(finding('drmMixedClear', { values: { clear: video.length - protectedCount, protected: protectedCount } }));
  if (fetchBytes) {
    const { sources, findings } = await dashSegmentSources(mpd, shown, result.checkedAt, fetchBytes);
    result.findings.push(...findings);
    await sampleSegments(sources, fetchBytes, result);
    checkDashProtection(result, shown);
  }
  return result;
}

const SEVERITY_ORDER: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}
