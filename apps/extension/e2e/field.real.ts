import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page, Request } from '@playwright/test';
import { expect, test } from './extension';
import { FIELD_STREAMS, type FieldStream } from './field/streams';

/**
 * Field run: plays public test streams in the built extension and records what
 * SegVue made of them. It reports; it does not fail on what it finds, because
 * the streams belong to others and change. Run with playwright.field.config.ts.
 */

const OUT = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'field-report');
const PLAY_MS = 20_000;
/** What the panel sees in DevTools: every request of the player page but its own. */
const CAPTURE_MAX = 400;
const MANIFEST = /\.(m3u8|mpd)(\?|$)/i;

interface Captured {
  url: string;
  status: number;
  headers: Array<{ name: string; value: string }>;
  mimeType: string;
  bytes: number;
  startedMs: number;
  timing: ReturnType<Request['timing']>;
  content?: string;
}

interface FieldResult {
  id: string;
  url: string;
  covers: string;
  live: boolean;
  reached: boolean;
  reachNote?: string;
  played?: boolean;
  verdict?: { chip: string; headline: string; others: string[] };
  kpis?: string[];
  summary?: Record<string, unknown>;
  audio?: { options: number; switched: boolean | null; switchMs: number | null };
  subtitles?: { options: number; captions: number; picked: string | null; cues: number | null; switchMs: number | null };
  timelineProblems?: string | null;
  errors?: string[];
  panel?: { requests: number; headline: string; kpis: string[]; cdn: string | null; cacheMarks: { hit: number; miss: number } };
  pageErrors?: string[];
  /** How far the run got, for a stream that hangs. */
  phase?: string;
}

let codecs: Record<string, boolean> = {};

async function verdictOf(page: Page): Promise<FieldResult['verdict']> {
  return {
    chip: (await page.locator('.verdict .verdict-chip').allTextContents())[0]?.trim() ?? '',
    headline: (await page.locator('.verdict .verdict-headline').allTextContents())[0]?.trim() ?? '',
    others: (await page.locator('.verdict .verdict-other li, .verdict .verdict-other p').allTextContents()).map((s) => s.trim()).filter(Boolean),
  };
}

