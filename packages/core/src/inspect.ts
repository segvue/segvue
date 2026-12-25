import { maxOf, minOf } from './stats';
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
import { checkSegments, sampledSequences, type ByteFetcher, type SegmentReport, type SegmentSource } from './segment-check';
import { checkDashTracks, checkHlsTracks, checkWebVtt, dashTracks, hlsTracks, isMp4Subtitle, type TrackReport } from './tracks';
import { adSummary, checkDashAds, checkHlsAds, hlsAdBreaks, hlsAdKinds } from './ads';

import { finding, type Finding, type Severity } from './checks';
import { checkKeys, type KeySource } from './aes-key';
import { tokenExpiry } from './token';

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
  /** In a shared export: the text was left out because it couldn't be read safely, or still held a token. */
  omitted?: 'unreadable' | 'tokenLeft';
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
  /** Audio, subtitle and caption tracks the manifest lists. */
  tracks?: TrackReport[];
}

/** `url` is where the response came from after redirects; relative addresses resolve against it. */
export type Fetcher = (url: string) => Promise<{ ok: boolean; status: number; text: string; url?: string }>;

/** The address a fetched playlist's relative links resolve against. */
const baseOf = (res: { url?: string }, requested: string) => res.url || requested;

const RAW_LIMIT = 200_000;
const MAX_VARIANTS = 24;
const MAX_RENDITIONS = 12;
const MAX_IFRAMES = 4;

