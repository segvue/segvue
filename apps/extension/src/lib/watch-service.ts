import type { NetRequest } from '@segvue/core';
import { ManifestBodies, TabOrder, type FetchText } from './manifest-bodies';
import { isNetWatch, parseRefetch, type HubToPage, type NetWatch, type PageToHub } from './net-watch';
import { isPageReport, type BadgeReading } from './page-report';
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
  /** The port's messages are taken one after another, in the order the page sent them. */
  chain: Promise<void>;
  /** Network watches the page took back; a start among them is never begun, even if Chrome's check is under way. */
  stopped: Set<string>;
}

/** How many taken-back starts a port remembers. */
const STOPPED_KEPT = 16;

/**
 * The background's side of the page watch. It keeps nothing beyond its
 * open ports: each tab has at most one, from its page's watch, and only
 * what arrives on that port counts. A network watch is started on a port
 * (once Chrome confirms its sites) and ends with it: when the page goes,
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
  private awakeNow = false;

  constructor(private readonly host: WatchHost) {
    this.bodies = new ManifestBodies(host.fetchText);
    this.tracker = new RequestTracker(
      (tabId, request, watch) => void this.passOn(tabId, request, watch),
      (tabId) => this.conns.get(tabId)?.net?.id ?? null,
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

  /** A page watch opened its port, from the tab's top frame. It replaces any port the tab had (another page). */
  connect(port: HubPort, tabId: number): void {
    const old = this.conns.get(tabId);
    if (old) this.close(old, true);
    const conn: Connection = { tabId, port, report: null, net: null, chain: Promise.resolve(), stopped: new Set() };
    this.conns.set(tabId, conn);
    port.onMessage.addListener((m) => {
      // A stop is taken at once, not after the start it takes back, which may still wait for Chrome's check (EVALUATION 37).
      const stop = m as { type?: unknown; id?: unknown } | null;
      if (stop?.type === 'netStop' && typeof stop.id === 'string') return this.stopNow(conn, stop.id);
      conn.chain = conn.chain.then(() => this.fromPage(conn, m as PageToHub)).catch(() => undefined);
    });
    port.onDisconnect.addListener(() => this.close(conn, false));
  }

  /** The page's latest reading as kept here (only what the mark needs). */
  reading(tabId: number): BadgeReading | null {
    return this.conns.get(tabId)?.report ?? null;
  }

  /** Chrome took sites back: every network watch whose sites aren't all granted any more ends, all of them before anything else. A start being checked now checks again. */
  async revoked(): Promise<void> {
    this.permissions += 1;
    const watched = [...this.conns.values()].filter((c) => c.net);
    const ids = watched.map((c) => c.net!.id);
    const checks = await Promise.all(watched.map((c) => this.host.contains(c.net!.patterns).catch(() => false)));
    const ended = watched.filter((c, i) => !checks[i] && c.net?.id === ids[i]);
    for (const c of ended) this.endNet(c);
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

  private async fromPage(conn: Connection, m: PageToHub): Promise<void> {
    if (!this.current(conn) || !m || typeof m !== 'object') return;
    switch (m.type) {
      case 'report':
        if (!isPageReport(m.report)) return;
        conn.report = badgeReading(m.report);
        return this.badge(conn);
      case 'net': {
        const watch = m.watch;
        if (isNetWatch(watch) && conn.stopped.has(watch.id)) return;
        if (!isNetWatch(watch) || conn.net) {
          if (isNetWatch(watch)) this.post(conn, { type: 'netRefused', id: watch.id });
          return;
        }
        // Chrome's answer holds only if no permission changed while it was asked; otherwise it is asked again.
        let granted = false;
        for (let tries = 0; tries < 3; tries += 1) {
          const seen = this.permissions;
          granted = await this.host.contains(watch.patterns).catch(() => false);
          // The port may have dropped, or another watch started, while Chrome was asked.
          if (!this.current(conn) || conn.net || conn.stopped.has(watch.id)) return;
          if (seen === this.permissions) break;
          // Permissions that keep changing: no start; the person can ask again.
          granted = false;
        }
        if (!granted) return this.post(conn, { type: 'netRefused', id: watch.id });
        conn.net = { id: watch.id, patterns: [...watch.patterns], since: watch.since };
        this.keepAwake();
        this.post(conn, { type: 'netOk', id: watch.id });
        return this.badge(conn);
      }
      case 'netStop':
        return;
    }
  }

  /** The page took a network watch back: ended if it runs, and never begun if its start is still being checked. */
  private stopNow(conn: Connection, id: string): void {
    if (!this.current(conn)) return;
    conn.stopped.add(id);
    while (conn.stopped.size > STOPPED_KEPT) conn.stopped.delete(conn.stopped.values().next().value as string);
    if (conn.net?.id === id) {
      this.endNet(conn);
      void this.badge(conn);
    }
  }

  /** The network watch ends here: its requests, the copies on their way and those waiting go. */
  private endNet(conn: Connection): void {
    if (!conn.net) return;
    conn.net = null;
    this.tracker.dropTab(conn.tabId);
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
    this.endNet(conn);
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
    if (!this.wanted(conn, request, watch)) return;
    await this.settingRead;
    if (!this.wanted(conn, request, watch)) return;
    this.order.run(tabId, this.refetch ? this.bodies.withBody(request, tabId) : Promise.resolve(request), (r) => {
      // Checked again: the copy took a while, and the port or its watch may have gone meanwhile.
      if (this.wanted(conn, r, watch)) this.post(conn, { type: 'request', watch, request: r });
    });
  }
}
