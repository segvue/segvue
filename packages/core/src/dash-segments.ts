/**
 * Turns the segment addressing of a DASH representation (SegmentTemplate,
 * SegmentList or SegmentBase with a sidx index) into a short media playlist,
 * so the segment check can read DASH segments the same way as HLS ones.
 */
import { finding, type Finding } from './checks';
import type { DashManifest, DashRepresentation } from './dash-mpd';
import { NO_LOW_LATENCY, type ByteRange, type HlsMediaPlaylist, type HlsSegment } from './hls-playlist';
import type { ByteFetcher, SegmentSource } from './segment-check';

/** Segments listed per representation: enough for the check to pick from, VOD or live. */
const LISTED = 4;
/** Representations read per stream, video first: fits within SEGMENT_VARIANTS. */
const MAX_VIDEO = 4;
const MAX_AUDIO = 2;
/** Levels of a hierarchical sidx followed before giving up. */
const MAX_SIDX_DEPTH = 3;

/** Fills $RepresentationID$, $Number$, $Time$, $SubNumber$ and $Bandwidth$ (with %0Nd widths) in a template URL. */
export function expandTemplate(template: string, rep: Pick<DashRepresentation, 'id' | 'bandwidth'>, number: number, time: number, sub = 1): string {
  return template.replace(/\$(RepresentationID|SubNumber|Number|Time|Bandwidth)?(?:%0(\d+)d)?\$/g, (_all, id: string | undefined, width: string | undefined) => {
    if (!id) return '$';
    if (id === 'RepresentationID') return rep.id;
    const value = String(id === 'Number' ? number : id === 'Time' ? time : id === 'SubNumber' ? sub : (rep.bandwidth ?? 0));
    return width ? value.padStart(Number(width), '0') : value;
  });
}

interface Entry {
  number: number;
  time: number;
  /** Seconds. */
  duration: number;
}

const playlist = (mediaSequence: number, segments: HlsSegment[], live: boolean): HlsMediaPlaylist => ({
  type: 'media',
  targetDuration: null,
  version: null,
  mediaSequence,
  segments,
  endList: !live,
  playlistType: live ? null : 'VOD',
  discontinuities: 0,
  // CENC encrypts sample data only; boxes, timing and keyframe flags stay readable.
  encrypted: false,
  keys: [],
  lowLatency: NO_LOW_LATENCY,
  programDateTime: false,
  ads: { dateRanges: [], cues: [], scte35: [] },
  iframesOnly: false,
});

/** The first entries of a VOD representation, or the newest ones of a live one. */
const pickWindow = <T>(items: T[], live: boolean): { from: number; items: T[] } => {
  const from = live ? Math.max(0, items.length - LISTED) : 0;
  return { from, items: items.slice(from, from + LISTED) };
};

/** Segments of a SegmentTemplate representation; for a live one without a timeline, from the wall clock. */
function templateEntries(rep: DashRepresentation, mpd: DashManifest, now: number): Entry[] {
  const live = mpd.type === 'dynamic';
  if (rep.timeline.length) {
    const { from, items } = pickWindow(rep.timeline, live);
    // A segment split into sub-segments ($SubNumber$, S@k) is read by its first sub-segment.
    const subs = !!rep.media && /\$SubNumber(%0\d+d)?\$/.test(rep.media);
    return items.map((e, i) => ({ number: rep.startNumber + rep.timelineSkipped + from + i, time: e.t, duration: e.d / rep.timescale / (subs ? (e.k ?? 1) : 1) }));
  }
  if (rep.duration === null || rep.duration <= 0) return [];
  const step = rep.duration / rep.timescale;
  let first = 0;
  let last = Infinity;
  if (live) {
    const start = mpd.availabilityStartTime ? Date.parse(mpd.availabilityStartTime) : NaN;
    if (!Number.isFinite(start)) return [];
    const elapsed = (now - start) / 1000 - rep.periodStart;
    // The newest whole segment is the last one to end before now.
    const newest = Math.floor(elapsed / step) - 1;
    if (newest < 0) return [];
    // Segments after the newest whole one don't exist yet, and an ended period holds no more than its length.
    const inPeriod = rep.periodLength !== null ? Math.ceil(rep.periodLength / step - 1e-9) : Infinity;
    last = Math.min(newest + 1, inPeriod);
    first = Math.max(0, last - LISTED);
  } else if (rep.periodLength !== null) {
    // A VOD period holds only so many segments; asking for more would fetch files that don't exist.
    last = Math.ceil(rep.periodLength / step - 1e-9);
  }
  const out: Entry[] = [];
  for (let i = first; i < Math.min(first + LISTED, last); i++) {
    out.push({ number: rep.startNumber + i, time: rep.presentationTimeOffset + i * rep.duration, duration: step });
  }
  return out;
}

/** One sidx reference: media, or (`index`) another sidx of a hierarchical index. */
export interface SidxRef {
  range: ByteRange;
  duration: number;
  index?: true;
}

