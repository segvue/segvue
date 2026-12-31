import type { NetRequest } from '@segvue/core';
import { ManifestBodies, TabOrder, type FetchText } from './manifest-bodies';
import { isStartOrder, keptWatch, parseRefetch, RESOURCES, type HubToPage, type NetWatch, type PageToHub } from './net-watch';
import { isPageReport, sitePattern, type BadgeReading } from './page-report';
import { Scope } from './scope';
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
  /** Owns all the port's work; its limits are the port's (RESOURCES), and it ends with the port. */
  scope: Scope;
  /** What the toolbar mark needs of the page's latest reading, and nothing else of it. */
  report: BadgeReading | null;
  /** The network watch started on this port; it never outlives it. */
  net: Running | null;
  /** The page's readings are taken one after another, in the order the page sent them. */
  chain: Promise<void>;
  /**
   * The starts the page began on this port and hasn't committed or aborted, each until it ends: removed only
   * when it does, never to make room, so an abort can't be forgotten while its start is still being checked.
   */
  starts: Map<string, Start>;
  /** The check a revoke made of the running watch, while it runs; another revoke meanwhile asks for one more after it. */
  revoking: Promise<string | null> | null;
  revokeAgain: boolean;
}

/** A network watch being started: checked with Chrome, then ready for the page to commit. */
interface Start {
  watch: NetWatch;
  /** Owns what the start holds; at the commit it goes on as the watch's. */
  scope: Scope;
  ready: boolean;
  /** Chrome's revokes counted when Chrome last confirmed the sites; a revoke since is checked again at the commit. */
  revokes: number;
  /** Requests of the tab that began after the watch's start time, kept until it is committed (passed on) or not (dropped). */
  held: NetRequest[];
  /** The playlists the page loaded before, on the watch's sites: read once at the commit, kept nowhere after. */
  seed: string[];
}

/** A network watch that runs, and the scope that owns what it holds. */
interface Running {
  watch: NetWatch;
  scope: Scope;
}

/** How many starts a port may have open at once, and Chrome checks it may have under way. */
export const OPEN_STARTS = RESOURCES.check.limit;

/** What a port holds, for tests: one entry per resource kind of RESOURCES. */
export interface Held {
  net: NetWatch | null;
  starts: Array<{ id: string; ready: boolean; held: number; seed: number }>;
  check: number;
  tracked: Array<string | null>;
}

