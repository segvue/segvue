/**
 * What one HTTP answer means for the stream, decided in one place. Every count,
 * colour, filter and chart in the player and the panel reads it from here, so
 * two parts of the app can never judge the same answer differently.
 *
 * | status                         | class        | counts as a failure | brings media |
 * | ------------------------------ | ------------ | ------------------- | ------------ |
 * | cancelled by the page          | cancelled    | no                  | no           |
 * | 0 (no answer)                  | failed       | yes                 | no           |
 * | 1xx                            | unknown      | no                  | no           |
 * | 204, 205                       | empty        | no                  | no           |
 * | other 2xx                      | media        | no                  | yes          |
 * | 304                            | notModified  | no                  | no           |
 * | other 3xx                      | redirect     | no                  | no           |
 * | 425                            | tooEarly     | no                  | no           |
 * | other 4xx, 5xx                 | failed       | yes                 | no           |
 * | below 0, above 599, not whole  | unknown      | no                  | no           |
 *
 * A cancel wins over status 0: a request the page called off never got the
 * chance to be answered. Whether an answer counts in the timing figures (parts,
 * subtitles, the browser cache, low latency) is a separate question, decided
 * where those figures are made.
 */
export type ResponseClass = 'media' | 'empty' | 'notModified' | 'redirect' | 'tooEarly' | 'failed' | 'cancelled' | 'unknown';

export const RESPONSE_CLASSES: readonly ResponseClass[] = ['media', 'empty', 'notModified', 'redirect', 'tooEarly', 'failed', 'cancelled', 'unknown'];

export interface ResponseInput {
  status: number;
  /** The page or the player called the request off. */
  cancelled?: boolean;
}

export function classifyResponse(r: ResponseInput): ResponseClass {
  if (r.cancelled === true) return 'cancelled';
  const s = r.status;
  if (!Number.isInteger(s) || s < 0 || s > 599) return 'unknown';
  if (s === 0) return 'failed';
  if (s < 200) return 'unknown';
  if (s === 204 || s === 205) return 'empty';
  if (s < 300) return 'media';
  if (s === 304) return 'notModified';
  if (s < 400) return 'redirect';
  if (s === 425) return 'tooEarly';
  return 'failed';
}

/** How an answer is coloured wherever it is shown. */
export const RESPONSE_TONE: Record<ResponseClass, 'ok' | 'warn' | 'danger'> = {
  media: 'ok',
  notModified: 'ok',
  redirect: 'ok',
  empty: 'warn',
  tooEarly: 'warn',
  cancelled: 'warn',
  unknown: 'warn',
  failed: 'danger',
};

/** Counts of segment answers by class; they always add up to the segment requests. */
export type ResponseCounts = Record<ResponseClass, number>;

export const emptyResponseCounts = (): ResponseCounts => ({ media: 0, empty: 0, notModified: 0, redirect: 0, tooEarly: 0, failed: 0, cancelled: 0, unknown: 0 });

/** A player's segment that never arrived: aborted is the player calling it off; a failed one may carry the server's status. */
export function classifyAbandoned(reason: 'aborted' | 'failed', status: number | null | undefined): ResponseClass {
  if (reason === 'aborted') return 'cancelled';
  if (status === undefined || status === null || status === 0) return 'failed';
  const c = classifyResponse({ status });
  // A player reports a download it gave up on; whatever the status, it brought no media.
  return c === 'media' ? 'failed' : c;
}
