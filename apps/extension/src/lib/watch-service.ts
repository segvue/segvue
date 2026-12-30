import type { NetRequest } from '@segvue/core';
import { ManifestBodies, TabOrder, type FetchText } from './manifest-bodies';
import { NET_ENDED, NET_START, parseRefetch, RESUME_WATCH, STOP_WATCH, WATCH_STATUS, type NetWatchMessage } from './net-watch';
import { NET_REQUEST, type PageReport } from './page-report';
import { badgeOf, isPageStatus, netStatus, step, watchId, type Effect, type NetView, type PageStatus, type StopResult, type TabEvent, type TabState } from './tab-watch';
import { RequestTracker } from './web-requests';

/** The parts of the extension APIs the background's watch needs, so tests can pass fakes (failures and delays included). */
export interface WatchHost {
  /** The ids of the open tabs. */
  tabs(): Promise<number[]>;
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
  /** How long the page's watch has to answer (ms); ANSWER_TIMEOUT_MS unless set (tests). */
  answerTimeoutMs?: number;
}

/** How long the page's watch has to answer before it counts as not answering. */
export const ANSWER_TIMEOUT_MS = 2000;

/** The background's answer to each popup message. */
export type MessageAnswer = boolean | StopResult | NetView;

/**
 * The background's side of the page watch. The page's watch is the
 * authority (tab-watch.ts); this keeps a copy in memory only, changed here
 * one event at a time, and passes on the stream requests of the network
 * watch each page took. Requests, playlist copies and readings carry the
 * network watch's id, and whatever doesn't carry the tab's id now is left out.
 *
 * As the service worker starts, nothing is passed on until the setting is
 * read and every open tab's page was asked what it holds. Whatever can't be
 * read or checked counts as not watched: an unreadable setting means no
 * playlist copies; a page that doesn't answer has no network watch; one
 * whose sites Chrome no longer grants is told it ended.
 */
