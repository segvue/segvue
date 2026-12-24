import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkKeys, decryptAes128, ivFor, validIv } from '../src/aes-key';
import { Aggregator } from '../src/aggregator';
import { assessNetwork, assessPlayback } from '../src/diagnosis';
import { parseHlsPlaylist, type HlsMediaPlaylist } from '../src/hls-playlist';
import { inspectHls, type Fetcher } from '../src/inspect';
import { NetworkModel, classifyRequest, type NetRequest } from '../src/network';
import { checkSegments, type ByteFetcher } from '../src/segment-check';
import { carryQuery, tokenExpiry } from '../src/token';

const dir = fileURLToPath(new URL('./fixtures/segments/', import.meta.url));
const KEY = Uint8Array.from({ length: 16 }, (_, i) => i + 1);

function media(lines: string[]): HlsMediaPlaylist {
  const p = parseHlsPlaylist(['#EXTM3U', '#EXT-X-TARGETDURATION:4', ...lines, '#EXT-X-ENDLIST'].join('\n'));
  if (p.type !== 'media') throw new Error('not media');
  return p;
}

async function encrypt(bytes: Uint8Array, key: Uint8Array, iv: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', key as BufferSource, { name: 'AES-CBC' }, false, ['encrypt']);
  return new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: iv as BufferSource }, k, bytes as BufferSource));
}

