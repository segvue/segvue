import type { NetRequest } from '@segvue/core';
import { ManifestBodies, TabOrder, type FetchText } from './manifest-bodies';
import { isNetWatch, parseRefetch, type HubToPage, type NetWatch, type PageToHub } from './net-watch';
import { isPageReport, sitePattern, type BadgeReading } from './page-report';
import { badgeOf, badgeReading } from './tab-watch';
import { RequestTracker } from './web-requests';

/** The background's end of a page watch's port (chrome.runtime.Port, or a fake in tests). */
export interface HubPort {
  postMessage(message: HubToPage): void;
  disconnect(): void;
  onMessage: { addListener(callback: (message: unknown) => void): void };
  onDisconnect: { addListener(callback: () => void): void };
}

/** The parts of the extension APIs the background's watch needs, so tests can pass fakes. */
export interface WatchHost {
  /** The stored refetch setting, raw. */
  setting(): Promise<unknown>;
  /** Whether Chrome grants all these site patterns now. */
  contains(patterns: string[]): Promise<boolean>;
  badge(tabId: number, text: string, color: string): Promise<void>;
  fetchText: FetchText;
  /**
   * Keeps the worker running (on) while a network watch runs, or lets it stop (off). Chrome stops an idle
   * worker after 30 s, and that would end the watch: the page can't prevent it, because Chrome runs a
   * background tab's timers once a minute after a few minutes (EVALUATION 36).
   */
  awake(on: boolean): void;
}

/** One page watch's port, the tab's only one. */
interface Connection {
  tabId: number;
  port: HubPort;
  /** What the toolbar mark needs of the page's latest reading, and nothing else of it. */
  report: BadgeReading | null;
  /** The network watch started on this port; it never outlives it. */
  net: NetWatch | null;
  /** The page's readings are taken one after another, in the order the page sent them. */
  chain: Promise<void>;
  /**
   * The starts the page began on this port and hasn't committed or aborted, each until it ends: removed only
   * when it does, never to make room, so an abort can't be forgotten while its start is still being checked.
   */
  starts: Map<string, Start>;
  /** Chrome checks running for this port, every one counted until it returns (see ask). */
  checking: number;
}

/** A network watch being started: checked with Chrome, then ready for the page to commit. */
interface Start {
  watch: NetWatch;
  ready: boolean;
  /** Chrome's revokes counted when Chrome last confirmed the sites; a revoke since is checked again at the commit. */
  revokes: number;
  /** Requests of the tab that began after the watch's start time, kept until it is committed (passed on) or not (dropped). */
  held: NetRequest[];
}

/** How many starts a port may have open, and Chrome checks under way, at once; a start (or a commit's check) beyond either is refused. */
export const OPEN_STARTS = 4;
/** How many requests a start keeps until it is committed. */
const HELD_KEPT = 200;

/**
 * The background's side of the page watch. It keeps nothing beyond its
 * open ports: each tab has at most one, from its page's watch, and only
 * what arrives on that port counts. A network watch is started on a port
 * as a transaction the page commits (see PageToHub) and ends with it: when the page goes,
 * the port drops; when the worker stops, the page sees the port drop. So
 * nothing is stored, restored or told again, and a message from a page
 * that went can't reach the tab's page now.
 */
export class WatchService {
  private readonly conns = new Map<number, Connection>();
  private refetch = false;
  private refetchSet = false;
  private readonly settingRead: Promise<void>;
  readonly tracker: RequestTracker;
  private readonly bodies: ManifestBodies;
  private readonly order = new TabOrder();
  /** Counts Chrome's permission changes, so a check that a change overtook is made again. */
  private permissions = 0;
  /** Counts Chrome taking sites back, so a start Chrome confirmed before a revoke is checked again when committed. */
  private revokes = 0;
  private awakeNow = false;

  constructor(private readonly host: WatchHost) {
    this.bodies = new ManifestBodies(host.fetchText);
    this.tracker = new RequestTracker(
      (tabId, request, watch) => void this.passOn(tabId, request, watch),
      (tabId) => this.attributed(tabId),
    );
    // Copies are fetched only once the setting was read, and not when it can't be.
    this.settingRead = host.setting().then(
      (raw) => void (!this.refetchSet && (this.refetch = parseRefetch(raw))),
      () => undefined,
    );
  }

