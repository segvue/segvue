import { finding, type Finding } from './checks';
import type { HlsMediaPlaylist, HlsSegmentKey } from './hls-playlist';
import type { ByteFetcher } from './segment-check';

/**
 * Plain HLS encryption without DRM: METHOD=AES-128 with a key file, checked
 * the way a player meets it. The key must download, be 16 bytes, come over
 * https when the playlist does, and every IV must be 128 bits in hex.
 */

/** A playlist to check, with the index of its variant in the inspection. */
export interface KeySource {
  variant: number;
  url: string;
  playlist: HlsMediaPlaylist;
}

/** Keys that downloaded and are usable, by their resolved URL. */
export type KeyStore = Map<string, Uint8Array>;

/** Enough distinct keys to see rotation and a broken key server, few enough to stay quick. */
export const MAX_KEY_FETCHES = 4;
const AES_KEY_BYTES = 16;

/** A whole-segment AES-128 key held in a key file (KEYFORMAT identity), the kind a page player fetches itself. */
export function isAes128(key: HlsSegmentKey | null): key is HlsSegmentKey {
  return !!key && key.method === 'AES-128' && key.keyFormat.toLowerCase() === 'identity';
}

/** An IV attribute is 0x followed by 32 hex digits (128 bits). */
export function validIv(iv: string): boolean {
  return /^0x[0-9a-f]{32}$/i.test(iv);
}

/** The IV of a segment: the IV attribute, or else its media sequence number as a 128-bit big-endian integer. */
export function ivFor(key: HlsSegmentKey, sequence: number): Uint8Array {
  const iv = new Uint8Array(16);
  if (key.iv && validIv(key.iv)) {
    const hex = key.iv.slice(2);
    for (let i = 0; i < 16; i++) iv[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return iv;
  }
  let n = Math.max(0, Math.floor(sequence));
  for (let i = 15; i >= 0 && n > 0; i--) {
    iv[i] = n % 256;
    n = Math.floor(n / 256);
  }
  return iv;
}

/** Resolves a key URI against its playlist; null when it can't be resolved. */
export function keyUrl(key: HlsSegmentKey, playlistUrl: string): string | null {
  if (!key.uri) return null;
  try {
    return new URL(key.uri, playlistUrl).toString();
  } catch {
    return null;
  }
}

/**
 * Checks the AES-128 keys of each playlist and downloads up to
 * MAX_KEY_FETCHES distinct key files. The keys that work come back so the
 * segment check can decrypt the segments it reads.
 */
export async function checkKeys(
  sources: KeySource[],
  fetchBytes: ByteFetcher | undefined,
  /** Media sequences the segment check will read, per source: their keys are fetched first. */
  sampled: number[][] = [],
): Promise<{ keys: KeyStore; findings: Finding[] }> {
  const findings: Finding[] = [];
  const keys: KeyStore = new Map();
  const toFetch = new Map<string, number>();
  // Keys of the segments that will be sampled come first, so the cap never leaves a sample without its key.
  sources.forEach((src, i) => {
    for (const seq of sampled[i] ?? []) {
      const seg = src.playlist.segments[seq - src.playlist.mediaSequence];
      const u = seg && isAes128(seg.key) ? keyUrl(seg.key, src.url) : null;
      if (u && !toFetch.has(u)) toFetch.set(u, src.variant);
    }
  });
  let sawAes = false;

  for (const src of sources) {
    const where = { variant: src.variant };
    const segKeys = src.playlist.segments.map((s) => s.key).filter(isAes128);
    if (!segKeys.length) continue;
    sawAes = true;
    if (segKeys.some((k) => !k.uri)) findings.push(finding('keyNoUri', where));
    const badIv = segKeys.find((k) => k.iv !== null && !validIv(k.iv));
    if (badIv) findings.push(finding('keyBadIv', { ...where, values: { iv: badIv.iv as string } }));
    const urls = [...new Set(segKeys.map((k) => keyUrl(k, src.url)).filter((u): u is string => u !== null))];
    if (urls.length > 1) findings.push(finding('keyRotation', { ...where, values: { count: urls.length } }));
    // A browser refuses an http key for an https page (mixed content), so a page player can't decrypt.
    if (src.url.startsWith('https:') && urls.some((u) => u.startsWith('http:'))) findings.push(finding('keyInsecure', where));
    for (const u of urls) if (!toFetch.has(u)) toFetch.set(u, src.variant);
  }
  if (!sawAes || !fetchBytes) return { keys, findings };

  const wanted = [...toFetch].slice(0, MAX_KEY_FETCHES);
  const results = await Promise.all(
    wanted.map(async ([url, variant]) => {
      try {
        return { url, variant, res: await fetchBytes(url, null) };
      } catch {
        return { url, variant, res: null };
      }
    }),
  );
  let ok = 0;
  for (const { url, variant, res } of results) {
    const where = { variant };
    if (!res?.ok) {
      findings.push(finding('keyFetchFailed', { ...where, values: { status: res?.status ?? 0 } }));
      continue;
    }
    if (res.bytes.length !== AES_KEY_BYTES) {
      findings.push(finding('keyWrongSize', { ...where, values: { bytes: res.bytes.length } }));
      continue;
    }
    keys.set(url, res.bytes);
    ok += 1;
  }
  if (ok > 0) findings.push(finding('keyOk', { values: { count: ok } }));
  return { keys, findings };
}

/** Decrypts one AES-128 (CBC, PKCS#7) segment; null when the key or the padding is wrong. */
export async function decryptAes128(bytes: Uint8Array, key: Uint8Array, iv: Uint8Array): Promise<Uint8Array | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || bytes.length === 0 || bytes.length % 16 !== 0) return null;
  try {
    const k = await subtle.importKey('raw', key as BufferSource, { name: 'AES-CBC' }, false, ['decrypt']);
    const out = await subtle.decrypt({ name: 'AES-CBC', iv: iv as BufferSource }, k, bytes as BufferSource);
    return new Uint8Array(out);
  } catch {
    return null;
  }
}
