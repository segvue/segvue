// Probe, not a test: how long does a network watch's port live when the page sits idle?
// Starts the built extension in a plain Chromium (headed, no Playwright and no DevTools on
// the service worker, so Chrome's own idle rules apply), starts a network watch on an idle
// page and only watches, through target discovery, when the service worker stops.
// Usage: node e2e/idle.probe.mjs <scenario> <minutes>
//   control    the page watch only, no network watch: the worker should stop when idle (checks the setup)
//   front      network watch on, the page's tab in front
//   back       network watch on, another tab in front (the page hidden)
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const [scenario = 'front', minutesArg = '15'] = process.argv.slice(2);
process.on('unhandledRejection', (e) => {
  console.log(`[${scenario}] failed: ${e?.message ?? e}`);
  process.exit(3);
});
const MINUTES = Number(minutesArg);
const here = fileURLToPath(new URL('.', import.meta.url));
const EXTENSION = join(here, '..', '.output', 'chrome-mv3');
const t0 = Date.now();
// Never outlive the run: a hang shows as a note, not a silent timeout.
setTimeout(() => {
  console.log(`[${scenario}] gave up after ${MINUTES + 6} min`);
  process.exit(2);
}, (MINUTES + 6) * 60_000).unref();
const at = () => Math.round((Date.now() - t0) / 1000);
const log = [];
const note = (what) => {
  log.push(`${at()}s ${what}`);
  console.log(`[${scenario}] ${at()}s ${what}`);
};

// The page: a muted video as on net.html, and a main-world 25 s interval that notes when it really runs.
const PAGE = `<!doctype html><meta charset="utf-8"><title>idle</title><video id="v" muted></video><script>
document.getElementById('v').src = URL.createObjectURL(new MediaSource());
window.ticks = []; window.seen = [[Date.now(), document.visibilityState]];
setInterval(() => window.ticks.push(Date.now()), 25000);
document.addEventListener('visibilitychange', () => window.seen.push([Date.now(), document.visibilityState]));
</script>`;
const server = createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const site = `http://127.0.0.1:${server.address().port}/idle.html`;

const ext = await mkdtemp(join(tmpdir(), 'segvue-idle-'));
await cp(EXTENSION, ext, { recursive: true });
const manifest = JSON.parse(await readFile(join(ext, 'manifest.json'), 'utf8'));
manifest.host_permissions = [...(manifest.host_permissions ?? []), 'http://127.0.0.1/*'];
await writeFile(join(ext, 'manifest.json'), JSON.stringify(manifest));

// An unpacked extension's id: the SHA-256 of its folder's path, its first 32 hex digits as a to p.
const { createHash } = await import('node:crypto');
const OUR_ID = [...createHash('sha256').update(ext).digest('hex').slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
const profile = await mkdtemp(join(tmpdir(), 'segvue-profile-'));
const chrome = spawn(chromium.executablePath(), [
  `--user-data-dir=${profile}`,
  '--remote-debugging-port=0',
  // As Playwright starts it: the runner's AppArmor stops Chrome's own sandbox.
  '--no-sandbox',
  '--no-first-run',
  '--no-default-browser-check',
  `--disable-extensions-except=${ext}`,
  `--load-extension=${ext}`,
  'about:blank',
]);
const wsUrl = await new Promise((resolve, reject) => {
  let err = '';
  chrome.on('exit', (code) => reject(new Error(`Chromium exited (${code}): ${err.slice(-1500)}`)));
  setTimeout(() => reject(new Error(`no DevTools address: ${err.slice(-1500)}`)), 30_000);
  chrome.stderr.on('data', (d) => {
    err += d;
    if (process.env.IDLE_VERBOSE) process.stderr.write(d);
    const m = err.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) resolve(m[1]);
  });
});

// A bare CDP client: discovery only, and sessions on pages, never on the worker.
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r));
note('connected');
let next = 0;
const waiting = new Map();
const handlers = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && waiting.has(m.id)) {
    const { resolve, reject } = waiting.get(m.id);
    waiting.delete(m.id);
    m.error ? reject(new Error(m.error.message)) : resolve(m.result);
  } else for (const h of handlers) h(m);
});
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = (next += 1);
    const timer = setTimeout(() => reject(new Error(`${method} took over 60 s`)), 60_000);
    waiting.set(id, { resolve: (v) => (clearTimeout(timer), resolve(v)), reject: (e) => (clearTimeout(timer), reject(e)) });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

