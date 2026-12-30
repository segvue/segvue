import type { NetRequest } from '@segvue/core';
import { ManifestBodies, TabOrder, type FetchText } from './manifest-bodies';
import { NET_ENDED, parseRefetch, STOP_WATCH, WATCH_PING, type NetWatchMessage } from './net-watch';
import { NET_REQUEST, PAGE_REPORT_PREFIX, pageReportKey, type PageReport } from './page-report';
import { badgeOf, parseRecord, step, TAB_PREFIX, tabKey, watchId, type Effect, type TabEvent, type TabRecord } from './tab-watch';
import { RequestTracker } from './web-requests';

/** The parts of the extension APIs the background's watch needs, so tests can pass fakes (failures and delays included). */
export interface WatchHost {
  session: {
    get(keys: string | null): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
    remove(keys: string | string[]): Promise<void>;
    clear(): Promise<void>;
  };
  /** The stored refetch setting, raw. */
  setting(): Promise<unknown>;
  /** Whether Chrome grants all these site patterns now. */
  contains(patterns: string[]): Promise<boolean>;
  /** A message to the page's watch: to its document when known, else to the tab's top frame. */
  sendToTab(tabId: number, message: unknown, doc: string | undefined): Promise<unknown>;
  badge(tabId: number, text: string, color: string): Promise<void>;
  fetchText: FetchText;
  now(): number;
  newId(): string;
  /** Waits before each further try at writing records session storage refused (ms); the default tries at 1, 5 and 15 s. */
  retryDelays?: readonly number[];
}

/** How long the page's watch has to answer as the background starts again. */
export const PING_TIMEOUT_MS = 1000;

/**
 * The background's side of the page watch. Every tab's record changes only
 * here, one event at a time (tab-watch.ts says how), and is written to
 * session storage before anything follows from it; the steps it calls for
 * run after. Requests, playlist copies and readings carry the network
 * watch's id, and whatever doesn't carry the tab's id now is left out.
 *
 * As the service worker starts, nothing is passed on until the records and
 * the setting are read (each on its own) and every network watch read was
 * checked with Chrome. Whatever can't be read or checked counts as not
 * watched: an unreadable setting means no playlist copies, a grant that
 * can't be checked ends that watch, and records that can't be read are
 * cleared.
 */
export class WatchService {
  private readonly records = new Map<number, TabRecord>();
  private readonly reports = new Map<number, PageReport>();
  private ready = false;
  private refetch = false;
  private refetchSet = false;
  private chain: Promise<void> = Promise.resolve();
  readonly tracker: RequestTracker;
  private readonly bodies: ManifestBodies;
  private readonly order = new TabOrder();
  readonly loaded: Promise<void>;

  constructor(private readonly host: WatchHost) {
    this.bodies = new ManifestBodies(host.fetchText);
    this.tracker = new RequestTracker(
      (tabId, request, watch) => void this.passOn(tabId, request, watch),
      (tabId) => (!this.ready ? undefined : watchId(this.records.get(tabId) ?? null)),
    );
    this.loaded = this.serial(() => this.load());
  }

  /** The tab's record as the background holds it. */
  record(tabId: number): TabRecord | null {
    return this.records.get(tabId) ?? null;
  }

  /**
   * What the popup tells: the person's acts and Chrome's answer to the prompt.
   * Resolves once the record holds it: false when it couldn't be kept in
   * session storage (it still holds here, and is written again at the next
   * change), so the popup can say a stop may not outlast the worker.
   */
  message(m: NetWatchMessage): Promise<boolean> {
    switch (m.op) {
      case 'ask':
        return this.dispatch(m.tabId, { e: 'ask', patterns: m.patterns });
      case 'answer':
        return this.dispatch(m.tabId, { e: 'answer', granted: m.granted });
      case 'stop':
        return this.dispatch(m.tabId, { e: 'stop' });
      case 'resume':
        return this.dispatch(m.tabId, { e: 'resume' });
    }
  }

  /** A reading from the page's watch in the tab's top frame; `doc` is the sender's document, as Chrome names it. */
  report(tabId: number, report: PageReport, doc: string | undefined): Promise<void> {
    return this.after(async () => {
      const rec = this.records.get(tabId) ?? null;
      if (rec?.watch === 'off') return;
      await this.apply(tabId, { e: 'report', doc });
      const kept: PageReport = { ...report, ...(doc ? { documentId: doc } : {}) };
      this.reports.set(tabId, kept);
      await this.host.session.set({ [pageReportKey(tabId)]: kept }).catch(() => undefined);
      await this.badge(tabId);
    });
  }