  /** The network watch running on the tab's port now, if any. */
  watching(tabId: number): NetWatch | null {
    return this.conns.get(tabId)?.net ?? null;
  }

  /** How many starts the tab's port has open (begun, not yet committed or aborted). */
  opening(tabId: number): number {
    return this.conns.get(tabId)?.starts.size ?? 0;
  }

  /** How many Chrome checks the tab's port has under way. */
  checks(tabId: number): number {
    return this.conns.get(tabId)?.checking ?? 0;
  }

  /** A page watch opened its port, from the tab's top frame. It replaces any port the tab had (another page). */
  connect(port: HubPort, tabId: number): void {
    const old = this.conns.get(tabId);
    if (old) this.close(old, true);
    const conn: Connection = { tabId, port, report: null, net: null, chain: Promise.resolve(), starts: new Map(), checking: 0 };
    this.conns.set(tabId, conn);
    port.onMessage.addListener((m) => this.fromPage(conn, m as PageToHub));
    port.onDisconnect.addListener(() => this.close(conn, false));
  }

  /** The page's latest reading as kept here (only what the mark needs). */
  reading(tabId: number): BadgeReading | null {
    return this.conns.get(tabId)?.report ?? null;
  }

  /**
   * Chrome took sites back: every network watch whose sites aren't all granted any more ends, all of them
   * before anything else. A start being checked checks again, and one ready for its commit is checked again then.
   */
  async revoked(): Promise<void> {
    this.permissions += 1;
    this.revokes += 1;
    const watched = [...this.conns.values()].filter((c) => c.net);
    const ids = watched.map((c) => c.net!.id);
    const checks = await Promise.all(watched.map((c) => this.host.contains(c.net!.patterns).catch(() => false)));
    const ended = watched.filter((c, i) => !checks[i] && c.net?.id === ids[i]);
    for (const c of ended) this.end(c, c.net!.id);
    for (const c of ended) {
      this.post(c, { type: 'netEnded', id: ids[watched.indexOf(c)]! });
      void this.badge(c);
    }
  }

  /** Chrome granted sites: a page still asking for them starts its watch (the popup may have closed during the prompt). */
  granted(): void {
    this.permissions += 1;
    for (const c of [...this.conns.values()]) this.post(c, { type: 'granted' });
  }

  /** The refetch setting changed. */
  setting(raw: unknown): void {
    this.refetch = parseRefetch(raw);
    this.refetchSet = true;
  }

  /** A message on the port; a port Chrome already closed throws, and its own drop is on its way. */
  private post(conn: Connection, message: HubToPage): void {
    try {
      conn.port.postMessage(message);
    } catch {
      this.close(conn, false);
    }
  }

  private current(conn: Connection): boolean {
    return this.conns.get(conn.tabId) === conn;
  }

  /** One message from the page. A start's steps are taken as they arrive; readings, in order, after one another. */
  private fromPage(conn: Connection, m: PageToHub): void {
    if (!this.current(conn) || !m || typeof m !== 'object') return;
    switch (m.type) {
      case 'report':
        conn.chain = conn.chain.then(() => this.read(conn, m.report)).catch(() => undefined);
        return;
      case 'net':
        return this.begin(conn, m.watch);
      case 'netCommit':
        if (typeof m.id === 'string') void this.commit(conn, m.id);
        return;
      case 'netStop':
        if (typeof m.id === 'string') this.abort(conn, m.id);
        return;
    }
  }

  private async read(conn: Connection, report: unknown): Promise<void> {
    if (!this.current(conn) || !isPageReport(report)) return;
    conn.report = badgeReading(report);
    return this.badge(conn);
  }

  /** The start is still open on the port now. */
  private open(conn: Connection, start: Start): boolean {
    return this.current(conn) && conn.starts.get(start.watch.id) === start;
  }

