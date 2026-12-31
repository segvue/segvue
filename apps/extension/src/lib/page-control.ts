import { MAX_SEEDS, type NetRequest } from '@segvue/core';
import { isNetWatch, keptWatch, NET_ANSWER, NET_ASK, RESUME_WATCH, STOP_WATCH, WATCH_STATUS, type HubToPage, type NetPhase, type NetWatch, type PageStatus, type PageToHub, type StartOrder } from './net-watch';
import { sitePattern, type PageReport } from './page-report';

/** What the page's watch does with what it reads (PageWatcher, or a fake in tests). */
export interface Watching {
  startNetwork(id: string): void;
  endNetwork(id: string): void;
  addRequest(request: NetRequest, watch: string): void;
  current(): PageReport | null;
  report(force: boolean): void;
  stop(): void;
}

/** The page's end of its port to the background (chrome.runtime.Port, or a fake in tests). */
export interface PagePort {
  postMessage(message: PageToHub): void;
  disconnect(): void;
  onMessage: { addListener(callback: (message: unknown) => void): void };
  onDisconnect: { addListener(callback: () => void): void };
}

export interface PageHost {
  /** Opens a port to the background; null when the extension can't be reached (reloaded or updated). */
  connect(): PagePort | null;
  now(): number;
  newId(): string;
  /** Runs `callback` once after `ms`; gives back the call that cancels it. */
  after(ms: number, callback: () => void): () => void;
  /** The playlists the page loaded so far, first loaded first (loadedManifests), for a watch to read again once committed. */
  manifests?(): string[];
}

/**
 * An ask Chrome hasn't answered yet ends after this: a grant made later elsewhere doesn't start the watch, and a
 * start begun for it is aborted. Once Chrome says yes, the ask is decided and stands until its start ends.
 */
export const ASK_TTL_MS = 10 * 60_000;
/** How long the page waits for a start to end (refused, or committed and confirmed) before aborting it. */
export const START_TIMEOUT_MS = 5000;

/**
 * The page's side of the watch, in the page's isolated world for as long as
 * its document lives. It alone holds what SegVue watches here: whether the
 * person stopped it, and the network watch. Its port to the background is
 * opened when it first has something to send, and opened again after it
 * drops, for the video watch only: a network watch lives exactly as long as
 * the port it was started on, and only the person starts one.
 */
export class PageControl {
  private watcher: Watching | null;
  private stopped = false;
  private port: PagePort | null = null;
  private phase: NetPhase = 'none';
  private net: NetWatch | null = null;
  /**
   * The start open now (see PageToHub): begun for the ask, and never outliving it. `committing`: the
   * background said it was ready and the page committed. `stale`: the person or Chrome said yes again
   * since it began, so a refusal it gets judged permissions from before that, and the ask is tried again.
   */
  private start: { order: StartOrder; committing: boolean; stale: boolean } | null = null;
  /**
   * The person's ask, until it is answered: by a start, by their no or Chrome's, or by its time running out.
   * A grant Chrome reports for other sites doesn't use it up. `answered`: Chrome said yes to the prompt.
   */
  private asking: { patterns: string[]; answered: boolean } | null = null;
  private endedAt: number | null = null;
  private stopWait: (() => void) | null = null;
  private stopAsk: (() => void) | null = null;

  constructor(
    private readonly begin: () => Watching,
    private readonly host: PageHost,
  ) {
    this.watcher = begin();
  }

  /** The popup injected the script again: a fresh reading, unless stopped. */
  again(): void {
    this.watcher?.report(true);
  }

  /** A reading from the watch, for the background (the toolbar mark). */
  send(report: PageReport): void {
    if (this.stopped || !this.ensurePort()) return;
    this.post({ type: 'report', report });
  }

  /** Stops reading and sending (the person stopped it, or the extension was reloaded). */
  end(): void {
    this.stopped = true;
    this.endAsk();
    this.endNet('none');
    this.watcher?.stop();
    this.watcher = null;
    const port = this.port;
    this.port = null;
    try {
      port?.disconnect();
    } catch {
      // Already closed.
    }
  }

