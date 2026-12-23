/**
 * Audio, subtitle and caption tracks in a manifest: what is offered, and
 * whether it is signalled the way RFC 8216 (HLS) and DASH-IF expect, so that
 * players list the right languages and pick the right default.
 * Pure string processing, so it runs in a Web Worker.
 */
import { finding, type Finding } from './checks';
import type { DashManifest, DashRepresentation } from './dash-mpd';
import type { HlsMasterPlaylist, HlsMediaRendition } from './hls-playlist';

export type TrackType = 'audio' | 'subtitles' | 'captions';

/** One track as the manifest lists it. */
export interface TrackReport {
  type: TrackType;
  name: string;
  language: string | null;
  /** HLS GROUP-ID, or the DASH adaptation set. */
  group: string;
  default: boolean;
  autoselect: boolean;
  forced: boolean;
  channels: string | null;
  /** Roles (DASH) or characteristics (HLS), like "commentary" or "describes-video". */
  roles: string[];
  /** Subtitle format: WebVTT, IMSC (TTML), CEA-608/708… */
  format: string | null;
}

/**
 * A BCP 47 tag as players read it: a 2–3 letter language (or x-/i-) and
 * subtags. "English", "ko_KR" and the like are not tags, so a player can't
 * match them to the viewer's language.
 */
const LANGUAGE_TAG = /^(?:[a-z]{2,3}|x|i)(?:-[a-z0-9]{1,8})*$/i;
export const isLanguageTag = (value: string) => LANGUAGE_TAG.test(value);

const AUDIO_CODEC = /mp4a|ac-3|ec-3|ac-4|opus|flac|fLaC|mp3|dts|alac/i;
const VIDEO_CODEC = /avc|hvc|hev|av01|vp0?9|dvh|dva/i;

const hlsType = (m: HlsMediaRendition): TrackType | null =>
  m.type === 'AUDIO' ? 'audio' : m.type === 'SUBTITLES' ? 'subtitles' : m.type === 'CLOSED-CAPTIONS' ? 'captions' : null;

export const hlsTrackLabel = (m: HlsMediaRendition) => [m.type, m.name || m.groupId, m.language].filter(Boolean).join(' ');

/** The tracks of an HLS master playlist. */
export function hlsTracks(p: HlsMasterPlaylist): TrackReport[] {
  const out: TrackReport[] = [];
  for (const m of p.media) {
    const type = hlsType(m);
    if (!type) continue;
    out.push({
      type,
      name: m.name,
      language: m.language,
      group: m.groupId,
      default: !!m.default,
      autoselect: !!m.autoselect,
      forced: !!m.forced,
      channels: m.channels ?? null,
      roles: (m.characteristics ?? '').split(',').map((c) => c.trim().replace(/^public\.accessibility\.|^public\./, '')).filter(Boolean),
      format: type === 'captions' ? (m.instreamId?.startsWith('SERVICE') ? 'CEA-708' : 'CEA-608') : type === 'subtitles' ? 'WebVTT' : null,
    });
  }
  return out;
}

/** One line on what the manifest offers, like "audio 2 · subtitles 3 (en, ko, ja)". */
export function trackSummary(tracks: readonly TrackReport[]): Finding | null {
  if (tracks.length === 0) return null;
  const count = (type: TrackType) => tracks.filter((t) => t.type === type).length;
  const languages = [...new Set(tracks.map((t) => t.language).filter((l): l is string => !!l))];
  return finding('trackFound', {
    values: { audio: count('audio'), subtitles: count('subtitles'), captions: count('captions'), languages: languages.join(', ') || '–' },
  });
}

