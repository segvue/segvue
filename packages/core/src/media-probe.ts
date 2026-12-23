/**
 * Reads the start of a media segment (MPEG-TS or fragmented MP4) far enough
 * to tell what is really inside: the codecs, where its timeline starts, how
 * long it is, and whether it opens on a keyframe. DOM-free, so it runs in the
 * worker. It reads structure only and never decodes media.
 */

import { systemOfId, type InitProtection, type KeySystem } from './drm';

export type Container = 'ts' | 'fmp4' | 'unknown';

/** A codec family, comparable with the first part of a CODECS entry. */
export type CodecFamily = 'avc' | 'hevc' | 'av1' | 'vp9' | 'mp4a' | 'ac-3' | 'ec-3' | 'opus' | 'encrypted';

export interface SegmentProbe {
  container: Container;
  /** Codec families of the tracks found, video first. */
  codecs: CodecFamily[];
  /** Media time of the first video sample (or first sample if no video), seconds. */
  start: number | null;
  /** Length of the video track (or first track), seconds. */
  duration: number | null;
  /** True when the first video sample is a keyframe; null without video or when it can't be told. */
  keyframeStart: boolean | null;
  /** fMP4 with a protected sample entry: scheme, default KID and pssh systems. */
  protection?: InitProtection;
}

/** The first part of a CODECS entry ("avc1.64001f" → "avc"), for comparing with what the segment holds. */
export function codecFamily(entry: string): CodecFamily | null {
  const fourcc = entry.trim().split('.')[0]?.toLowerCase() ?? '';
  switch (fourcc) {
    case 'avc1':
    case 'avc3':
      return 'avc';
    case 'hvc1':
    case 'hev1':
    case 'dvh1':
    case 'dvhe':
      return 'hevc';
    case 'av01':
      return 'av1';
    case 'vp09':
      return 'vp9';
    case 'mp4a':
      return 'mp4a';
    case 'ac-3':
      return 'ac-3';
    case 'ec-3':
      return 'ec-3';
    case 'opus':
    case 'Opus':
      return 'opus';
    case 'encv':
    case 'enca':
      return 'encrypted';
    default:
      return null;
  }
}

const VIDEO: ReadonlySet<CodecFamily> = new Set(['avc', 'hevc', 'av1', 'vp9']);

export function probeSegment(data: Uint8Array, init?: Uint8Array): SegmentProbe {
  if (looksLikeTs(data)) return probeTs(data);
  const fmp4 = probeFmp4(data, init);
  if (fmp4) return fmp4;
  return { container: 'unknown', codecs: [], start: null, duration: null, keyframeStart: null };
}

// ---------------------------------------------------------------- MPEG-TS

const PACKET = 188;
const PTS_HZ = 90_000;

function looksLikeTs(d: Uint8Array): boolean {
  return d.length >= PACKET * 2 && d[0] === 0x47 && d[PACKET] === 0x47;
}

/** Stream types of the PMT that matter here (ISO 13818-1 and ATSC). */
const TS_STREAM: Record<number, CodecFamily> = {
  0x1b: 'avc',
  0x24: 'hevc',
  0x0f: 'mp4a',
  0x11: 'mp4a',
  0x03: 'mp4a',
  0x04: 'mp4a',
  0x81: 'ac-3',
  0x87: 'ec-3',
};

interface TsTrack {
  codec: CodecFamily;
  pts: number[];
  /** Payload of the first PES, for the keyframe test (video only). */
  first: number[] | null;
  firstDone: boolean;
  randomAccess: boolean;
}

