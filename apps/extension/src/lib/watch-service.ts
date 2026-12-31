import type { NetRequest } from '@segvue/core';
import { ManifestBodies, TabOrder, type FetchText } from './manifest-bodies';
import { isStartOrder, keptWatch, parseRefetch, RESOURCES, type HubToPage, type NetWatch, type PageToHub, type StartOrder } from './net-watch';
import { isPageReport, sitePattern, type BadgeReading } from './page-report';
import { attributedTo, OPEN_STARTS, PORT_NET, portStep, type PortEffect, type PortInput, type PortNet } from './port-machine';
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
  /** The page's readings are taken one after another, in the order the page sent them. */
  chain: Promise<void>;
  /** The port's starts and watch: the state machine's (port-machine.ts). */
  state: PortNet;
  /** What each start or watch holds, by its id, until it ends. */
  held: Map<string, Holding>;
  /** Called when a revoke's check of the running watch is over. */
  revokeDone: Array<() => void>;
}

/** What one start or watch holds: owned by its scope, which goes on as the watch's at the commit. */
interface Holding {
  scope: Scope;
  /** Requests of the tab that began after the watch's start time, kept until it is committed (passed on) or not (dropped). */
  requests: NetRequest[];
  /** The playlists the page loaded before, on the watch's sites: read once at the commit, kept nowhere after. */
  seed: string[];
}

