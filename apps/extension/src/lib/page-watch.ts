import { Aggregator, evaluateNetwork, evaluatePlayback, NetworkModel, parseGoal, resolveGoal, resolveNetworkGoal, type GoalChoice, type NetRequest, type RawEvent } from '@segvue/core';
import { netReport, pageReport, type NetReport, type PageReport } from './page-report';
import { VideoWatch } from './video-watch';

export { GOAL_KEY } from './goal-key';
export { NET_REQUEST, isNetRequestMessage, PAGE_REPORT } from './page-report';

/**
 * Watching a site's own player from its page: the page's main <video> goes
 * through the same VideoWatch and the same core reading as the SegVue player,
 * and the result goes to the background, which keeps it for the popup and
 * sets the toolbar badge. Runs as an isolated content script, so it sees the
 * page's DOM but none of its scripts, and changes nothing on the page.
 */

/** Every video in the document, including those in open shadow roots (closed ones can't be seen). */
export function pageVideos(doc: Document): HTMLVideoElement[] {
  const found: HTMLVideoElement[] = [];
  const walk = (root: Document | ShadowRoot) => {
    for (const v of root.querySelectorAll('video')) found.push(v);
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) walk(el.shadowRoot);
  };
  walk(doc);
  return found;
}

/** The video most likely to be the main player: playing first, then started, then the largest. */
export function mainVideo(videos: readonly HTMLVideoElement[]): HTMLVideoElement | null {
  const score = (v: HTMLVideoElement) => (v.paused ? 0 : 1e9) + (v.readyState > 0 ? 1e8 : 0) + v.clientWidth * v.clientHeight;
  let best: HTMLVideoElement | null = null;
  for (const v of videos) if (!best || score(v) > score(best)) best = v;
  return best;
}

const CHECK_MS = 1000;
const REPORT_MS = 2000;
/** Open shadow roots are searched only when the document itself has no video, and no more often than this: it means visiting every element. */
export const SHADOW_CHECK_MS = 5000;