describe('HLS AES-128 keys', () => {
  it('reads the key in effect for each segment, IV included, and METHOD=NONE clears it', () => {
    const p = media([
      '#EXT-X-KEY:METHOD=AES-128,URI="k1.key",IV=0x000102030405060708090a0b0c0d0e0f',
      '#EXTINF:2,',
      'a.ts',
      '#EXT-X-KEY:METHOD=NONE',
      '#EXTINF:2,',
      'b.ts',
    ]);
    expect(p.segments[0]!.key).toEqual({ method: 'AES-128', keyFormat: 'identity', uri: 'k1.key', iv: '0x000102030405060708090a0b0c0d0e0f' });
    expect(p.segments[1]!.key).toBeNull();
  });

  it('uses the media sequence number as the IV when none is given', () => {
    const key = { method: 'AES-128', keyFormat: 'identity', uri: 'k', iv: null };
    expect([...ivFor(key, 258)]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2]);
    expect(validIv('0x000102030405060708090a0b0c0d0e0f')).toBe(true);
    expect(validIv('0x0102')).toBe(false);
  });

  it('checks key files: size, download, mixed content, IV, rotation', async () => {
    const fetchBytes: ByteFetcher = async (url) => {
      if (url.endsWith('good.key')) return { ok: true, status: 200, bytes: KEY };
      if (url.endsWith('rot.key')) return { ok: true, status: 200, bytes: KEY };
      if (url.endsWith('page.key')) return { ok: true, status: 200, bytes: new Uint8Array(300) };
      return { ok: false, status: 403, bytes: new Uint8Array() };
    };
    const p = media([
      '#EXT-X-KEY:METHOD=AES-128,URI="good.key"',
      '#EXTINF:2,',
      'a.ts',
      '#EXT-X-KEY:METHOD=AES-128,URI="rot.key",IV=0x12',
      '#EXTINF:2,',
      'b.ts',
      '#EXT-X-KEY:METHOD=AES-128,URI="http://keys.example/page.key"',
      '#EXTINF:2,',
      'c.ts',
      '#EXT-X-KEY:METHOD=AES-128,URI="denied.key"',
      '#EXTINF:2,',
      'd.ts',
    ]);
    const { keys, findings } = await checkKeys([{ variant: 0, url: 'https://cdn.example/v/0.m3u8', playlist: p }], fetchBytes);
    const codes = findings.map((f) => f.code);
    expect(codes).toEqual(expect.arrayContaining(['keyBadIv', 'keyRotation', 'keyInsecure', 'keyWrongSize', 'keyFetchFailed', 'keyOk']));
    expect(findings.find((f) => f.code === 'keyRotation')?.values).toEqual({ count: 4 });
    expect(findings.find((f) => f.code === 'keyFetchFailed')?.values).toEqual({ status: 403 });
    expect([...keys.keys()]).toEqual(['https://cdn.example/v/good.key', 'https://cdn.example/v/rot.key']);
  });

  it('decrypts AES-128 segments with their key and reads them like clear ones', async () => {
    const plain = new Uint8Array(readFileSync(dir + 'seg_1.m2t'));
    const cipher = await encrypt(plain, KEY, ivFor({ method: 'AES-128', keyFormat: 'identity', uri: 'k.key', iv: null }, 0));
    expect(await decryptAes128(cipher, KEY, ivFor({ method: 'AES-128', keyFormat: 'identity', uri: 'k.key', iv: null }, 0))).toEqual(plain);
    const fetchBytes: ByteFetcher = async (url) => (url.endsWith('.key') ? { ok: true, status: 200, bytes: KEY } : { ok: true, status: 200, bytes: cipher });
    const p = media(['#EXT-X-KEY:METHOD=AES-128,URI="k.key"', '#EXTINF:2,', 'enc0.ts']);
    const src = { variant: 0, url: 'https://cdn.example/v/0.m3u8', codecs: null, playlist: p };
    const { keys } = await checkKeys([src], fetchBytes);
    const { reports, findings } = await checkSegments([src], fetchBytes, keys);
    expect(findings.map((f) => f.code)).not.toContain('segEncrypted');
    expect(reports[0]).toMatchObject({ status: 'ok', container: 'ts', decrypted: true });

    // A wrong key fails the padding check and says so.
    const wrong = new Map([['https://cdn.example/v/k.key', new Uint8Array(16)]]);
    const bad = await checkSegments([src], fetchBytes, wrong);
    expect(bad.findings.map((f) => f.code)).toContain('segDecryptFailed');
  });

  it('still skips encrypted segments when the key could not be fetched', async () => {
    const p = media(['#EXT-X-KEY:METHOD=AES-128,URI="k.key"', '#EXTINF:2,', 'enc0.ts']);
    const { findings, reports } = await checkSegments([{ variant: 0, url: 'https://cdn.example/v/0.m3u8', codecs: null, playlist: p }], async () => ({ ok: false, status: 403, bytes: new Uint8Array() }));
    expect(findings.map((f) => f.code)).toEqual(['segEncrypted']);
    expect(reports).toEqual([]);
  });

  it('counts each key once in the player summary and flags failures', () => {
    const agg = new Aggregator();
    agg.push([
      { type: 'session', t: 0, url: 'https://cdn.example/a.m3u8', protocol: 'hls', engine: 'hls.js' },
      { type: 'drm', t: 10, phase: 'keyFile', durationMs: 40, url: 'https://cdn.example/k1.key' },
      { type: 'drm', t: 20, phase: 'keyFile', durationMs: 5, url: 'https://cdn.example/k1.key' },
      { type: 'drm', t: 30, phase: 'keyFile', durationMs: 90, url: 'https://cdn.example/k2.key' },
      { type: 'drm', t: 40, phase: 'keyFileFailed', status: 403, url: 'https://cdn.example/k3.key' },
    ]);
    const s = agg.summary();
    expect([s.keyFileCount, s.keyFileMs, s.maxKeyFileMs, s.keyFileFailCount]).toEqual([2, 40, 90, 1]);
    expect(assessPlayback(s, 'vod').notes.map((n) => n.message)).toContain('noteKeyFileFailed');
  });
});