/** A key written inline (URI="data:…") is the key itself: shown and exported as hidden. */
export function hideInlineKeys(text: string): string {
  // The parser trims each line, so an indented key tag counts as one too.
  return text.replace(/^(\s*#EXT-X-(?:SESSION-)?KEY:.*?URI=")data:[^"]*"/gim, '$1data:(hidden)"');
}

function raw(label: RawPlaylist['label'], url: string, rawText: string): RawPlaylist {
  const text = hideInlineKeys(rawText);
  return {
    label,
    url,
    text: text.length > RAW_LIMIT ? text.slice(0, RAW_LIMIT) : text,
    truncated: text.length > RAW_LIMIT,
  };
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const round3 = (x: number) => Math.round(x * 1000) / 1000;

const EPSILON = 0.005;

/** True when a media playlist uses Low-Latency HLS. */
export const isLowLatency = (p: HlsMediaPlaylist) => p.lowLatency.partTarget !== null || p.lowLatency.parts.length > 0;

/**
 * Low-Latency HLS rules from RFC 8216bis: parts within PART-TARGET, blocking
 * reload, PART-HOLD-BACK of at least twice the part target (three times
 * recommended), and the hints that let players start and switch quickly.
 */
export function checkLowLatency(p: HlsMediaPlaylist, variant?: number, multiVariant = false): Finding[] {
  const out: Finding[] = [];
  const at = variant === undefined ? {} : { variant };
  const ll = p.lowLatency;
  const control = ll.serverControl;
  // HOLD-BACK applies to every live playlist: at least three target durations.
  if (control?.holdBack != null && p.targetDuration !== null && control.holdBack < 3 * p.targetDuration) {
    out.push(finding('hlsHoldBackLow', { ...at, values: { holdBack: control.holdBack, min: 3 * p.targetDuration } }));
  }
  if (!isLowLatency(p)) return out;
  const target = ll.partTarget;
  if (target === null) out.push(finding('llNoPartInf', at));
  else {
    const over = ll.parts.filter((part) => part.duration > target + EPSILON);
    if (over.length) out.push(finding('llPartOverTarget', { ...at, values: { count: over.length, max: round3(maxOf(over.map((x) => x.duration))), target } }));
  }
  if (!control?.canBlockReload) out.push(finding('llNoBlockingReload', at));
  if (control?.partHoldBack == null) out.push(finding('llNoPartHoldBack', at));
  // Part targets like 0.33334 make "three times" a hair over a round hold-back of 1.0; allow for that.
  else if (target !== null && control.partHoldBack < 2 * target - EPSILON) out.push(finding('llPartHoldBackLow', { ...at, values: { holdBack: control.partHoldBack, min: round3(2 * target) } }));
  else if (target !== null && control.partHoldBack < 3 * target - EPSILON) out.push(finding('llPartHoldBackTight', { ...at, values: { holdBack: control.partHoldBack, recommended: round3(3 * target) } }));
  if (!ll.preloadHint) out.push(finding('llNoPreloadHint', at));
  // Only variants: audio renditions often leave INDEPENDENT out, since every audio part is independent.
  if (variant !== undefined && ll.parts.length >= 2 && !ll.parts.some((part) => part.independent)) out.push(finding('llNoIndependentParts', at));
  if (multiVariant && ll.renditionReports === 0) out.push(finding('llNoRenditionReport', at));
  return out;
}

function lowLatencySummary(p: HlsMediaPlaylist): Finding {
  const holdBack = p.lowLatency.serverControl?.partHoldBack;
  return finding('llFound', { values: { part: p.lowLatency.partTarget === null ? '–' : String(p.lowLatency.partTarget), holdBack: holdBack == null ? '–' : String(holdBack) } });
}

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
      out.push(finding('hlsSegmentOverTarget', { ...at, values: { count: over.length, target: p.targetDuration, max: round3(maxOf(over.map((s) => s.duration))), } }));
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
    const min = minOf(counts);
    const max = maxOf(counts);
    if (min !== max) out.push(finding('hlsSegmentCountMismatch', { values: { min, max } }));
    const durations = vod.map((r) => r.totalDuration as number);
    const diff = maxOf(durations) - minOf(durations);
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
    maxSegmentDuration: durations.length ? round3(maxOf(durations)) : null,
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
  const result = await inspectHlsPlaylists(url, fetcher, now, fetchBytes);
  addTokenFindings(result, now());
  return result;
}

async function inspectHlsPlaylists(url: string, fetcher: Fetcher, now: () => number, fetchBytes?: ByteFetcher): Promise<Inspection> {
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
  const base = baseOf(top, url);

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
    if (isLowLatency(parsed)) result.findings.push(lowLatencySummary(parsed));
    result.findings.push(...checkLowLatency(parsed, 0));
    addHlsAds(result, [parsed]);
    addDrm(result, hlsDrm(parsed.keys));
    const keys = await addKeys(result, [{ variant: 0, url: base, playlist: parsed }], fetchBytes);
    if (fetchBytes) {
      await sampleSegments([{ variant: 0, url: base, codecs: null, playlist: parsed }], fetchBytes, result, keys);
      checkUnsignalled(result, (variant) => variant === 0 && parsed.keys.length > 0);
    }
    return result;
  }

  result.findings.push(...checkMasterPlaylist(parsed));
  result.findings.push(...checkHlsTracks(parsed));
  const tracks = hlsTracks(parsed);
  if (tracks.length) result.tracks = tracks;
  const variants = parsed.variants.slice(0, MAX_VARIANTS);
  if (parsed.variants.length > MAX_VARIANTS) {
    result.findings.push(finding('hlsTooManyVariants', { values: { checked: MAX_VARIANTS, total: parsed.variants.length } }));
  }

  const reports = await Promise.all(
    variants.map(async (v, index): Promise<{ report: VariantReport; findings: Finding[]; text?: string; media?: HlsMediaPlaylist; base?: string }> => {
      let abs: string;
      try {
        abs = new URL(v.uri, base).toString();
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
      return { report: summarize(v, abs, media), findings: checkMediaPlaylist(media, index), text: res.text, media, base: baseOf(res, abs) };
    }),
  );

  reports.forEach((r, index) => {
    result.variants.push(r.report);
    result.findings.push(...r.findings);
    if (r.text !== undefined) result.raw.push(raw(index, r.report.url, r.text));
  });
  result.findings.push(...checkAcrossVariants(result.variants));
  const firstLl = reports.find((r) => r.media && isLowLatency(r.media))?.media;
  if (firstLl) result.findings.push(lowLatencySummary(firstLl));
  reports.forEach((r, index) => {
    if (r.media) result.findings.push(...checkLowLatency(r.media, index, reports.length > 1));
  });
  addHlsAds(result, reports.map((r) => r.media ?? null));
  addDrm(result, hlsDrm([...parsed.sessionKeys, ...reports.flatMap((r) => r.media?.keys ?? [])]));
  await checkRenditions(parsed, base, fetcher, result);
  const keys = await addKeys(
    result,
    reports.flatMap((r, index): KeySource[] => (r.media ? [{ variant: index, url: r.base ?? r.report.url, playlist: r.media }] : [])),
    fetchBytes,
  );
  if (fetchBytes) {
    const sources = reports.flatMap((r, index): SegmentSource[] =>
      r.media ? [{ variant: index, url: r.base ?? r.report.url, codecs: r.report.codecs, playlist: r.media }] : [],
    );
    await sampleSegments(sources, fetchBytes, result, keys);
    checkUnsignalled(result, (variant) => (reports[variant]?.media?.keys.length ?? 0) > 0);
  }
  return result;
}

/** Ad markers: checked in the first variant that has them, and compared across variants. */
function addHlsAds(result: Inspection, playlists: Array<HlsMediaPlaylist | null>): void {
  const index = playlists.findIndex((p) => p !== null && hlsAdKinds(p).length > 0);
  if (index < 0) return;
  const first = playlists[index] as HlsMediaPlaylist;
  const summary = adSummary(hlsAdKinds(first), hlsAdBreaks(first));
  if (summary) result.findings.push(summary);
  result.findings.push(...checkHlsAds(first, { variant: index }));
  // Each variant has to mark the same breaks, or the ad comes and goes as the player switches quality.
  const vod = playlists.filter((p): p is HlsMediaPlaylist => p !== null && (p.endList || p.playlistType === 'VOD'));
  if (vod.length > 1) {
    const counts = vod.map(hlsAdBreaks);
    const min = minOf(counts);
    const max = maxOf(counts);
    if (min !== max) result.findings.push(finding('adVariantMismatch', { values: { min, max } }));
  }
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

/** Checks the AES-128 keys and returns those that downloaded, for decrypting segments. */
async function addKeys(result: Inspection, sources: KeySource[], fetchBytes?: ByteFetcher) {
  const { keys, findings } = await checkKeys(sources, fetchBytes, sampledSequences(sources.map((src) => src.playlist)));
  result.findings.push(...findings);
  return keys;
}

async function sampleSegments(sources: SegmentSource[], fetchBytes: ByteFetcher, result: Inspection, keys?: Map<string, Uint8Array>): Promise<void> {
  const { reports, findings } = await checkSegments(sources, fetchBytes, keys);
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
      const from = baseOf(res, abs);
      let media;
      try {
        media = parseHlsPlaylist(res.text);
      } catch {
        return { report: base, findings: [finding('hlsNotPlaylist', { rendition: target.label })] };
      }
      if (media.type !== 'media') return { report: base, findings: [finding('hlsNotPlaylist', { rendition: target.label })] };
      for (const f of checkMediaPlaylist(media)) findings.push({ ...f, rendition: target.label });
      if (!target.iframe) for (const f of checkLowLatency(media, undefined, master.variants.length > 1)) findings.push({ ...f, rendition: target.label });
      if (target.iframe && !media.iframesOnly) findings.push(finding('hlsIframeNotIframesOnly', { rendition: target.label }));
      const firstSegment = media.segments[0];
      if (target.type === 'SUBTITLES' && firstSegment && !isMp4Subtitle(firstSegment.uri)) findings.push(...(await checkSubtitleSegment(new URL(firstSegment.uri, from).toString(), target.label, fetcher)));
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

/** Reads the first WebVTT segment of a subtitle playlist. */
async function checkSubtitleSegment(url: string, rendition: string, fetcher: Fetcher): Promise<Finding[]> {
  try {
    const res = await fetcher(url);
    if (!res.ok) return [finding('segFetchFailed', { rendition, values: { sequence: 1, status: res.status } })];
    return checkWebVtt(res.text, rendition);
  } catch {
    return [finding('segFetchFailed', { rendition, values: { sequence: 1, status: 0 } })];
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
  // The player picks between representations of one adaptation set by bandwidth, so only a tie within a set is a problem;
  // two audio languages, or an HEVC and an AVC set, may well share a bandwidth.
  const seen = new Map<string, number>();
  for (const r of reps) {
    if ((r.contentType === 'video' || r.contentType === 'audio') && r.bandwidth !== null) seen.set(`${r.group} ${r.bandwidth}`, (seen.get(`${r.group} ${r.bandwidth}`) ?? 0) + 1);
  }
  const reported = new Set<number>();
  for (const [key, count] of seen) {
    const bandwidth = Number(key.slice(key.indexOf(' ') + 1));
    if (count > 1 && !reported.has(bandwidth)) {
      reported.add(bandwidth);
      out.push(finding('dashDuplicateBandwidth', { values: { bandwidth, count } }));
    }
  }
  const durations = [...new Set(reps.filter((r) => r.contentType === 'video').map(typicalSegmentDuration).filter((d): d is number => d !== null).map(round3))];
  if (durations.length > 1) out.push(finding('dashSegmentDurationMismatch', { values: { values: durations.sort((a, b) => a - b).join(', ') } }));
  if (mpd.periodCount > 1) out.push(finding('dashMultiPeriod', { values: { count: mpd.periodCount } }));
  if (mpd.type === 'dynamic') {
    const { targetLatency, availabilityTimeOffset } = mpd.lowLatency;
    if (targetLatency !== null || (availabilityTimeOffset ?? 0) > 0) {
      out.push(finding('dashLowLatency', { values: { target: targetLatency === null ? '–' : String(round3(targetLatency)), offset: availabilityTimeOffset === null ? '–' : String(round3(availabilityTimeOffset)) } }));
      // Without a target in ServiceDescription, each player picks its own and latency differs between them.
      if (targetLatency === null) out.push(finding('dashLlNoTarget'));
    }
    if (!mpd.availabilityStartTime) out.push(finding('dashLiveNoAvailabilityStart'));
    if (!mpd.hasUtcTiming) out.push(finding('dashLiveNoUtcTiming'));
    if (mpd.minimumUpdatePeriod === null) out.push(finding('dashLiveNoUpdatePeriod'));
    if (mpd.suggestedPresentationDelay !== null) out.push(finding('dashLiveDelay', { values: { delay: round3(mpd.suggestedPresentationDelay) } }));
  }
  return out;
}

/** Loads an MPD and checks it; representations fill the variant table. */
export async function inspectDash(url: string, fetcher: Fetcher, now: () => number = Date.now, fetchBytes?: ByteFetcher): Promise<Inspection> {
  const result = await inspectDashManifest(url, fetcher, now, fetchBytes);
  addTokenFindings(result, now());
  return result;
}

/**
 * A signed address that has expired, or will before a VOD stream ends.
 * Read from the URL alone, so it explains a 403 without another request.
 */
function addTokenFindings(result: Inspection, nowMs: number): void {
  const expiry = tokenExpiry(result.url);
  if (!expiry) return;
  if (expiry.at <= nowMs) {
    result.findings.unshift(finding('tokenExpired', { values: { source: expiry.source, minutes: Math.round((nowMs - expiry.at) / 60_000) } }));
    return;
  }
  // Compared in seconds; minutes are only for the text, never less than 1 while it is still valid.
  const remainingS = (expiry.at - nowMs) / 1000;
  const minutes = Math.max(1, Math.round(remainingS / 60));
  const first = result.variants.find((v) => v.totalDuration !== null);
  const vodSeconds = first && first.live === false && first.totalDuration !== null ? first.totalDuration : null;
  if (vodSeconds !== null && remainingS < vodSeconds) {
    result.findings.push(finding('tokenExpiresBeforeEnd', { values: { source: expiry.source, minutes, duration: Math.ceil(vodSeconds / 60) } }));
  } else {
    result.findings.push(finding('tokenExpires', { values: { source: expiry.source, minutes } }));
  }
}

async function inspectDashManifest(url: string, fetcher: Fetcher, now: () => number, fetchBytes?: ByteFetcher): Promise<Inspection> {
  const result: Inspection = { url, protocol: 'dash', checkedAt: now(), findings: [], variants: [], renditions: [], raw: [] };
  let text: string;
  let base = url;
  try {
    const res = await fetcher(url);
    if (!res.ok) {
      result.findings.push(finding('fetchFailed', { values: { status: res.status } }));
      return result;
    }
    text = res.text;
    base = baseOf(res, url);
  } catch {
    result.findings.push(finding('fetchFailed', { values: { status: 0 } }));
    return result;
  }
  result.raw.push(raw('master', url, text));
  const mpd = /<(?:\w+:)?MPD[\s>]/.test(text) ? parseMpd(text, base) : null;
  if (!mpd) {
    result.findings.push(finding('dashNotMpd'));
    return result;
  }
  const shown = mpd.representations.filter((rep) => rep.contentType === 'video' || rep.contentType === 'audio' || rep.contentType === 'other');
  for (const r of shown) {
    const segment = typicalSegmentDuration(r);
    const max = r.timeline.length ? maxOf(r.timeline.map((e) => e.d)) / r.timescale : segment;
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
      segmentCount: r.timelineCount || (segment && mpd.mediaPresentationDuration ? Math.ceil(mpd.mediaPresentationDuration / segment) : null),
      totalDuration: mpd.mediaPresentationDuration === null ? null : round3(mpd.mediaPresentationDuration),
      maxSegmentDuration: max === null ? null : round3(max),
      live: mpd.type === 'dynamic',
    });
  }
  result.findings.push(...checkMpd(mpd));
  result.findings.push(...checkDashTracks(mpd));
  const tracks = dashTracks(mpd);
  if (tracks.length) result.tracks = tracks;
  result.findings.push(...checkDashAds(mpd));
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