  loading(tabId: number): Promise<boolean> {
    return this.dispatch(tabId, { e: 'load' });
  }

  closed(tabId: number): Promise<boolean> {
    return this.dispatch(tabId, { e: 'closed' });
  }

  /** Chrome granted sites: a tab still asking for them is watched from now on (the popup may have closed during the prompt). */
  granted(): Promise<void> {
    return this.after(async () => {
      for (const [tabId, rec] of [...this.records]) if (rec.net.s === 'asking') await this.confirm(tabId, rec.net.patterns, false);
    });
  }

  /** Chrome took sites back: a network watch whose sites aren't all granted any more, or can't be checked, ends. */
  revoked(): Promise<void> {
    return this.after(() => this.recheck());
  }

  /** The refetch setting changed. */
  setting(raw: unknown): void {
    this.refetch = parseRefetch(raw);
    this.refetchSet = true;
  }

  private dispatch(tabId: number, ev: TabEvent): Promise<boolean> {
    return this.after(() => this.apply(tabId, ev));
  }

  /** Runs once the state is read, after every change asked for before; records not yet kept are written first. */
  private after<T>(work: () => Promise<T>): Promise<T> {
    return this.loaded.then(() =>
      this.serial(async () => {
        await this.rewrite();
        return work();
      }),
    );
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.chain.then(work, work);
    this.chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  /** Tabs whose record here isn't the one in session storage, because writing it failed. */
  private readonly unsaved = new Set<number>();

  private async rewrite(): Promise<void> {
    for (const tabId of [...this.unsaved]) if (await this.write(tabId, this.records.get(tabId) ?? null)) this.unsaved.delete(tabId);
  }

  /** A record wasn't kept: it is written again after a while too, not only before the next change (the worker may stop first). */
  private retrying = false;
  private retryLater(): void {
    if (this.retrying) return;
    this.retrying = true;
    const delays = this.host.retryDelays ?? [1000, 5000, 15_000];
    const attempt = (i: number) => {
      if (i >= delays.length || !this.unsaved.size) {
        this.retrying = false;
        return;
      }
      setTimeout(() => void this.serial(() => this.rewrite()).then(() => attempt(i + 1)), delays[i]);
    };
    attempt(0);
  }

  /** Whether the page's watch still runs in the tab's document: a stopped one, or a page that went, doesn't answer. */
  private async alive(tabId: number, doc: string | undefined): Promise<boolean> {
    const answer = this.host.sendToTab(tabId, { type: WATCH_PING }, doc).then(
      (r) => r === true,
      () => false,
    );
    const late = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), PING_TIMEOUT_MS));
    return Promise.race([answer, late]);
  }

  /**
   * Writes a tab's record; whether session storage holds it now. When the
   * write fails, the old record is removed (a tab without one isn't
   * watched, so what is stored is never more than the record here) and the
   * record is written again.
   */
  private async write(tabId: number, rec: TabRecord | null): Promise<boolean> {
    const key = tabKey(tabId);
    const put = () => (rec ? this.host.session.set({ [key]: rec }) : this.host.session.remove(key));
    try {
      await put();
      return true;
    } catch {
      // Tried again below.
    }
    const removed = await this.host.session.remove(key).then(
      () => true,
      () => false,
    );
    if (!rec) return removed;
    return put().then(
      () => true,
      () => false,
    );
  }

  private async load(): Promise<void> {
    const [session, setting] = await Promise.allSettled([this.host.session.get(null), this.host.setting()]);
    if (!this.refetchSet) this.refetch = setting.status === 'fulfilled' ? parseRefetch(setting.value) : false;
    if (session.status === 'fulfilled') {
      for (const [key, raw] of Object.entries(session.value)) {
        if (key.startsWith(TAB_PREFIX)) this.records.set(Number(key.slice(TAB_PREFIX.length)), parseRecord(raw));
        else if (key.startsWith(PAGE_REPORT_PREFIX) && raw && typeof raw === 'object') this.reports.set(Number(key.slice(PAGE_REPORT_PREFIX.length)), raw as PageReport);
      }
    } else {
      // The records can't be read: none is taken as watched, and none is left for the popup to show as watched.
      await this.host.session.clear().catch(() => undefined);
    }
    // A grant may have been taken back while the worker was stopped, and a stop the person asked for may not have
    // been written: a stored network watch goes on only where Chrome still grants it and the page's watch still runs.
    await this.recheck(true);
    this.ready = true;
    // Requests that started while the state was being read: those of tabs not watched go at once.
    this.tracker.retain((tabId) => watchId(this.records.get(tabId) ?? null) !== null);
  }

  private async recheck(starting = false): Promise<void> {
    const watched = [...this.records].filter(([, rec]) => watchId(rec) !== null);
    const checks = await Promise.all(
      watched.map(async ([tabId, rec]) => {
        const granted = await this.host.contains((rec.net as { patterns: string[] }).patterns).catch(() => false);
        return granted && (!starting || (await this.alive(tabId, rec.doc)));
      }),
    );
    for (const [i, [tabId]] of watched.entries()) if (!checks[i]) await this.apply(tabId, { e: 'lost' });
  }

  /** Asks Chrome whether a tab's asked-for sites are granted; `answered` when the popup said yes (a no from Chrome then reads as denied). */
  private async confirm(tabId: number, patterns: string[], answered: boolean): Promise<void> {
    const granted = await this.host.contains(patterns).catch(() => false);
    if (granted) await this.apply(tabId, { e: 'granted', patterns });
    else if (answered) await this.apply(tabId, { e: 'answer', granted: false });
  }

  /**
   * One event: the record is written first; a network watch starts only once
   * it is. Any other change holds here even when it couldn't be written (a
   * stop, an end), and is written again before the next change. Whether
   * session storage holds the record now.
   */
  private async apply(tabId: number, ev: TabEvent): Promise<boolean> {
    const before = this.records.get(tabId) ?? null;
    const { rec, effects } = step(before, ev, { now: this.host.now(), newId: () => this.host.newId() });
    let kept = true;
    if (rec !== before) {
      kept = await this.write(tabId, rec);
      if (!kept && watchId(rec) !== null && watchId(rec) !== watchId(before)) {
        // A watch that would start doesn't: the old record (if any) goes, as `write` left it.
        this.records.delete(tabId);
        this.unsaved.add(tabId);
        this.retryLater();
        return false;
      }
      if (rec) this.records.set(tabId, rec);
      else this.records.delete(tabId);
      if (kept) this.unsaved.delete(tabId);
      else {
        this.unsaved.add(tabId);
        this.retryLater();
      }
    }
    for (const effect of effects) await this.run(tabId, effect, before);
    return kept;
  }

  private async run(tabId: number, effect: Effect, before: TabRecord | null): Promise<void> {
    switch (effect.do) {
      case 'endNet':
        this.tracker.dropTab(tabId);
        this.order.drop(tabId);
        this.bodies.dropTab(tabId);
        // The page's watch drops that reading too; if it doesn't hear, the reading is left out anyway (another id).
        void this.host.sendToTab(tabId, { type: NET_ENDED, watch: effect.id }, effect.doc).catch(() => undefined);
        return;
      case 'stopPage':
        void this.host.sendToTab(tabId, { type: STOP_WATCH }, effect.doc ?? before?.doc).catch(() => undefined);
        return;
      case 'confirm':
        return this.confirm(tabId, effect.patterns, true);
      case 'dropReport':
        this.reports.delete(tabId);
        await this.host.session.remove(pageReportKey(tabId)).catch(() => undefined);
        return;
      case 'badge':
        return this.badge(tabId);
    }
  }

  private async badge(tabId: number): Promise<void> {
    const { text, color } = badgeOf(this.records.get(tabId) ?? null, this.reports.get(tabId) ?? null);
    await this.host.badge(tabId, text, color).catch(() => undefined);
  }

  /** Whether a finished request belongs to the tab's network watch now, and began after it started. */
  private wanted(tabId: number, request: NetRequest, watch: string): boolean {
    const rec = this.records.get(tabId) ?? null;
    return watchId(rec) === watch && rec!.net.s === 'on' && request.startedAt >= rec!.net.since;
  }

  private async passOn(tabId: number, request: NetRequest, watch: string): Promise<void> {
    await this.loaded;
    if (!this.wanted(tabId, request, watch)) return;
    this.order.run(tabId, this.refetch ? this.bodies.withBody(request, tabId) : Promise.resolve(request), (r) => {
      // Checked again: the copy took a while, and the watch may have ended meanwhile.
      if (!this.wanted(tabId, r, watch)) return;
      void this.host.sendToTab(tabId, { type: NET_REQUEST, request: r, watch }, this.records.get(tabId)?.doc).catch(() => undefined);
    });
  }
}
