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
  /** Runs `callback` every `ms`; gives back the call that stops it. */
  every(ms: number, callback: () => void): () => void;
  /** Runs `callback` once after `ms`; gives back the call that cancels it. */
  after(ms: number, callback: () => void): () => void;
}

/** An ask older than this is no longer the person's: a grant made later elsewhere doesn't start the watch. */
export const ASK_TTL_MS = 10 * 60_000;
/** How long the page waits for the background to start a network watch before giving it up. */
export const START_TIMEOUT_MS = 5000;
/** How often the page tells the background it still watches the network (Chrome stops an idle worker after 30 s). */
export const BEAT_MS = 25_000;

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
  private asking: { patterns: string[]; at: number } | null = null;
  private endedAt: number | null = null;
  private stopBeat: (() => void) | null = null;
  private stopWait: (() => void) | null = null;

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
    this.asking = null;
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
        this.asking = { patterns: [...(patterns as string[])], at: this.host.now() };
        this.phase = 'asking';
        // Opened now, so a grant Chrome reports after the popup closed reaches this page.
        this.ensurePort();
        return { answer: true };
      }
      case NET_ANSWER: {
        const asking = this.asking;
        if (!asking || typeof m.granted !== 'boolean') return { answer: false };
        this.asking = null;
        if (m.granted) this.start(asking.patterns);
        else this.phase = 'denied';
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
  }

  private start(patterns: string[]): void {
    if (this.stopped || !this.watcher || this.net || this.pending) return;
    const port = this.ensurePort();
    if (!port) {
      this.phase = 'none';
      return;
    }
    const watch: NetWatch = { id: this.host.newId(), patterns: [...patterns], since: this.host.now() };
    this.pending = watch;
    this.phase = 'starting';
    if (!this.post({ type: 'net', watch })) {
      this.pending = null;
      this.phase = 'none';
      return;
    }
    this.stopWait = this.host.after(START_TIMEOUT_MS, () => {
      if (this.pending?.id !== watch.id) return;
      // No answer in time: given up here, and the background is told (on the same port, so after whatever it sent).
      this.pending = null;
      this.phase = 'none';
      this.post({ type: 'netStop', id: watch.id });
    });
  }

  private fromHub(port: PagePort, m: HubToPage): void {
    if (port !== this.port || !m || typeof m !== 'object') return;
    switch (m.type) {
      case 'netOk':
        if (this.pending?.id !== m.id || !this.watcher) return;
        this.stopWait?.();
        this.net = this.pending;
        this.pending = null;
        this.phase = 'on';
        this.endedAt = null;
        this.watcher.startNetwork(this.net.id);
        this.stopBeat = this.host.every(BEAT_MS, () => void this.post({ type: 'beat' }));
        return;
      case 'netRefused':
        if (this.pending?.id !== m.id) return;
        this.stopWait?.();
        this.pending = null;
        this.phase = 'denied';
        return;
      case 'netEnded':
        if (this.net?.id === m.id) this.endNet('ended');
        return;
      case 'request':
        if (this.net && m.watch === this.net.id && m.request && typeof m.request === 'object') this.watcher?.addRequest(m.request, m.watch);
        return;
      case 'granted':
        if (this.asking && this.host.now() - this.asking.at <= ASK_TTL_MS) {
          const { patterns } = this.asking;
          this.asking = null;
          this.start(patterns);
        }
        return;
    }
  }

  private endNet(phase: NetPhase): void {
    this.stopBeat?.();
    this.stopBeat = null;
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
