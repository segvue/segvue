import { MAX_SEEDS } from '@segvue/core';
import { keptWatch, type HubToPage, type NetPhase, type NetWatch, type PageToHub, type StartOrder } from './net-watch';
import { sitePattern } from './page-report';

/**
 * The page's network watch as a state machine: what it holds, every input
 * that can change it, and what each input does, as one pure function
 * (pageStep). PageControl only runs what it gives back (posts, timers, the
 * watch's own start and end), so the rules live here alone, and the model
 * check (test/machines-model.test.ts) runs this same function.
 */

/** An ask Chrome hasn't answered yet ends after this; once Chrome says yes, the ask stands until its start ends. */
export const ASK_TTL_MS = 10 * 60_000;
/** How long the page waits for a start to end (refused, or committed and confirmed) before aborting it. */
export const START_TIMEOUT_MS = 5000;

export interface PageNet {
  /** Stopped by the person: nothing is watched until they resume. */
  stopped: boolean;
  phase: NetPhase;
  net: NetWatch | null;
  /**
   * The start open now (see PageToHub): begun for the ask, and never outliving it. `committing`: the
   * background said it was ready and the page committed. `stale`: the person or Chrome said yes again
   * since it began, so a refusal it gets judged permissions from before that, and the ask is tried again.
   */
  start: { order: StartOrder; committing: boolean; stale: boolean } | null;
  /**
   * The person's ask, until it is answered: by a start, by their no or Chrome's, or by its time running out.
   * A grant Chrome reports for other sites doesn't use it up. `answered`: Chrome said yes to the prompt.
   * `key` names its time limit, so an older ask's limit never ends a newer one. While a watch runs, an ask
   * still there is the one it started under, before the person answered: their no ends the watch.
   */
  asking: { patterns: string[]; answered: boolean; key: number } | null;
  endedAt: number | null;
  /** Asks made so far: the next ask's key. */
  asks: number;
}

export const PAGE_NET: PageNet = { stopped: false, phase: 'none', net: null, start: null, asking: null, endedAt: null, asks: 0 };

export type PageInput =
  /** The popup asks to watch these sites (before Chrome's prompt). */
  | { type: 'ask'; patterns: string[] }
  /** Chrome's answer to the prompt, as the popup passes it on. */
  | { type: 'answer'; granted: boolean }
  /** A message from the background over the port (a request is the runner's, not the machine's). */
  | { type: 'hub'; message: Exclude<HubToPage, { type: 'request' }> }
  | { type: 'askExpired'; key: number }
  | { type: 'startExpired'; id: string }
  /** The port dropped. */
  | { type: 'lost' }
  | { type: 'stop' }
  | { type: 'resume' };

/** What the machine may read of the world, at the moment of the input. */
export interface PageEnv {
  now: number;
  /** Whether a port to the background is open (the runner opens one first when it can). */
  port: boolean;
  /** Whether the page's video watch runs (the network watch is part of it). */
  watching: boolean;
  /** A new start's id; called only when a start begins. */
  newId(): string;
  /** The playlists the page loaded so far, first loaded first; read only when a start begins. */
  manifests(): string[];
}

export type PageEffect =
  | { type: 'post'; message: PageToHub }
  /** Open the port, so a grant Chrome reports after the popup closed reaches the page. */
  | { type: 'connect' }
  | { type: 'askTimer'; key: number; ms: number }
  | { type: 'startTimer'; id: string; ms: number }
  | { type: 'cancelAskTimer' }
  | { type: 'cancelStartTimer' }
  | { type: 'startNetwork'; id: string }
  | { type: 'endNetwork'; id: string };

export interface PageStep {
  state: PageNet;
  effects: PageEffect[];
  /** For an input the popup sent: whether the page took it. */
  answer?: boolean;
}

const copy = (s: PageNet): PageNet => ({
  ...s,
  net: s.net && keptWatch(s.net),
  start: s.start && { ...s.start, order: { ...s.start.order, patterns: [...s.start.order.patterns], seed: [...s.start.order.seed] } },
  asking: s.asking && { ...s.asking, patterns: [...s.asking.patterns] },
});

/** One input: the state after it, what to do, and for the popup's inputs whether the page took it. */
export function pageStep(state: PageNet, input: PageInput, env: PageEnv): PageStep {
  const s = copy(state);
  const fx: PageEffect[] = [];
  const m = new Machine(s, fx, env);
  const answer = m.take(input);
  return { state: s, effects: fx, ...(answer === undefined ? {} : { answer }) };
}

class Machine {
  constructor(
    private readonly s: PageNet,
    private readonly fx: PageEffect[],
    private readonly env: PageEnv,
  ) {}

