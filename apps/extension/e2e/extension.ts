import { createServer, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, chromium, type BrowserContext, type Page } from '@playwright/test';

const here = fileURLToPath(new URL('.', import.meta.url));
const EXTENSION = join(here, '..', '.output', 'chrome-mv3');
const FIXTURES = join(here, 'fixtures');
const TYPES: Record<string, string> = {
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.ts': 'video/mp2t',
  '.mpd': 'application/dash+xml',
  '.m4s': 'video/iso.segment',
};

/**
 * Serves e2e/fixtures with CORS, like a CDN would. Under /nocors/ the same files
 * come without it; under /auth/ they need the header X-SegVue-Key: test.
 */
async function serveFixtures(): Promise<{ server: Server; origin: string }> {
  const server = createServer(async (req, res) => {
    let path = normalize(decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)).replace(/^([/\\])+/, '');
    const cors = !path.startsWith('nocors/');
    if (!cors) path = path.slice('nocors/'.length);
    const auth = path.startsWith('auth/');
    if (auth) path = path.slice('auth/'.length);
    const allow: Record<string, string> = cors ? { 'access-control-allow-origin': '*' } : {};
    // A custom header makes the browser ask first (CORS preflight).
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { ...allow, 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET' }).end();
      return;
    }
    if (auth && req.headers['x-segvue-key'] !== 'test') {
      res.writeHead(401, allow).end();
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

export const test = base.extend<
  { context: BrowserContext; extensionId: string; pageErrors: string[]; openPage: (path: string) => Promise<Page> },
  { fixtureOrigin: string }
>({
  fixtureOrigin: [
    async ({}, use) => {
      const { server, origin } = await serveFixtures();
      await use(origin);
      server.close();
    },
    { scope: 'worker' },
  ],
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`, '--autoplay-policy=no-user-gesture-required'],
    });
    await use(context);
    await context.close();
  },
  extensionId: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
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