/**
 * The background's side of the page watch. It keeps nothing beyond its
 * open ports: each tab has at most one, from its page's watch, and only
 * what arrives on that port counts. A network watch is started on a port
 * as a transaction the page commits (see PageToHub) and ends with it: when the page goes,
 * the port drops; when the worker stops, the page sees the port drop. So
 * nothing is stored, restored or told again, and a message from a page
 * that went can't reach the tab's page now. Every job a port's work waits
 * on runs through the scope that owns it (scope.ts).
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
    const net = this.conns.get(tabId)?.net;
    return net ? keptWatch(net.watch) : null;
  }

  /** How many starts the tab's port has open (begun, not yet committed or aborted). */
  opening(tabId: number): number {
    return this.conns.get(tabId)?.starts.size ?? 0;
  }

  /** How many Chrome checks the tab's port has under way. */
  checks(tabId: number): number {
    return this.conns.get(tabId)?.scope.running('check') ?? 0;
  }

  /** Everything the tab's port holds now, by resource kind (RESOURCES): for tests. */
  holding(tabId: number): Held {
    const conn = this.conns.get(tabId);
    return {
      net: conn?.net ? keptWatch(conn.net.watch) : null,
      starts: [...(conn?.starts.values() ?? [])].map((s) => ({ id: s.watch.id, ready: s.ready, held: s.held.length, seed: s.seed.length })),
      check: conn?.scope.running('check') ?? 0,
      tracked: this.tracker.watchesOf(tabId),
    };
  }

  /** A page watch opened its port, from the tab's top frame. It replaces any port the tab had (another page). */
  connect(port: HubPort, tabId: number): void {
    const old = this.conns.get(tabId);
    if (old) this.close(old, true);
    const scope = new Scope(null, { check: RESOURCES.check.limit });
    const conn: Connection = { tabId, port, scope, report: null, net: null, chain: Promise.resolve(), starts: new Map(), revoking: null, revokeAgain: false };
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
   * A port checks its watch once at a time; revokes that come meanwhile make one more check after it.
   */
  async revoked(): Promise<void> {
    this.permissions += 1;
    this.revokes += 1;
    const watched = [...this.conns.values()].filter((c) => c.net);
    const verdicts = await Promise.all(watched.map((c) => this.recheck(c)));
    const ended = watched.filter((c, i) => verdicts[i] !== null && c.net?.watch.id === verdicts[i]);
    for (const c of ended) this.end(c, c.net!.watch.id);
    ended.forEach((c) => {
      this.post(c, { type: 'netEnded', id: verdicts[watched.indexOf(c)]! });
      void this.badge(c);
    });
  }

  /**
   * Checks the port's running watch against Chrome after a revoke: the id of the watch to end, or null. One
   * check at a time per port, counted with the port's others; a watch that can't be checked (no room) ends.
   */
  private recheck(conn: Connection): Promise<string | null> {
    if (conn.revoking) {
      conn.revokeAgain = true;
      return conn.revoking;
    }
    const run = async (): Promise<string | null> => {
      do {
        conn.revokeAgain = false;
        const net = conn.net;
        if (!net) return null;
        const answer = net.scope.run('check', () => this.host.contains(net.watch.patterns).catch(() => false));
        const granted = answer ? await answer : false;
        if (conn.net !== net) return null;
        if (!granted) return net.watch.id;
      } while (conn.revokeAgain);
      return null;
    };
    const revoking = run().finally(() => {
      if (conn.revoking === revoking) conn.revoking = null;
    });
    conn.revoking = revoking;
    return revoking;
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
        return this.begin(conn, m.order);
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
  private begin(conn: Connection, order: unknown): void {
    if (!isStartOrder(order) || conn.starts.has(order.id)) return;
    // One watch per port; and a page that keeps starting while Chrome's checks hang gets no more of them.
    if (conn.net || conn.starts.size >= OPEN_STARTS || conn.scope.running('check') >= RESOURCES.check.limit) return this.post(conn, { type: 'netRefused', id: order.id });
    const watch = keptWatch(order);
    // Only addresses on the watch's own sites, however the page chose them.
    const seed = order.seed.filter((u) => watch.patterns.includes(sitePattern(u) ?? '')).slice(0, RESOURCES.seed.limit);
    const start: Start = { watch, scope: new Scope(conn.scope), ready: false, revokes: 0, held: [], seed };
    start.scope.onEnd(() => {
      this.tracker.dropWatch(conn.tabId, watch.id);
      start.held = [];
      start.seed = [];
    });
    conn.starts.set(watch.id, start);
    void this.check(conn, start);
  }

  /** Chrome's grant for the start's sites. It holds only if no permission changed while it was asked; otherwise it is asked again. */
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
      const answer = start.scope.run('check', () => this.host.contains(start.watch.patterns).catch(() => false));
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
    // The start's scope goes on as the watch's: what it holds now is the watch's, and ends with it.
    const net: Running = { watch: start.watch, scope: start.scope };
    net.scope.onEnd(() => {
      this.order.drop(conn.tabId);
      this.bodies.dropTab(conn.tabId);
    });
    conn.net = net;
    const held = start.held;
    const seed = start.seed;
    start.held = [];
    start.seed = [];
    this.keepAwake();
    this.post(conn, { type: 'netOk', id });
    void this.badge(conn);
    for (const r of held) void this.passOn(conn.tabId, r, id);
    void this.readSeed(conn, net, seed);
  }

  /**
   * The playlists the page loaded before the watch, read again once (as the setting allows) and passed on as
   * seeds: the page won't load a VOD playlist or a live stream's multivariant one again, and without them the
   * renditions received can't be told. A copy that can't be had is left out. They go through the watch's own
   * queue, so they end with it, and the addresses are kept nowhere once read.
   */
  private async readSeed(conn: Connection, net: Running, urls: string[]): Promise<void> {
    if (!urls.length) return;
    await this.settingRead;
    if (!this.refetch || conn.net !== net) return;
    const { id, since } = net.watch;
    for (const url of urls) {
      const r: NetRequest = { url, status: 200, mimeType: '', startedAt: since, time: 0, timings: {}, bytes: 0, bytesUnknown: true, seed: true };
      this.order.run(conn.tabId, this.bodies.withBody(r, conn.tabId), (got) => {
        if (got.content !== undefined && this.wanted(conn, got, id)) this.post(conn, { type: 'request', watch: id, request: got });
      });
    }
  }

  /** The page aborts a start (it ends, whatever stage it is at), or ends the watch that runs. */
  private abort(conn: Connection, id: string): void {
    const running = conn.net?.watch.id === id;
    this.end(conn, id);
    if (running) void this.badge(conn);
  }

  /** The start ends without a watch, and the page is told. */
  private refuse(conn: Connection, id: string): void {
    this.end(conn, id);
    this.post(conn, { type: 'netRefused', id });
  }

  /** The watch a tab's new requests belong to: the one running, or else the latest start open. */
  private attributed(tabId: number): string | null {
    const conn = this.conns.get(tabId);
    if (!conn) return null;
    if (conn.net) return conn.net.watch.id;
    let last: string | null = null;
    for (const id of conn.starts.keys()) last = id;
    return last;
  }

  /**
   * A start or a running watch ends here, by whatever way it ends (committed elsewhere, aborted, refused,
   * revoked, the port gone): its scope ends, and everything it holds goes with it (see begin and commit).
   * Safe to call again.
   */
  private end(conn: Connection, id: string): void {
    const start = conn.starts.get(id);
    if (start) {
      conn.starts.delete(id);
      start.scope.end();
    }
    if (conn.net?.watch.id !== id) return;
    const net = conn.net;
    conn.net = null;
    net.scope.end();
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
    if (conn.net) this.end(conn, conn.net.watch.id);
    conn.scope.end();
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
    const { text, color } = badgeOf(conn.net?.watch.id ?? null, conn.report);
    await this.host.badge(conn.tabId, text, color).catch(() => undefined);
  }

  /** Whether a request belongs to the network watch on the tab's port now, and began after it started. */
  private wanted(conn: Connection | undefined, request: NetRequest, watch: string): conn is Connection {
    return !!conn && this.current(conn) && conn.net?.watch.id === watch && request.startedAt >= conn.net.watch.since;
  }

  private async passOn(tabId: number, request: NetRequest, watch: string): Promise<void> {
    const conn = this.conns.get(tabId);
    // A start not committed yet keeps its requests here, and does nothing with them.
    const start = conn && this.current(conn) ? conn.starts.get(watch) : undefined;
    if (start) {
      if (request.startedAt >= start.watch.since && start.held.length < RESOURCES.held.limit) start.held.push(request);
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