  take(input: PageInput): boolean | undefined {
    const s = this.s;
    switch (input.type) {
      case 'ask': {
        const patterns = input.patterns;
        if (s.stopped || !this.env.watching || s.net || s.start || !patterns.length) return false;
        this.endAsk();
        s.asks += 1;
        s.asking = { patterns: [...patterns], answered: false, key: s.asks };
        s.phase = 'asking';
        this.fx.push({ type: 'askTimer', key: s.asks, ms: ASK_TTL_MS }, { type: 'connect' });
        return true;
      }
      case 'answer': {
        const asking = s.asking;
        if (!asking) return false;
        if (input.granted) {
          // Decided: kept until its start ends, since Chrome's grant may still be on its way to the background.
          asking.answered = true;
          this.fx.push({ type: 'cancelAskTimer' });
          // A watch a grant for other sites already started under this ask goes on: the ask is done.
          if (s.net) return this.endAsk(), true;
          this.yes();
        } else {
          // A no ends the ask, and aborts the start begun for it, whatever stage it is at, or ends the watch
          // it started before the person answered (a grant made elsewhere).
          this.endAsk();
          this.abortStart();
          if (s.net) {
            this.fx.push({ type: 'post', message: { type: 'netStop', id: s.net.id } });
            this.endNet('denied');
          } else s.phase = 'denied';
        }
        return true;
      }
      case 'askExpired':
        if (s.asking?.key !== input.key || s.asking.answered) return;
        // The ask ends, and with it a start begun for a grant Chrome reported meanwhile.
        this.endAsk();
        this.abortStart();
        if (!s.net) s.phase = 'none';
        return;
      case 'startExpired': {
        const start = s.start;
        if (start?.order.id !== input.id) return;
        // No end in time: aborted here, and the background is told.
        this.abortStart();
        this.failed(start, 'none');
        return;
      }
      case 'hub':
        return this.fromHub(input.message);
      case 'lost':
        // The port dropped (the background stopped, or closed it): the network watch on it ended.
        if (s.net || s.start) this.endNet('ended');
        if (!s.asking || s.stopped) return;
        // An ask Chrome already answered ends with the start it was for; one still open listens for Chrome's grant on a new port.
        if (s.asking.answered) return void this.endAsk();
        s.phase = 'asking';
        this.fx.push({ type: 'connect' });
        return;
      case 'stop':
        s.stopped = true;
        this.endAsk();
        this.endNet('none');
        return;
      case 'resume':
        if (!s.stopped) return;
        s.stopped = false;
        s.phase = 'none';
        s.endedAt = null;
        return;
    }
  }

  private fromHub(m: Exclude<HubToPage, { type: 'request' }>): undefined {
    const s = this.s;
    const start = s.start;
    switch (m.type) {
      case 'netReady':
        if (start?.order.id !== m.id || start.committing) return;
        // Committed on the ask standing now; any end of the ask has already aborted the start.
        if (!s.asking || s.stopped || !this.env.watching) return void this.abortStart();
        start.committing = true;
        this.fx.push({ type: 'post', message: { type: 'netCommit', id: m.id } });
        return;
      case 'netOk':
        if (start?.order.id !== m.id || !start.committing || !this.env.watching) return;
        this.fx.push({ type: 'cancelStartTimer' });
        s.start = null;
        // An ask the person answered is done; one they haven't (a grant made elsewhere started it) stays theirs to answer.
        if (s.asking?.answered) this.endAsk();
        // What the page keeps of the start: its kept fields; the order, seed included, goes with the start.
        s.net = keptWatch(start.order);
        s.phase = 'on';
        s.endedAt = null;
        this.fx.push({ type: 'startNetwork', id: s.net.id });
        return;
      case 'netRefused':
        if (start?.order.id !== m.id) return;
        this.fx.push({ type: 'cancelStartTimer' });
        s.start = null;
        this.failed(start, 'denied');
        return;
      case 'netEnded':
        if (s.net?.id === m.id) this.endNet('ended');
        return;
      case 'granted':
        // Chrome granted some sites; the background checks that they are this ask's, and a no leaves the ask open.
        if (s.asking) this.yes();
        return;
    }
  }

  /** The person or Chrome said yes for the ask: a start begins, or the one open learns its refusal may be out of date. */
  private yes(): void {
    if (this.s.start) this.s.start.stale = true;
    else this.beginStart();
  }

  /** Begins a start for the ask (see PageToHub). */
  private beginStart(): void {
    const s = this.s;
    const asking = s.asking;
    if (!asking || s.stopped || !this.env.watching || s.net || s.start) return;
    if (!this.env.port) {
      s.phase = this.idlePhase('none');
      return;
    }
    // Only playlists on the sites asked for, chosen before the limit, so others can't crowd them out (EVALUATION 40).
    const seed = this.env
      .manifests()
      .filter((u) => asking.patterns.includes(sitePattern(u) ?? ''))
      .slice(0, MAX_SEEDS);
    const order: StartOrder = { id: this.env.newId(), patterns: [...asking.patterns], since: this.env.now, seed };
    s.start = { order, committing: false, stale: false };
    s.phase = 'starting';
    this.fx.push({ type: 'post', message: { type: 'net', order } }, { type: 'startTimer', id: order.id, ms: START_TIMEOUT_MS });
  }

  /** A start ended without a watch. One that a yes came after is begun again; otherwise the page shows `phase`. */
  private failed(start: { stale: boolean }, phase: NetPhase): void {
    if (start.stale && this.s.asking) {
      this.beginStart();
      if (this.s.start) return;
    }
    this.s.phase = this.idlePhase(phase);
  }

  /** Aborts the start open now, if any: the background is told, on the same port, and drops it whatever stage it is at. */
  private abortStart(): void {
    const start = this.s.start;
    if (!start) return;
    this.fx.push({ type: 'cancelStartTimer' });
    this.s.start = null;
    this.fx.push({ type: 'post', message: { type: 'netStop', id: start.order.id } });
  }

  /**
   * What the page shows when a start came to nothing: still asking while the ask is open (a grant for other
   * sites, or one the background hadn't seen yet); otherwise `phase`, and the ask, answered, ends.
   */
  private idlePhase(phase: NetPhase): NetPhase {
    if (this.s.asking && !this.s.asking.answered) return 'asking';
    this.endAsk();
    return phase;
  }

  private endAsk(): void {
    if (this.s.asking) this.fx.push({ type: 'cancelAskTimer' });
    this.s.asking = null;
  }

  private endNet(phase: NetPhase): void {
    const s = this.s;
    if (s.start) this.fx.push({ type: 'cancelStartTimer' });
    const had = s.net;
    s.net = null;
    s.start = null;
    if (had) this.fx.push({ type: 'endNetwork', id: had.id });
    s.phase = phase;
    if (phase === 'ended') s.endedAt = this.env.now;
  }
}
