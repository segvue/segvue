/**
 * Ad markers in a manifest: HLS EXT-X-DATERANGE (RFC 8216 4.3.2.7), the
 * widely used cue tags (EXT-X-CUE-OUT/IN, EXT-OATCLS-SCTE35), and DASH
 * EventStreams with SCTE-35 (SCTE 214). A player or ad system that can't
 * read them misses the ad break or returns from it at the wrong time.
 * Pure string processing, so it runs in a Web Worker.
 */
import { finding, type Finding } from './checks';
import type { DashManifest } from './dash-mpd';
import type { HlsMediaPlaylist } from './hls-playlist';

/** What a SCTE-35 splice_info_section says, as far as the checks need. */
export interface Scte35Info {
  ok: boolean;
  /** splice_command_type: splice_insert, time_signal, … */
  command: string | null;
}

const COMMANDS: Record<number, string> = { 0: 'splice_null', 4: 'splice_schedule', 5: 'splice_insert', 6: 'time_signal', 7: 'bandwidth_reservation', 0xff: 'private_command' };

function decode(payload: string): Uint8Array | null {
  const value = payload.trim();
  if (/^0x[0-9a-f]+$/i.test(value)) {
    const hex = value.slice(2);
    if (hex.length % 2) return null;
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return out;
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4) return null;
  try {
    const bin = atob(value);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** Reads the head of a SCTE-35 splice_info_section from hex (0x…) or base64. */
export function parseScte35(payload: string): Scte35Info {
  const bytes = decode(payload);
  // table_id 0xFC, then section_length (12 bits) that has to cover the rest; the command type is at byte 13.
  if (!bytes || bytes.length < 14 || bytes[0] !== 0xfc) return { ok: false, command: null };
  const sectionLength = (((bytes[1] as number) & 0x0f) << 8) | (bytes[2] as number);
  if (sectionLength + 3 > bytes.length) return { ok: false, command: null };
  const type = bytes[13] as number;
  return { ok: true, command: COMMANDS[type] ?? `0x${type.toString(16)}` };
}

const SCTE_SCHEME = /^urn:scte:scte35:/i;

/** Ad breaks the playlist marks, counted once whichever way it marks them. */
export function hlsAdBreaks(p: HlsMediaPlaylist): number {
  const dateRanges = new Set(p.ads.dateRanges.filter((d) => d.scte35Out || d.scte35Cmd || /ad|interstitial/i.test(d.class ?? '')).map((d) => d.id));
  return Math.max(dateRanges.size, p.ads.cues.filter((c) => c.kind === 'out').length);
}

/** Checks the ad markers of one media playlist. */
export function checkHlsAds(p: HlsMediaPlaylist, where: { variant?: number; rendition?: string } = {}): Finding[] {
  const out: Finding[] = [];
  const { dateRanges, cues, scte35 } = p.ads;
  if (dateRanges.length === 0 && cues.length === 0 && scte35.length === 0) return out;

  if (dateRanges.length > 0 && !p.programDateTime) out.push(finding('hlsDaterangeNoPdt', where));
  const starts = new Map<string, string | null>();
  for (const d of dateRanges) {
    const id = d.id ?? '–';
    let reason: string | null = null;
    if (!d.id) reason = 'ID';
    else if (!d.startDate || Number.isNaN(Date.parse(d.startDate))) reason = 'START-DATE';
    else if (d.endDate && Date.parse(d.endDate) < Date.parse(d.startDate)) reason = 'END-DATE';
    else if (d.duration !== null && d.duration < 0) reason = 'DURATION';
    else if (d.endOnNext && (!d.class || d.duration !== null || d.endDate)) reason = 'END-ON-NEXT';
    else if (d.endDate && d.duration !== null && Math.abs(Date.parse(d.endDate) - Date.parse(d.startDate) - d.duration * 1000) > 1000) reason = 'END-DATE';
    if (reason) out.push(finding('hlsDaterangeBad', { ...where, values: { id, attribute: reason } }));
    // The same ID may come again (to add END-DATE, say), but its start can't move.
    if (d.id) {
      const before = starts.get(d.id);
      if (before !== undefined && before !== d.startDate) out.push(finding('hlsDaterangeConflict', { ...where, values: { id } }));
      else starts.set(d.id, d.startDate);
    }
  }

  const bad = scte35.filter((s) => !parseScte35(s).ok).length;
  if (bad > 0) out.push(finding('adScte35Bad', { ...where, values: { count: bad, total: scte35.length } }));

  // An ad break without a length leaves the player to guess when the programme comes back.
  const outs = cues.filter((c) => c.kind === 'out');
  if (outs.some((c) => c.duration === null)) out.push(finding('adCueNoDuration', where));
  // In a finished playlist every break has to end; a live one may be in a break now.
  const finished = p.endList || p.playlistType === 'VOD';
  let open = 0;
  for (const c of cues) {
    if (c.kind === 'out') open += 1;
    else if (c.kind === 'in') open = Math.max(0, open - 1);
  }
  if (finished && open > 0) out.push(finding('adCueUnclosed', where));
  // A spliced-in ad is usually a separate encode; without a discontinuity the player reads its timestamps as a jump.
  const boundaries = cues.filter((c) => c.kind !== 'cont' && c.segment < p.segments.length).map((c) => p.segments[c.segment]);
  const noDiscontinuity = boundaries.filter((s) => s && !s.discontinuity).length;
  if (p.discontinuities > 0 && noDiscontinuity > 0) out.push(finding('adCueNoDiscontinuity', { ...where, values: { count: noDiscontinuity } }));
  return out;
}

/** A one-line summary of the ad markers found, for the top of the findings. */
export function adSummary(kinds: string[], breaks: number): Finding | null {
  if (kinds.length === 0) return null;
  return finding('adFound', { values: { kinds: kinds.join(', '), breaks } });
}

/** The kinds of ad marker an HLS playlist uses. */
export function hlsAdKinds(p: HlsMediaPlaylist): string[] {
  const kinds: string[] = [];
  if (p.ads.dateRanges.length) kinds.push('EXT-X-DATERANGE');
  if (p.ads.cues.length) kinds.push('EXT-X-CUE-OUT/IN');
  if (p.ads.scte35.length) kinds.push('SCTE-35');
  return kinds;
}

/** Checks the event streams of an MPD that carry ad markers. */
export function checkDashAds(mpd: DashManifest): Finding[] {
  const out: Finding[] = [];
  const scte = mpd.eventStreams.filter((s) => SCTE_SCHEME.test(s.schemeIdUri));
  const kinds = [...new Set(scte.map((s) => (s.inband ? `${s.schemeIdUri} (inband)` : s.schemeIdUri)))];
  const breaks = scte.reduce((n, s) => n + s.events, 0);
  const summary = adSummary(kinds, breaks);
  if (summary) out.push(summary);
  const noId = scte.reduce((n, s) => n + s.noId, 0);
  if (noId > 0) out.push(finding('dashEventNoId', { values: { count: noId } }));
  const payloads = scte.flatMap((s) => s.scte35);
  const bad = payloads.filter((p) => !parseScte35(p).ok).length;
  if (bad > 0) out.push(finding('adScte35Bad', { values: { count: bad, total: payloads.length } }));
  return out;
}
