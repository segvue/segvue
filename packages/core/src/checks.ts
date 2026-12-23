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
  segIndexFailed: { severity: 'warning', message: 'checkSegIndexFailed', args: [where, { kind: 'httpStatus', value: 'status' }] },
  segIndexUnreadable: { severity: 'info', message: 'checkSegIndexUnreadable', args: [where] },
  segFetchFailed: { severity: 'warning', message: 'checkSegFetchFailed', args: [where, num('sequence'), { kind: 'httpStatus', value: 'status' }] },
  segUnreadable: { severity: 'info', message: 'checkSegUnreadable', args: [where, num('sequence')] },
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
  // Cross-origin reads, probed by the player from a page without extension privileges.
  corsManifest: { severity: 'warning', message: 'checkCorsManifest', args: [] },
  corsPlaylist: { severity: 'warning', message: 'checkCorsPlaylist', args: [] },
  corsSegment: { severity: 'warning', message: 'checkCorsSegment', args: [] },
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