let extId = null;
let workerUp = false;
const runs = [];
handlers.push((m) => {
  const info = m.params?.targetInfo;
  if (m.method === 'Target.targetCreated' && info?.type === 'service_worker') note(`worker target ${info.url}`);
  // SegVue's own worker (Chromium runs workers of its own extensions too).
  if (m.method === 'Target.targetCreated' && info?.type === 'service_worker' && info.url === `chrome-extension://${OUR_ID}/background.js`) {
    extId = OUR_ID;
    workerUp = true;
    runs.push({ up: at(), down: null });
    note('worker up');
  }
  if (m.method === 'Target.targetDestroyed' && workerTargets.has(m.params.targetId)) {
    workerUp = false;
    const run = runs.at(-1);
    if (run) run.down = at();
    note('worker down');
  }
});
const workerTargets = new Set();
handlers.push((m) => {
  const info = m.params?.targetInfo;
  if (m.method === 'Target.targetCreated' && info?.type === 'service_worker' && info.url === `chrome-extension://${OUR_ID}/background.js`) workerTargets.add(info.targetId);
});
await send('Target.setDiscoverTargets', { discover: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 100 && !extId; i += 1) await sleep(100);
if (!extId) throw new Error('no extension worker');
note(`extension ${extId}`);

const evaluate = async (targetId, expression) => {
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
  await send('Target.detachFromTarget', { sessionId });
  if (exceptionDetails) throw new Error(JSON.stringify(exceptionDetails));
  return result.value;
};

const { targetId: siteTarget } = await send('Target.createTarget', { url: site });
await sleep(1500);
note('site open');

// What the popup does, from an extension page that is closed afterwards.
const fromPopup = async (body) => {
  const { targetId } = await send('Target.createTarget', { url: `chrome-extension://${extId}/popup.html` });
  await sleep(1500);
  const value = await evaluate(
    targetId,
    `(async () => {
      for (let i = 0; i < 50 && !globalThis.chrome?.tabs; i += 1) await new Promise((r) => setTimeout(r, 100));
      const tab = (await chrome.tabs.query({})).find((t) => t.url === ${JSON.stringify(site)});
      const tell = (m) => chrome.tabs.sendMessage(tab.id, m, { frameId: 0 }).catch(() => null);
      ${body}
    })()`,
  );
  await send('Target.closeTarget', { targetId });
  return value;
};

const started = await fromPopup(`
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['page-watch.js'] });
  await new Promise((r) => setTimeout(r, 500));
  if (${JSON.stringify(scenario)} !== 'control') {
    await tell({ type: 'segvue:netAsk', patterns: ['http://127.0.0.1/*'] });
    await tell({ type: 'segvue:netAnswer', granted: true });
  }
  for (let i = 0; i < 50; i += 1) {
    const s = await tell({ type: 'segvue:watchStatus' });
    if (s && (${JSON.stringify(scenario)} === 'control' ? s.phase === 'none' : s.phase === 'on')) return s;
    await new Promise((r) => setTimeout(r, 100));
  }
  return await tell({ type: 'segvue:watchStatus' });
`);
note(`started: phase ${started?.phase}, net ${started?.net?.id ?? '-'}`);

if (scenario === 'back') await send('Target.createTarget', { url: 'about:blank' });
else await send('Target.activateTarget', { targetId: siteTarget });
const quietFrom = at();

const end = t0 + (quietFrom + MINUTES * 60) * 1000;
let lastMin = -1;
while (Date.now() < end) {
  await sleep(1000);
  const min = Math.floor((at() - quietFrom) / 60);
  if (min !== lastMin) {
    lastMin = min;
    note(`minute ${min}: worker ${workerUp ? 'up' : 'down'}`);
  }
}

const finished = await fromPopup(`return await tell({ type: 'segvue:watchStatus' });`);
const page = await evaluate(siteTarget, `({ ticks: window.ticks, seen: window.seen })`);
const gaps = page.ticks.map((t, i) => (i ? Math.round((t - page.ticks[i - 1]) / 1000) : null)).filter((g) => g !== null);
const result = {
  scenario,
  minutes: MINUTES,
  quietFrom,
  workerRuns: runs,
  endPhase: finished?.phase,
  endedAfterS: finished?.endedAt ? Math.round((finished.endedAt - t0) / 1000) - quietFrom : null,
  stillOn: finished?.phase === 'on',
  visibility: page.seen.map(([t, v]) => `${Math.round((t - t0) / 1000)}s ${v}`),
  timerGapsS: gaps,
  maxGapS: Math.max(0, ...gaps),
};
console.log('IDLE-RESULT ' + JSON.stringify(result));
await writeFile(join(here, '..', `idle-${scenario}.json`), JSON.stringify({ result, log }, null, 2));
chrome.kill();
server.close();
process.exit(0);
