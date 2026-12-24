/**
 * Minimal HLS playlist parser (RFC 8216) covering what the checks need.
 * Pure string processing, so it runs in a Web Worker.
 */

export interface HlsVariant {
  uri: string;
  bandwidth: number | null;
  averageBandwidth: number | null;
  width: number | null;
  height: number | null;
  codecs: string | null;
  frameRate: number | null;
  /** GROUP-ID of the EXT-X-MEDIA audio and subtitle renditions this variant uses. */
  audio?: string | null;
  subtitles?: string | null;
  /** CLOSED-CAPTIONS group, or "NONE" when the variant says it has none. */
  closedCaptions?: string | null;
}

/** An alternate rendition from #EXT-X-MEDIA (audio, subtitles, closed captions). */
export interface HlsMediaRendition {
  type: string;
  groupId: string;
  name: string;
  language: string | null;
  /** Null when the media is in the variant itself or, for captions, in the video. */
  uri: string | null;
  default?: boolean;
  autoselect?: boolean;
  forced?: boolean;
  /** CHANNELS, like "2" or "16/JOC". */
  channels?: string | null;
  /** INSTREAM-ID of closed captions, like "CC1" or "SERVICE1". */
  instreamId?: string | null;
  /** CHARACTERISTICS, like "public.accessibility.describes-video". */
  characteristics?: string | null;
}

/** An I-frame playlist from #EXT-X-I-FRAME-STREAM-INF, for trick play. */
export interface HlsIframeStream {
  uri: string;
  bandwidth: number | null;
}

/** An EXT-X-KEY or EXT-X-SESSION-KEY: how segments are encrypted and which DRM system holds the key. */
export interface HlsKey {
  /** AES-128 (whole segment), SAMPLE-AES or SAMPLE-AES-CTR (samples only). */
  method: string;
  /** KEYFORMAT; "identity" when absent. */
  keyFormat: string;
  uri: string | null;
}

/** The EXT-X-KEY in effect for one segment: its key file and IV, as written. */
export interface HlsSegmentKey {
  method: string;
  keyFormat: string;
  /** Key URI as written (relative to the playlist). */
  uri: string | null;
  /** IV attribute as written (0x + 32 hex digits); when absent the media sequence number is the IV. */
  iv: string | null;
}

export interface HlsMasterPlaylist {
  type: 'master';
  variants: HlsVariant[];
  /** EXT-X-SESSION-KEY entries, so a player can set up DRM before the first media playlist. */
  sessionKeys: HlsKey[];
  /** Number of #EXT-X-MEDIA renditions (alternate audio, subtitles…). */
  mediaCount: number;
  media: HlsMediaRendition[];
  iframes: HlsIframeStream[];
  independentSegments: boolean;
}

/** A byte range within a resource: `length` bytes from `offset`. */
export interface ByteRange {
  length: number;
  offset: number;
}

export interface HlsSegment {
  duration: number;
  /** Segment URI as written (relative to the playlist). */
  uri: string;
  byteRange: ByteRange | null;
  /** An #EXT-X-DISCONTINUITY comes right before this segment. */
  discontinuity: boolean;
  /** The #EXT-X-MAP initialization section that applies (fMP4). */
  map: { uri: string; byteRange: ByteRange | null } | null;
  /** The key that encrypts this segment; null when it is clear (no key or METHOD=NONE). */
  key: HlsSegmentKey | null;
}

export interface HlsMediaPlaylist {
  type: 'media';
  targetDuration: number | null;
  version: number | null;
  mediaSequence: number;
  segments: HlsSegment[];
  endList: boolean;
  playlistType: string | null;
  discontinuities: number;
  /** Whole segments are encrypted (METHOD=AES-128), so their contents can't be read. */
  encrypted: boolean;
  /** Distinct keys the playlist uses, METHOD=NONE left out. */
  keys: HlsKey[];
  /** Low-Latency HLS tags; all empty or null for a regular playlist. */
  lowLatency: HlsLowLatency;
  /** #EXT-X-I-FRAMES-ONLY: every segment is one I-frame. */
  iframesOnly: boolean;
  /** At least one #EXT-X-PROGRAM-DATE-TIME, which EXT-X-DATERANGE needs. */
  programDateTime: boolean;
  /** Ad markers: EXT-X-DATERANGE and the widely used, non-standard cue tags. */
  ads: HlsAdMarkers;
}