describe('signed addresses', () => {
  const at = Date.UTC(2030, 0, 1) / 1000;

  it('reads the expiry the common CDNs write into the URL', () => {
    expect(tokenExpiry(`https://a.example/x.m3u8?hdnts=st=1~exp=${at}~acl=/*~hmac=ab`)).toEqual({ at: at * 1000, source: 'Akamai' });
    expect(tokenExpiry(`https://a.example/x.m3u8?Expires=${at}&Signature=s&Key-Pair-Id=K`)).toEqual({ at: at * 1000, source: 'CloudFront' });
    expect(tokenExpiry('https://b.s3.amazonaws.com/x.m3u8?X-Amz-Date=20300101T000000Z&X-Amz-Expires=600&X-Amz-Signature=s')).toEqual({
      at: Date.UTC(2030, 0, 1) + 600_000,
      source: 'AWS',
    });
    expect(tokenExpiry('https://x.blob.core.windows.net/a.m3u8?se=2030-01-01T00:00:00Z&sig=s')).toEqual({ at: Date.UTC(2030, 0, 1), source: 'Azure SAS' });
    expect(tokenExpiry(`https://c.example/x.m3u8?token=abc&exp=${at}`)).toEqual({ at: at * 1000, source: 'URL' });
    expect(tokenExpiry('https://c.example/x.m3u8?v=2')).toBeNull();
  });

  it('carries the query only to the same host, without overwriting', () => {
    const from = 'https://cdn.example/master.m3u8?token=abc&exp=1';
    expect(carryQuery('https://cdn.example/v1/seg.ts', from)).toBe('https://cdn.example/v1/seg.ts?token=abc&exp=1');
    expect(carryQuery('https://cdn.example/v1/seg.ts?token=own', from)).toBe('https://cdn.example/v1/seg.ts?token=own&exp=1');
    expect(carryQuery('https://other.example/seg.ts', from)).toBe('https://other.example/seg.ts');
  });

  it('explains an expired token in the manifest check, even when the fetch is refused', async () => {
    const url = 'https://cdn.example/master.m3u8?exp=1700000000&sig=s';
    const fetcher: Fetcher = async () => ({ ok: false, status: 403, text: '' });
    const result = await inspectHls(url, fetcher, () => Date.UTC(2026, 0, 1));
    expect(result.findings.map((f) => f.code)).toEqual(['tokenExpired', 'fetchFailed']);
  });

  it('tells an expired token from another refusal in playback', () => {
    const agg = new Aggregator();
    agg.push([
      { type: 'session', t: 0, url: 'https://cdn.example/a.m3u8?exp=1700000000&sig=s', protocol: 'hls', engine: 'hls.js' },
      { type: 'error', t: 10, fatal: false, category: 'networkError', code: 'fragLoadError', url: 'https://cdn.example/s1.ts', status: 403 },
    ]);
    const s = agg.summary();
    expect([s.authFailCount, s.authFailStatus, s.tokenExpired, s.tokenSource]).toEqual([1, 403, true, 'URL']);
    expect(assessPlayback(s, 'vod').notes.map((n) => n.message)).toContain('noteTokenExpired');
  });
});

describe('DevTools key requests', () => {
  const req = (url: string, over: Partial<NetRequest> = {}): NetRequest => ({ url, status: 200, mimeType: 'application/octet-stream', startedAt: 1000, time: 20, timings: {}, bytes: 16, ...over });

  it('knows a key by its extension, its 16 bytes, or the playlist that names it', () => {
    expect(classifyRequest('https://a.example/k.key', '')).toBe('key');
    expect(classifyRequest('https://a.example/getkey?id=1', 'application/octet-stream', 16)).toBe('key');
    expect(classifyRequest('https://a.example/api', 'application/json', 16)).toBeNull();

    const model = new NetworkModel();
    model.push([
      req('https://cdn.example/v/0.m3u8', {
        mimeType: 'application/vnd.apple.mpegurl',
        bytes: 200,
        content: '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-KEY:METHOD=AES-128,URI="/license/abc"\n#EXTINF:4,\ns0.ts\n#EXT-X-ENDLIST\n',
      }),
      req('https://cdn.example/license/abc?t=1', { status: 403, mimeType: 'text/html', bytes: 900 }),
      req('https://cdn.example/v/k2.key'),
      req('https://cdn.example/v/s0.ts', { status: 403, mimeType: 'video/mp2t', bytes: 0 }),
    ]);
    const s = model.summary();
    expect([s.keyCount, s.keyFailCount, s.authFailCount]).toEqual([2, 1, 2]);
    expect(assessNetwork(s, 'vod').notes.map((n) => n.message)).toEqual(expect.arrayContaining(['noteKeyFileFailed', 'noteAuthRefused']));
  });
});
