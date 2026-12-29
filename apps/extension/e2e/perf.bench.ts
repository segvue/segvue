import { writeFileSync } from 'node:fs';
import type { CDPSession, Page } from '@playwright/test';
import { expect, test } from './extension';

/**
 * Drawing cost of the player page in a real Chromium: plays an endless live
 * stream for SEGVUE_PERF_MINUTES (30 by default, enough to fill the charts'
 * 3,000 points) and, at set times, measures the page's main thread over a
 * window: busy share, script, layout and style time, long tasks, frame gaps,
 * heap after a GC, and a CPU profile by file. Not part of the e2e run.
 */
const MINUTES = Number(process.env.SEGVUE_PERF_MINUTES ?? 30);
const WINDOW_MS = 20_000;
const CHECKPOINTS = [1, 5, 10, 20, 26, MINUTES].filter((m, i, all) => m <= MINUTES && all.indexOf(m) === i);

type Metrics = Record<string, number>;

async function metrics(cdp: CDPSession): Promise<Metrics> {
  const { metrics: list } = (await cdp.send('Performance.getMetrics')) as { metrics: Array<{ name: string; value: number }> };
  return Object.fromEntries(list.map((m) => [m.name, m.value]));
}

/** Starts counting long tasks and frame gaps in the page. */
async function startPageCounters(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __perf: { long: number[]; frames: number[]; stop: boolean } };
    w.__perf = { long: [], frames: [], stop: false };
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.__perf.long.push(e.duration);
    }).observe({ type: 'longtask', buffered: false });
    let last = performance.now();
    const tick = (now: number) => {
      w.__perf.frames.push(now - last);
      last = now;
      if (!w.__perf.stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function stopPageCounters(page: Page): Promise<{ longTasks: number; longestMs: number; frames: number; p95FrameMs: number; maxFrameMs: number }> {
  return page.evaluate(() => {
    const w = window as unknown as { __perf: { long: number[]; frames: number[]; stop: boolean } };
    w.__perf.stop = true;
    const frames = [...w.__perf.frames].sort((a, b) => a - b);
    const p95 = frames[Math.min(frames.length - 1, Math.floor(frames.length * 0.95))] ?? 0;
    return {
      longTasks: w.__perf.long.length,
      longestMs: Math.round(Math.max(0, ...w.__perf.long)),
      frames: frames.length,
      p95FrameMs: Math.round(p95 * 10) / 10,
      maxFrameMs: Math.round((frames[frames.length - 1] ?? 0) * 10) / 10,
    };
  });
}

interface ProfileNode {
  id: number;
  callFrame: { functionName: string; url: string };
  hitCount?: number;
}

/** Self time by script file and the busiest functions, from a CPU profile. */
function summarize(profile: { nodes: ProfileNode[]; samples?: number[]; timeDeltas?: number[] }): { byFile: Record<string, number>; topFunctions: Array<[string, number]> } {
  const self = new Map<number, number>();
  const samples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
  samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (deltas[i] ?? 0) / 1000));
  const byFile: Record<string, number> = {};
  const byFn = new Map<string, number>();
  for (const node of profile.nodes) {
    const ms = self.get(node.id) ?? 0;
    if (!ms) continue;
    const file = node.callFrame.url ? node.callFrame.url.split('/').pop() || node.callFrame.url : `(${node.callFrame.functionName || 'native'})`;
    byFile[file] = Math.round(((byFile[file] ?? 0) + ms) * 10) / 10;
    const fn = `${node.callFrame.functionName || '(anonymous)'} @ ${file}`;
    byFn.set(fn, (byFn.get(fn) ?? 0) + ms);
  }
  const topFunctions = [...byFn.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => [k, Math.round(v * 10) / 10] as [string, number]);
  return { byFile, topFunctions };
}

test.setTimeout((MINUTES + 10) * 60_000);

test('player page drawing cost over a long live session', async ({ openPage, fixtureOrigin, context }) => {
  const page = await openPage(`player.html?url=${encodeURIComponent(`${fixtureOrigin}/endless.m3u8`)}`);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.locator('.status .pill.live')).toBeVisible({ timeout: 30_000 });
  // The player waits for Play, as a viewer would press it.
  await page.locator('video').evaluate((v: HTMLVideoElement) => v.play());
  await expect.poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30_000 }).toBeGreaterThan(2);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('Profiler.enable');
  const start = Date.now();
  const results: unknown[] = [];

  for (const minute of CHECKPOINTS) {
    const wait = minute * 60_000 - (Date.now() - start);
    if (wait > 0) await page.waitForTimeout(wait);
    await cdp.send('HeapProfiler.collectGarbage');
    const before = await metrics(cdp);
    await startPageCounters(page);
    await cdp.send('Profiler.start');
    await page.waitForTimeout(WINDOW_MS);
    const { profile } = (await cdp.send('Profiler.stop')) as { profile: { nodes: ProfileNode[]; samples?: number[]; timeDeltas?: number[] } };
    const after = await metrics(cdp);
    const counters = await stopPageCounters(page);
    const m = (x: Metrics, k: string) => x[k] ?? 0;
    const wall = (m(after, 'Timestamp') - m(before, 'Timestamp')) * 1000;
    const d = (k: string) => Math.round((m(after, k) - m(before, k)) * 1000 * 10) / 10;
    const video = await page.evaluate(() => {
      const v = document.querySelector('video');
      return v ? { playing: !v.paused, time: Math.round(v.currentTime) } : null;
    });
    const row = {
      minute,
      windowMs: Math.round(wall),
      busyPercent: Math.round((d('TaskDuration') / wall) * 1000) / 10,
      scriptMs: d('ScriptDuration'),
      layoutMs: d('LayoutDuration'),
      styleMs: d('RecalcStyleDuration'),
      layouts: m(after, 'LayoutCount') - m(before, 'LayoutCount'),
      heapMB: Math.round((m(after, 'JSHeapUsedSize') / 1e6) * 10) / 10,
      nodes: m(after, 'Nodes'),
      ...counters,
      video,
      profile: summarize(profile),
    };
    results.push(row);
    console.log(`PERF ${JSON.stringify(row)}`);
  }
  writeFileSync('perf-results.json', JSON.stringify(results, null, 2));
});
