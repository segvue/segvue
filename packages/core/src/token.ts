/**
 * When a signed or tokenized address stops working. CDNs write the expiry
 * into the URL in their own ways; this reads the common ones. It never
 * checks the signature, only the time written next to it.
 */

export interface TokenExpiry {
  /** Expiry as epoch milliseconds. */
  at: number;
  /** Who signed it, as far as the parameter names tell: Akamai, CloudFront, AWS… */
  source: string;
}

/** Unix seconds (10 digits) or milliseconds (13 digits) to epoch milliseconds. */
function epoch(value: string | null | undefined): number | null {
  if (!value || !/^\d{9,13}$/.test(value)) return null;
  const n = Number(value);
  return value.length >= 13 ? n : n * 1000;
}

/** YYYYMMDDTHHMMSSZ, as AWS and Google write their signing time. */
function compactDate(value: string | null): number | null {
  const m = value?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  return m ? Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!) : null;
}

/** A CloudFront custom policy: URL-safe base64 JSON with DateLessThan. */
function cloudFrontPolicy(policy: string): number | null {
  try {
    const b64 = policy.replace(/-/g, '+').replace(/_/g, '=').replace(/~/g, '/');
    const json = JSON.parse(atob(b64)) as { Statement?: Array<{ Condition?: { DateLessThan?: { 'AWS:EpochTime'?: number } } }> };
    const at = json.Statement?.[0]?.Condition?.DateLessThan?.['AWS:EpochTime'];
    return typeof at === 'number' ? at * 1000 : null;
  } catch {
    return null;
  }
}

/** Akamai token fields (exp=…~acl=…~hmac=…), in a query value or a path segment. */
function akamaiExp(token: string): number | null {
  const m = token.match(/(?:^|[~&!])exp=(\d{9,13})/);
  return m ? epoch(m[1]) : null;
}

/** A path segment decoded, or as written when its percent escapes are broken. */
function safeDecode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export function tokenExpiry(url: string): TokenExpiry | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  // Parameter names compared without case: CDNs and their docs disagree on it.
  const params: Array<[string, string]> = [];
  u.searchParams.forEach((v, k) => params.push([k, v]));
  const get = (name: string) => params.find(([k]) => k.toLowerCase() === name)?.[1] ?? null;

  for (const name of ['hdnts', '__token__', 'hdnea']) {
    const v = get(name);
    const at = v ? akamaiExp(v) : null;
    if (at) return { at, source: 'Akamai' };
  }
  const pathToken = u.pathname.split('/').find((part) => part.includes('exp=') && part.includes('hmac='));
  if (pathToken) {
    const at = akamaiExp(safeDecode(pathToken));
    if (at) return { at, source: 'Akamai' };
  }

  const amzDate = compactDate(get('x-amz-date'));
  const amzExpires = Number(get('x-amz-expires'));
  if (amzDate !== null && Number.isFinite(amzExpires) && amzExpires > 0) return { at: amzDate + amzExpires * 1000, source: 'AWS' };
  const googDate = compactDate(get('x-goog-date'));
  const googExpires = Number(get('x-goog-expires'));
  if (googDate !== null && Number.isFinite(googExpires) && googExpires > 0) return { at: googDate + googExpires * 1000, source: 'Google Cloud' };

  if (get('key-pair-id')) {
    const at = epoch(get('expires')) ?? (get('policy') ? cloudFrontPolicy(get('policy') as string) : null);
    if (at) return { at, source: 'CloudFront' };
  }
  if (get('keyname') && get('signature')) {
    const at = epoch(get('expires'));
    if (at) return { at, source: 'Google Cloud CDN' };
  }
  const se = get('se');
  if (se && get('sig')) {
    const at = Date.parse(se);
    if (Number.isFinite(at)) return { at, source: 'Azure SAS' };
  }
  const wowza = params.find(([k]) => /tokenendtime$/i.test(k));
  if (wowza) {
    const at = epoch(wowza[1]);
    if (at) return { at, source: 'Wowza' };
  }

  // Fastly, Cloudflare, Bunny and many in-house schemes: a plain expiry next to a signature.
  for (const name of ['exp', 'expires', 'expiry', 'expire', 'e']) {
    const at = epoch(get(name));
    if (at && at > Date.UTC(2000, 0, 1)) return { at, source: 'URL' };
  }
  return null;
}

/**
 * Adds the query parameters of `from` that `url` lacks, for CDNs that sign
 * the master playlist's address and expect the same token on every request.
 * Only to the same origin (scheme, host and port), so a token never goes to
 * a third party or over plain HTTP when it came over HTTPS.
 */
export function carryQuery(url: string, from: string): string {
  let target: URL;
  let source: URL;
  try {
    target = new URL(url);
    source = new URL(from);
  } catch {
    return url;
  }
  if (!/^https?:$/.test(target.protocol) || target.origin !== source.origin || !source.search) return url;
  let changed = false;
  source.searchParams.forEach((v, k) => {
    if (!target.searchParams.has(k)) {
      target.searchParams.append(k, v);
      changed = true;
    }
  });
  return changed ? target.toString() : url;
}

/**
 * Query parameters that change from request to request without naming
 * another playlist: signatures, expiries, cache busters, CMCD and LL-HLS
 * delivery directives. Compared without case.
 */
const VOLATILE = /^(token|tok|auth|sig|signature|hmac|hash|exp|expires|expiry|expire|e|st|hdnts|hdnea|__token__|policy|key-pair-id|keyname|se|sp|sv|sr|spr|sig|skoid|sktid|skt|ske|sks|skv|x-amz-.*|x-goog-.*|_hls_msn|_hls_part|_hls_skip|cmcd|.*tokenendtime|.*tokenstarttime|.*tokenhash|t|ts|timestamp|nonce|rand|cb|_)$/i;

/**
 * Names a playlist across reloads: its path plus the query parameters that
 * pick it (a track or a bitrate), without tokens and other values that
 * change on every request.
 */
export function playlistKey(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url.split(/[?#]/)[0] ?? url;
  }
  const kept: string[] = [];
  u.searchParams.forEach((v, k) => {
    if (!VOLATILE.test(k)) kept.push(`${k}=${v}`);
  });
  kept.sort();
  return `${u.origin}${u.pathname}${kept.length ? `?${kept.join('&')}` : ''}`;
}
