import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Aggregator } from '../src/aggregator';
import { parseMpd } from '../src/dash-mpd';
import { assessPlayback } from '../src/diagnosis';
import { checkDrmSummary, dashDrm, hlsDrm, systemOfKeyFormat } from '../src/drm';
import { parseHlsPlaylist } from '../src/hls-playlist';
import { inspectDash, type Fetcher } from '../src/inspect';
import { probeSegment } from '../src/media-probe';
import type { ByteFetcher } from '../src/segment-check';

const dir = fileURLToPath(new URL('./fixtures/dash/', import.meta.url));
const file = (name: string) => new Uint8Array(readFileSync(dir + name));
const KID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const WIDEVINE = 'urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed';
const CLEARKEY = 'urn:uuid:e2719d58-a985-b3c9-781a-b030af78d30e';

const codes = (findings: { code: string }[]) => findings.filter((f) => f.code.startsWith('drm')).map((f) => f.code);

/** A one-representation MPD over the CENC fixture, with the given ContentProtection elements. */
const mpd = (protection: string) => `<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" xmlns:cenc="urn:mpeg:cenc:2013" type="static" mediaPresentationDuration="PT6S">
  <Period><AdaptationSet contentType="video" mimeType="video/mp4">
    ${protection}
    <Representation id="v" codecs="avc1.42c00b" bandwidth="60000" width="160" height="90">
      <SegmentTemplate timescale="12800" initialization="cenc-init.m4s" media="cenc-seg-$Number$.m4s" startNumber="1">
        <SegmentTimeline><S t="0" d="25600" r="1"/></SegmentTimeline>
      </SegmentTemplate>
    </Representation>
  </AdaptationSet></Period>
</MPD>`;

async function inspect(text: string) {
  const fetcher: Fetcher = async () => ({ ok: true, status: 200, text });
  const fetchBytes: ByteFetcher = async (url) => ({ ok: true, status: 200, bytes: file(url.slice(url.lastIndexOf('/') + 1)) });
  return inspectDash('https://cdn.example/d/x.mpd', fetcher, () => 0, fetchBytes);
}

describe('DRM signalling', () => {
  it('reads HLS keys and session keys', () => {
    const master = parseHlsPlaylist(
      [
        '#EXTM3U',
        '#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES,URI="skd://k",KEYFORMAT="com.apple.streamingkeydelivery"',
        '#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES,URI="data:text/plain;base64,AA==",KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"',
        '#EXT-X-STREAM-INF:BANDWIDTH=1',
        'v.m3u8',
      ].join('\n'),
    );
    if (master.type !== 'master') throw new Error('not master');
    expect(hlsDrm(master.sessionKeys)).toMatchObject({ systems: ['fairplay', 'widevine'], schemes: ['cbcs'] });
    const media = parseHlsPlaylist(['#EXTM3U', '#EXT-X-TARGETDURATION:2', '#EXT-X-KEY:METHOD=AES-128,URI="k.bin"', '#EXTINF:2,', 's.ts'].join('\n'));
    if (media.type !== 'media') throw new Error('not media');
    // Whole-segment AES-128 can't be read; sample encryption can.
    expect(media.encrypted).toBe(true);
    expect(hlsDrm(media.keys)).toMatchObject({ systems: ['aes128'], schemes: ['aes-128'] });
    expect(systemOfKeyFormat('com.microsoft.playready')).toBe('playready');
  });

  it('reads ContentProtection with its KID, pssh and license server', () => {
    const m = parseMpd(
      mpd(`<ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cbcs" cenc:default_KID="A1B2C3D4-E5F6-0718-293A-4B5C6D7E8F90"/>
        <ContentProtection schemeIdUri="${WIDEVINE}"><cenc:pssh>AAAA</cenc:pssh></ContentProtection>
        <ContentProtection schemeIdUri="urn:uuid:9a04f079-9840-4286-ab92-e65be0885f95"><dashif:laurl xmlns:dashif="https://dashif.org/">https://pr.example/license</dashif:laurl></ContentProtection>`),
      'https://cdn.example/d/x.mpd',
    )!;
    expect(dashDrm(m.representations)).toEqual({
      systems: ['widevine', 'playready'],
      schemes: ['cbcs'],
      kids: [KID],
      licenseUrls: { playready: 'https://pr.example/license' },
    });
    expect(m.representations[0]!.protection[1]!.pssh).toBe(true);
  });

  it('warns when Chrome has no system it can use', () => {
    expect(checkDrmSummary({ systems: ['fairplay', 'playready'], schemes: ['cbcs'], kids: [], licenseUrls: {} }).map((f) => f.code)).toEqual(['drmFound', 'drmNoChromeSystem']);
    expect(checkDrmSummary({ systems: ['widevine'], schemes: [], kids: [], licenseUrls: {} }).map((f) => f.code)).toEqual(['drmFound']);
  });
});