function probeTs(d: Uint8Array): SegmentProbe {
  let pmtPid = -1;
  const tracks = new Map<number, TsTrack>();
  const order: number[] = [];

  for (let at = 0; at + PACKET <= d.length; at += PACKET) {
    if (d[at] !== 0x47) break;
    const pusi = (d[at + 1]! & 0x40) !== 0;
    const pid = ((d[at + 1]! & 0x1f) << 8) | d[at + 2]!;
    const afc = (d[at + 3]! >> 4) & 0x3;
    let p = at + 4;
    let randomAccess = false;
    if (afc & 0x2) {
      const len = d[p]!;
      if (len > 0) randomAccess = (d[p + 1]! & 0x40) !== 0;
      p += 1 + len;
    }
    if (!(afc & 0x1) || p >= at + PACKET) continue;
    const end = at + PACKET;

    if (pid === 0 && pusi) {
      // PAT: the first program's PMT PID.
      const s = p + 1 + d[p]!;
      const sectionEnd = Math.min(end, s + 3 + (((d[s + 1]! & 0x0f) << 8) | d[s + 2]!) - 4);
      for (let e = s + 8; e + 4 <= sectionEnd; e += 4) {
        const program = (d[e]! << 8) | d[e + 1]!;
        if (program !== 0) {
          pmtPid = ((d[e + 2]! & 0x1f) << 8) | d[e + 3]!;
          break;
        }
      }
      continue;
    }
    if (pid === pmtPid && pusi && tracks.size === 0) {
      const s = p + 1 + d[p]!;
      const sectionEnd = Math.min(end, s + 3 + (((d[s + 1]! & 0x0f) << 8) | d[s + 2]!) - 4);
      const infoLen = ((d[s + 10]! & 0x0f) << 8) | d[s + 11]!;
      for (let e = s + 12 + infoLen; e + 5 <= sectionEnd; ) {
        const type = d[e]!;
        const epid = ((d[e + 1]! & 0x1f) << 8) | d[e + 2]!;
        const esLen = ((d[e + 3]! & 0x0f) << 8) | d[e + 4]!;
        const codec = TS_STREAM[type];
        if (codec && !tracks.has(epid)) {
          tracks.set(epid, { codec, pts: [], first: null, firstDone: false, randomAccess: false });
          order.push(epid);
        }
        e += 5 + esLen;
      }
      continue;
    }

    const track = tracks.get(pid);
    if (!track) continue;
    if (pusi) {
      if (track.first) track.firstDone = true;
      // PES header: 00 00 01, stream id, length, flags, flags, header length, then PTS.
      if (d[p] === 0 && d[p + 1] === 0 && d[p + 2] === 1) {
        const flags = d[p + 7]!;
        if (flags & 0x80) track.pts.push(readPts(d, p + 9));
        if (!track.first && VIDEO.has(track.codec)) {
          track.first = [];
          track.randomAccess = randomAccess;
          const payload = p + 9 + d[p + 8]!;
          for (let i = payload; i < end; i++) track.first.push(d[i]!);
        }
      }
    } else if (track.first && !track.firstDone && track.first.length < 512 * 1024) {
      for (let i = p; i < end; i++) track.first.push(d[i]!);
    }
  }

  const ordered = order.map((pid) => tracks.get(pid)!).sort((a, b) => Number(VIDEO.has(b.codec)) - Number(VIDEO.has(a.codec)));
  const main = ordered.find((t) => t.pts.length > 0);
  let start: number | null = null;
  let duration: number | null = null;
  if (main) {
    const sorted = [...main.pts].sort((a, b) => a - b);
    const first = sorted[0]!;
    const last = sorted[sorted.length - 1]!;
    const step = medianStep(sorted);
    start = first / PTS_HZ;
    duration = (last - first + step) / PTS_HZ;
  }
  const video = ordered.find((t) => VIDEO.has(t.codec));
  let keyframeStart: boolean | null = null;
  if (video?.first) {
    const nal = firstPictureIsKey(Uint8Array.from(video.first), video.codec);
    keyframeStart = nal ?? (video.randomAccess ? true : null);
  }
  return { container: 'ts', codecs: ordered.map((t) => t.codec), start, duration, keyframeStart };
}

/** A 33-bit PTS, without bit operations that would cut it to 32 bits. */
function readPts(d: Uint8Array, i: number): number {
  return (
    ((d[i]! >> 1) & 0x07) * 2 ** 30 +
    d[i + 1]! * 2 ** 22 +
    ((d[i + 2]! >> 1) & 0x7f) * 2 ** 15 +
    d[i + 3]! * 2 ** 7 +
    ((d[i + 4]! >> 1) & 0x7f)
  );
}