/** An #EXT-X-DATERANGE tag (RFC 8216 4.3.2.7), used for ad breaks and other timed metadata. */
export interface HlsDateRange {
  id: string | null;
  class: string | null;
  startDate: string | null;
  endDate: string | null;
  duration: number | null;
  plannedDuration: number | null;
  scte35Cmd: string | null;
  scte35Out: string | null;
  scte35In: string | null;
  endOnNext: boolean;
}

/** A cue tag: EXT-X-CUE-OUT starts an ad break, EXT-X-CUE-IN ends it, EXT-X-CUE-OUT-CONT repeats a running one. */
export interface HlsCue {
  kind: 'out' | 'in' | 'cont';
  /** Break length, seconds, when the tag gives it. */
  duration: number | null;
  /** Index of the segment the tag comes before. */
  segment: number;
}

export interface HlsAdMarkers {
  dateRanges: HlsDateRange[];
  cues: HlsCue[];
  /** SCTE-35 payloads from EXT-OATCLS-SCTE35, EXT-X-SCTE35 and cue tags, as written (hex or base64). */
  scte35: string[];
}

/** Low-Latency HLS: partial segments, blocking reload and the hints that go with them (RFC 8216bis). */
export interface HlsLowLatency {
  /** EXT-X-PART-INF PART-TARGET, seconds. */
  partTarget: number | null;
  /** EXT-X-SERVER-CONTROL, when present. */
  serverControl: { canBlockReload: boolean; partHoldBack: number | null; holdBack: number | null; canSkipUntil: number | null } | null;
  /** Every EXT-X-PART in the playlist. */
  parts: Array<{ duration: number; independent: boolean }>;
  preloadHint: boolean;
  /** EXT-X-RENDITION-REPORT tags. */
  renditionReports: number;
}

export const NO_LOW_LATENCY: HlsLowLatency = { partTarget: null, serverControl: null, parts: [], preloadHint: false, renditionReports: 0 };

export type HlsPlaylist = HlsMasterPlaylist | HlsMediaPlaylist;

export class NotHlsError extends Error {
  constructor() {
    super('not an HLS playlist');
  }
}

/** Parses an attribute list like `BANDWIDTH=1280000,CODECS="avc1.4d401f,mp4a.40.2"`. */
export function parseAttributes(input: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) {
    const key = m[1] as string;
    let value = m[2] ?? '';
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    out[key] = value;
  }
  return out;
}