describe('DRM in segments', () => {
  it('reads the scheme and key ID of a protected init segment', () => {
    const probe = probeSegment(file('cenc-seg-1.m4s'), file('cenc-init.m4s'));
    expect(probe.codecs).toEqual(['avc']);
    expect(probe.keyframeStart).toBe(true);
    expect(probe.protection).toEqual({ scheme: 'cenc', kid: KID, pssh: [] });
  });

  it('finds the init segment agreeing with the MPD', async () => {
    const result = await inspect(
      mpd(`<ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc" cenc:default_KID="a1b2c3d4-e5f6-0718-293a-4b5c6d7e8f90"/>
        <ContentProtection schemeIdUri="${CLEARKEY}"/>`),
    );
    expect(codes(result.findings)).toEqual(['drmFound']);
    expect(result.drm?.systems).toEqual(['clearkey']);
  });

  it('flags a different KID and scheme, and Widevine without a pssh', async () => {
    const result = await inspect(
      mpd(`<ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cbcs" cenc:default_KID="00000000-0000-0000-0000-000000000001"/>
        <ContentProtection schemeIdUri="${WIDEVINE}"/>`),
    );
    expect(codes(result.findings)).toEqual(['drmFound', 'drmKidMismatch', 'drmSchemeMismatch', 'drmNoPssh']);
  });

  it('flags encrypted segments the MPD says nothing about', async () => {
    const result = await inspect(mpd(''));
    expect(codes(result.findings)).toEqual(['drmUnsignalled']);
  });
});

describe('DRM figures', () => {
  it('times license requests and notes a slow one', () => {
    const agg = new Aggregator();
    agg.push([
      { type: 'session', t: 0, url: 'x', protocol: 'dash', engine: '' },
      { type: 'drm', t: 10, phase: 'keySystem', system: 'com.widevine.alpha' },
      { type: 'drm', t: 2600, phase: 'license', durationMs: 2500 },
      { type: 'drm', t: 9000, phase: 'license', durationMs: 300 },
    ]);
    const s = agg.summary();
    expect([s.keySystem, s.licenseCount, s.licenseMs, s.maxLicenseMs]).toEqual(['com.widevine.alpha', 2, 2500, 2500]);
    expect(agg.snapshot().log.map((e) => e.kind)).toEqual(['license', 'license']);
    expect(assessPlayback(s, 'vod').notes.find((n) => n.key === 'license')).toMatchObject({ level: 'warn', message: 'noteLicenseSlow' });
  });

  it('turns failed licenses and blocking key statuses into problems', () => {
    const agg = new Aggregator();
    agg.push([
      { type: 'session', t: 0, url: 'x', protocol: 'dash', engine: '' },
      { type: 'drm', t: 10, phase: 'keySystem', system: 'com.widevine.alpha' },
      { type: 'drm', t: 500, phase: 'licenseFailed', status: 403 },
      { type: 'drm', t: 600, phase: 'keyStatus', status: 'usable' },
      { type: 'drm', t: 700, phase: 'keyStatus', status: 'output-restricted' },
    ]);
    const s = agg.summary();
    expect([s.licenseFailCount, s.keyIssue]).toEqual([1, 'output-restricted']);
    const notes = assessPlayback(s, 'general').notes.filter((n) => n.key === 'license').map((n) => n.message);
    expect(notes).toEqual(['noteLicenseFailed', 'noteKeyOutputRestricted']);
  });
});
