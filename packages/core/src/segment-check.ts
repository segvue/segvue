import { maxOf, minOf } from './stats';
import { decryptAes128, isAes128, ivFor, keyUrl, type KeyStore } from './aes-key';
import { finding, type Finding } from './checks';
import type { ByteRange, HlsMediaPlaylist, HlsSegment } from './hls-playlist';
import type { InitProtection } from './drm';
import { codecFamily, probeSegment, type CodecFamily, type Container } from './media-probe';

/** Fetches bytes, optionally a byte range. Injected so tests and other hosts can supply their own. */
export type ByteFetcher = (url: string, range: ByteRange | null) => Promise<{ ok: boolean; status: number; bytes: Uint8Array }>;

/** One segment that was downloaded and read. */
export interface SegmentReport {
  /** Index into Inspection.variants. */
  variant: number;
  /** Media sequence number of the segment. */
  sequence: number;
  url: string;
  status: 'ok' | 'failed' | 'unreadable';
  httpStatus?: number;
  container: Container;
  codecs: CodecFamily[];
  start: number | null;
  duration: number | null;
  /** EXTINF of the segment. */
  listedDuration: number;
  keyframeStart: boolean | null;
  /** Protection boxes found in the init segment or the segment (fMP4 only). */
  protection?: InitProtection;
  /** The segment was AES-128 encrypted and read after decrypting it with its key. */
  decrypted?: boolean;
}

/**
 * A variant to sample: its index, its declared CODECS and its media playlist
 * (for DASH, one built from the MPD). Segments are compared across sources of
 * the same group only: one DASH adaptation set, or all variants of HLS.
 */
export interface SegmentSource {
  variant: number;
  url: string;
  codecs: string | null;
  playlist: HlsMediaPlaylist;
  group?: string;
  /** The playlist was built from an MPD, so findings name the MPD instead of HLS tags. */
  dash?: boolean;
}

/** How many variants and segments a check downloads; enough to compare, small enough to stay quick. */
export const SEGMENT_VARIANTS = 6;
const PER_VARIANT = 2;

/** Allowed differences before a finding. */
const DURATION_SLACK_S = 0.25;
const DURATION_SLACK_SHARE = 0.1;
const GAP_SLACK_S = 0.1;
const ALIGN_SLACK_S = 0.1;

const round3 = (x: number) => Math.round(x * 1000) / 1000;

/**
 * Which segments to read: the first two of a VOD playlist; for live, two near
 * the live edge but not the newest, which may still be on its way to the CDN.
 * Live variants are matched by media sequence number, so they compare like with like.
 */
function pick(p: HlsMediaPlaylist, wanted: number[] | null): Array<{ seq: number; seg: HlsSegment; prev: HlsSegment | null }> {
  const at = (seq: number) => {
    const i = seq - p.mediaSequence;
    return i >= 0 && i < p.segments.length ? { seq, seg: p.segments[i]!, prev: i > 0 ? p.segments[i - 1]! : null } : null;
  };
  if (wanted) return wanted.map(at).filter((x): x is NonNullable<typeof x> => x !== null);
  const live = !(p.endList || p.playlistType === 'VOD');
  const n = p.segments.length;
  const first = live && n > PER_VARIANT + 1 ? n - PER_VARIANT - 1 : 0;
  const out = [];
  for (let i = first; i < Math.min(n, first + PER_VARIANT); i++) out.push(at(p.mediaSequence + i)!);
  return out;
}

/**
 * The media sequence numbers the segment check will read in each playlist,
 * in the order it reads them; the first playlist picks for all, as checkSegments does.
 */
export function sampledSequences(playlists: HlsMediaPlaylist[]): number[][] {
  const usable = playlists.slice(0, SEGMENT_VARIANTS);
  const first = usable.find((p) => p.segments.length > 0);
  const wanted = first ? pick(first, null).map((x) => x.seq) : [];
  return usable.map((p) => pick(p, wanted).map((x) => x.seq));
}

/**
 * Downloads a few segments of each variant, reads what is inside, and checks
 * it against the playlist: keyframe at the start, codecs, length, timestamps
 * running on from one segment to the next, and the same start across variants.
 */
