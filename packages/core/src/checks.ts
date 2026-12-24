/**
 * Every manifest check in one table: its severity, its message key, and the
 * values its message shows, in order. Adding a check means one row here and
 * one message in each language; the UI formats findings from this table.
 */
export type Severity = 'error' | 'warning' | 'info';

/**
 * How a message argument is filled:
 * - where: the playlist the finding is about (master, a variant, or a rendition)
 * - text, number: a value as it is
 * - bitrate: bits per second, formatted
 * - httpStatus: an HTTP status, or "network error" for 0
 */
export type CheckArg = { kind: 'where' } | { kind: 'text' | 'number' | 'bitrate' | 'httpStatus'; value: string };

export interface CheckSpec {
  severity: Severity;
  /** Message key in the app's translations. */
  message: string;
  args: CheckArg[];
}

const where: CheckArg = { kind: 'where' };
const num = (value: string): CheckArg => ({ kind: 'number', value });
const text = (value: string): CheckArg => ({ kind: 'text', value });

export const CHECKS = {
  fetchFailed: { severity: 'error', message: 'checkFetchFailed', args: [where, { kind: 'httpStatus', value: 'status' }] },
  // HLS
  hlsNotPlaylist: { severity: 'error', message: 'checkHlsNotPlaylist', args: [where] },
  hlsNoVariants: { severity: 'error', message: 'checkHlsNoVariants', args: [where] },
  hlsMissingCodecs: { severity: 'warning', message: 'checkHlsMissingCodecs', args: [where] },
  hlsMissingResolution: { severity: 'info', message: 'checkHlsMissingResolution', args: [where] },
  hlsMissingBandwidth: { severity: 'error', message: 'checkHlsMissingBandwidth', args: [where] },
  hlsAverageAboveBandwidth: { severity: 'warning', message: 'checkHlsAverageAboveBandwidth', args: [where] },
  hlsDuplicateBandwidth: { severity: 'warning', message: 'checkHlsDuplicateBandwidth', args: [num('count'), { kind: 'bitrate', value: 'bandwidth' }] },
  hlsNoIndependentSegments: { severity: 'info', message: 'checkHlsNoIndependentSegments', args: [where] },
  hlsTooManyVariants: { severity: 'info', message: 'checkHlsTooManyVariants', args: [num('checked'), num('total')] },
  hlsMissingTargetDuration: { severity: 'error', message: 'checkHlsMissingTargetDuration', args: [where] },
  hlsEmptyPlaylist: { severity: 'error', message: 'checkHlsEmptyPlaylist', args: [where] },
  hlsSegmentOverTarget: { severity: 'error', message: 'checkHlsSegmentOverTarget', args: [where, num('count'), num('target'), num('max')] },
  hlsTargetDurationMismatch: { severity: 'info', message: 'checkHlsTargetDurationMismatch', args: [text('values')] },
  hlsSegmentCountMismatch: { severity: 'warning', message: 'checkHlsSegmentCountMismatch', args: [num('min'), num('max')] },
  hlsDurationMismatch: { severity: 'warning', message: 'checkHlsDurationMismatch', args: [num('diff')] },
  hlsMissingMediaGroup: { severity: 'error', message: 'checkHlsMissingMediaGroup', args: [where, text('group')] },
  hlsIframeNotIframesOnly: { severity: 'warning', message: 'checkHlsIframeNotIframesOnly', args: [where] },
  hlsRenditionDurationMismatch: { severity: 'warning', message: 'checkHlsRenditionDurationMismatch', args: [where, num('diff')] },
  // DASH
  dashNotMpd: { severity: 'error', message: 'checkDashNotMpd', args: [where] },
  dashNoRepresentations: { severity: 'error', message: 'checkDashNoRepresentations', args: [] },
  dashMissingCodecs: { severity: 'warning', message: 'checkDashMissingCodecs', args: [where] },
  dashMissingBandwidth: { severity: 'error', message: 'checkDashMissingBandwidth', args: [where] },
  dashMissingResolution: { severity: 'info', message: 'checkDashMissingResolution', args: [where] },
  dashDuplicateBandwidth: { severity: 'warning', message: 'checkDashDuplicateBandwidth', args: [num('count'), { kind: 'bitrate', value: 'bandwidth' }] },
  dashSegmentDurationMismatch: { severity: 'info', message: 'checkDashSegmentDurationMismatch', args: [text('values')] },
  dashMultiPeriod: { severity: 'info', message: 'checkDashMultiPeriod', args: [num('count')] },
  dashLiveNoAvailabilityStart: { severity: 'error', message: 'checkDashLiveNoAvailabilityStart', args: [] },
  dashLiveNoUtcTiming: { severity: 'warning', message: 'checkDashLiveNoUtcTiming', args: [] },
  dashLiveNoUpdatePeriod: { severity: 'info', message: 'checkDashLiveNoUpdatePeriod', args: [] },
  dashLiveDelay: { severity: 'info', message: 'checkDashLiveDelay', args: [num('delay')] },
  // Segments: what is really inside a few downloaded segments.
  segEncrypted: { severity: 'info', message: 'checkSegEncrypted', args: [] },
  segDecryptFailed: { severity: 'error', message: 'checkSegDecryptFailed', args: [where, num('sequence')] },
  // HLS AES-128 keys (plain encryption without DRM).
  keyOk: { severity: 'info', message: 'checkKeyOk', args: [num('count')] },
  keyNoUri: { severity: 'error', message: 'checkKeyNoUri', args: [where] },
  keyBadIv: { severity: 'error', message: 'checkKeyBadIv', args: [where, text('iv')] },
  keyInsecure: { severity: 'error', message: 'checkKeyInsecure', args: [where] },
  keyFetchFailed: { severity: 'error', message: 'checkKeyFetchFailed', args: [where, { kind: 'httpStatus', value: 'status' }] },
  keyWrongSize: { severity: 'error', message: 'checkKeyWrongSize', args: [where, num('bytes')] },
  keyRotation: { severity: 'info', message: 'checkKeyRotation', args: [where, num('count')] },
  // Signed or tokenized addresses.
  tokenExpired: { severity: 'error', message: 'checkTokenExpired', args: [text('source'), num('minutes')] },
  tokenExpires: { severity: 'info', message: 'checkTokenExpires', args: [text('source'), num('minutes')] },
  tokenExpiresBeforeEnd: { severity: 'warning', message: 'checkTokenExpiresBeforeEnd', args: [text('source'), num('minutes'), num('duration')] },
  segIndexFailed: { severity: 'warning', message: 'checkSegIndexFailed', args: [where, { kind: 'httpStatus', value: 'status' }] },
  segIndexUnreadable: { severity: 'info', message: 'checkSegIndexUnreadable', args: [where] },
  segFetchFailed: { severity: 'warning', message: 'checkSegFetchFailed', args: [where, num('sequence'), { kind: 'httpStatus', value: 'status' }] },
  segUnreadable: { severity: 'info', message: 'checkSegUnreadable', args: [where, num('sequence')] },
  segKeyNotFetched: { severity: 'info', message: 'checkSegKeyNotFetched', args: [where, num('sequence'), num('count')] },
  segNoKeyframe: { severity: 'warning', message: 'checkSegNoKeyframe', args: [where, num('sequence')] },
  segCodecMismatch: { severity: 'warning', message: 'checkSegCodecMismatch', args: [where, text('found'), text('listed')] },
  segCodecMismatchMpd: { severity: 'warning', message: 'checkSegCodecMismatchMpd', args: [where, text('found'), text('listed')] },
  segDurationMismatch: { severity: 'warning', message: 'checkSegDurationMismatch', args: [where, num('sequence'), num('actual'), num('listed')] },
  segDurationMismatchMpd: { severity: 'warning', message: 'checkSegDurationMismatchMpd', args: [where, num('sequence'), num('actual'), num('listed')] },
  segTimestampGap: { severity: 'warning', message: 'checkSegTimestampGap', args: [where, num('sequence'), num('gap')] },
  segTimestampGapMpd: { severity: 'warning', message: 'checkSegTimestampGapMpd', args: [where, num('sequence'), num('gap')] },
  segMisaligned: { severity: 'warning', message: 'checkSegMisaligned', args: [num('sequence'), num('spread')] },
  // Low-Latency HLS (RFC 8216bis): parts, blocking reload and hold-back.
  llFound: { severity: 'info', message: 'checkLlFound', args: [text('part'), text('holdBack')] },
  llNoPartInf: { severity: 'error', message: 'checkLlNoPartInf', args: [where] },
  llPartOverTarget: { severity: 'error', message: 'checkLlPartOverTarget', args: [where, num('count'), num('max'), num('target')] },
  llNoBlockingReload: { severity: 'error', message: 'checkLlNoBlockingReload', args: [where] },
  llNoPartHoldBack: { severity: 'error', message: 'checkLlNoPartHoldBack', args: [where] },
  llPartHoldBackLow: { severity: 'error', message: 'checkLlPartHoldBackLow', args: [where, num('holdBack'), num('min')] },
  llPartHoldBackTight: { severity: 'warning', message: 'checkLlPartHoldBackTight', args: [where, num('holdBack'), num('recommended')] },
  llNoPreloadHint: { severity: 'info', message: 'checkLlNoPreloadHint', args: [where] },
  llNoIndependentParts: { severity: 'warning', message: 'checkLlNoIndependentParts', args: [where] },
  llNoRenditionReport: { severity: 'warning', message: 'checkLlNoRenditionReport', args: [where] },
  hlsHoldBackLow: { severity: 'warning', message: 'checkHlsHoldBackLow', args: [where, num('holdBack'), num('min')] },
  // Low-latency DASH.
  dashLowLatency: { severity: 'info', message: 'checkDashLowLatency', args: [text('target'), text('offset')] },
  dashLlNoTarget: { severity: 'warning', message: 'checkDashLlNoTarget', args: [] },
  // DRM: what the manifest signals, and whether the segments agree with it.
  drmFound: { severity: 'info', message: 'checkDrmFound', args: [text('systems'), text('scheme')] },
  drmNoChromeSystem: { severity: 'warning', message: 'checkDrmNoChromeSystem', args: [text('systems')] },
  drmKidMismatch: { severity: 'error', message: 'checkDrmKidMismatch', args: [where, text('listed'), text('found')] },
  drmSchemeMismatch: { severity: 'error', message: 'checkDrmSchemeMismatch', args: [where, text('listed'), text('found')] },
  drmNoPssh: { severity: 'warning', message: 'checkDrmNoPssh', args: [where] },
  drmUnsignalled: { severity: 'error', message: 'checkDrmUnsignalled', args: [where] },
  drmMixedClear: { severity: 'info', message: 'checkDrmMixedClear', args: [num('clear'), num('protected')] },
  // Audio, subtitle and caption tracks.
  trackFound: { severity: 'info', message: 'checkTrackFound', args: [num('audio'), num('subtitles'), num('captions'), text('languages')] },
  trackNoLanguage: { severity: 'warning', message: 'checkTrackNoLanguage', args: [where] },
  trackBadLanguage: { severity: 'warning', message: 'checkTrackBadLanguage', args: [where, text('language')] },
  trackDefaultNotAutoselect: { severity: 'error', message: 'checkTrackDefaultNotAutoselect', args: [where] },
  trackForcedNotSubtitles: { severity: 'error', message: 'checkTrackForcedNotSubtitles', args: [where] },
  trackSubtitlesNoUri: { severity: 'error', message: 'checkTrackSubtitlesNoUri', args: [where] },
  trackCaptionsUri: { severity: 'error', message: 'checkTrackCaptionsUri', args: [where] },
  trackCaptionsNoInstream: { severity: 'error', message: 'checkTrackCaptionsNoInstream', args: [where] },
  trackNoChannels: { severity: 'warning', message: 'checkTrackNoChannels', args: [where] },
  trackDuplicateName: { severity: 'error', message: 'checkTrackDuplicateName', args: [text('group'), text('name')] },
  trackManyDefaults: { severity: 'error', message: 'checkTrackManyDefaults', args: [text('group')] },
  trackGroupsDiffer: { severity: 'warning', message: 'checkTrackGroupsDiffer', args: [text('type')] },
  trackAudioGroupUneven: { severity: 'warning', message: 'checkTrackAudioGroupUneven', args: [num('without'), num('total')] },
  trackNoAudioCodec: { severity: 'warning', message: 'checkTrackNoAudioCodec', args: [where] },
  vttNotWebvtt: { severity: 'error', message: 'checkVttNotWebvtt', args: [where] },
  vttNoTimestampMap: { severity: 'warning', message: 'checkVttNoTimestampMap', args: [where] },
  dashTextFormat: { severity: 'warning', message: 'checkDashTextFormat', args: [where, text('format')] },
  dashAudioNoMain: { severity: 'warning', message: 'checkDashAudioNoMain', args: [num('count')] },
  // Ad markers: SCTE-35, EXT-X-DATERANGE, cue tags, DASH events.
  adFound: { severity: 'info', message: 'checkAdFound', args: [text('kinds'), num('breaks')] },
  adScte35Bad: { severity: 'warning', message: 'checkAdScte35Bad', args: [num('count'), num('total')] },
  adCueNoDuration: { severity: 'warning', message: 'checkAdCueNoDuration', args: [where] },
  adCueUnclosed: { severity: 'error', message: 'checkAdCueUnclosed', args: [where] },
  adCueNoDiscontinuity: { severity: 'warning', message: 'checkAdCueNoDiscontinuity', args: [where, num('count')] },
  adVariantMismatch: { severity: 'warning', message: 'checkAdVariantMismatch', args: [num('min'), num('max')] },
  hlsDaterangeNoPdt: { severity: 'error', message: 'checkHlsDaterangeNoPdt', args: [where] },
  hlsDaterangeBad: { severity: 'error', message: 'checkHlsDaterangeBad', args: [where, text('id'), text('attribute')] },
  hlsDaterangeConflict: { severity: 'error', message: 'checkHlsDaterangeConflict', args: [where, text('id')] },
  dashEventNoId: { severity: 'warning', message: 'checkDashEventNoId', args: [num('count')] },
  // Cross-origin reads, probed by the player from a page without extension privileges.
  corsManifest: { severity: 'warning', message: 'checkCorsManifest', args: [] },
  corsPlaylist: { severity: 'warning', message: 'checkCorsPlaylist', args: [] },
  corsSegment: { severity: 'warning', message: 'checkCorsSegment', args: [] },
  corsKey: { severity: 'warning', message: 'checkCorsKey', args: [] },
  corsCmcdHeader: { severity: 'warning', message: 'checkCorsCmcdHeader', args: [] },
} satisfies Record<string, CheckSpec>;

export type CheckCode = keyof typeof CHECKS;

/**
 * One check result. The core returns codes and values only; the UI turns
 * them into text. `variant` is an index into `Inspection.variants`.
 */
export interface Finding {
  code: CheckCode;
  severity: Severity;
  variant?: number;
  /** Label of the alternate rendition or I-frame playlist the finding is about, e.g. "AUDIO aac English". */
  rendition?: string;
  values?: Record<string, number | string>;
}

/** A finding with its severity from the table. */
export function finding(code: CheckCode, extra: Omit<Finding, 'code' | 'severity'> = {}): Finding {
  return { code, severity: CHECKS[code].severity as Severity, ...extra };
}