const withoutFragment = (url: string): string => url.replace(/#.*$/, '');

export interface PageWatcherHost {
  doc: Document;
  /** The page address now; a change (a site moving between its own pages) starts a new watch. */
  location(): string;
  send(report: PageReport): void;
  now(): number;
  /** Wall-clock time (ms since 1970), the clock stream requests carry. */
  wallClock?(): number;
  /**
   * Calls back when the page changes address without loading (the Navigation
   * API's currententrychange, popstate), so the watch splits the pages at the
   * moment it happened rather than at its next check. Returns what removes
   * the listeners again, which stop() calls.
   */
  onNavigate?(callback: () => void): (() => void) | void;
}

/** Requests kept this long (wall clock) after they came, so those of a new page address that came before the change was seen can be read again. */
const RECENT_MS = 3000;

/**
 * Follows the page's main video and reports what the core reads from it.
 * A new video, or the page moving to another address, starts a new reading.
 */
export class PageWatcher {
  private readonly agg = new Aggregator();
  /** The page's stream requests, as the background passes them on from webRequest; read like the DevTools panel's. */
  private readonly net = new NetworkModel();
  private video: HTMLVideoElement | null = null;
  private watch: VideoWatch | null = null;
  private page = '';
  private origin = 0;
  private goal: GoalChoice = 'auto';
  private last = '';
  private timers: Array<ReturnType<typeof setInterval>> = [];
  private pending: RawEvent[] = [];
  /** Videos last found in open shadow roots, and when they were looked for. */
  private shadowVideos: HTMLVideoElement[] = [];
  private shadowAt = -Infinity;
  /** Requests that started before this (wall clock) belong to the page address before. */
  private netSince = -Infinity;
  private stopped = false;
  private unlisten: (() => void) | null = null;
  /** Wall-clock time of the last check, when the address was still the one being watched. */
  private lastCheckWall = -Infinity;
  /** The network watch the requests read belong to, from the background; a request of another one starts the reading over. */
  private netWatch: string | null = null;
  /** The requests that came lately, with when they came. */
  private recent: Array<{ request: NetRequest; came: number }> = [];

  constructor(private readonly host: PageWatcherHost) {}

  setGoal(raw: unknown): void {
    this.goal = parseGoal(raw);
    this.report(true);
  }

  start(): void {
    this.unlisten = this.host.onNavigate?.(() => this.check(true)) ?? null;
    this.check();
    this.report(true);
    this.timers.push(setInterval(() => this.check(), CHECK_MS));
    this.timers.push(setInterval(() => this.report(false), REPORT_MS));
  }

  /** Ends the watch for good: nothing more is read or sent. */
  stop(): void {
    this.stopped = true;
    this.unlisten?.();
    this.unlisten = null;
    this.recent = [];
    for (const id of this.timers) clearInterval(id);
    this.timers = [];
    this.watch?.stop();
    this.watch = null;
  }

  /** Picks the video to watch again; a different one, or a new page address, starts over. */
  check(navigated = false): void {
    if (this.stopped) return;
    const wall = this.wall();
    const page = withoutFragment(this.host.location());
    let video = mainVideo(this.videos());
    // Stay with the video being watched while it is on the page, unless it stopped and another plays.
    const kept = this.video;
    if (kept && kept.isConnected && video !== kept && (!kept.paused || !video || video.paused)) video = kept;
    if (page === this.page && video === this.video) {
      this.lastCheckWall = wall;
      return;
    }
    // Another page address: its requests are another page's. The split is when the change happened: now, when the
    // browser said so; otherwise the last check that still saw the old address, so the new page's first requests
    // (its playlist above all) aren't lost, at the cost of perhaps a last request of the old page.
    if (page !== this.page) {
      this.net.reset();
      if (this.page) {
        this.netSince = navigated ? wall : this.lastCheckWall;
        const again = this.recent.filter((x) => x.request.startedAt >= this.netSince).map((x) => x.request);
        if (again.length) this.net.push(again);
      }
    }
    this.lastCheckWall = wall;
    this.page = page;
    this.watch?.stop();
    this.watch = null;
    // What the old video did goes into the old reading before the new one starts.
    this.flush();
    this.video = video;
    if (!video) return;
    this.origin = this.host.now();
    const now = () => this.host.now() - this.origin;
    const src = video.currentSrc || video.src || page;
    this.agg.push([{ type: 'session', t: 0, url: page, protocol: /\.mpd(\?|$)/i.test(src) ? 'dash' : 'hls', engine: 'page' }]);
    this.watch = new VideoWatch(video, {
      now,
      emit: (e) => this.pending.push(e),
      join: true,
      extra: () => ({ live: video.duration === Infinity ? true : Number.isFinite(video.duration) ? false : null }),
    });
    this.watch.start();
    this.watch.sample();
    this.flush();
  }

  /**
   * The page takes network watch `id`: from now on only requests passed on
   * under it are read, and what was read before goes.
   */
  startNetwork(id: string): void {
    if (this.stopped) return;
    this.dropNetwork();
    this.netWatch = id;
    this.report(true);
  }

  /**
   * A network watch ended (a site's grant was taken back): its reading goes;
   * the video watch goes on. Requests from before now are never read again.
   */
  endNetwork(watch: string): void {
    if (this.stopped || watch !== this.netWatch) return;
    this.dropNetwork();
    this.netSince = this.wall();
    this.report(true);
  }

  private dropNetwork(): void {
    this.net.reset();
    this.recent = [];
    this.netWatch = null;
  }

  /** A stream request the page made, from the background: read only under the network watch this page took. */
  addRequest(request: NetRequest, watch: string): void {
    if (this.stopped || watch !== this.netWatch || request.startedAt < this.netSince) return;
    const came = this.wall();
    this.recent = this.recent.filter((x) => came - x.came <= RECENT_MS);
    this.recent.push({ request, came });
    this.net.push([request]);
  }

  /** The reading last sent, or null before the first. */
  current(): PageReport | null {
    return this.last ? (JSON.parse(this.last) as PageReport) : null;
  }

  private wall(): number {
    return this.host.wallClock?.() ?? Date.now();
  }

  /**
   * The document's videos; those in open shadow roots too when none of the
   * document's own plays (a paused preview beside a player in a shadow root),
   * looked for at most every SHADOW_CHECK_MS.
   */
  private videos(): HTMLVideoElement[] {
    const light = [...this.host.doc.querySelectorAll('video')];
    if (light.some((v) => !v.paused)) return light;
    const t = this.host.now();
    if (t - this.shadowAt >= SHADOW_CHECK_MS) {
      this.shadowAt = t;
      this.shadowVideos = pageVideos(this.host.doc);
    }
    this.shadowVideos = this.shadowVideos.filter((v) => v.isConnected);
    return [...new Set([...light, ...this.shadowVideos])];
  }

  private network(): NetReport | null {
    const snap = this.net.snapshot();
    const s = snap.summary;
    if (s.requestCount === 0) return null;
    const e = evaluateNetwork(s, resolveNetworkGoal(this.goal, s.streamLive), snap.requests);
    const report = netReport(s, e.verdict.state, e.verdict.findings);
    return report && this.netWatch !== null ? { watch: this.netWatch, ...report } : report;
  }

  private flush(): void {
    if (!this.pending.length) return;
    this.agg.push(this.pending);
    this.pending = [];
  }

  /** Sends the reading when it changed since the last one sent, or always when `force`. */
  report(force: boolean): void {
    if (this.stopped) return;
    this.flush();
    let report: PageReport;
    if (!this.video) report = pageReport(this.page, null, 'waiting', []);
    else {
      const s = this.agg.summary();
      const e = evaluatePlayback(s, resolveGoal(this.goal, s.live));
      report = pageReport(this.page, s, e.verdict.state, e.verdict.findings);
    }
    report.network = this.network();
    const text = JSON.stringify(report);
    if (!force && text === this.last) return;
    this.last = text;
    this.host.send(report);
  }
}