  /** The page began a start: it is taken down at once, then Chrome is checked. */
  private begin(conn: Connection, watch: unknown): void {
    if (!isNetWatch(watch) || conn.starts.has(watch.id)) return;
    // One watch per port; and a page that keeps starting while Chrome's checks hang gets no more of them.
    if (conn.net || conn.starts.size >= OPEN_STARTS || conn.checking >= OPEN_STARTS) return this.post(conn, { type: 'netRefused', id: watch.id });
    const start: Start = { watch: { id: watch.id, patterns: [...watch.patterns], since: watch.since, ...(watch.seed ? { seed: [...watch.seed] } : {}) }, ready: false, revokes: 0, held: [] };
    conn.starts.set(watch.id, start);
    void this.check(conn, start);
  }

  /** Chrome's grant for the start's sites. It holds only if no permission changed while Chrome was asked; otherwise it is asked again. */
  private async check(conn: Connection, start: Start): Promise<void> {
    if (!(await this.confirm(conn, start))) return;
    start.ready = true;
    this.post(conn, { type: 'netReady', id: start.watch.id });
  }

  /**
   * Whether Chrome grants the start's sites, refusing it if not. Chrome's answer holds only if no permission
   * changed while it was asked; otherwise it is asked again. False too when the start was aborted meanwhile.
   */
  private async confirm(conn: Connection, start: Start): Promise<boolean> {
    let granted = false;
    for (let tries = 0; tries < 3; tries += 1) {
      const seen = this.permissions;
      const revokes = this.revokes;
      const answer = this.ask(conn, start.watch.patterns);
      // No room for another check on this port: the start is refused.
      if (!answer) break;
      granted = await answer;
      // Aborted, the port gone, while Chrome was asked: nothing more to do.
      if (!this.open(conn, start)) return false;
      start.revokes = revokes;
      if (seen === this.permissions) break;
      // Permissions that keep changing: no start; the person can ask again.
      granted = false;
    }
    if (granted && !conn.net) return true;
    this.refuse(conn, start.watch.id);
    return false;
  }

  /**
   * The page commits a start it was told is ready: the watch runs from now, and what it held is passed on.
   * If Chrome took sites back since it confirmed the start's, it is confirmed again first.
   */
  private async commit(conn: Connection, id: string): Promise<void> {
    const start = conn.starts.get(id);
    if (!start?.ready || conn.net) return this.refuse(conn, id);
    if (start.revokes !== this.revokes && !(await this.confirm(conn, start))) return;
    if (!this.open(conn, start) || conn.net) return;
    conn.starts.delete(id);
    // The start's id carries on as the watch's: what it holds now is the watch's, and ends with it.
    conn.net = start.watch;
    this.keepAwake();
    this.post(conn, { type: 'netOk', id });
    void this.badge(conn);
    for (const r of start.held) void this.passOn(conn.tabId, r, id);
    void this.seed(conn, start.watch);
  }

  /**
   * The playlists the page loaded before the watch, read again once (as the setting allows) and passed on as
   * seeds: the page won't load a VOD playlist or a live stream's multivariant one again, and without them the
   * renditions received can't be told. Only addresses on the watch's granted sites; a copy that can't be had is
   * left out. They go through the watch's own queue, so they end with it.
   */
  private async seed(conn: Connection, watch: NetWatch): Promise<void> {
    const urls = (watch.seed ?? []).filter((u) => watch.patterns.includes(sitePattern(u) ?? ''));
    if (!urls.length) return;
    await this.settingRead;
    if (!this.refetch || conn.net?.id !== watch.id || !this.current(conn)) return;
    for (const url of urls) {
      const r: NetRequest = { url, status: 200, mimeType: '', startedAt: watch.since, time: 0, timings: {}, bytes: 0, bytesUnknown: true, seed: true };
      this.order.run(conn.tabId, this.bodies.withBody(r, conn.tabId), (got) => {
        if (got.content !== undefined && this.wanted(conn, got, watch.id)) this.post(conn, { type: 'request', watch: watch.id, request: got });
      });
    }
  }

  /** The page aborts a start (it ends, whatever stage it is at), or ends the watch that runs. */
  private abort(conn: Connection, id: string): void {
    const running = conn.net?.id === id;
    this.end(conn, id);
    if (running) void this.badge(conn);
  }