export { OPEN_STARTS };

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
 * that went can't reach the tab's page now. The rules of a port's starts
 * and watch are its state machine's (port-machine.ts); this class feeds it
 * every input and runs what it gives back, every job through the scope that
 * owns it (scope.ts).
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
  /** Inputs waiting their turn: one at a time, each with all it gives back, in the order they came. */
  private readonly inputs: Array<[Connection, PortInput]> = [];
  private taking = false;

  constructor(private readonly host: WatchHost) {
    this.bodies = new ManifestBodies(host.fetchText);
    this.tracker = new RequestTracker(
      (tabId, request, watch) => void this.passOn(tabId, request, watch),
      (tabId) => {
        const conn = this.conns.get(tabId);
        return conn ? attributedTo(conn.state) : null;
      },
    );
    // Copies are fetched only once the setting was read, and not when it can't be.
    this.settingRead = host.setting().then(
      (raw) => void (!this.refetchSet && (this.refetch = parseRefetch(raw))),
      () => undefined,
    );
  }

  /** The network watch running on the tab's port now, if any. */
  watching(tabId: number): NetWatch | null {
    const net = this.conns.get(tabId)?.state.net;
    return net ? keptWatch(net) : null;
  }

  /** How many starts the tab's port has open (begun, not yet committed or aborted). */
  opening(tabId: number): number {
    return this.conns.get(tabId)?.state.starts.length ?? 0;
  }

  /** How many Chrome checks the tab's port has under way. */
  checks(tabId: number): number {
    return this.conns.get(tabId)?.scope.running('check') ?? 0;
  }

  /** Everything the tab's port holds now, by resource kind (RESOURCES): for tests. */
  holding(tabId: number): Held {
    const conn = this.conns.get(tabId);
    return {
      net: conn?.state.net ? keptWatch(conn.state.net) : null,
      starts: (conn?.state.starts ?? []).map((s) => {
        const h = conn!.held.get(s.watch.id);
        return { id: s.watch.id, ready: s.stage === 'ready', held: h?.requests.length ?? 0, seed: h?.seed.length ?? 0 };
      }),
      check: conn?.scope.running('check') ?? 0,
      tracked: this.tracker.watchesOf(tabId),
    };
  }

  /** A page watch opened its port, from the tab's top frame. It replaces any port the tab had (another page). */
  connect(port: HubPort, tabId: number): void {
    const old = this.conns.get(tabId);
    if (old) this.close(old, true);
    const scope = new Scope(null, { check: RESOURCES.check.limit });
    const conn: Connection = { tabId, port, scope, report: null, chain: Promise.resolve(), state: PORT_NET, held: new Map(), revokeDone: [] };
    this.conns.set(tabId, conn);
    port.onMessage.addListener((m) => this.fromPage(conn, m as PageToHub));
    port.onDisconnect.addListener(() => this.close(conn, false));
  }

  /** The page's latest reading as kept here (only what the mark needs). */
  reading(tabId: number): BadgeReading | null {
    return this.conns.get(tabId)?.report ?? null;
  }

  /**
   * Chrome took sites back: every network watch whose sites aren't all granted any more ends. A start being
   * checked checks again, and one ready for its commit is checked again then. A port checks its watch once at
   * a time; revokes that come meanwhile make one more check after it. Done once every port's check is over.
   */
  async revoked(): Promise<void> {
    this.permissions += 1;
    this.revokes += 1;
    const waits: Promise<void>[] = [];
    for (const conn of [...this.conns.values()]) {
      if (!conn.state.net) continue;
      waits.push(new Promise<void>((resolve) => conn.revokeDone.push(resolve)));
      this.dispatch(conn, { type: 'revoked' });
    }
    await Promise.all(waits);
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

  /** One input to a port's state machine; inputs that come while one is taken wait their turn. */
  private dispatch(conn: Connection, input: PortInput): void {
    this.inputs.push([conn, input]);
    if (this.taking) return;
    this.taking = true;
    try {
      for (let next = this.inputs.shift(); next; next = this.inputs.shift()) this.take(...next);
    } finally {
      this.taking = false;
    }
  }

  private take(conn: Connection, input: PortInput): void {
    if (!this.current(conn)) return;
    const step = portStep(conn.state, input, { permissions: this.permissions, revokes: this.revokes, checks: conn.scope.running('check') });
    conn.state = step.state;
    for (const effect of step.effects) this.apply(conn, effect);
    if (!conn.state.revoking) this.revokeOver(conn);
  }

  private revokeOver(conn: Connection): void {
    for (const done of conn.revokeDone.splice(0)) done();
  }

  private apply(conn: Connection, effect: PortEffect): void {
    switch (effect.type) {
      case 'post':
        this.post(conn, effect.message);
        return;
      case 'opened':
        this.open(conn, effect.order);
        return;
      case 'check': {
        const { id, patterns, seen } = effect;
        const job = conn.held.get(id)?.scope.run('check', () => this.host.contains(patterns).catch(() => false));
        if (!job) return this.dispatch(conn, { type: 'checked', id, granted: false, seen, room: false });
        void job.then((granted) => this.dispatch(conn, { type: 'checked', id, granted, seen, room: true }));
        return;
      }
      case 'recheck': {
        const { id, patterns } = effect;
        const job = conn.held.get(id)?.scope.run('check', () => this.host.contains(patterns).catch(() => false));
        if (!job) return this.dispatch(conn, { type: 'rechecked', id, granted: false });
        void job.then((granted) => this.dispatch(conn, { type: 'rechecked', id, granted }));
        return;
      }
      case 'committed':
        return this.begun(conn, effect.id);
      case 'ended': {
        const h = conn.held.get(effect.id);
        conn.held.delete(effect.id);
        h?.scope.end();
        if (effect.running) {
          this.keepAwake();
          void this.badge(conn);
        }
        return;
      }
    }
  }

  /** A start was taken down: what it holds is made, owned by its scope. */
  private open(conn: Connection, order: StartOrder): void {
    const watch = keptWatch(order);
    // Only addresses on the watch's own sites, however the page chose them.
    const seed = order.seed.filter((u) => watch.patterns.includes(sitePattern(u) ?? '')).slice(0, RESOURCES.seed.limit);
    const h: Holding = { scope: new Scope(conn.scope), requests: [], seed };
    h.scope.onEnd(() => {
      this.tracker.dropWatch(conn.tabId, watch.id);
      h.requests = [];
      h.seed = [];
    });
    conn.held.set(watch.id, h);
  }

  /** The start goes on as the running watch: its scope is the watch's, and what it held is passed on. */
  private begun(conn: Connection, id: string): void {
    const h = conn.held.get(id);
    if (!h) return;
    h.scope.onEnd(() => {
      this.order.drop(conn.tabId);
      this.bodies.dropTab(conn.tabId);
    });
    const requests = h.requests;
    const seed = h.seed;
    h.requests = [];
    h.seed = [];
    this.keepAwake();
    void this.badge(conn);
    for (const r of requests) void this.passOn(conn.tabId, r, id);
    void this.readSeed(conn, id, seed);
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
        if (isStartOrder(m.order)) this.dispatch(conn, { type: 'begin', order: m.order });
        return;
      case 'netCommit':
        if (typeof m.id === 'string') this.dispatch(conn, { type: 'commit', id: m.id });
        return;
      case 'netStop':
        if (typeof m.id === 'string') this.dispatch(conn, { type: 'abort', id: m.id });
        return;
    }
  }

  private async read(conn: Connection, report: unknown): Promise<void> {
    if (!this.current(conn) || !isPageReport(report)) return;
    conn.report = badgeReading(report);
    return this.badge(conn);
  }

  /**
   * The playlists the page loaded before the watch, read again once (as the setting allows) and passed on as
   * seeds: the page won't load a VOD playlist or a live stream's multivariant one again, and without them the
   * renditions received can't be told. A copy that can't be had is left out. They go through the watch's own
   * queue, so they end with it, and the addresses are kept nowhere once read.
   */
  private async readSeed(conn: Connection, id: string, urls: string[]): Promise<void> {
    if (!urls.length) return;
    await this.settingRead;
    const net = conn.state.net;
    if (!this.refetch || !this.current(conn) || net?.id !== id) return;
    for (const url of urls) {
      const r: NetRequest = { url, status: 200, mimeType: '', startedAt: net.since, time: 0, timings: {}, bytes: 0, bytesUnknown: true, seed: true };
      this.order.run(conn.tabId, this.bodies.withBody(r, conn.tabId), (got) => {
        if (got.content !== undefined && this.wanted(conn, got, id)) this.post(conn, { type: 'request', watch: id, request: got });
      });
    }
  }

  /** The worker is kept running exactly while some port has a network watch. */
  private keepAwake(): void {
    const on = [...this.conns.values()].some((c) => c.state.net);
    if (on === this.awakeNow) return;
    this.awakeNow = on;
    this.host.awake(on);
  }

  /** The port is done with: dropped by the page or Chrome, or replaced. Safe to call more than once. */
  private close(conn: Connection, disconnect: boolean): void {
    if (!this.current(conn)) return;
    this.conns.delete(conn.tabId);
    // Everything every start and the watch held goes with the port's scope.
    conn.state = PORT_NET;
    conn.held.clear();
    conn.scope.end();
    this.revokeOver(conn);
    this.keepAwake();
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
    const { text, color } = badgeOf(conn.state.net?.id ?? null, conn.report);
    await this.host.badge(conn.tabId, text, color).catch(() => undefined);
  }

  /** Whether a request belongs to the network watch on the tab's port now, and began after it started. */
  private wanted(conn: Connection | undefined, request: NetRequest, watch: string): conn is Connection {
    return !!conn && this.current(conn) && conn.state.net?.id === watch && request.startedAt >= conn.state.net.since;
  }

  private async passOn(tabId: number, request: NetRequest, watch: string): Promise<void> {
    const conn = this.conns.get(tabId);
    // A start not committed yet keeps its requests here, and does nothing with them.
    const start = conn && this.current(conn) ? conn.state.starts.find((s) => s.watch.id === watch) : undefined;
    if (start) {
      const h = conn!.held.get(watch);
      if (h && request.startedAt >= start.watch.since && h.requests.length < RESOURCES.held.limit) h.requests.push(request);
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