/** RFC 8216 rules on EXT-X-MEDIA, and what players need to list and pick tracks. */
export function checkHlsTracks(p: HlsMasterPlaylist): Finding[] {
  const out: Finding[] = [];
  const media = p.media.filter((m) => hlsType(m) !== null);
  if (media.length === 0) return out;
  const summary = trackSummary(hlsTracks(p));
  if (summary) out.push(summary);

  for (const m of media) {
    const rendition = hlsTrackLabel(m);
    // Without LANGUAGE the player can't match the viewer's language or show a name for it in some menus.
    if (m.type !== 'CLOSED-CAPTIONS' || media.filter((x) => x.type === 'CLOSED-CAPTIONS').length > 1) {
      if (!m.language) out.push(finding('trackNoLanguage', { rendition }));
    }
    if (m.language && !isLanguageTag(m.language)) out.push(finding('trackBadLanguage', { rendition, values: { language: m.language } }));
    if (m.default && !m.autoselect) out.push(finding('trackDefaultNotAutoselect', { rendition }));
    if (m.forced && m.type !== 'SUBTITLES') out.push(finding('trackForcedNotSubtitles', { rendition }));
    if (m.type === 'SUBTITLES' && !m.uri) out.push(finding('trackSubtitlesNoUri', { rendition }));
    if (m.type === 'CLOSED-CAPTIONS') {
      if (m.uri) out.push(finding('trackCaptionsUri', { rendition }));
      if (!m.instreamId) out.push(finding('trackCaptionsNoInstream', { rendition }));
    }
    if (m.type === 'AUDIO' && !m.channels) out.push(finding('trackNoChannels', { rendition }));
  }

  // Within a group: names are what the menu shows, and only one member can be the default.
  const groups = new Map<string, HlsMediaRendition[]>();
  for (const m of media) {
    const key = `${m.type}:${m.groupId}`;
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  for (const [key, members] of groups) {
    const group = key.slice(key.indexOf(':') + 1);
    const names = new Map<string, number>();
    for (const m of members) names.set(m.name, (names.get(m.name) ?? 0) + 1);
    for (const [name, n] of names) if (n > 1) out.push(finding('trackDuplicateName', { values: { group, name } }));
    if (members.filter((m) => m.default).length > 1) out.push(finding('trackManyDefaults', { values: { group } }));
  }

  // Alternate groups of one type (an AAC group and an AC-3 group, say) should offer the same choices,
  // or the menu changes when the player moves between variants.
  for (const type of ['AUDIO', 'SUBTITLES'] as const) {
    const sets = [...groups.entries()]
      .filter(([key]) => key.startsWith(`${type}:`))
      .map(([, members]) => members.map((m) => `${m.language ?? ''}|${m.name}`).sort().join(','));
    if (new Set(sets).size > 1) out.push(finding('trackGroupsDiffer', { values: { type } }));
  }

  // A video variant without the audio group the others name plays with no alternate audio at all.
  const video = p.variants.filter((v) => !v.codecs || VIDEO_CODEC.test(v.codecs));
  const withAudio = video.filter((v) => v.audio).length;
  if (withAudio > 0 && withAudio < video.length) out.push(finding('trackAudioGroupUneven', { values: { without: video.length - withAudio, total: video.length } }));
  p.variants.forEach((v, variant) => {
    // CODECS has to list every format in the variant and its renditions, audio included.
    if (v.audio && v.codecs && !AUDIO_CODEC.test(v.codecs)) out.push(finding('trackNoAudioCodec', { variant }));
    if (v.closedCaptions && v.closedCaptions !== 'NONE' && !groups.has(`CLOSED-CAPTIONS:${v.closedCaptions}`)) {
      out.push(finding('hlsMissingMediaGroup', { variant, values: { group: v.closedCaptions } }));
    }
  });
  return out;
}

const DASH_TEXT_FORMATS: Array<[RegExp, string]> = [
  [/wvtt|text\/vtt/i, 'WebVTT'],
  [/stpp|ttml/i, 'IMSC (TTML)'],
];

function dashFormat(rep: DashRepresentation): string | null {
  const text = `${rep.mimeType ?? ''} ${rep.codecs ?? ''}`;
  for (const [re, name] of DASH_TEXT_FORMATS) if (re.test(text)) return name;
  return rep.mimeType;
}

/** The tracks of an MPD: one per audio or text adaptation set (the first period's). */
export function dashTracks(mpd: DashManifest): TrackReport[] {
  const out: TrackReport[] = [];
  const seen = new Set<string>();
  for (const rep of mpd.representations) {
    if (rep.contentType !== 'audio' && rep.contentType !== 'text') continue;
    if (!rep.group.startsWith('0:') || seen.has(rep.group)) continue;
    seen.add(rep.group);
    const captions = rep.roles.includes('caption') || rep.accessibility.some((a) => /608|708/.test(a));
    out.push({
      type: rep.contentType === 'audio' ? 'audio' : captions ? 'captions' : 'subtitles',
      name: rep.label ?? rep.lang ?? rep.id,
      language: rep.lang,
      group: rep.group.slice(2),
      default: rep.roles.includes('main'),
      autoselect: false,
      forced: rep.roles.includes('forced-subtitle'),
      channels: rep.channels,
      roles: rep.roles,
      format: rep.contentType === 'text' ? dashFormat(rep) : null,
    });
  }
  return out;
}

/** What DASH-IF asks of audio and text adaptation sets so players can list and choose them. */
export function checkDashTracks(mpd: DashManifest): Finding[] {
  const out: Finding[] = [];
  const tracks = dashTracks(mpd);
  const summary = trackSummary(tracks);
  if (summary) out.push(summary);
  const audio = tracks.filter((t) => t.type === 'audio');
  for (const track of tracks) {
    const rendition = `${track.type === 'audio' ? 'AUDIO' : 'TEXT'} ${track.name}`;
    // One audio set needs no language to be chosen; text and a choice of audio do.
    if (!track.language && (track.type !== 'audio' || audio.length > 1)) out.push(finding('trackNoLanguage', { rendition }));
    if (track.language && !isLanguageTag(track.language)) out.push(finding('trackBadLanguage', { rendition, values: { language: track.language } }));
    if (track.type === 'subtitles' && track.format !== 'WebVTT' && track.format !== 'IMSC (TTML)') {
      out.push(finding('dashTextFormat', { rendition, values: { format: track.format ?? '–' } }));
    }
  }
  // With several audio sets and no Role main, each player picks its own default (often the first listed).
  if (audio.length > 1 && !audio.some((t) => t.default)) out.push(finding('dashAudioNoMain', { values: { count: audio.length } }));
  return out;
}

/** True when a subtitle segment URI is a fragmented MP4 (wvtt or stpp in boxes), not a WebVTT text file. */
export const isMp4Subtitle = (uri: string) => /\.(m4s|mp4|cmft|m4v)(?:[?#]|$)/i.test(uri);

/** Checks the start of a WebVTT subtitle segment. */
export function checkWebVtt(text: string, rendition: string): Finding[] {
  const body = text.replace(/^\uFEFF/, '');
  if (!/^WEBVTT(?:[ \t]|\r?\n|$)/.test(body)) return [finding('vttNotWebvtt', { rendition })];
  const header = body.split(/\r?\n\r?\n/)[0] ?? '';
  // Without it, cue times are read from media time 0, while TS video starts at its own timestamps (often 10 s or more).
  if (!/X-TIMESTAMP-MAP=/.test(header)) return [finding('vttNoTimestampMap', { rendition })];
  return [];
}