  /** The start ends without a watch, and the page is told. */
  private refuse(conn: Connection, id: string): void {
    this.end(conn, id);
    this.post(conn, { type: 'netRefused', id });
  }

  /**
   * A Chrome check for this port, or null when the port already has OPEN_STARTS under way. Every check a
   * port makes goes through here, and counts until it returns, whether or not anything still waits for it.
   */
  private ask(conn: Connection, patterns: string[]): Promise<boolean> | null {
    if (conn.checking >= OPEN_STARTS) return null;
    conn.checking += 1;
    return this.host
      .contains(patterns)
      .catch(() => false)
      .finally(() => (conn.checking -= 1));
  }

  /** The watch a tab's new requests belong to: the one running, or else the latest start open. */
  private attributed(tabId: number): string | null {
    const conn = this.conns.get(tabId);
    if (!conn) return null;
    if (conn.net) return conn.net.id;
    let last: string | null = null;
    for (const id of conn.starts.keys()) last = id;
    return last;
  }

  /**
   * A start or a running watch ends here, by whatever way it ends (committed elsewhere, aborted, refused,
   * revoked, the port gone): everything it holds goes with it, at once. Its requests still on their way, those
   * it kept for its commit, and for a running watch the copies being fetched and those waiting. Safe to call again.
   */
  private end(conn: Connection, id: string): void {
    conn.starts.delete(id);
    this.tracker.dropWatch(conn.tabId, id);
    if (conn.net?.id !== id) return;
    conn.net = null;
    this.order.drop(conn.tabId);
    this.bodies.dropTab(conn.tabId);
    this.keepAwake();
  }

  /** The worker is kept running exactly while some port has a network watch. */
  private keepAwake(): void {
    const on = [...this.conns.values()].some((c) => c.net);
    if (on === this.awakeNow) return;
    this.awakeNow = on;
    this.host.awake(on);
  }

  /** The port is done with: dropped by the page or Chrome, or replaced. Safe to call more than once. */
  private close(conn: Connection, disconnect: boolean): void {
    if (!this.current(conn)) return;
    this.conns.delete(conn.tabId);
    for (const id of [...conn.starts.keys()]) this.end(conn, id);
    if (conn.net) this.end(conn, conn.net.id);
    // Whatever the tab's requests were kept for, nothing on this port wants them now.
    this.tracker.dropTab(conn.tabId);
    // Chrome doesn't tell the side that disconnects; this side does its part here.
    if (disconnect) {
      try {
        conn.port.disconnect();
      } catch {
        // Already closed.
      }
    }
    void this.host.badge(conn.tabId, '', '').catch(() => undefined);
  }

  private async badge(conn: Connection): Promise<void> {
    if (!this.current(conn)) return;
    const { text, color } = badgeOf(conn.net?.id ?? null, conn.report);
    await this.host.badge(conn.tabId, text, color).catch(() => undefined);
  }

  /** Whether a request belongs to the network watch on the tab's port now, and began after it started. */
  private wanted(conn: Connection | undefined, request: NetRequest, watch: string): conn is Connection {
    return !!conn && this.current(conn) && conn.net?.id === watch && request.startedAt >= conn.net.since;
  }

  private async passOn(tabId: number, request: NetRequest, watch: string): Promise<void> {
    const conn = this.conns.get(tabId);
    // A start not committed yet keeps its requests here, and does nothing with them.
    const start = conn && this.current(conn) ? conn.starts.get(watch) : undefined;
    if (start) {
      if (request.startedAt >= start.watch.since && start.held.length < HELD_KEPT) start.held.push(request);
      return;
    }
    if (!this.wanted(conn, request, watch)) return;
    await this.settingRead;
    if (!this.wanted(conn, request, watch)) return;
    this.order.run(tabId, this.refetch ? this.bodies.withBody(request, tabId) : Promise.resolve(request), (r) => {
      // Checked again: the copy took a while, and the port or its watch may have gone meanwhile.
      if (this.wanted(conn, r, watch)) this.post(conn, { type: 'request', watch, request: r });
    });
  }
}
