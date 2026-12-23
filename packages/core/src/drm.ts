/**
 * What a stream says about its encryption: which DRM systems it signals, the
 * protection scheme and the key IDs, from HLS keys, DASH ContentProtection and
 * the boxes of an init segment. Pure, so it runs in the worker.
 */
import { finding, type Finding } from './checks';
import type { DashProtection, DashRepresentation } from './dash-mpd';
import type { HlsKey } from './hls-playlist';

/** A DRM system, or 'aes128' for plain HLS AES-128 with a key file. */
export type KeySystem = 'widevine' | 'playready' | 'fairplay' | 'clearkey' | 'aes128';

/** The EME key system string a browser and players use for each system. */
export const EME_KEY_SYSTEM: Record<Exclude<KeySystem, 'aes128'>, string> = {
  widevine: 'com.widevine.alpha',
  playready: 'com.microsoft.playready',
  fairplay: 'com.apple.fps',
  clearkey: 'org.w3.clearkey',
};

/** The name of an EME key system string (com.widevine.alpha → Widevine); the string itself when unknown. */
export function emeSystemName(eme: string): string {
  const found = (Object.keys(EME_KEY_SYSTEM) as Array<keyof typeof EME_KEY_SYSTEM>).find((k) => eme.startsWith(EME_KEY_SYSTEM[k]));
  return found ? KEY_SYSTEM_NAME[found] : eme;
}

/** Names as shown to people. */
export const KEY_SYSTEM_NAME: Record<KeySystem, string> = {
  widevine: 'Widevine',
  playready: 'PlayReady',
  fairplay: 'FairPlay',
  clearkey: 'ClearKey',
  aes128: 'AES-128',
};

/** Systems Chrome can use on its own; PlayReady needs Edge on Windows, FairPlay Safari. */
const CHROME_SYSTEMS: ReadonlySet<KeySystem> = new Set(['widevine', 'clearkey', 'aes128']);

const SYSTEM_IDS: Record<string, KeySystem> = {
  edef8ba979d64acea3c827dcd51d21ed: 'widevine',
  '9a04f07998404286ab92e65be0885f95': 'playready',
  '94ce86fb07ff4f43adb893d2fa968ca2': 'fairplay',
  e2719d58a985b3c9781ab030af78d30e: 'clearkey',
  // W3C common PSSH, used for ClearKey.
  '1077efecc0b24d02ace33c1e52e2fb4b': 'clearkey',
};

/** The system behind a 16-byte system ID, written with or without dashes, or null when unknown. */
export function systemOfId(id: string): KeySystem | null {
  return SYSTEM_IDS[id.replace(/^urn:uuid:/i, '').replace(/-/g, '').toLowerCase()] ?? null;
}

/** The system behind an HLS KEYFORMAT. */
export function systemOfKeyFormat(keyFormat: string): KeySystem | null {
  const f = keyFormat.trim().toLowerCase();
  if (f === 'identity') return 'aes128';
  if (f === 'com.apple.streamingkeydelivery') return 'fairplay';
  if (f === 'com.microsoft.playready') return 'playready';
  if (f === 'org.w3.clearkey') return 'clearkey';
  if (f === 'com.widevine') return 'widevine';
  return systemOfId(f);
}

/** The scheme behind an HLS METHOD: whole segments (aes-128), CBCS (SAMPLE-AES) or CENC (SAMPLE-AES-CTR). */
function schemeOfMethod(method: string): string | null {
  if (method === 'AES-128') return 'aes-128';
  if (method === 'SAMPLE-AES') return 'cbcs';
  if (method === 'SAMPLE-AES-CTR') return 'cenc';
  return null;
}

export interface DrmSummary {
  systems: KeySystem[];
  schemes: string[];
  /** Default key IDs, lower-case hex. */
  kids: string[];
  /** License servers the manifest names, per system. */
  licenseUrls: Partial<Record<KeySystem, string>>;
}

const uniq = <T>(xs: T[]) => [...new Set(xs)];

export function hlsDrm(keys: readonly HlsKey[]): DrmSummary {
  return {
    systems: uniq(keys.map((k) => systemOfKeyFormat(k.keyFormat)).filter((s): s is KeySystem => s !== null)),
    schemes: uniq(keys.map((k) => schemeOfMethod(k.method)).filter((s): s is string => s !== null)),
    kids: [],
    licenseUrls: {},
  };
}

const MP4_PROTECTION = 'urn:mpeg:dash:mp4protection:2011';

export function dashDrm(reps: readonly DashRepresentation[]): DrmSummary {
  const all: DashProtection[] = reps.flatMap((r) => r.protection);
  const licenseUrls: Partial<Record<KeySystem, string>> = {};
  for (const p of all) {
    const system = systemOfId(p.schemeIdUri);
    if (system && p.licenseUrl && !licenseUrls[system]) licenseUrls[system] = p.licenseUrl;
  }
  return {
    systems: uniq(all.map((p) => systemOfId(p.schemeIdUri)).filter((s): s is KeySystem => s !== null)),
    schemes: uniq(all.filter((p) => p.schemeIdUri === MP4_PROTECTION && p.value).map((p) => (p.value as string).toLowerCase())),
    kids: uniq(all.map((p) => p.defaultKid).filter((k): k is string => !!k)),
    licenseUrls,
  };
}

/** The scheme an MPD gives a representation (mp4protection @value), if any. */
export function mpdScheme(rep: DashRepresentation): string | null {
  return rep.protection.find((p) => p.schemeIdUri === MP4_PROTECTION && p.value)?.value?.toLowerCase() ?? null;
}

/** The default KID an MPD gives a representation, if any. */
export function mpdKid(rep: DashRepresentation): string | null {
  return rep.protection.find((p) => p.defaultKid)?.defaultKid ?? null;
}

/** Findings about the DRM signalling as a whole: what it uses and whether Chrome can play it. */
export function checkDrmSummary(drm: DrmSummary): Finding[] {
  if (!drm.systems.length && !drm.schemes.length) return [];
  const out: Finding[] = [];
  const systems = drm.systems.map((s) => KEY_SYSTEM_NAME[s]).join(', ') || '–';
  out.push(finding('drmFound', { values: { systems, scheme: drm.schemes.join(', ') || '–' } }));
  if (drm.systems.length && !drm.systems.some((s) => CHROME_SYSTEMS.has(s))) out.push(finding('drmNoChromeSystem', { values: { systems } }));
  return out;
}

/** What an init segment says about its protection. */
export interface InitProtection {
  /** schm scheme type: cenc, cbcs, cens, cbc1. */
  scheme: string | null;
  /** tenc default KID, lower-case hex. */
  kid: string | null;
  /** Systems of the pssh boxes in the segment. */
  pssh: KeySystem[];
}