/** Typical gap between samples: the median of the steps between sorted times. */
function medianStep(sorted: number[]): number {
  const steps: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const s = sorted[i]! - sorted[i - 1]!;
    if (s > 0) steps.push(s);
  }
  if (!steps.length) return 0;
  steps.sort((a, b) => a - b);
  return steps[Math.floor(steps.length / 2)]!;
}

/**
 * Looks through the Annex B NAL units of the first access unit: an IDR (AVC)
 * or IRAP (HEVC) picture means a keyframe, another picture means not.
 * Null when no picture NAL is found.
 */
function firstPictureIsKey(es: Uint8Array, codec: CodecFamily): boolean | null {
  for (let i = 0; i + 3 < es.length; i++) {
    if (es[i] !== 0 || es[i + 1] !== 0 || es[i + 2] !== 1) continue;
    const h = es[i + 3]!;
    if (codec === 'avc') {
      const type = h & 0x1f;
      if (type === 5) return true;
      if (type === 1) return false;
    } else if (codec === 'hevc') {
      const type = (h >> 1) & 0x3f;
      if (type >= 16 && type <= 21) return true;
      if (type <= 9) return false;
    }
    i += 2;
  }
  return null;
}

// ---------------------------------------------------------------- fragmented MP4

interface Box {
  type: string;
  /** Start of the box's payload (after size and type). */
  start: number;
  end: number;
}

function* boxes(d: Uint8Array, from: number, to: number): Generator<Box> {
  const view = new DataView(d.buffer, d.byteOffset, d.byteLength);
  let at = from;
  while (at + 8 <= to) {
    let size = view.getUint32(at);
    const type = String.fromCharCode(d[at + 4]!, d[at + 5]!, d[at + 6]!, d[at + 7]!);
    let header = 8;
    if (size === 1) {
      if (at + 16 > to) return;
      size = view.getUint32(at + 8) * 2 ** 32 + view.getUint32(at + 12);
      header = 16;
    } else if (size === 0) size = to - at;
    if (size < header) return;
    const end = Math.min(to, at + size);
    yield { type, start: at + header, end };
    at += size;
  }
}

function child(d: Uint8Array, parent: Box, type: string): Box | undefined {
  for (const b of boxes(d, parent.start, parent.end)) if (b.type === type) return b;
  return undefined;
}

function children(d: Uint8Array, parent: Box, type: string): Box[] {
  const out: Box[] = [];
  for (const b of boxes(d, parent.start, parent.end)) if (b.type === type) out.push(b);
  return out;
}

interface Mp4Track {
  id: number;
  timescale: number;
  handler: string;
  codec: CodecFamily | null;
  defaultDuration: number;
  defaultFlags: number;
}

/** A sample that is a keyframe: not marked non-sync. */
const isSync = (flags: number) => (flags & 0x10000) === 0;

