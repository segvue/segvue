import type { NetRequest } from '@segvue/core';
import { isNetWatch, NET_ANSWER, NET_ASK, RESUME_WATCH, STOP_WATCH, WATCH_STATUS, type HubToPage, type NetPhase, type NetWatch, type PageStatus, type PageToHub } from './net-watch';
import type { PageReport } from './page-report';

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
}

/** An ask older than this is no longer the person's: it ends, and a grant made later elsewhere doesn't start the watch. */
export const ASK_TTL_MS = 10 * 60_000;
/** How long the page waits for the background to start a network watch before giving it up. */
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
  private pending: NetWatch | null = null;
  /**
   * The person's ask, until it is answered: by a start, by their no or Chrome's, or by its time running out.
   * A grant Chrome reports for other sites doesn't use it up. `answered`: Chrome said yes to the prompt.
   */
  private asking: { patterns: string[]; answered: boolean } | null = null;
  private endedAt: number | null = null;
  private stopWait: (() => void) | null = null;
  private stopAsk: (() => void) | null = null;
  /**
   * Counts the person's decisions (an ask, Chrome's answer to the prompt) and Chrome's grants. A start
   * carries the count it was sent under, and its answer is judged against the decision standing when it
   * arrives, not the one it was sent for (EVALUATION 37).
   */
  private decision = 0;
  private pendingDecision = 0;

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
    const net = this.net && { ...this.net, patterns: [...this.net.patterns] };
    return { stopped: this.stopped, phase: this.stopped ? 'none' : this.phase, net, endedAt: this.endedAt, report: this.watcher?.current() ?? null };
  }

  /** One message from the popup; `answer` when it is one this page answers. */
  handle(message: unknown): { answer: unknown } | null {
    const m = message as { type?: unknown; patterns?: unknown; granted?: unknown } | null;
    switch (m?.type) {
      case NET_ASK: {
        const patterns = m.patterns;
        if (this.stopped || !this.watcher || this.net || this.pending || !Array.isArray(patterns) || !patterns.length || !patterns.every((p) => typeof p === 'string')) return { answer: false };
        const asking = { patterns: [...(patterns as string[])], answered: false };
        this.endAsk();
        this.decision += 1;
        this.asking = asking;
        this.phase = 'asking';
        this.stopAsk = this.host.after(ASK_TTL_MS, () => {
          if (this.asking !== asking) return;
          this.endAsk();
          if (this.phase === 'asking') this.phase = 'none';
        });
        // Opened now, so a grant Chrome reports after the popup closed reaches this page.
        this.ensurePort();
        return { answer: true };
      }
      case NET_ANSWER: {
        const asking = this.asking;
        if (!asking || typeof m.granted !== 'boolean') return { answer: false };
        this.decision += 1;
        if (m.granted) {
          // Kept until the start is answered: Chrome's grant may still be on its way to the background.
          asking.answered = true;
          this.start(asking.patterns);
        } else {
          // A no takes back a start already sent: the background is told, and won't start it.
          this.endAsk();
          this.cancelStart();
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
    if (this.net || this.pending) this.endNet('ended');
    if (!this.asking || this.stopped) return;
    // An ask Chrome already answered ends with the start it was for; one still open listens for Chrome's grant on a new port.
    if (this.asking.answered) return this.endAsk();
    this.phase = 'asking';
    this.ensurePort();
  }

  private start(patterns: string[]): void {
    if (this.stopped || !this.watcher || this.net || this.pending) return;
    const port = this.ensurePort();
    if (!port) {
      this.phase = this.idlePhase('none');
      return;
    }
    const watch: NetWatch = { id: this.host.newId(), patterns: [...patterns], since: this.host.now() };
    this.pending = watch;
    this.pendingDecision = this.decision;
    this.phase = 'starting';
    if (!this.post({ type: 'net', watch })) {
      this.pending = null;
      this.phase = this.idlePhase('none');
      return;
    }
    this.stopWait = this.host.after(START_TIMEOUT_MS, () => {
      if (this.pending?.id !== watch.id) return;
      // No answer in time: given up here, and the background is told.
      this.cancelStart();
      if (!this.retryStart()) this.phase = this.idlePhase('none');
    });
  }

  private fromHub(port: PagePort, m: HubToPage): void {
    if (port !== this.port || !m || typeof m !== 'object') return;
    switch (m.type) {
      case 'netOk':
        if (this.pending?.id !== m.id || !this.watcher) return;
        this.stopWait?.();
        this.endAsk();
        this.net = this.pending;
        this.pending = null;
        this.phase = 'on';
        this.endedAt = null;
        this.watcher.startNetwork(this.net.id);
        return;
      case 'netRefused':
        if (this.pending?.id !== m.id) return;
        this.stopWait?.();
        this.pending = null;
        // A no to a start sent before the person's latest yes, or Chrome's latest grant, is asked again once.
        if (!this.retryStart()) this.phase = this.idlePhase('denied');
        return;
      case 'netEnded':
        if (this.net?.id === m.id) this.endNet('ended');
        return;
      case 'request':
        if (this.net && m.watch === this.net.id && m.request && typeof m.request === 'object') this.watcher?.addRequest(m.request, m.watch);
        return;
      case 'granted':
        // Chrome granted some sites; the background checks that they are this ask's, and a no leaves the ask open.
        if (this.asking) {
          this.decision += 1;
          this.start(this.asking.patterns);
        }
        return;
    }
  }

  /** A start that came to nothing, sent before the decision standing now: started again for it. */
  private retryStart(): boolean {
    if (this.pendingDecision === this.decision || !this.asking) return false;
    this.start(this.asking.patterns);
    return this.pending !== null;
  }

  /** Takes back the start on its way, if any: the background is told, on the same port, and won't start it. */
  private cancelStart(): void {
    const pending = this.pending;
    if (!pending) return;
    this.stopWait?.();
    this.stopWait = null;
    this.pending = null;
    this.post({ type: 'netStop', id: pending.id });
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
    this.pending = null;
    if (had) this.watcher?.endNetwork(had.id);
    this.phase = phase;
    if (phase === 'ended') this.endedAt = this.host.now();
  }
}

export { isNetWatch };
