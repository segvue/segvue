import type { NetRequest } from '@segvue/core';
import { ManifestBodies, TabOrder, type FetchText } from './manifest-bodies';
import { NET_ENDED, NET_START, parseRefetch, RESUME_WATCH, STOP_WATCH, WATCH_STATUS, type NetWatchMessage } from './net-watch';
import { NET_REQUEST, type PageReport } from './page-report';
import { badgeOf, isPageStatus, LIVE_PREFIX, liveKey, netStatus, step, watchId, type Effect, type NetView, type PageStatus, type StopResult, type TabEvent, type TabState } from './tab-watch';
import { RequestTracker } from './web-requests';

/** The parts of the extension APIs the background's watch needs, so tests can pass fakes (failures and delays included). */
export interface WatchHost {
  /** Session storage: only each tab's valid network watch id is kept there. */
  session: {
    get(keys: string | null): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
    remove(keys: string | string[]): Promise<void>;
  };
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
  /** Waits before each further try at an end the page didn't confirm (ms); the default tries at 1, 5 and 15 s. */
  retryDelays?: readonly number[];
}

/** A network watch that ended here, until the page said it no longer holds it and its kept id is gone. */
interface Ending {
  id: string;
  doc?: string;
  /** The page may still hold it (false once the page went: nothing to tell). */
  tell: boolean;
  /** Its id is still in session storage. */
  kept: boolean;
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
 * Nothing here waits for a page while holding up other changes: each
 * change runs at once, one at a time, and what a page answers comes back as
 * a change of its own, checked against the state as it is by then.
 *
 * A network watch's id is kept in session storage while it is valid
 * (written before the page is handed it, removed when it ends), and an end
 * counts once the page said it no longer holds it; until then it is told
 * again a few times. As the service worker starts, nothing is passed on
 * until the setting and the kept ids are read and every open tab's page was
 * asked what it holds: a page's network watch goes on only when its id is
 * the one kept for the tab and Chrome still grants its sites. Whatever can't
 * be read or checked counts as not watched: an unreadable setting means no
 * playlist copies; unreadable ids or a page that doesn't answer mean no
 * network watch; any other network watch a page holds is told it ended.
 */
export class WatchService {
  private readonly states = new Map<number, TabState>();
  private readonly reports = new Map<number, PageReport>();
  /** Tabs whose page said it stopped: its readings still on their way are left out. */
  private readonly stopped = new Set<number>();
  private readonly ending = new Map<number, Ending>();
  /** Counts each tab's stops and resumes, so a page's late answer to one stop doesn't undo a resume that came after. */
  private readonly turns = new Map<number, number>();
  /** Hand-overs of a network watch to a page still waiting for its answer. */
  private readonly handing = new Map<number, Promise<void>>();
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
        // Answered once the page took the watch or it was cancelled, so the popup shows what holds.
        return this.dispatch(m.tabId, { e: 'answer', granted: m.granted })
          .then(() => this.handing.get(m.tabId))
          .then(() => true);
      case 'stop':
        return this.stop(m.tabId);
      case 'resume':
        return this.after(async () => {
          this.stopped.delete(m.tabId);
          this.turn(m.tabId);
        }).then(async () => (await this.ask(m.tabId, { type: RESUME_WATCH })) === true);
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
      // The page holds a network watch that isn't the tab's (an end or a cancel it never heard): told again.
      const held = report.network?.watch;
      const net = this.states.get(tabId)?.net;
      const ours = net && (net.s === 'on' || net.s === 'starting') ? net.id : null;
      if (held && held !== ours) {
        if (this.ending.get(tabId)?.id === held) await this.settle(tabId);
        else void this.host.sendToTab(tabId, { type: NET_ENDED, watch: held }, doc).catch(() => undefined);
      }
      await this.badge(tabId);
    });
  }

  loading(tabId: number): Promise<void> {
    return this.after(async () => {
      this.stopped.delete(tabId);
      await this.apply(tabId, { e: 'load' });
      this.pageWent(tabId);
    });
  }

  closed(tabId: number): Promise<void> {
    return this.after(async () => {
      this.stopped.delete(tabId);
      await this.apply(tabId, { e: 'closed' });
      this.pageWent(tabId);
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
      // Every tab that lost its grant is off before anything else is done for any of them.
      const lost = watched.filter((_, i) => !checks[i]).map(([tabId]) => [tabId, this.transition(tabId, { e: 'lost' })] as const);
      for (const [tabId, effects] of lost) await this.runAll(tabId, effects);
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
    const turn = await this.after(async () => {
      await this.apply(tabId, { e: 'stop' });
      return this.turn(tabId);
    });
    const ok = (await this.ask(tabId, { type: STOP_WATCH })) === true;
    if (!ok) return 'failed';
    await this.after(async () => {
      // A resume came after this stop: it stands.
      if (this.turns.get(tabId) !== turn) return;
      this.stopped.add(tabId);
      this.reports.delete(tabId);
      await this.badge(tabId);
    });
    return 'kept';
  }

  private turn(tabId: number): number {
    const n = (this.turns.get(tabId) ?? 0) + 1;
    this.turns.set(tabId, n);
    return n;
  }

  /**
   * Ends a network watch outside the page: its kept id goes, and the page is
   * told until it says it no longer holds it. What didn't work is tried
   * again a few times while the worker runs.
   */
  private async finish(tabId: number, end: Ending): Promise<void> {
    const prev = this.ending.get(tabId);
    if (prev && prev.id !== end.id && prev.tell) {
      // An older end not yet heard: told once more now, not again later.
      void this.host.sendToTab(tabId, { type: NET_ENDED, watch: prev.id }, prev.doc).catch(() => undefined);
    }
    this.ending.set(tabId, end);
    await this.settle(tabId);
    if (this.ending.get(tabId) === end) this.retryLater(tabId, end, 0);
  }

  /** Tells the page an end, without holding anything up; its answer comes back as a change of its own. */
  private tell(tabId: number, end: Ending): void {
    void this.ask(tabId, { type: NET_ENDED, watch: end.id }).then((answer) =>
      this.serial(async () => {
        if (answer !== true || this.ending.get(tabId) !== end) return;
        end.tell = false;
        if (!end.kept) this.ending.delete(tabId);
      }),
    );
  }

  /** Removes a tab's kept id; when that fails, overwrites it with an id no watch has, which counts as none. */
  private unkeep(tabId: number): Promise<boolean> {
    const key = liveKey(tabId);
    return this.host.session.remove(key).then(
      () => true,
      () =>
        this.host.session.set({ [key]: '' }).then(
          () => true,
          () => false,
        ),
    );
  }

  /** One try at what is left of a tab's end; drops it once nothing is. */
  private async settle(tabId: number): Promise<void> {
    const end = this.ending.get(tabId);
    if (!end) return;
    if (end.kept) {
      // A newer watch on the tab wrote its own id over it: nothing to remove.
      const net = this.states.get(tabId)?.net;
      const newer = net && (net.s === 'on' || net.s === 'starting') && net.id !== end.id;
      end.kept = !newer && !(await this.unkeep(tabId));
    }
    if (end.tell) this.tell(tabId, end);
    else if (!end.kept) this.ending.delete(tabId);
  }

  private retryLater(tabId: number, end: Ending, i: number): void {
    const delays = this.host.retryDelays ?? [1000, 5000, 15_000];
    if (i >= delays.length) return;
    setTimeout(
      () =>
        void this.serial(async () => {
          if (this.ending.get(tabId) !== end) return;
          await this.settle(tabId);
          if (this.ending.get(tabId) === end) this.retryLater(tabId, end, i + 1);
        }),
      delays[i],
    );
  }

  /** The tab's page went (another page loads, or the tab closed): there is no one left to tell. */
  private pageWent(tabId: number): void {
    const end = this.ending.get(tabId);
    if (!end) return;
    end.tell = false;
    if (!end.kept) this.ending.delete(tabId);
  }

  private async load(): Promise<void> {
    const setting = await this.host.setting().then(
      (v) => ({ ok: true as const, v }),
      () => ({ ok: false as const }),
    );
    if (!this.refetchSet) this.refetch = setting.ok ? parseRefetch(setting.v) : false;
    // The ids of the network watches that were valid; none, if they can't be read.
    const kept = await this.host.session.get(null).then(
      (items) => items,
      () => null,
    );
    const tabs = await this.host.tabs().catch(() => [] as number[]);
    // Each tab's page says what it holds; one that doesn't answer has nothing the background goes on with.
    const answers = await Promise.all(tabs.map(async (tabId) => ({ tabId, status: await this.status(tabId) })));
    const adopted = new Set<number>();
    for (const { tabId, status } of answers) {
      if (!status) continue;
      if (status.stopped) {
        this.stopped.add(tabId);
        continue;
      }
      if (status.report) this.reports.set(tabId, status.report);
      if (status.net) {
        const valid = kept !== null && kept[liveKey(tabId)] === status.net.id;
        const granted = valid && (await this.host.contains(status.net.patterns).catch(() => false));
        if (granted) {
          await this.apply(tabId, { e: 'adopt', watch: status.net });
          adopted.add(tabId);
        } else await this.finish(tabId, { id: status.net.id, tell: true, kept: valid });
      }
      await this.badge(tabId);
    }
    // Ids kept for tabs whose page holds no such watch now: gone.
    for (const key of Object.keys(kept ?? {})) {
      const tabId = Number(key.slice(LIVE_PREFIX.length));
      if (key.startsWith(LIVE_PREFIX) && !adopted.has(tabId)) await this.host.session.remove(key).catch(() => undefined);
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
    await this.runAll(tabId, this.transition(tabId, ev));
  }

  /** The state changes here, at once; the steps it calls for are given back to run. */
  private transition(tabId: number, ev: TabEvent): Effect[] {
    const { state, effects } = step(this.states.get(tabId) ?? null, ev, { now: this.host.now(), newId: () => this.host.newId() });
    if (state) this.states.set(tabId, state);
    else this.states.delete(tabId);
    return effects;
  }

  private async runAll(tabId: number, effects: Effect[]): Promise<void> {
    for (const effect of effects) await this.run(tabId, effect);
  }

  private async run(tabId: number, effect: Effect): Promise<void> {
    switch (effect.do) {
      case 'endNet':
        this.tracker.dropTab(tabId);
        this.order.drop(tabId);
        this.bodies.dropTab(tabId);
        // The page's watch drops that reading too; until it says so, it is told again (and the reading is left out anyway: another id).
        return this.finish(tabId, { id: effect.id, ...(effect.doc ? { doc: effect.doc } : {}), tell: true, kept: true });
      case 'startNet': {
        const { id, patterns, since } = effect;
        // Kept first: a watch whose id isn't kept doesn't start (the worker started again couldn't tell it from an ended one).
        const written = await this.host.session.set({ [liveKey(tabId)]: id }).then(
          () => true,
          () => false,
        );
        if (!written) return this.apply(tabId, { e: 'taken', id, ok: false });
        this.handOver(tabId, { id, patterns, since }, effect.doc);
        return;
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

  /**
   * Hands the page a network watch, without holding anything up. No answer:
   * the page may have taken it, so it is asked what it holds. Its answer
   * comes back as a change of its own: taken, or cancelled on the page and in
   * storage. A watch the tab gave up meanwhile was ended already.
   */
  private handOver(tabId: number, watch: { id: string; patterns: string[]; since: number }, doc: string | undefined): void {
    const done = (async () => {
      const answer = await this.ask(tabId, { type: NET_START, watch });
      const ok = answer === true || (answer === undefined && (await this.status(tabId))?.net?.id === watch.id);
      await this.serial(async () => {
        const net = this.states.get(tabId)?.net;
        if (net?.s !== 'starting' || net.id !== watch.id) return;
        await this.apply(tabId, { e: 'taken', id: watch.id, ok });
        if (!ok) await this.finish(tabId, { id: watch.id, ...(doc ? { doc } : {}), tell: answer !== false, kept: true });
      });
    })();
    this.handing.set(tabId, done);
    void done.finally(() => {
      if (this.handing.get(tabId) === done) this.handing.delete(tabId);
    });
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
