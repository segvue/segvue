import { createServer, type IncomingMessage, type Server } from 'node:http';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, chromium, type BrowserContext, type Page } from '@playwright/test';

const here = fileURLToPath(new URL('.', import.meta.url));
const EXTENSION = join(here, '..', '.output', 'chrome-mv3');
const FIXTURES = join(here, 'fixtures');

/** The drm/ stream's one key, base64url as ClearKey wants it. */
const CLEARKEY = { kid: Buffer.from('a1b2c3d4e5f60718293a4b5c6d7e8f90', 'hex').toString('base64url'), k: Buffer.from('0123456789abcdef0123456789abcdef', 'hex').toString('base64url') };

/** Answers a ClearKey license request ({ kids, type }) with the keys it asks for that this server has. */
async function clearKeyLicense(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const ask = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { kids?: string[]; type?: string };
  const keys = (ask.kids ?? []).filter((kid) => kid === CLEARKEY.kid).map((kid) => ({ kty: 'oct', kid, k: CLEARKEY.k }));
  return JSON.stringify({ keys, type: ask.type ?? 'temporary' });
}
const TYPES: Record<string, string> = {
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.ts': 'video/mp2t',
  '.mpd': 'application/dash+xml',
  '.m4s': 'video/iso.segment',
  '.vtt': 'text/vtt; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
};

/**
 * Serves e2e/fixtures with CORS, like a CDN would. Under /nocors/ the same files
 * come without it; under /nocmcd/ with it, but without CMCD headers allowed;
 * under /auth/ they need the header X-SegVue-Key: test; under /token/ every
 * request needs the query token=ok, as a signed CDN address would.
 * POST /license is a ClearKey license server for the drm/ stream.
 * /stalled.m3u8 is a live playlist that keeps answering with the same segments, as when an encoder stops;
 * /stalled.mpd is the same for a live DASH MPD.
 * /endless.m3u8 is a live playlist that never ends: the four test segments over and over, a new one every
 * 2 s, with a discontinuity each time they start again.
 */
async function serveFixtures(): Promise<{ server: Server; origin: string }> {
  let stalledStart: string | undefined;
  const started = Date.now();
  const server = createServer(async (req, res) => {
    // An address path uses /, on every system: a Windows normalize would turn it into \ and break the prefixes below.
    let path = posix.normalize(decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)).replace(/^\/+/, '');
    if (path.includes('\\') || path === '..' || path.startsWith('../')) {
      res.writeHead(404).end();
      return;
    }
    const cors = !path.startsWith('nocors/');
    if (!cors) path = path.slice('nocors/'.length);
    const noCmcd = path.startsWith('nocmcd/');
    if (noCmcd) path = path.slice('nocmcd/'.length);
    const auth = path.startsWith('auth/');
    if (auth) path = path.slice('auth/'.length);
    const token = path.startsWith('token/');
    if (token) path = path.slice('token/'.length);
    const allow: Record<string, string> = cors ? { 'access-control-allow-origin': '*' } : {};
    // A custom header makes the browser ask first (CORS preflight).
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { ...allow, 'access-control-allow-headers': noCmcd ? 'x-segvue-key' : '*', 'access-control-allow-methods': 'GET' }).end();
      return;
    }
    if (path === 'license' && req.method === 'POST') {
      if (req.headers['x-license-token'] !== 'test') {
        res.writeHead(403, allow).end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json', ...allow }).end(await clearKeyLicense(req));
      return;
    }
    if (token && new URL(req.url ?? '/', 'http://x').searchParams.get('token') !== 'ok') {
      res.writeHead(403, allow).end();
      return;
    }
    if (auth && req.headers['x-segvue-key'] !== 'test') {
      res.writeHead(401, allow).end();
      return;
    }
    if (path === 'stalled.m3u8') {
      const segments = [0, 1, 2, 3].map((i) => `#EXTINF:2.000000,\nhls/seg_${i}.ts`).join('\n');
      res.writeHead(200, { 'content-type': TYPES['.m3u8'] ?? 'application/vnd.apple.mpegurl', 'cache-control': 'no-store', ...allow });
      res.end(`#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n${segments}\n`);
      return;
    }
    if (path === 'stalled.mpd') {
      // The three video segments of the dash/ stream, made available from the first load on and never added to.
      stalledStart ??= new Date(Date.now() - 6000).toISOString();
      res.writeHead(200, { 'content-type': TYPES['.mpd'] ?? 'application/dash+xml', 'cache-control': 'no-store', ...allow });
      res.end(`<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" profiles="urn:mpeg:dash:profile:isoff-live:2011" type="dynamic" availabilityStartTime="${stalledStart}" publishTime="${stalledStart}" minimumUpdatePeriod="PT1S" minBufferTime="PT2S" timeShiftBufferDepth="PT60S">
  <Period id="0" start="PT0S">
    <AdaptationSet id="0" contentType="video" mimeType="video/mp4" segmentAlignment="true" startWithSAP="1">
      <Representation id="0" codecs="vp09.00.10.08" bandwidth="60000" width="160" height="90">
        <SegmentTemplate timescale="12800" initialization="dash/init-stream$RepresentationID$.m4s" media="dash/chunk-stream$RepresentationID$-$Number%05d$.m4s" startNumber="1">
          <SegmentTimeline><S t="0" d="25600" r="2"/></SegmentTimeline>
        </SegmentTemplate>
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>`);
      return;
    }
    if (path === 'endless.m3u8') {
      const newest = Math.floor((Date.now() - started) / 2000) + 3;
      const first = Math.max(0, newest - 5);
      const lines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:2', `#EXT-X-MEDIA-SEQUENCE:${first}`, `#EXT-X-DISCONTINUITY-SEQUENCE:${Math.floor(first / 4)}`];
      for (let k = first; k <= newest; k += 1) {
        if (k > first && k % 4 === 0) lines.push('#EXT-X-DISCONTINUITY');
        lines.push('#EXTINF:2.000000,', `hls/seg_${k % 4}.ts`);
      }
      res.writeHead(200, { 'content-type': TYPES['.m3u8'] ?? 'application/vnd.apple.mpegurl', 'cache-control': 'no-store', ...allow });
      res.end(lines.join('\n') + '\n');
      return;
    }
    if (path.includes('..')) {
      res.writeHead(400).end();
      return;
    }
    try {
      const body = await readFile(join(FIXTURES, path));
      res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', ...allow });
      res.end(body);
    } catch {
      res.writeHead(404, allow).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { server, origin: `http://127.0.0.1:${port}` };
}

/**
 * A copy of the built extension that may also read the local test server, as
 * after a person grants a site in Chrome (which a test can't click through).
 * Only tests that ask for it get this copy.
 */
async function extensionWithHostAccess(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'segvue-host-'));
  await cp(EXTENSION, dir, { recursive: true });
  const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as { host_permissions?: string[] };
  manifest.host_permissions = [...(manifest.host_permissions ?? []), 'http://127.0.0.1/*'];
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest));
  return dir;
}