function probeFmp4(d: Uint8Array, init?: Uint8Array): SegmentProbe | null {
  const top = { type: '', start: 0, end: d.length };
  const types = [...boxes(d, 0, d.length)].map((b) => b.type);
  if (!types.includes('moof') && !types.includes('moov')) return null;

  // Track facts come from the init segment, or from a moov in the segment itself.
  const tracks = new Map<number, Mp4Track>();
  for (const src of [init, d]) {
    if (!src) continue;
    const moov = child(src, { type: '', start: 0, end: src.length }, 'moov');
    if (moov) readMoov(src, moov, tracks);
  }

  let protection: InitProtection | undefined;
  for (const src of [init, d]) {
    if (!src) continue;
    const found = readProtection(src);
    if (found) protection = { scheme: found.scheme ?? protection?.scheme ?? null, kid: found.kid ?? protection?.kid ?? null, pssh: [...new Set([...(protection?.pssh ?? []), ...found.pssh])] };
  }

  const view = new DataView(d.buffer, d.byteOffset, d.byteLength);
  // Per track: first decode time, summed duration, first sample's flags.
  const seen = new Map<number, { start: number; duration: number; firstFlags: number | null }>();
  for (const moof of children(d, top, 'moof')) {
    for (const traf of children(d, moof, 'traf')) {
      const tfhd = child(d, traf, 'tfhd');
      if (!tfhd) continue;
      const tfhdFlags = view.getUint32(tfhd.start) & 0xffffff;
      const id = view.getUint32(tfhd.start + 4);
      const track = tracks.get(id);
      let o = tfhd.start + 8;
      if (tfhdFlags & 0x1) o += 8;
      if (tfhdFlags & 0x2) o += 4;
      let defaultDuration = track?.defaultDuration ?? 0;
      let defaultFlags = track?.defaultFlags ?? 0;
      if (tfhdFlags & 0x8) {
        defaultDuration = view.getUint32(o);
        o += 4;
      }
      if (tfhdFlags & 0x10) o += 4;
      if (tfhdFlags & 0x20) defaultFlags = view.getUint32(o);

      const tfdt = child(d, traf, 'tfdt');
      let base: number | null = null;
      if (tfdt) {
        const version = d[tfdt.start]!;
        base = version === 1 ? view.getUint32(tfdt.start + 4) * 2 ** 32 + view.getUint32(tfdt.start + 8) : view.getUint32(tfdt.start + 4);
      }

      let duration = 0;
      let firstFlags: number | null = null;
      for (const trun of children(d, traf, 'trun')) {
        const flags = view.getUint32(trun.start) & 0xffffff;
        const count = view.getUint32(trun.start + 4);
        let p = trun.start + 8;
        if (flags & 0x1) p += 4;
        let firstSampleFlags: number | null = null;
        if (flags & 0x4) {
          firstSampleFlags = view.getUint32(p);
          p += 4;
        }
        for (let i = 0; i < count && p <= trun.end; i++) {
          let dur = defaultDuration;
          let sflags = i === 0 && firstSampleFlags !== null ? firstSampleFlags : defaultFlags;
          if (flags & 0x100) {
            dur = view.getUint32(p);
            p += 4;
          }
          if (flags & 0x200) p += 4;
          if (flags & 0x400) {
            if (!(i === 0 && firstSampleFlags !== null)) sflags = view.getUint32(p);
            p += 4;
          }
          if (flags & 0x800) p += 4;
          duration += dur;
          if (firstFlags === null) firstFlags = sflags;
        }
      }
      const prev = seen.get(id);
      if (prev) prev.duration += duration;
      else seen.set(id, { start: base ?? 0, duration, firstFlags });
    }
  }

  const ids = [...seen.keys()];
  const known = ids.map((id) => tracks.get(id)).filter((t): t is Mp4Track => !!t);
  known.sort((a, b) => Number(b.handler === 'vide') - Number(a.handler === 'vide'));
  const main = known[0];
  const codecs = known.map((t) => t.codec).filter((c): c is CodecFamily => !!c);
  if (!main) {
    // A segment without its init can't be timed: no timescale.
    return { container: 'fmp4', codecs, start: null, duration: null, keyframeStart: null, ...(protection ? { protection } : {}) };
  }
  const facts = seen.get(main.id)!;
  const video = main.handler === 'vide';
  return {
    container: 'fmp4',
    codecs,
    start: facts.start / main.timescale,
    duration: facts.duration / main.timescale,
    keyframeStart: video && facts.firstFlags !== null ? isSync(facts.firstFlags) : null,
    ...(protection ? { protection } : {}),
  };
}