async function sessionJson(page: Page): Promise<Record<string, unknown> | null> {
  try {
    await page.locator('.summary-panel .menu > button').click();
    const download = page.waitForEvent('download', { timeout: 10_000 });
    await page.locator('.menu-list [role=menuitem]').filter({ hasText: /JSON/ }).first().click();
    const file = await (await download).path();
    return file ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Turns what Playwright saw into the HAR shape the DevTools panel reads. */
function toHar(c: Captured) {
  const t = c.timing;
  const at = (v: number) => (v >= 0 ? v : -1);
  const dns = t.domainLookupStart >= 0 && t.domainLookupEnd >= 0 ? t.domainLookupEnd - t.domainLookupStart : -1;
  const connect = t.connectStart >= 0 && t.connectEnd >= 0 ? t.connectEnd - t.connectStart : -1;
  const ssl = t.secureConnectionStart > 0 && t.connectEnd >= 0 ? t.connectEnd - t.secureConnectionStart : -1;
  const wait = t.responseStart >= 0 && t.requestStart >= 0 ? t.responseStart - t.requestStart : 0;
  const receive = t.responseEnd >= 0 && t.responseStart >= 0 ? t.responseEnd - t.responseStart : 0;
  const blocked = at(t.domainLookupStart) >= 0 ? t.domainLookupStart : at(t.requestStart) >= 0 ? t.requestStart : -1;
  return {
    request: { url: c.url, method: 'GET', headers: [] },
    response: { status: c.status, headers: c.headers, httpVersion: '', bodySize: c.bytes, content: { mimeType: c.mimeType, size: c.bytes } },
    startedDateTime: new Date(c.startedMs).toISOString(),
    time: t.responseEnd >= 0 ? t.responseEnd : wait + receive,
    timings: { blocked, dns, connect, ssl, send: 0, wait, receive },
    content: c.content,
  };
}

/** The core's input for one stream, without tokens, for the replay tests in packages/core/test/captures/real. */
async function saveCapture(page: Page, id: string, source: 'player' | 'panel', note: string): Promise<void> {
  const capture = await page.evaluate(() => (globalThis as { __segvueCapture?: () => unknown }).__segvueCapture?.() ?? null).catch(() => null);
  if (!capture) return;
  mkdirSync(join(OUT, 'captures'), { recursive: true });
  writeFileSync(join(OUT, 'captures', `${id}-${source}.json`), JSON.stringify({ ...(capture as object), note }) + '\n');
}

async function panelOf(context: import('@playwright/test').BrowserContext, extensionId: string, captured: Captured[], stream: FieldStream): Promise<FieldResult['panel']> {
  const page = await context.newPage();
  await page.addInitScript(() => {
    const finished: Array<(e: unknown) => void> = [];
    const noop = { addListener() {}, removeListener() {} };
    const api = {
      inspectedWindow: { tabId: 999_996, eval: (_c: string, cb?: (r: unknown, e: unknown) => void) => cb?.(undefined, { isException: true }) },
      network: {
        getHAR: (cb: (log: { entries: unknown[] }) => void) => cb({ entries: [] }),
        onRequestFinished: { addListener: (fn: (e: unknown) => void) => finished.push(fn), removeListener() {} },
        onNavigated: noop,
      },
      panels: { themeName: 'default' },
    };
    for (const host of [(globalThis as { chrome?: object }).chrome, (globalThis as { browser?: object }).browser]) {
      if (host) Object.defineProperty(host, 'devtools', { value: api, configurable: true });
    }
    (window as unknown as { __listening: () => boolean }).__listening = () => finished.length > 0;
    (window as unknown as { __feedHar: (e: { content?: string }) => void }).__feedHar = (e) => {
      const entry = { ...e, getContent: (cb: (c: string, enc: string) => void) => cb(e.content ?? '', '') };
      for (const fn of finished) fn(entry);
    };
  });
  await page.goto(`chrome-extension://${extensionId}/devtools-panel.html?capture`);
  // The panel starts listening once its language has loaded: feed requests only after that, or the first is lost.
  await expect.poll(() => page.evaluate(() => (window as unknown as { __listening: () => boolean }).__listening())).toBe(true);
  for (const c of captured) {
    await page.evaluate((e) => (window as unknown as { __feedHar: (e: unknown) => void }).__feedHar(e), toHar(c));
    // The panel reads a manifest's text after it arrives; segment lengths come from it.
    if (MANIFEST.test(c.url)) await page.waitForTimeout(150);
  }
  await page.waitForTimeout(1500);
  const headline = (await page.locator('.verdict .verdict-headline').allTextContents())[0]?.trim() ?? '';
  const kpis = (await page.locator('.kpis .kpi').allTextContents()).map((s) => s.replace(/\s+/g, ' ').trim());
  const cdn = (await page.locator('#dt-figures').allTextContents())[0]?.match(/CDN[^\n]{0,40}/)?.[0] ?? null;
  const rows = await page.locator('table.requests tbody tr.row').allTextContents();
  const cacheMarks = { hit: rows.filter((r) => /\bhit\b/i.test(r)).length, miss: rows.filter((r) => /\bmiss\b/i.test(r)).length };
  await saveCapture(page, stream.id, 'panel', stream.covers);
  await page.close();
  return { requests: captured.length, headline, kpis, cdn, cacheMarks };
}

/** Each stream's result is saved as it finishes, so a stuck stream or a restarted worker loses nothing. */
function save(r: FieldResult): void {
  mkdirSync(join(OUT, 'streams'), { recursive: true });
  writeFileSync(join(OUT, 'streams', `${r.id}.json`), JSON.stringify({ codecs, ...r }, null, 2) + '\n');
}

test.afterAll(() => {
  mkdirSync(join(OUT, 'streams'), { recursive: true });
  const saved = readdirSync(join(OUT, 'streams')).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(OUT, 'streams', f), 'utf8')) as FieldResult & { codecs: Record<string, boolean> });
  const order = FIELD_STREAMS.map((s) => s.id);
  const results = saved.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const codecs = saved.find((s) => Object.keys(s.codecs ?? {}).length)?.codecs ?? {};
  writeFileSync(join(OUT, 'field-report.json'), JSON.stringify({ ranAt: new Date().toISOString(), codecs, results }, null, 2) + '\n');
  const cell = (s: unknown) => String(s ?? '–').replace(/\|/g, '\\|').replace(/\s+/g, ' ').slice(0, 140);
  const lines = [
    '# SegVue field run',
    '',
    `Codecs in this browser: ${Object.entries(codecs).map(([k, v]) => `${k} ${v ? 'yes' : 'no'}`).join(', ')}`,
    '',
    '| Stream | Reached | Played | Verdict | Audio switch | Subtitles | Panel | Errors |',
    '|---|---|---|---|---|---|---|---|',
    ...results.map((r) => {
      const audio = r.audio ? (r.audio.options < 2 ? 'one track' : r.audio.switched ? (r.audio.switchMs === null ? 'switched, not timed' : `switched in ${Math.round(r.audio.switchMs)} ms`) : 'not switched') : '–';
      const subs = r.subtitles ? (r.subtitles.options === 0 ? 'none' : `${r.subtitles.options} (${r.subtitles.captions} captions), cues ${r.subtitles.cues ?? '?'}`) : '–';
      const edge = r.panel?.kpis.find((k) => /cache|캐시|キャッシュ/i.test(k));
      const panel = r.panel ? `${r.panel.headline}${edge ? `; ${edge}` : ''}` : '–';
      const verdict = r.verdict ? `${r.verdict.chip}: ${r.verdict.headline}` : '–';
      const stuck = r.phase && r.phase !== 'done' && r.reached ? ` (stopped at ${r.phase})` : '';
      return `| ${r.id}${stuck} | ${r.reached ? 'yes' : `no (${cell(r.reachNote)})`} | ${r.played === undefined ? '–' : r.played ? 'yes' : 'no'} | ${cell(verdict)} | ${audio} | ${subs} | ${cell(panel)} | ${cell([...(r.errors ?? []), ...(r.pageErrors ?? [])].join('; ') || 'none')} |`;
    }),
    '',
  ];
  writeFileSync(join(OUT, 'field-report.md'), lines.join('\n'));
});