  status(): PageStatus {
    const net = this.net && keptWatch(this.net);
    return { stopped: this.stopped, phase: this.stopped ? 'none' : this.phase, net, endedAt: this.endedAt, report: this.watcher?.current() ?? null };
  }

  /** One message from the popup; `answer` when it is one this page answers. */
  handle(message: unknown): { answer: unknown } | null {
    const m = message as { type?: unknown; patterns?: unknown; granted?: unknown } | null;
    switch (m?.type) {
      case NET_ASK: {
        const patterns = m.patterns;
        if (this.stopped || !this.watcher || this.net || this.start || !Array.isArray(patterns) || !patterns.length || !patterns.every((p) => typeof p === 'string')) return { answer: false };
        const asking = { patterns: [...(patterns as string[])], answered: false };
        this.endAsk();
        this.asking = asking;
        this.phase = 'asking';
        this.stopAsk = this.host.after(ASK_TTL_MS, () => {
          if (this.asking !== asking || asking.answered) return;
          // The ask ends, and with it a start begun for a grant Chrome reported meanwhile.
          this.endAsk();
          this.abortStart();
          if (!this.net) this.phase = 'none';
        });
        // Opened now, so a grant Chrome reports after the popup closed reaches this page.
        this.ensurePort();
        return { answer: true };
      }
      case NET_ANSWER: {
        const asking = this.asking;
        if (!asking || typeof m.granted !== 'boolean') return { answer: false };
        if (m.granted) {
          // Decided: kept until its start ends, since Chrome's grant may still be on its way to the background.
          asking.answered = true;
          this.stopAsk?.();
          this.stopAsk = null;
          this.yes();
        } else {
          // A no ends the ask, and aborts the start begun for it, whatever stage it is at.
          this.endAsk();
          this.abortStart();
          if (!this.net) this.phase = 'denied';
        }
        return { answer: true };
      }
      case WATCH_STATUS:
        return { answer: this.status() };
      case STOP_WATCH:
        this.end();
        return { answer: true };
      case RESUME_WATCH:
        if (this.stopped) {
          this.stopped = false;
          this.phase = 'none';
          this.endedAt = null;
          this.watcher = this.begin();
        }
        return { answer: true };
      default:
        return null;
    }
  }

  /** A message to the background; a port Chrome already closed throws, and its drop is on its way. */
  private post(message: PageToHub): boolean {
    const port = this.port;
    if (!port) return false;
    try {
      port.postMessage(message);
      return true;
    } catch {
      this.lost(port);
      return false;
    }
  }

  private ensurePort(): PagePort | null {
    if (this.port || this.stopped) return this.port;
    const port = this.host.connect();
    if (!port) return null;
    this.port = port;
    port.onMessage.addListener((m) => this.fromHub(port, m as HubToPage));
    port.onDisconnect.addListener(() => this.lost(port));
    return port;
  }

  /** The port dropped (the background stopped, or closed it): the network watch on it ended. */
  private lost(port: PagePort): void {
    if (port !== this.port) return;
    this.port = null;
    if (this.net || this.start) this.endNet('ended');
    if (!this.asking || this.stopped) return;
    // An ask Chrome already answered ends with the start it was for; one still open listens for Chrome's grant on a new port.
    if (this.asking.answered) return this.endAsk();
    this.phase = 'asking';
    this.ensurePort();
  }

  /** The person or Chrome said yes for the ask: a start begins, or the one open learns its refusal may be out of date. */
  private yes(): void {
    if (this.start) this.start.stale = true;
    else this.beginStart();
  }