function num(value: string | undefined): number | null {
  if (value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function parseHlsPlaylist(text: string): HlsPlaylist {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim());
  if (lines[0] !== '#EXTM3U') throw new NotHlsError();

  if (lines.some((l) => l.startsWith('#EXT-X-STREAM-INF:'))) {
    const variants: HlsVariant[] = [];
    const media: HlsMediaRendition[] = [];
    const iframes: HlsIframeStream[] = [];
    let independentSegments = false;
    const sessionKeys: HlsKey[] = [];
    for (let i = 1; i < lines.length; i += 1) {
      const line = lines[i] as string;
      if (line === '#EXT-X-INDEPENDENT-SEGMENTS') independentSegments = true;
      else if (line.startsWith('#EXT-X-SESSION-KEY:')) addKey(sessionKeys, line.slice('#EXT-X-SESSION-KEY:'.length));
      else if (line.startsWith('#EXT-X-MEDIA:')) {
        const attrs = parseAttributes(line.slice('#EXT-X-MEDIA:'.length));
        media.push({
          type: attrs.TYPE ?? '',
          groupId: attrs['GROUP-ID'] ?? '',
          name: attrs.NAME ?? '',
          language: attrs.LANGUAGE ?? null,
          uri: attrs.URI || null,
          default: attrs.DEFAULT === 'YES',
          autoselect: attrs.AUTOSELECT === 'YES',
          forced: attrs.FORCED === 'YES',
          channels: attrs.CHANNELS || null,
          instreamId: attrs['INSTREAM-ID'] || null,
          characteristics: attrs.CHARACTERISTICS || null,
        });
      } else if (line.startsWith('#EXT-X-I-FRAME-STREAM-INF:')) {
        const attrs = parseAttributes(line.slice('#EXT-X-I-FRAME-STREAM-INF:'.length));
        if (attrs.URI) iframes.push({ uri: attrs.URI, bandwidth: num(attrs.BANDWIDTH) });
      } else if (line.startsWith('#EXT-X-STREAM-INF:')) {
        const attrs = parseAttributes(line.slice('#EXT-X-STREAM-INF:'.length));
        // The URI is the next line that is not blank or a comment/tag.
        let uri = '';
        while (i + 1 < lines.length) {
          i += 1;
          const next = lines[i] as string;
          if (next && !next.startsWith('#')) {
            uri = next;
            break;
          }
        }
        const [w, h] = (attrs.RESOLUTION ?? '').split('x');
        variants.push({
          uri,
          bandwidth: num(attrs.BANDWIDTH),
          averageBandwidth: num(attrs['AVERAGE-BANDWIDTH']),
          width: num(w),
          height: num(h),
          codecs: attrs.CODECS || null,
          frameRate: num(attrs['FRAME-RATE']),
          audio: attrs.AUDIO || null,
          subtitles: attrs.SUBTITLES || null,
          closedCaptions: attrs['CLOSED-CAPTIONS'] || null,
        });
      }
    }
    return { type: 'master', variants, sessionKeys, mediaCount: media.length, media, iframes, independentSegments };
  }

  const playlist: HlsMediaPlaylist = {
    type: 'media',
    targetDuration: null,
    version: null,
    mediaSequence: 0,
    segments: [],
    endList: false,
    playlistType: null,
    discontinuities: 0,
    encrypted: false,
    keys: [],
    lowLatency: { ...NO_LOW_LATENCY, parts: [] },
    iframesOnly: false,
    programDateTime: false,
    ads: { dateRanges: [], cues: [], scte35: [] },
  };
  const ads = playlist.ads;
  const ll = playlist.lowLatency;
  let pendingDuration: number | null = null;
  let pendingRange: { length: number; offset: number | null } | null = null;
  let pendingDiscontinuity = false;
  let map: HlsSegment['map'] = null;
  let segmentKey: HlsSegmentKey | null = null;
  // Where the last byte range of each URI ended, for ranges that leave out their offset.
  const rangeEnd = new Map<string, number>();
  for (const line of lines.slice(1)) {
    if (line.startsWith('#EXT-X-TARGETDURATION:')) playlist.targetDuration = num(line.split(':')[1]);
    else if (line.startsWith('#EXT-X-VERSION:')) playlist.version = num(line.split(':')[1]);
    else if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) playlist.mediaSequence = num(line.split(':')[1]) ?? 0;
    else if (line.startsWith('#EXT-X-PLAYLIST-TYPE:')) playlist.playlistType = line.split(':')[1] ?? null;
    else if (line === '#EXT-X-ENDLIST') playlist.endList = true;
    else if (line === '#EXT-X-I-FRAMES-ONLY') playlist.iframesOnly = true;
    else if (line === '#EXT-X-DISCONTINUITY') {
      playlist.discontinuities += 1;
      pendingDiscontinuity = true;
    } else if (line.startsWith('#EXT-X-BYTERANGE:')) pendingRange = parseByteRange(line.slice('#EXT-X-BYTERANGE:'.length));
    else if (line.startsWith('#EXT-X-MAP:')) {
      const attrs = parseAttributes(line.slice('#EXT-X-MAP:'.length));
      const range = attrs.BYTERANGE ? parseByteRange(attrs.BYTERANGE) : null;
      map = attrs.URI ? { uri: attrs.URI, byteRange: range ? { length: range.length, offset: range.offset ?? 0 } : null } : null;
    }
    else if (line.startsWith('#EXT-X-PART-INF:')) ll.partTarget = num(parseAttributes(line.slice('#EXT-X-PART-INF:'.length))['PART-TARGET']);
    else if (line.startsWith('#EXT-X-PART:')) {
      const attrs = parseAttributes(line.slice('#EXT-X-PART:'.length));
      const duration = num(attrs.DURATION);
      if (duration !== null) ll.parts.push({ duration, independent: attrs.INDEPENDENT === 'YES' });
    } else if (line.startsWith('#EXT-X-SERVER-CONTROL:')) {
      const attrs = parseAttributes(line.slice('#EXT-X-SERVER-CONTROL:'.length));
      ll.serverControl = {
        canBlockReload: attrs['CAN-BLOCK-RELOAD'] === 'YES',
        partHoldBack: num(attrs['PART-HOLD-BACK']),
        holdBack: num(attrs['HOLD-BACK']),
        canSkipUntil: num(attrs['CAN-SKIP-UNTIL']),
      };
    } else if (line.startsWith('#EXT-X-PRELOAD-HINT:')) ll.preloadHint = true;
    else if (line.startsWith('#EXT-X-RENDITION-REPORT:')) ll.renditionReports += 1;
    else if (line.startsWith('#EXT-X-PROGRAM-DATE-TIME:')) playlist.programDateTime = true;
    else if (line.startsWith('#EXT-X-DATERANGE:')) {
      const a = parseAttributes(line.slice('#EXT-X-DATERANGE:'.length));
      ads.dateRanges.push({
        id: a.ID ?? null,
        class: a.CLASS ?? null,
        startDate: a['START-DATE'] ?? null,
        endDate: a['END-DATE'] ?? null,
        duration: num(a.DURATION),
        plannedDuration: num(a['PLANNED-DURATION']),
        scte35Cmd: a['SCTE35-CMD'] ?? null,
        scte35Out: a['SCTE35-OUT'] ?? null,
        scte35In: a['SCTE35-IN'] ?? null,
        endOnNext: a['END-ON-NEXT'] === 'YES',
      });
      for (const v of [a['SCTE35-CMD'], a['SCTE35-OUT'], a['SCTE35-IN']]) if (v) ads.scte35.push(v);
    } else if (line === '#EXT-X-CUE-IN' || line.startsWith('#EXT-X-CUE-IN:')) ads.cues.push({ kind: 'in', duration: null, segment: playlist.segments.length });
    else if (line.startsWith('#EXT-X-CUE-OUT-CONT')) ads.cues.push({ kind: 'cont', duration: null, segment: playlist.segments.length });
    else if (line === '#EXT-X-CUE-OUT' || line.startsWith('#EXT-X-CUE-OUT:')) {
      // Written as #EXT-X-CUE-OUT:30, #EXT-X-CUE-OUT:DURATION=30 or with no length.
      const rest = line.slice('#EXT-X-CUE-OUT'.length).replace(/^:/, '');
      const duration = /^[\d.]+$/.test(rest) ? num(rest) : num(parseAttributes(rest).DURATION);
      ads.cues.push({ kind: 'out', duration, segment: playlist.segments.length });
    } else if (line.startsWith('#EXT-OATCLS-SCTE35:')) ads.scte35.push(line.slice('#EXT-OATCLS-SCTE35:'.length));
    else if (line.startsWith('#EXT-X-SCTE35:')) {
      const cue = parseAttributes(line.slice('#EXT-X-SCTE35:'.length)).CUE;
      if (cue) ads.scte35.push(cue);
    }
    else if (line.startsWith('#EXT-X-KEY:')) {
      const text = line.slice('#EXT-X-KEY:'.length);
      const key = addKey(playlist.keys, text);
      if (key?.method === 'AES-128') playlist.encrypted = true;
      segmentKey = segmentKeyOf(text);
    } else if (line.startsWith('#EXTINF:')) {
      pendingDuration = num(line.slice('#EXTINF:'.length).split(',')[0]);
    } else if (line && !line.startsWith('#') && pendingDuration !== null) {
      let byteRange: ByteRange | null = null;
      if (pendingRange) {
        const offset = pendingRange.offset ?? rangeEnd.get(line) ?? 0;
        byteRange = { length: pendingRange.length, offset };
        rangeEnd.set(line, offset + pendingRange.length);
      }
      playlist.segments.push({ duration: pendingDuration, uri: line, byteRange, discontinuity: pendingDiscontinuity, map, key: segmentKey });
      pendingDuration = null;
      pendingRange = null;
      pendingDiscontinuity = false;
    }
  }
  return playlist;
}