export const test = base.extend<
  { hostAccess: boolean; context: BrowserContext; extensionId: string; pageErrors: string[]; openPage: (path: string) => Promise<Page> },
  { fixtureOrigin: string }
>({
  hostAccess: [false, { option: true }],
  fixtureOrigin: [
    async ({}, use) => {
      const { server, origin } = await serveFixtures();
      await use(origin);
      server.close();
    },
    { scope: 'worker' },
  ],
  context: async ({ hostAccess }, use) => {
    const extension = hostAccess ? await extensionWithHostAccess() : EXTENSION;
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [
        `--disable-extensions-except=${extension}`,
        `--load-extension=${extension}`,
        '--autoplay-policy=no-user-gesture-required',
        // Store screenshots show a readable host name for the local test server.
        ...(process.env.SEGVUE_SHOT_HOST ? [`--host-resolver-rules=MAP ${process.env.SEGVUE_SHOT_HOST} 127.0.0.1`] : []),
      ],
    });
    await use(context);
    await context.close();
    if (extension !== EXTENSION) await rm(extension, { recursive: true, force: true });
  },
  extensionId: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    // The tests read English labels: choose English before any page opens, so
    // they pass whatever language the machine's Chrome runs in (EVALUATION 23.3).
    // Store screenshots choose their own language afterwards.
    await worker.evaluate(async () => {
      const { chrome } = globalThis as unknown as { chrome: { storage: { local: { set(items: Record<string, unknown>): Promise<void> } } } };
      await chrome.storage.local.set({ uiLanguage: 'en' });
    });
    await use(new URL(worker.url()).host);
  },
  pageErrors: async ({}, use) => {
    await use([]);
  },
  openPage: async ({ context, extensionId, pageErrors }, use) => {
    await use(async (path) => {
      const page = await context.newPage();
      page.on('pageerror', (err) => pageErrors.push(`${path}: ${err.message}`));
      await page.goto(`chrome-extension://${extensionId}/${path}`);
      return page;
    });
  },
});

export { expect } from '@playwright/test';
