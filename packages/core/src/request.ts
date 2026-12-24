/**
 * Extra request options for streams that need them: headers (a token, an
 * API key) and whether to send the site's cookies. They apply to the
 * player's requests, the manifest checks and the cross-origin probe alike,
 * and are never stored or exported.
 */
export interface RequestOptions {
  headers: Record<string, string>;
  /** Send the stream site's cookies (XHR withCredentials / fetch credentials: 'include'). */
  cookies: boolean;
  /** License server for a DRM-protected stream; its headers go to the license server only. */
  license?: LicenseOptions;
  /** Send Common Media Client Data (CTA-5004) with each request, as a query parameter or as CMCD-* headers. */
  cmcd?: 'query' | 'header';
  /** Copy the stream address's query (a signed token) onto every request to the same host that lacks it. */
  carryQuery?: boolean;
}

/** DRM systems a license server can be set for. */
export type LicenseSystem = 'widevine' | 'playready' | 'clearkey';

export interface LicenseOptions {
  system: LicenseSystem;
  url: string;
  headers: Record<string, string>;
}

export const NO_REQUEST_OPTIONS: RequestOptions = { headers: {}, cookies: false };

export function hasRequestOptions(o: RequestOptions | null | undefined): boolean {
  return !!o && (o.cookies || !!o.carryQuery || Object.keys(o.headers).length > 0);
}

/**
 * Headers a page can't set: the browser drops or refuses them. Listing them
 * up front beats a request that silently goes out without them.
 * https://fetch.spec.whatwg.org/#forbidden-request-header
 */
const FORBIDDEN = new Set([
  'accept-charset',
  'accept-encoding',
  'access-control-request-headers',
  'access-control-request-method',
  'connection',
  'content-length',
  'cookie',
  'cookie2',
  'date',
  'dnt',
  'expect',
  'host',
  'keep-alive',
  'origin',
  'referer',
  'set-cookie',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'via',
]);

export function isForbiddenHeader(name: string): boolean {
  const n = name.toLowerCase();
  return FORBIDDEN.has(n) || n.startsWith('proxy-') || n.startsWith('sec-');
}

/** An HTTP token: the characters a header name may hold. */
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

export interface HeaderProblem {
  /** 1-based line number in the text. */
  line: number;
  name: string;
  reason: 'format' | 'forbidden';
}

/**
 * Reads "Name: value" lines. Blank lines are skipped; a later line with the
 * same name replaces an earlier one. Values may hold colons.
 */
export function parseHeaderLines(text: string): { headers: Record<string, string>; problems: HeaderProblem[] } {
  const headers: Record<string, string> = {};
  const problems: HeaderProblem[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const colon = line.indexOf(':');
    const name = colon > 0 ? line.slice(0, colon).trim() : line;
    const value = colon > 0 ? line.slice(colon + 1).trim() : '';
    if (colon <= 0 || !TOKEN.test(name) || /[\r\n\0]/.test(value)) {
      problems.push({ line: i + 1, name, reason: 'format' });
      return;
    }
    if (isForbiddenHeader(name)) {
      problems.push({ line: i + 1, name, reason: 'forbidden' });
      return;
    }
    headers[name] = value;
  });
  return { headers, problems };
}