  /** Begins a start for the ask (see PageToHub). */
  private beginStart(): void {
    const asking = this.asking;
    if (!asking || this.stopped || !this.watcher || this.net || this.start) return;
    const port = this.ensurePort();
    if (!port) {
      this.phase = this.idlePhase('none');
      return;
    }
    // Only playlists on the sites asked for, chosen before the limit, so others can't crowd them out (EVALUATION 40).
    const seed = (this.host.manifests?.() ?? []).filter((u) => asking.patterns.includes(sitePattern(u) ?? '')).slice(0, MAX_SEEDS);
    const order: StartOrder = { id: this.host.newId(), patterns: [...asking.patterns], since: this.host.now(), seed };
    const start = { order, committing: false, stale: false };
    this.start = start;
    this.phase = 'starting';
    if (!this.post({ type: 'net', order })) {
      this.start = null;
      this.phase = this.idlePhase('none');
      return;
    }
    this.stopWait = this.host.after(START_TIMEOUT_MS, () => {
      if (this.start !== start) return;
      // No end in time: aborted here, and the background is told.
      this.abortStart();
      this.failed(start, 'none');
    });
  }

  private fromHub(port: PagePort, m: HubToPage): void {
    if (port !== this.port || !m || typeof m !== 'object') return;
    const start = this.start;
    switch (m.type) {
      case 'netReady':
        if (start?.order.id !== m.id || start.committing) return;
        // Committed on the ask standing now; any end of the ask has already aborted the start.
        if (!this.asking || this.stopped || !this.watcher) return this.abortStart();
        start.committing = true;
        this.post({ type: 'netCommit', id: m.id });
        return;
      case 'netOk':
        if (start?.order.id !== m.id || !start.committing || !this.watcher) return;
        this.stopWait?.();
        this.stopWait = null;
        this.start = null;
        this.endAsk();
        // What the page keeps of the start: its kept fields; the order, seed included, goes with the start.
        this.net = keptWatch(start.order);
        this.phase = 'on';
        this.endedAt = null;
        this.watcher.startNetwork(this.net.id);
        return;
      case 'netRefused':
        if (start?.order.id !== m.id) return;
        this.stopWait?.();
        this.stopWait = null;
        this.start = null;
        this.failed(start, 'denied');
        return;
      case 'netEnded':
        if (this.net?.id === m.id) this.endNet('ended');
        return;
      case 'request':
        if (this.net && m.watch === this.net.id && m.request && typeof m.request === 'object') this.watcher?.addRequest(m.request, m.watch);
        return;
      case 'granted':
        // Chrome granted some sites; the background checks that they are this ask's, and a no leaves the ask open.
        if (this.asking) this.yes();
        return;
    }
  }

  /** A start ended without a watch. One that a yes came after is begun again; otherwise the page shows `phase`. */
  private failed(start: { stale: boolean }, phase: NetPhase): void {
    if (start.stale && this.asking) {
      this.beginStart();
      if (this.start) return;
    }
    this.phase = this.idlePhase(phase);
  }

  /** Aborts the start open now, if any: the background is told, on the same port, and drops it whatever stage it is at. */
  private abortStart(): void {
    const start = this.start;
    if (!start) return;
    this.stopWait?.();
    this.stopWait = null;
    this.start = null;
    this.post({ type: 'netStop', id: start.order.id });
  }

  /**
   * What the page shows when a start came to nothing: still asking while the ask is open (a grant for other
   * sites, or one the background hadn't seen yet); otherwise `phase`, and the ask, answered, ends.
   */
  private idlePhase(phase: NetPhase): NetPhase {
    if (this.asking && !this.asking.answered) return 'asking';
    this.endAsk();
    return phase;
  }

  private endAsk(): void {
    this.stopAsk?.();
    this.stopAsk = null;
    this.asking = null;
  }

  private endNet(phase: NetPhase): void {
    this.stopWait?.();
    this.stopWait = null;
    const had = this.net;
    this.net = null;
    this.start = null;
    if (had) this.watcher?.endNetwork(had.id);
    this.phase = phase;
    if (phase === 'ended') this.endedAt = this.host.now();
  }
}

export { isNetWatch };
