/** Messages between the player and the sandboxed CORS probe page. */
export const CORS_PROBE_TIMEOUT_MS = 10_000;

export interface ProbeRequest {
  type: 'segvue-cors-probe';
  id: number;
  url: string;
  /** The stream's own headers, so the probe asks what a web player sending them would ask. */
  headers?: Record<string, string>;
}

export interface ProbeResult {
  type: 'segvue-cors-result';
  id: number;
  /** open: readable from another site; blocked: CORS refused it (or the request failed); unknown: no answer in time. */
  result: 'open' | 'blocked' | 'unknown';
}

export function isProbeRequest(data: unknown): data is ProbeRequest {
  const d = data as ProbeRequest | null;
  return d?.type === 'segvue-cors-probe' && typeof d.id === 'number' && typeof d.url === 'string' && /^https?:\/\//.test(d.url);
}

export function isProbeResult(data: unknown): data is ProbeResult {
  const d = data as ProbeResult | null;
  return d?.type === 'segvue-cors-result' && typeof d.id === 'number' && (d.result === 'open' || d.result === 'blocked' || d.result === 'unknown');
}

/**
 * Only URLs a web page could load at all are worth asking about: https, or a
 * local http address. A plain http stream is blocked on https sites as mixed
 * content whatever its CORS headers say, so a CORS verdict on it would mislead.
 */
export function probeable(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]');
  } catch {
    return false;
  }
}