/** Adds a key from an attribute list unless it's METHOD=NONE or already listed; returns it. */
function segmentKeyOf(attrText: string): HlsSegmentKey | null {
  const attrs = parseAttributes(attrText);
  const method = (attrs.METHOD ?? '').toUpperCase();
  if (!method || method === 'NONE') return null;
  return { method, keyFormat: attrs.KEYFORMAT || 'identity', uri: attrs.URI || null, iv: attrs.IV ?? null };
}

function addKey(keys: HlsKey[], attrText: string): HlsKey | null {
  const attrs = parseAttributes(attrText);
  const method = (attrs.METHOD ?? '').toUpperCase();
  if (!method || method === 'NONE') return null;
  const key: HlsKey = { method, keyFormat: attrs.KEYFORMAT || 'identity', uri: attrs.URI || null };
  const same = keys.find((k) => k.method === key.method && k.keyFormat === key.keyFormat);
  if (same) return same;
  keys.push(key);
  return key;
}

/** "length[@offset]" from EXT-X-BYTERANGE or a BYTERANGE attribute. */
function parseByteRange(text: string): { length: number; offset: number | null } | null {
  const [len, off] = text.trim().split('@');
  const length = Number(len);
  const offset = off === undefined ? null : Number(off);
  if (!Number.isFinite(length) || length <= 0 || (offset !== null && !Number.isFinite(offset))) return null;
  return { length, offset };
}
