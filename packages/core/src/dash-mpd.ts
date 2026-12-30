/**
 * Minimal MPEG-DASH MPD reader covering what the checks and the DevTools
 * segment durations need. Pure string processing (no DOMParser), so it runs
 * in a Web Worker.
 */

export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

const TAG = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>/g;
const ATTR = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

const NAMED: Record<string, string> = { quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' };

/** Named and numeric character references, read once (so &amp;#97; stays &#97;). */
function decode(value: string): string {
  if (!value.includes('&')) return value;
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g, (whole, ref: string) => {
    if (ref.startsWith('#')) {
      const code = ref[1] === 'x' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED[ref] ?? whole;
  });
}

/** Element names without their namespace prefix. */
const local = (name: string) => name.slice(name.indexOf(':') + 1);

/** Parses XML into a small tree; tolerant of what it doesn't understand. */
export function parseXml(text: string): XmlNode | null {
  const root: XmlNode = { name: '#root', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  let last = 0;
  let m: RegExpExecArray | null;
  TAG.lastIndex = 0;
  while ((m = TAG.exec(text)) !== null) {
    const top = stack[stack.length - 1] as XmlNode;
    top.text += decode(text.slice(last, m.index));
    last = TAG.lastIndex;
    if (m[5] !== undefined) {
      top.text += m[5];
      continue;
    }
    if (!m[2]) continue;
    const name = local(m[2]);
    if (m[1]) {
      // Closing tag: pop back to the matching element, if any.
      for (let i = stack.length - 1; i > 0; i -= 1) {
        if ((stack[i] as XmlNode).name === name) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const attrs: Record<string, string> = {};
    ATTR.lastIndex = 0;
    let a: RegExpExecArray | null;
    while ((a = ATTR.exec(m[3] ?? '')) !== null) attrs[local(a[1] as string)] = decode(a[2] ?? a[3] ?? '');
    const node: XmlNode = { name, attrs, children: [], text: '' };
    top.children.push(node);
    if (!m[4]) stack.push(node);
  }
  return root.children.find((n) => n.name === 'MPD') ?? null;
}

const kids = (node: XmlNode | undefined, name: string) => node?.children.filter((c) => c.name === name) ?? [];
const kid = (node: XmlNode | undefined, name: string) => node?.children.find((c) => c.name === name);
const num = (v: string | undefined): number | null => {
  if (v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** ISO 8601 duration such as PT1H2M3.5S, in seconds. */
export function isoDuration(value: string | undefined): number | null {
  if (!value) return null;
  const m = /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(value.trim());
  if (!m) return null;
  return Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0);
}

import type { ByteRange } from './hls-playlist';

export interface DashTimelineEntry {
  /** Start, in timescale units. */
  t: number;
  /** Duration, in timescale units. */
  d: number;
  /** Sub-segments the segment is split into (S@k), addressed with $SubNumber$; 1 when not split. */
  k?: number;
}

export interface DashRepresentation {
  id: string;
  contentType: 'video' | 'audio' | 'text' | 'other';
  bandwidth: number | null;
  width: number | null;
  height: number | null;
  codecs: string | null;
  frameRate: number | null;
  /** Media template URL, resolved against BaseURL and the MPD URL; null without SegmentTemplate. */
  media: string | null;
  timescale: number;
  /** Fixed segment duration in timescale units (number-based templates). */
  duration: number | null;
  startNumber: number;
  /** SegmentTimeline entries, at most MAX_TIMELINE: the first ones of a VOD, the newest of a live stream. */
  timeline: DashTimelineEntry[];
  /** How many segments the whole timeline lists, kept or not. */
  timelineCount: number;
  /** Entries dropped from the front of a long live timeline; adds to the index of `timeline`. */
  timelineSkipped: number;
  /** Start of the first segment the whole timeline lists, in timescale units; null without a timeline. */
  timelineStart: number | null;
  /** Adaptation set the representation belongs to; segments line up only within one set. */
  group: string;
  /** Resolved BaseURL of the representation: the media file for SegmentBase. */
  baseUrl: string;
  /** Initialization template URL (SegmentTemplate), resolved; null without one. */
  initialization: string | null;
  /** @presentationTimeOffset, in timescale units. */
  presentationTimeOffset: number;
  /** Period start, seconds from the presentation start. */
  periodStart: number;
  /** Period length in seconds, from @duration, the next period's start or the presentation length; null when open-ended. */
  periodLength: number | null;
  /** SegmentList: its initialization and segment URLs with byte ranges. */
  list: { init: DashSegmentRef | null; segments: DashSegmentRef[] } | null;
  /** SegmentBase: where the segment index (sidx) and the initialization sit in the one file. */
  base: { indexRange: ByteRange; init: ByteRange | null } | null;
  /** ContentProtection of the adaptation set and the representation (DRM). */
  protection: DashProtection[];
  /** @lang of the representation or its adaptation set. */
  lang: string | null;
  /** Role values (main, alternate, subtitle, caption, commentary, dub…). */
  roles: string[];
  mimeType: string | null;
  /** Label text, when the MPD gives one. */
  label: string | null;
  /** AudioChannelConfiguration value. */
  channels: string | null;
  /** Accessibility values, like "description" or a CEA-608 channel list. */
  accessibility: string[];
}

/** An MPD EventStream (in a Period) or InbandEventStream (in the segments): timed metadata such as SCTE-35 ad markers. */
export interface DashEventStream {
  schemeIdUri: string;
  inband: boolean;
  period: number;
  /** Events in the MPD; 0 for inband streams, whose events are in the segments. */
  events: number;
  /** Events without an id, which a player can't tell apart when it sees them again. */
  noId: number;
  /** SCTE-35 payloads (base64 Binary) of the events. */
  scte35: string[];
}

/** One ContentProtection element. */
export interface DashProtection {
  /** urn:mpeg:dash:mp4protection:2011, or urn:uuid:<system id> for a DRM system. */
  schemeIdUri: string;
  /** For mp4protection the scheme (cenc, cbcs); for a system often its name. */
  value: string | null;
  /** cenc:default_KID, lower-case hex without dashes. */
  defaultKid: string | null;
  /** A cenc:pssh (or mspr:pro) is given, so a license request can be built from the MPD alone. */
  pssh: boolean;
  /** License server named in the MPD (dashif:laurl, clearkey:Laurl, mspr:la_url). */
  licenseUrl: string | null;
}

/** A segment or initialization of a SegmentList: its URL and byte range. */
export interface DashSegmentRef {
  url: string;
  range: ByteRange | null;
}

export interface DashManifest {
  type: 'static' | 'dynamic';
  minimumUpdatePeriod: number | null;
  suggestedPresentationDelay: number | null;
  availabilityStartTime: string | null;
  mediaPresentationDuration: number | null;
  hasUtcTiming: boolean;
  periodCount: number;
  representations: DashRepresentation[];
  /** Low-latency DASH: ServiceDescription target latency (seconds) and the largest availabilityTimeOffset. */
  lowLatency: { targetLatency: number | null; availabilityTimeOffset: number | null; chunked: boolean };
  eventStreams: DashEventStream[];
}

function frameRate(value: string | undefined): number | null {
  if (!value) return null;
  const [n, d] = value.split('/').map(Number);
  const fps = d ? (n as number) / d : (n as number);
  return Number.isFinite(fps) && fps > 0 ? fps : null;
}

function resolve(base: string, ref: string | undefined): string {
  if (!ref) return base;
  try {
    return new URL(ref.trim(), base).toString();
  } catch {
    return base;
  }
}

/** An inclusive byte range "first-last". */
export function parseRange(value: string | undefined): ByteRange | null {
  const m = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(value ?? '');
  if (!m) return null;
  const first = Number(m[1]);
  const last = Number(m[2]);
  return last >= first ? { offset: first, length: last - first + 1 } : null;
}

/** Entries kept per representation; the checks only sample a few, so a huge timeline needn't be expanded whole. */
export const MAX_TIMELINE = 20_000;

/**
 * Expands SegmentTimeline. A negative @r repeats up to the next S's @t, or to
 * `end` (the period end in timescale units) for the last S. Keeps the first
 * entries, or the newest ones when `newest` is set, and counts them all.
 */
function expandTimeline(node: XmlNode | undefined, end: number | null, newest: boolean): { entries: DashTimelineEntry[]; count: number; skipped: number; start: number | null } {
  let entries: DashTimelineEntry[] = [];
  let first: number | null = null;
  let count = 0;
  let dropped = 0;
  let t = 0;
  const items = kids(node, 'S');
  items.forEach((s, index) => {
    const d = num(s.attrs.d);
    if (d === null || d <= 0) return;
    const start = num(s.attrs.t);
    if (start !== null) t = start;
    if (first === null) first = t;
    let r = num(s.attrs.r) ?? 0;
    if (r < 0) {
      const next = items.slice(index + 1).map((n) => num(n.attrs.t)).find((v) => v !== null) ?? null;
      const until = next ?? (index === items.length - 1 ? end : null);
      r = until !== null && until > t ? Math.ceil((until - t) / d) - 1 : 0;
    }
    const total = Math.floor(r) + 1;
    const k = num(s.attrs.k);
    const split = k !== null && k > 1 ? Math.floor(k) : undefined;
    // Past the cap a VOD only needs the count; a live stream keeps moving its window to the newest.
    if (!newest && entries.length >= MAX_TIMELINE) {
      count += total;
      t += total * d;
      return;
    }
    let skip = 0;
    if (newest && total > MAX_TIMELINE) {
      skip = total - MAX_TIMELINE;
      dropped += entries.length + skip;
      entries = [];
    }
    for (let i = skip; i < total && (newest || entries.length < MAX_TIMELINE); i += 1) entries.push(split ? { t: t + i * d, d, k: split } : { t: t + i * d, d });
    if (newest && entries.length > MAX_TIMELINE * 2) {
      dropped += entries.length - MAX_TIMELINE;
      entries = entries.slice(-MAX_TIMELINE);
    }
    count += total;
    t += total * d;
  });
  if (newest && entries.length > MAX_TIMELINE) {
    dropped += entries.length - MAX_TIMELINE;
    entries = entries.slice(-MAX_TIMELINE);
  }
  return { entries, count, skipped: newest ? dropped : 0, start: first };
}

const kidHex = (v: string | undefined) => (v ? v.replace(/-/g, '').trim().toLowerCase() : null);

function protectionOf(node: XmlNode): DashProtection {
  const laurl = node.children.find((c) => /^(laurl|la_url)$/i.test(c.name));
  return {
    schemeIdUri: (node.attrs.schemeIdUri ?? '').trim().toLowerCase(),
    value: node.attrs.value ?? null,
    defaultKid: kidHex(node.attrs.default_KID),
    pssh: node.children.some((c) => c.name === 'pssh' || c.name === 'pro'),
    licenseUrl: laurl?.text.trim() || laurl?.attrs.licenseUrl || null,
  };
}

function contentTypeOf(rep: XmlNode, set: XmlNode): DashRepresentation['contentType'] {
  const type = set.attrs.contentType ?? (rep.attrs.mimeType ?? set.attrs.mimeType ?? '').split('/')[0];
  if (type === 'video' || type === 'audio' || type === 'text') return type;
  if (/stpp|wvtt/.test(rep.attrs.codecs ?? set.attrs.codecs ?? '')) return 'text';
  return 'other';
}

/** EventStreams of each Period, and InbandEventStreams named by adaptation sets and representations (each scheme once per period). */
function eventStreams(periods: XmlNode[]): DashEventStream[] {
  const out: DashEventStream[] = [];
  periods.forEach((period, index) => {
    for (const stream of kids(period, 'EventStream')) {
      const events = kids(stream, 'Event');
      const scte35: string[] = [];
      for (const e of events) {
        // SCTE 214: <scte35:Signal><scte35:Binary>base64</scte35:Binary></scte35:Signal>, or the binary as the event's own text.
        const binary = kid(kid(e, 'Signal'), 'Binary')?.text.trim() || (/scte35:2014:xml\+bin|scte35:2013:bin/.test(stream.attrs.schemeIdUri ?? '') ? e.text.trim() : '');
        if (binary) scte35.push(binary);
      }
      out.push({
        schemeIdUri: (stream.attrs.schemeIdUri ?? '').trim(),
        inband: false,
        period: index,
        events: events.length,
        noId: events.filter((e) => e.attrs.id === undefined).length,
        scte35,
      });
    }
    const inband = new Set<string>();
    for (const set of kids(period, 'AdaptationSet')) {
      for (const node of [...kids(set, 'InbandEventStream'), ...kids(set, 'Representation').flatMap((r) => kids(r, 'InbandEventStream'))]) {
        inband.add((node.attrs.schemeIdUri ?? '').trim());
      }
    }
    for (const schemeIdUri of inband) out.push({ schemeIdUri, inband: true, period: index, events: 0, noId: 0, scte35: [] });
  });
  return out;
}

/** ServiceDescription > Latency @target, in seconds (the MPD gives milliseconds). */
function serviceTarget(mpd: XmlNode): number | null {
  const service = kid(mpd, 'ServiceDescription') ?? kids(mpd, 'Period').map((p) => kid(p, 'ServiceDescription')).find(Boolean);
  const target = num(kid(service, 'Latency')?.attrs.target);
  return target === null ? null : target / 1000;
}

export function parseMpd(text: string, url: string): DashManifest | null {
  const mpd = parseXml(text);
  if (!mpd) return null;
  const representations: DashRepresentation[] = [];
  const periods = kids(mpd, 'Period');
  const periodSpans = new Map<XmlNode, { start: number; length: number | null }>();
  let availabilityTimeOffset: number | null = null;
  const offsetFrom = (node: XmlNode | undefined) => {
    const v = node?.attrs.availabilityTimeOffset === 'INF' ? Infinity : num(node?.attrs.availabilityTimeOffset);
    if (v !== null && v !== undefined) availabilityTimeOffset = Math.max(availabilityTimeOffset ?? 0, v);
  };
  const mpdBase = resolve(url, kid(mpd, 'BaseURL')?.text);
  const live = mpd.attrs.type === 'dynamic';
  const presentation = isoDuration(mpd.attrs.mediaPresentationDuration);
  periods.forEach((period, index) => {
    const start = isoDuration(period.attrs.start) ?? 0;
    const nextStart = isoDuration(periods[index + 1]?.attrs.start);
    const length = isoDuration(period.attrs.duration) ?? (nextStart !== null ? nextStart - start : presentation !== null ? presentation - start : null);
    periodSpans.set(period, { start, length });
  });
  for (const period of periods) {
    const periodBase = resolve(mpdBase, kid(period, 'BaseURL')?.text);
    for (const set of kids(period, 'AdaptationSet')) {
      const setBase = resolve(periodBase, kid(set, 'BaseURL')?.text);
      for (const rep of kids(set, 'Representation')) {
        const repBase = resolve(setBase, kid(rep, 'BaseURL')?.text);
        // Segment information can be split across levels; the nearest one wins.
        const levels = [period, set, rep];
        const nodes = (name: string) => levels.map((n) => kid(n, name)).filter((n): n is XmlNode => !!n);
        const templates = nodes('SegmentTemplate');
        const lists = nodes('SegmentList');
        const bases = nodes('SegmentBase');
        const info = templates.length ? templates : lists.length ? lists : bases;
        const attrs = Object.assign({}, ...info.map((n) => n.attrs)) as Record<string, string>;
        const timelineNode = [...info].reverse().map((n) => kid(n, 'SegmentTimeline')).find(Boolean);
        const initNode = [...info].reverse().map((n) => kid(n, 'Initialization')).find(Boolean);
        for (const n of [...templates, kid(rep, 'BaseURL'), kid(set, 'BaseURL'), kid(period, 'BaseURL')]) offsetFrom(n);
        const listNode = lists[lists.length - 1];
        const baseNode = bases[bases.length - 1];
        const indexRange = parseRange(baseNode?.attrs.indexRange);
        const timescale = num(attrs.timescale) ?? 1;
        const pto = num(attrs.presentationTimeOffset) ?? 0;
        const span = periodSpans.get(period);
        const timeline = expandTimeline(timelineNode, span?.length != null ? span.length * timescale + pto : null, live);
        representations.push({
          id: rep.attrs.id ?? '',
          contentType: contentTypeOf(rep, set),
          bandwidth: num(rep.attrs.bandwidth),
          width: num(rep.attrs.width ?? set.attrs.width),
          height: num(rep.attrs.height ?? set.attrs.height),
          codecs: rep.attrs.codecs ?? set.attrs.codecs ?? null,
          frameRate: frameRate(rep.attrs.frameRate ?? set.attrs.frameRate),
          media: templates.length && attrs.media ? resolve(repBase, attrs.media) : null,
          timescale,
          duration: num(attrs.duration),
          startNumber: num(attrs.startNumber) ?? 1,
          timeline: timeline.entries,
          timelineCount: timeline.count,
          timelineSkipped: timeline.skipped,
          timelineStart: timeline.start,
          group: `${periods.indexOf(period)}:${set.attrs.id ?? kids(period, 'AdaptationSet').indexOf(set)}`,
          baseUrl: repBase,
          initialization: templates.length && attrs.initialization ? resolve(repBase, attrs.initialization) : null,
          presentationTimeOffset: pto,
          periodStart: span?.start ?? 0,
          periodLength: span?.length ?? null,
          list:
            !templates.length && listNode
              ? {
                  init: initNode ? { url: resolve(repBase, initNode.attrs.sourceURL), range: parseRange(initNode.attrs.range) } : null,
                  segments: kids(listNode, 'SegmentURL').map((u) => ({ url: resolve(repBase, u.attrs.media), range: parseRange(u.attrs.mediaRange) })),
                }
              : null,
          base: !templates.length && !listNode && indexRange ? { indexRange, init: parseRange(initNode?.attrs.range) } : null,
          protection: [...kids(set, 'ContentProtection'), ...kids(rep, 'ContentProtection')].map(protectionOf),
          lang: rep.attrs.lang ?? set.attrs.lang ?? null,
          roles: [...kids(set, 'Role'), ...kids(rep, 'Role')].map((n) => n.attrs.value ?? '').filter(Boolean),
          mimeType: rep.attrs.mimeType ?? set.attrs.mimeType ?? null,
          label: (kid(rep, 'Label') ?? kid(set, 'Label'))?.text.trim() || set.attrs.label || null,
          channels: (kid(rep, 'AudioChannelConfiguration') ?? kid(set, 'AudioChannelConfiguration'))?.attrs.value ?? null,
          accessibility: [...kids(set, 'Accessibility'), ...kids(rep, 'Accessibility')].map((n) => n.attrs.value ?? n.attrs.schemeIdUri ?? '').filter(Boolean),
        });
      }
    }
  }
  return {
    type: mpd.attrs.type === 'dynamic' ? 'dynamic' : 'static',
    minimumUpdatePeriod: isoDuration(mpd.attrs.minimumUpdatePeriod),
    suggestedPresentationDelay: isoDuration(mpd.attrs.suggestedPresentationDelay),
    availabilityStartTime: mpd.attrs.availabilityStartTime ?? null,
    mediaPresentationDuration: isoDuration(mpd.attrs.mediaPresentationDuration),
    hasUtcTiming: kids(mpd, 'UTCTiming').length > 0,
    periodCount: periods.length,
    representations,
    eventStreams: eventStreams(periods),
    lowLatency: {
      targetLatency: serviceTarget(mpd),
      availabilityTimeOffset: availabilityTimeOffset === Infinity ? null : availabilityTimeOffset,
      // Segments offered before they're whole: a live MPD with availabilityTimeOffset.
      chunked: live && availabilityTimeOffset !== null && availabilityTimeOffset > 0,
    },
  };
}

/** Segment duration in seconds for a representation: fixed, or the most common timeline entry. */
export function typicalSegmentDuration(rep: DashRepresentation): number | null {
  if (rep.duration !== null && rep.duration > 0) return rep.duration / rep.timescale;
  if (rep.timeline.length === 0) return null;
  const counts = new Map<number, number>();
  for (const e of rep.timeline) counts.set(e.d, (counts.get(e.d) ?? 0) + 1);
  const [d] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] as [number, number];
  return d / rep.timescale;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Matches segment URLs of one representation and tells their media duration in seconds. */
export interface DashSegmentMatcher {
  /** `rangeStart` is the first byte asked for, for SegmentList segments that share one file. */
  durationOf(url: string, rangeStart?: number): number | null;
  /** The MPD offers its segments before they're whole (low-latency DASH), so their download time includes the encoder's. */
  chunked: boolean;
  /** The representation the matched segments belong to, as the MPD declares it. */
  rendition?: { video: boolean; bandwidth: number | null; width: number | null; height: number | null };
}

/**
 * Builds matchers from SegmentTemplate media URLs: $Number$ and $Time$ become
 * number groups, $RepresentationID$ and $Bandwidth$ the representation's own values.
 */
export function segmentMatchers(manifest: DashManifest): DashSegmentMatcher[] {
  const out: DashSegmentMatcher[] = [];
  for (const rep of manifest.representations) {
    if (rep.list) {
      out.push(listMatcher(rep, rep.list.segments, manifest.lowLatency.chunked));
      continue;
    }
    if (!rep.media) continue;
    const path = rep.media.split(/[?#]/)[0] as string;
    let field: 'Number' | 'Time' | null = null;
    const pattern = path
      .split(/(\$[A-Za-z]*(?:%0\d+d)?\$)/)
      .map((part) => {
        const m = /^\$([A-Za-z]*)(?:%0\d+d)?\$$/.exec(part);
        if (!m) return escape(part);
        if (m[1] === '') return '\\$';
        if (m[1] === 'RepresentationID') return escape(rep.id);
        if (m[1] === 'Bandwidth') return String(rep.bandwidth ?? '\\d+');
        if (m[1] === 'Number' || m[1] === 'Time') {
          field = m[1];
          return '(\\d+)';
        }
        return '[^/]*';
      })
      .join('');
    const re = new RegExp(`^${pattern}$`);
    const byTime = new Map(rep.timeline.map((e) => [e.t, e.d]));
    out.push({
      chunked: manifest.lowLatency.chunked,
      rendition: renditionOf(rep),
      durationOf(url) {
        const m = re.exec(url.split(/[?#]/)[0] as string);
        if (!m) return null;
        const value = Number(m[1]);
        if (field === 'Time') {
          const d = byTime.get(value);
          return d === undefined ? typicalSegmentDuration(rep) : d / rep.timescale;
        }
        if (field === 'Number' && rep.timeline.length > 0) {
          const entry = rep.timeline[value - rep.startNumber - rep.timelineSkipped];
          return entry ? entry.d / rep.timescale : typicalSegmentDuration(rep);
        }
        return typicalSegmentDuration(rep);
      },
    });
  }
  return out;
}

const renditionOf = (rep: DashRepresentation): NonNullable<DashSegmentMatcher['rendition']> => ({ video: rep.contentType === 'video', bandwidth: rep.bandwidth, width: rep.width, height: rep.height });

/** SegmentList: each SegmentURL (and byte range) with its length, from the timeline or the fixed duration. */
function listMatcher(rep: DashRepresentation, segments: DashSegmentRef[], chunked: boolean): DashSegmentMatcher {
  const bare = (url: string) => url.split(/[?#]/)[0] as string;
  const byKey = new Map<string, number>();
  const fixed = typicalSegmentDuration(rep);
  segments.forEach((seg, i) => {
    const entry = rep.timeline[i - rep.timelineSkipped];
    const d = entry ? entry.d / rep.timescale : fixed;
    if (d === null) return;
    byKey.set(seg.range ? `${bare(seg.url)}#${seg.range.offset}` : bare(seg.url), d);
  });
  return {
    chunked,
    rendition: renditionOf(rep),
    durationOf(url, rangeStart) {
      const path = bare(url);
      return (rangeStart !== undefined ? byKey.get(`${path}#${rangeStart}`) : undefined) ?? byKey.get(path) ?? null;
    },
  };
}