/** Reads a sidx box: where each subsegment (or the next level of index) sits in the file and how long it plays. */
export function parseSidx(data: Uint8Array, at: number): SidxRef[] | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let i = 0; i + 8 <= data.length; ) {
    const size = view.getUint32(i);
    const type = String.fromCharCode(data[i + 4]!, data[i + 5]!, data[i + 6]!, data[i + 7]!);
    if (size < 8) return null;
    if (type !== 'sidx') {
      i += size;
      continue;
    }
    const end = i + size;
    if (end > data.length) return null;
    const version = data[i + 8]!;
    // Header: full box (12), reference_ID, timescale, times (8 or 16), reserved and count (4).
    if (i + 12 + 8 + (version === 0 ? 8 : 16) + 4 > end) return null;
    let p = i + 12 + 4; // full box header, reference_ID
    const timescale = view.getUint32(p);
    p += 4;
    let firstOffset: number;
    if (version === 0) {
      p += 4; // earliest_presentation_time
      firstOffset = view.getUint32(p);
      p += 4;
    } else {
      p += 8;
      firstOffset = view.getUint32(p) * 2 ** 32 + view.getUint32(p + 4);
      p += 8;
    }
    p += 2; // reserved
    const count = view.getUint16(p);
    p += 2;
    if (!timescale) return null;
    let offset = at + end + firstOffset;
    const out: SidxRef[] = [];
    for (let r = 0; r < count && p + 12 <= end; r++, p += 12) {
      const word = view.getUint32(p);
      const length = word & 0x7fffffff;
      const ref: SidxRef = { range: { offset, length }, duration: view.getUint32(p + 4) / timescale };
      // reference_type 1: this points at another sidx (a hierarchical index).
      if (word & 0x80000000) ref.index = true;
      out.push(ref);
      offset += length;
    }
    return out;
  }
  return null;
}

type Built = { playlist: HlsMediaPlaylist | null; finding?: Finding };

async function build(rep: DashRepresentation, variant: number, mpd: DashManifest, now: number, fetchBytes: ByteFetcher): Promise<Built> {
  const live = mpd.type === 'dynamic';
  if (rep.media) {
    const entries = templateEntries(rep, mpd, now);
    if (!entries.length) return { playlist: null };
    const map = rep.initialization ? { uri: expandTemplate(rep.initialization, rep, 0, 0), byteRange: null } : null;
    const segments = entries.map((e) => ({ duration: e.duration, uri: expandTemplate(rep.media as string, rep, e.number, e.time), byteRange: null, discontinuity: false, map, key: null }));
    return { playlist: playlist(entries[0]!.number, segments, live) };
  }
  if (rep.list) {
    const durations = rep.timeline.length ? rep.timeline.map((e) => e.d / rep.timescale) : null;
    const fixed = rep.duration !== null && rep.duration > 0 ? rep.duration / rep.timescale : null;
    const all = rep.list.segments.map((s, i) => ({ ...s, duration: durations?.[i] ?? fixed }));
    const { from, items } = pickWindow(all, live);
    if (!items.length || items.some((s) => s.duration === null)) return { playlist: null };
    const init = rep.list.init;
    const map = init ? { uri: init.url, byteRange: init.range } : null;
    const segments = items.map((s) => ({ duration: s.duration as number, uri: s.url, byteRange: s.range, discontinuity: false, map, key: null }));
    return { playlist: playlist(rep.startNumber + from, segments, live) };
  }
  if (rep.base) {
    const { indexRange, init } = rep.base;
    let res: Awaited<ReturnType<ByteFetcher>> | null;
    try {
      res = await fetchBytes(rep.baseUrl, indexRange);
    } catch {
      res = null;
    }
    if (!res?.ok) return { playlist: null, finding: finding('segIndexFailed', { variant, values: { status: res?.status ?? 0 } }) };
    let refs = parseSidx(res.bytes, indexRange.offset);
    // A hierarchical index: follow the first reference down to the sidx that lists media.
    for (let depth = 0; refs?.[0]?.index && depth < MAX_SIDX_DEPTH; depth += 1) {
      const next = refs[0].range;
      let sub: Awaited<ReturnType<ByteFetcher>> | null;
      try {
        sub = await fetchBytes(rep.baseUrl, next);
      } catch {
        sub = null;
      }
      if (!sub?.ok) return { playlist: null, finding: finding('segIndexFailed', { variant, values: { status: sub?.status ?? 0 } }) };
      refs = parseSidx(sub.bytes, next.offset);
    }
    if (!refs?.length || refs.some((r) => r.index)) return { playlist: null, finding: finding('segIndexUnreadable', { variant }) };
    // Without its own range, the initialization is everything before the index.
    const initRange = init ?? (indexRange.offset > 0 ? { offset: 0, length: indexRange.offset } : null);
    const map = initRange ? { uri: rep.baseUrl, byteRange: initRange } : null;
    const segments = refs.slice(0, LISTED).map((r) => ({ duration: r.duration, uri: rep.baseUrl, byteRange: r.range, discontinuity: false, map, key: null }));
    return { playlist: playlist(1, segments, false) };
  }
  return { playlist: null };
}

/**
 * Picks the representations to read (video first, then audio; never text) and
 * lists a few segments of each. `variants` are the representations in the
 * order of Inspection.variants, so the reports point at the right row.
 */
export async function dashSegmentSources(
  mpd: DashManifest,
  variants: DashRepresentation[],
  now: number,
  fetchBytes: ByteFetcher,
): Promise<{ sources: SegmentSource[]; findings: Finding[] }> {
  const indexed = variants.map((rep, variant) => ({ rep, variant }));
  const chosen = [
    ...indexed.filter((x) => x.rep.contentType !== 'audio' && x.rep.contentType !== 'text').slice(0, MAX_VIDEO),
    ...indexed.filter((x) => x.rep.contentType === 'audio').slice(0, MAX_AUDIO),
  ];
  const built = await Promise.all(chosen.map(async (x) => ({ ...x, ...(await build(x.rep, x.variant, mpd, now, fetchBytes)) })));
  const sources: SegmentSource[] = [];
  const findings: Finding[] = [];
  for (const b of built) {
    if (b.finding) findings.push(b.finding);
    if (b.playlist) sources.push({ variant: b.variant, url: b.rep.baseUrl, codecs: b.rep.codecs, playlist: b.playlist, group: b.rep.group, dash: true });
  }
  return { sources, findings };
}
