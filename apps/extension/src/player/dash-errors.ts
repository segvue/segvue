/**
 * dash.js reports many errors it recovers from (a segment that failed once,
 * a time sync it retries). These codes mean playback can't go on: the
 * manifest can't be loaded or read, or the browser can't play the stream.
 */
const FATAL_CODES = new Set([
  10, // MANIFEST_LOADER_PARSING_FAILURE
  11, // MANIFEST_LOADER_LOADING_FAILURE
  23, // CAPABILITY_MEDIASOURCE
  24, // CAPABILITY_MEDIAKEYS
  25, // DOWNLOAD_ERROR_ID_MANIFEST
  31, // MANIFEST_ERROR_ID_PARSE
  32, // MANIFEST_ERROR_ID_NOSTREAMS
  34, // MANIFEST_ERROR_ID_MULTIPLEXED
  35, // MEDIASOURCE_TYPE_UNSUPPORTED
]);

/** Errors before the stream started, or with a fatal code, stop playback; DRM key errors (100 to 114) too. */
export function isFatalDashError(code: number | string | undefined, streamStarted: boolean): boolean {
  if (!streamStarted) return true;
  const n = typeof code === 'number' ? code : Number(code);
  if (!Number.isFinite(n)) return false;
  return FATAL_CODES.has(n) || (n >= 100 && n <= 114);
}