export async function checkSegments(
  sources: SegmentSource[],
  fetchBytes: ByteFetcher,
  keys: KeyStore = new Map(),
): Promise<{ reports: SegmentReport[]; findings: Finding[] }> {
  const findings: Finding[] = [];
  const usable = sources.slice(0, SEGMENT_VARIANTS);
  // AES-128 segments are read after decrypting them, when their key downloaded.
  const keyOf = (src: SegmentSource, seg: HlsSegment) => {
    if (!isAes128(seg.key)) return null;
    const url = keyUrl(seg.key, src.url);
    return url ? (keys.get(url) ?? null) : null;
  };
  const readable = (src: SegmentSource) => !src.playlist.encrypted || src.playlist.segments.some((seg) => keyOf(src, seg) !== null);
  if (usable.some((s) => !readable(s))) findings.push(finding('segEncrypted'));
  const clear = usable.filter((s) => readable(s) && s.playlist.segments.length > 0);
  if (!clear.length) return { reports: [], findings };

  // The first source of each group picks the segments; the others read the same ones.
  const groupPicks = new Map<string, number[]>();
  for (const src of clear) {
    const g = src.group ?? '';
    if (!groupPicks.has(g)) groupPicks.set(g, pick(src.playlist, null).map((x) => x.seq));
  }
  const perVariant = await Promise.all(
    clear.map(async (src) => {
      const picks = pick(src.playlist, groupPicks.get(src.group ?? '') ?? null);
      const inits = new Map<string, Uint8Array | null>();
      const out: Array<SegmentReport & { discontinuity: boolean; decryptFailed?: boolean }> = [];
      const noKey: number[] = [];
      for (const { seq, seg } of picks) {
        // Its key wasn't among those downloaded (the check fetches only a few): not checked, rather than unreadable.
        if (isAes128(seg.key) && keyOf(src, seg) === null) {
          noKey.push(seq);
          continue;
        }
        const url = new URL(seg.uri, src.url).toString();
        const base = { variant: src.variant, sequence: seq, url, listedDuration: seg.duration, discontinuity: seg.discontinuity };
        let init: Uint8Array | undefined;
        if (seg.map) {
          const mapUrl = new URL(seg.map.uri, src.url).toString();
          const key = `${mapUrl}#${seg.map.byteRange?.offset ?? ''}`;
          if (!inits.has(key)) {
            const res = await fetchBytes(mapUrl, seg.map.byteRange).catch(() => null);
            inits.set(key, res?.ok ? res.bytes : null);
          }
          init = inits.get(key) ?? undefined;
        }
        let res: Awaited<ReturnType<ByteFetcher>> | null;
        try {
          res = await fetchBytes(url, seg.byteRange);
        } catch {
          res = null;
        }
        if (!res?.ok) {
          out.push({ ...base, status: 'failed', httpStatus: res?.status ?? 0, container: 'unknown', codecs: [], start: null, duration: null, keyframeStart: null });
          continue;
        }
        let bytes = res.bytes;
        let decrypted = false;
        if (isAes128(seg.key)) {
          const key = keyOf(src, seg);
          const plain = key ? await decryptAes128(bytes, key, ivFor(seg.key, seq)) : null;
          if (!plain) {
            out.push({ ...base, status: 'unreadable', container: 'unknown', codecs: [], start: null, duration: null, keyframeStart: null, decryptFailed: key !== null });
            continue;
          }
          bytes = plain;
          decrypted = true;
        }
        const probe = probeSegment(bytes, init);
        out.push({ ...base, status: probe.container === 'unknown' ? 'unreadable' : 'ok', ...probe, ...(decrypted ? { decrypted } : {}) });
      }
      return { src, out, noKey };
    }),
  );

  const reports: SegmentReport[] = [];
  const firsts = new Map<string, SegmentReport[]>();
  for (const { src, out, noKey } of perVariant) {
    const where = { variant: src.variant };
    if (noKey.length) findings.push(finding('segKeyNotFetched', { ...where, values: { sequence: noKey[0]!, count: noKey.length } }));
    const dash = !!src.dash;
    const declared = (src.codecs ?? '')
      .split(',')
      .map(codecFamily)
      .filter((c): c is CodecFamily => c !== null);
    let reportedCodec = false;
    let reportedKey = false;
    out.forEach((r, i) => {
      const { discontinuity, decryptFailed, ...report } = r;
      reports.push(report);
      if (decryptFailed) {
        findings.push(finding('segDecryptFailed', { ...where, values: { sequence: r.sequence } }));
        return;
      }
      if (r.status === 'failed') {
        findings.push(finding('segFetchFailed', { ...where, values: { sequence: r.sequence, status: r.httpStatus ?? 0 } }));
        return;
      }
      if (r.status === 'unreadable') {
        findings.push(finding('segUnreadable', { ...where, values: { sequence: r.sequence } }));
        return;
      }
      if (i === 0) firsts.set(src.group ?? '', [...(firsts.get(src.group ?? '') ?? []), report]);
      if (r.keyframeStart === false && !reportedKey) {
        findings.push(finding('segNoKeyframe', { ...where, values: { sequence: r.sequence } }));
        reportedKey = true;
      }
      const unexpected = r.codecs.filter((c) => c !== 'encrypted' && !declared.includes(c));
      if (declared.length && unexpected.length && !reportedCodec) {
        findings.push(finding(dash ? 'segCodecMismatchMpd' : 'segCodecMismatch', { ...where, values: { found: unexpected.join(', '), listed: src.codecs ?? '' } }));
        reportedCodec = true;
      }
      if (r.duration !== null) {
        const slack = Math.max(DURATION_SLACK_S, r.listedDuration * DURATION_SLACK_SHARE);
        if (Math.abs(r.duration - r.listedDuration) > slack) {
          findings.push(
            finding(dash ? 'segDurationMismatchMpd' : 'segDurationMismatch', { ...where, values: { sequence: r.sequence, actual: round3(r.duration), listed: round3(r.listedDuration) } }),
          );
        }
      }
      const prev = out[i - 1];
      // A discontinuity allows a jump; otherwise this segment should start where the last one ended.
      if (prev && prev.status === 'ok' && !discontinuity && prev.sequence === r.sequence - 1 && prev.start !== null && prev.duration !== null && r.start !== null) {
        const gap = r.start - (prev.start + prev.duration);
        if (Math.abs(gap) > GAP_SLACK_S) findings.push(finding(dash ? 'segTimestampGapMpd' : 'segTimestampGap', { ...where, values: { sequence: r.sequence, gap: round3(gap) } }));
      }
    });
  }

  // Variants switch at segment boundaries, so the same segment should start at the same time everywhere.
  for (const group of firsts.values()) {
    const comparable = group.filter((r) => r.start !== null && r.sequence === group[0]?.sequence && r.container === group[0]?.container);
    if (comparable.length < 2) continue;
    const starts = comparable.map((r) => r.start as number);
    const spread = maxOf(starts) - minOf(starts);
    if (spread > ALIGN_SLACK_S) findings.push(finding('segMisaligned', { values: { sequence: comparable[0]!.sequence, spread: round3(spread) } }));
  }
  return { reports, findings };
}