export class WatchService {
  private readonly states = new Map<number, TabState>();
  private readonly reports = new Map<number, PageReport>();
  /** Tabs whose page said it stopped: its readings still on their way are left out. */
  private readonly stopped = new Set<number>();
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
      (tabId) => (!this.ready ? undefined : watchId(this.states.get(tabId) ?? null)),
    );
    this.loaded = this.serial(() => this.load());
  }

  /** The tab's state as the background holds it. */
  state(tabId: number): TabState | null {
    return this.states.get(tabId) ?? null;
  }

  /**
   * What the popup tells or asks. A stop answers whether the page said it
   * stopped; a resume whether the page's watch took it (no: the popup starts
   * one); the others answer once the state holds them.
   */
  message(m: NetWatchMessage): Promise<MessageAnswer> {
    switch (m.op) {
      case 'ask':
        return this.dispatch(m.tabId, { e: 'ask', patterns: m.patterns }).then(() => true);
      case 'answer':
        return this.dispatch(m.tabId, { e: 'answer', granted: m.granted }).then(() => true);
      case 'stop':
        return this.after(() => this.stop(m.tabId));
      case 'resume':
        return this.after(async () => {
          this.stopped.delete(m.tabId);
          return (await this.ask(m.tabId, { type: RESUME_WATCH })) === true;
        });
      case 'status':
        return this.after(async () => {
          const state = this.states.get(m.tabId) ?? null;
          return { net: netStatus(state), watch: watchId(state) } satisfies NetView;
        });
    }
  }

  /** A reading from the page's watch in the tab's top frame; `doc` is the sender's document, as Chrome names it. */
  report(tabId: number, report: PageReport, doc: string | undefined): Promise<void> {
    return this.after(async () => {
      if (this.stopped.has(tabId)) return;
      await this.apply(tabId, { e: 'report', doc });
      this.reports.set(tabId, report);
      await this.badge(tabId);
    });
  }

  loading(tabId: number): Promise<void> {
    return this.after(async () => {
      this.stopped.delete(tabId);
      await this.apply(tabId, { e: 'load' });
    });
  }

  closed(tabId: number): Promise<void> {
    return this.after(async () => {
      this.stopped.delete(tabId);
      await this.apply(tabId, { e: 'closed' });
    });
  }

  /** Chrome granted sites: a tab still asking for them is watched from now on (the popup may have closed during the prompt). */
  granted(): Promise<void> {
    return this.after(async () => {
      for (const [tabId, state] of [...this.states]) if (state.net.s === 'asking') await this.confirm(tabId, state.net.patterns, false);
    });
  }

  /** Chrome took sites back: a network watch whose sites aren't all granted any more, or can't be checked, ends. */
  revoked(): Promise<void> {
    return this.after(async () => {
      const watched = [...this.states].filter(([, s]) => s.net.s === 'on' || s.net.s === 'starting');
      const checks = await Promise.all(watched.map(([, s]) => this.host.contains((s.net as { patterns: string[] }).patterns).catch(() => false)));
      for (const [i, [tabId]] of watched.entries()) if (!checks[i]) await this.apply(tabId, { e: 'lost' });
    });
  }

  /** The refetch setting changed. */
  setting(raw: unknown): void {
    this.refetch = parseRefetch(raw);
    this.refetchSet = true;
  }

  private dispatch(tabId: number, ev: TabEvent): Promise<void> {
    return this.after(() => this.apply(tabId, ev));
  }

  /** Runs once the state is read, after every change asked for before. */
  private after<T>(work: () => Promise<T>): Promise<T> {
    return this.loaded.then(() => this.serial(work));
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.chain.then(work, work);
    this.chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  /** A message to the page's watch and its answer; undefined when it doesn't answer in time (or isn't there). */
  private ask(tabId: number, message: unknown): Promise<unknown> {
    const answer = this.host.sendToTab(tabId, message, this.states.get(tabId)?.doc).catch(() => undefined);
    const late = new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), this.host.answerTimeoutMs ?? ANSWER_TIMEOUT_MS));
    return Promise.race([answer, late]);
  }

  /** The network watch ends here at once; the stop counts only once the page says it stopped. */
  private async stop(tabId: number): Promise<StopResult> {
    await this.apply(tabId, { e: 'stop' });
    const ok = (await this.ask(tabId, { type: STOP_WATCH })) === true;
    if (!ok) return 'failed';
    this.stopped.add(tabId);
    this.reports.delete(tabId);
    await this.badge(tabId);
    return 'kept';
  }

  private async load(): Promise<void> {
    const setting = await this.host.setting().then(
      (v) => ({ ok: true as const, v }),
      () => ({ ok: false as const }),
    );
    if (!this.refetchSet) this.refetch = setting.ok ? parseRefetch(setting.v) : false;
    const tabs = await this.host.tabs().catch(() => [] as number[]);
    // Each tab's page says what it holds; one that doesn't answer has nothing the background goes on with.
    const answers = await Promise.all(tabs.map(async (tabId) => ({ tabId, status: await this.status(tabId) })));
    for (const { tabId, status } of answers) {
      if (!status) continue;
      if (status.stopped) {
        this.stopped.add(tabId);
        continue;
      }
      if (status.report) this.reports.set(tabId, status.report);
      if (status.net) {
        const granted = await this.host.contains(status.net.patterns).catch(() => false);
        if (granted) await this.apply(tabId, { e: 'adopt', watch: status.net });
        // Not granted (or not checked): the page's network watch ends.
        else void this.host.sendToTab(tabId, { type: NET_ENDED, watch: status.net.id }, undefined).catch(() => undefined);
      }
      await this.badge(tabId);
    }
    this.ready = true;
    // Requests that started while the pages were asked: those of tabs not watched go at once.
    this.tracker.retain((tabId) => watchId(this.states.get(tabId) ?? null) !== null);
  }

  private async status(tabId: number): Promise<PageStatus | null> {
    const answer = await this.ask(tabId, { type: WATCH_STATUS });
    return isPageStatus(answer) ? answer : null;
  }

  /** Asks Chrome whether a tab's asked-for sites are granted; `answered` when the popup said yes (a no from Chrome then reads as denied). */
  private async confirm(tabId: number, patterns: string[], answered: boolean): Promise<void> {
    const granted = await this.host.contains(patterns).catch(() => false);
    if (granted) await this.apply(tabId, { e: 'granted', patterns });
    else if (answered) await this.apply(tabId, { e: 'answer', granted: false });
  }

  /** One event: the state changes here, then its steps run. */
  private async apply(tabId: number, ev: TabEvent): Promise<void> {
    const { state, effects } = step(this.states.get(tabId) ?? null, ev, { now: this.host.now(), newId: () => this.host.newId() });
    if (state) this.states.set(tabId, state);
    else this.states.delete(tabId);
    for (const effect of effects) await this.run(tabId, effect);
  }

  private async run(tabId: number, effect: Effect): Promise<void> {
    switch (effect.do) {
      case 'endNet':
        this.tracker.dropTab(tabId);
        this.order.drop(tabId);
        this.bodies.dropTab(tabId);
        // The page's watch drops that reading too; if it doesn't hear, the reading is left out anyway (another id).
        void this.host.sendToTab(tabId, { type: NET_ENDED, watch: effect.id }, effect.doc).catch(() => undefined);
        return;
      case 'startNet': {
        const { id, patterns, since } = effect;
        const ok = (await this.ask(tabId, { type: NET_START, watch: { id, patterns, since } })) === true;
        return this.apply(tabId, { e: 'taken', id, ok });
      }
      case 'confirm':
        return this.confirm(tabId, effect.patterns, true);
      case 'dropReport':
        this.reports.delete(tabId);
        return;
      case 'badge':
        return this.badge(tabId);
    }
  }

  private async badge(tabId: number): Promise<void> {
    const report = this.stopped.has(tabId) ? null : (this.reports.get(tabId) ?? null);
    const { text, color } = badgeOf(this.states.get(tabId) ?? null, report);
    await this.host.badge(tabId, text, color).catch(() => undefined);
  }

  /** Whether a finished request belongs to the tab's network watch now, and began after it started. */
  private wanted(tabId: number, request: NetRequest, watch: string): boolean {
    const state = this.states.get(tabId) ?? null;
    return watchId(state) === watch && state!.net.s === 'on' && request.startedAt >= state!.net.since;
  }

  private async passOn(tabId: number, request: NetRequest, watch: string): Promise<void> {
    await this.loaded;
    if (!this.wanted(tabId, request, watch)) return;
    this.order.run(tabId, this.refetch ? this.bodies.withBody(request, tabId) : Promise.resolve(request), (r) => {
      // Checked again: the copy took a while, and the watch may have ended meanwhile.
      if (!this.wanted(tabId, r, watch)) return;
      void this.host.sendToTab(tabId, { type: NET_REQUEST, request: r, watch }, this.states.get(tabId)?.doc).catch(() => undefined);
    });
  }
}