for (const stream of FIELD_STREAMS) {
  test(stream.id, async ({ context, extensionId, openPage, pageErrors }) => {
    test.setTimeout(180_000);
    const r: FieldResult = { id: stream.id, url: stream.url, covers: stream.covers, live: !!stream.live, reached: false };
    r.phase = 'reach';

    const head = await context.request.get(stream.url, { timeout: 15_000, failOnStatusCode: false }).catch((e: Error) => e);
    if (head instanceof Error || !head.ok()) {
      r.reachNote = head instanceof Error ? head.message.split('\n')[0] : `HTTP ${head.status()}`;
      save(r);
      return;
    }
    r.reached = true;
    r.phase = 'play';
    save(r);

    const setup = await openPage('options.html');
    if (Object.keys(codecs).length === 0) {
      codecs = await setup.evaluate(() => {
        const types: Record<string, string> = {
          'H.264': 'video/mp4; codecs="avc1.42E01E"',
          HEVC: 'video/mp4; codecs="hvc1.1.6.L93.B0"',
          AAC: 'audio/mp4; codecs="mp4a.40.2"',
          'AC-3': 'audio/mp4; codecs="ac-3"',
          VP9: 'video/webm; codecs="vp9"',
        };
        return Object.fromEntries(Object.entries(types).map(([k, v]) => [k, MediaSource.isTypeSupported(v)]));
      });
    }
    await setup.close();

    const captured: Captured[] = [];
    const page = await openPage(`player.html?capture&url=${encodeURIComponent(stream.url)}`);
    await page.setViewportSize({ width: 1400, height: 900 });
    page.on('requestfinished', async (req) => {
      if (!/^https?:/.test(req.url()) || captured.length >= CAPTURE_MAX) return;
      const res = await req.response().catch(() => null);
      if (!res) return;
      const headers = await res.headersArray().catch(() => []);
      const sizes = await req.sizes().catch(() => ({ responseBodySize: 0 }));
      const entry: Captured = {
        url: req.url(),
        status: res.status(),
        headers,
        mimeType: headers.find((h) => h.name.toLowerCase() === 'content-type')?.value ?? '',
        bytes: sizes.responseBodySize,
        startedMs: req.timing().startTime,
        timing: req.timing(),
      };
      if (MANIFEST.test(req.url())) entry.content = await res.text().catch(() => undefined);
      captured.push(entry);
    });

    r.played = await page
      .locator('.status .pill.live')
      .waitFor({ timeout: 45_000 })
      .then(() => true)
      .catch(() => false);
    if (r.played) {
      await page.locator('video').evaluate((v: HTMLVideoElement) => {
        v.muted = true;
        return v.play().catch(() => undefined);
      });
      await page.waitForTimeout(PLAY_MS);

      // Audio: switch to the second track and see it timed in the log.
      const selects = page.locator('.tracks select');
      const nSelects = await selects.count();
      const labels = await page.locator('.tracks label > span').allTextContents();
      const audioAt = labels.findIndex((l) => /audio|오디오|音声/i.test(l));
      const subsAt = labels.findIndex((l) => /subtitle|자막|字幕/i.test(l));
      if (audioAt >= 0 && audioAt < nSelects) {
        const select = selects.nth(audioAt);
        const options = await select.locator('option').count();
        r.audio = { options, switched: null, switchMs: null };
        if (options >= 2) {
          const values = await select.locator('option').evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value).filter(Boolean));
          const current = await select.inputValue();
          const next = values.find((v) => v !== current);
          if (next) {
            await select.selectOption(next);
            await page.waitForTimeout(8000);
          }
        }
      } else {
        r.audio = { options: 0, switched: null, switchMs: null };
      }

      // Subtitles: prefer embedded captions, else the first text track; see that cues arrive.
      if (subsAt >= 0 && subsAt < nSelects) {
        const select = selects.nth(subsAt);
        const opts = await select.locator('option').evaluateAll((els) => els.map((e) => ({ value: (e as HTMLOptionElement).value, text: e.textContent ?? '' })));
        const tracks = opts.filter((o) => o.value !== '-1');
        const captions = tracks.filter((o) => /caption|캡션|キャプション/i.test(o.text));
        const pick = captions[0] ?? tracks[0];
        r.subtitles = { options: tracks.length, captions: captions.length, picked: pick?.text.trim() ?? null, cues: null, switchMs: null };
        if (pick) {
          await select.selectOption(pick.value);
          await page.waitForTimeout(8000);
          r.subtitles.cues = await page.locator('video').evaluate((v: HTMLVideoElement) => {
            let n = 0;
            for (const track of Array.from(v.textTracks)) if (track.mode !== 'disabled') n += track.cues?.length ?? 0;
            return n;
          });
        }
      } else {
        r.subtitles = { options: 0, captions: 0, picked: null, cues: null, switchMs: null };
      }
    }

    r.phase = 'verdict';
    save(r);
    r.verdict = await verdictOf(page).catch(() => undefined);
    r.kpis = (await page.locator('.kpis .kpi').allTextContents()).map((s) => s.replace(/\s+/g, ' ').trim());
    r.timelineProblems = (await page.locator('.tab-badge').allTextContents())[0]?.trim() ?? null;

    r.phase = 'export';
    save(r);
    const doc = await sessionJson(page);
    if (doc) {
      const summary = (doc.summary ?? {}) as Record<string, unknown>;
      r.summary = summary;
      const log = (doc.log ?? []) as Array<{ kind: string; trackKind?: string; durationMs?: number | null; message?: string; code?: string; category?: string }>;
      const audioSwitch = log.find((e) => e.kind === 'trackSwitch' && e.trackKind === 'audio');
      const subSwitch = log.find((e) => e.kind === 'trackSwitch' && e.trackKind !== 'audio');
      if (r.audio && r.audio.options >= 2) {
        r.audio.switched = !!audioSwitch;
        r.audio.switchMs = audioSwitch?.durationMs ?? null;
      }
      if (r.subtitles && subSwitch) r.subtitles.switchMs = subSwitch.durationMs ?? null;
      r.errors = log
        .filter((e) => e.kind === 'error' || e.kind === 'trackFailed')
        .slice(0, 5)
        .map((e) => [e.category, e.code, e.message].filter(Boolean).join(' '));
    }

    await saveCapture(page, stream.id, 'player', stream.covers);
    await page.close();
    r.phase = 'panel';
    save(r);
    if (captured.length) r.panel = await panelOf(context, extensionId, captured, stream).catch(() => undefined);
    r.pageErrors = [...pageErrors];
    pageErrors.length = 0;
    r.phase = 'done';
    save(r);
    // The run itself must work: a page that throws is a SegVue bug, whatever the stream does.
    expect.soft(r.pageErrors, `${stream.id}: page errors`).toEqual([]);
  });
}