function readMoov(d: Uint8Array, moov: Box, out: Map<number, Mp4Track>): void {
  const view = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const trex = new Map<number, { duration: number; flags: number }>();
  const mvex = child(d, moov, 'mvex');
  if (mvex) {
    for (const b of children(d, mvex, 'trex')) {
      trex.set(view.getUint32(b.start + 4), { duration: view.getUint32(b.start + 12), flags: view.getUint32(b.start + 20) });
    }
  }
  for (const trak of children(d, moov, 'trak')) {
    const tkhd = child(d, trak, 'tkhd');
    const mdia = child(d, trak, 'mdia');
    if (!tkhd || !mdia) continue;
    const id = d[tkhd.start] === 1 ? view.getUint32(tkhd.start + 20) : view.getUint32(tkhd.start + 12);
    const mdhd = child(d, mdia, 'mdhd');
    const hdlr = child(d, mdia, 'hdlr');
    if (!mdhd || !hdlr) continue;
    const timescale = d[mdhd.start] === 1 ? view.getUint32(mdhd.start + 20) : view.getUint32(mdhd.start + 12);
    const handler = String.fromCharCode(d[hdlr.start + 8]!, d[hdlr.start + 9]!, d[hdlr.start + 10]!, d[hdlr.start + 11]!);
    const stsd = (() => {
      const minf = child(d, mdia, 'minf');
      const stbl = minf && child(d, minf, 'stbl');
      return stbl && child(d, stbl, 'stsd');
    })();
    let codec: CodecFamily | null = null;
    if (stsd) {
      // Full box header (4) and entry count (4), then the first sample entry.
      const entry = stsd.start + 8;
      if (entry + 8 <= stsd.end) {
        const fourcc = String.fromCharCode(d[entry + 4]!, d[entry + 5]!, d[entry + 6]!, d[entry + 7]!);
        codec = codecFamily(fourcc);
        // An encrypted entry (encv, enca) names the real format in sinf/frma.
        if (codec === 'encrypted') codec = codecFamily(originalFormat(d, entry + 8, stsd.end) ?? '') ?? 'encrypted';
      }
    }
    const defaults = trex.get(id);
    out.set(id, { id, timescale: timescale || 1, handler, codec, defaultDuration: defaults?.duration ?? 0, defaultFlags: defaults?.flags ?? 0 });
  }
}

/** The four-character code in a frma box inside a protected sample entry, if there is one. */
function originalFormat(d: Uint8Array, from: number, to: number): string | null {
  for (let i = from; i + 8 <= to; i++) {
    if (d[i] === 0x66 && d[i + 1] === 0x72 && d[i + 2] === 0x6d && d[i + 3] === 0x61) {
      return String.fromCharCode(d[i + 4]!, d[i + 5]!, d[i + 6]!, d[i + 7]!);
    }
  }
  return null;
}

const hex = (d: Uint8Array, from: number, length: number) =>
  Array.from(d.subarray(from, from + length), (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * Protection boxes of a segment: schm and tenc from the first sinf in its moov,
 * and the systems of pssh boxes in moov or moof. Null when it has none of them.
 */
function readProtection(d: Uint8Array): InitProtection | null {
  const top = { type: '', start: 0, end: d.length };
  const view = new DataView(d.buffer, d.byteOffset, d.byteLength);
  let scheme: string | null = null;
  let kid: string | null = null;
  const pssh: KeySystem[] = [];
  for (const parent of [...children(d, top, 'moov'), ...children(d, top, 'moof')]) {
    for (const box of children(d, parent, 'pssh')) {
      if (box.start + 20 > box.end) continue;
      const system = systemOfId(hex(d, box.start + 4, 16));
      if (system && !pssh.includes(system)) pssh.push(system);
    }
  }
  const moov = child(d, top, 'moov');
  if (moov) {
    // sinf sits deep inside the sample entry; look for its type and read it as a box.
    for (let i = moov.start + 4; i + 4 <= moov.end; i++) {
      if (d[i] !== 0x73 || d[i + 1] !== 0x69 || d[i + 2] !== 0x6e || d[i + 3] !== 0x66) continue;
      const size = view.getUint32(i - 4);
      if (size < 8 || i - 4 + size > moov.end) continue;
      const sinf = { type: 'sinf', start: i + 4, end: i - 4 + size };
      const schm = child(d, sinf, 'schm');
      if (schm && schm.start + 8 <= schm.end) scheme = String.fromCharCode(d[schm.start + 4]!, d[schm.start + 5]!, d[schm.start + 6]!, d[schm.start + 7]!);
      const schi = child(d, sinf, 'schi');
      const tenc = schi && child(d, schi, 'tenc');
      if (tenc && tenc.start + 24 <= tenc.end) kid = hex(d, tenc.start + 8, 16);
      break;
    }
  }
  return scheme || kid || pssh.length ? { scheme, kid, pssh } : null;
}
