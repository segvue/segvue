import type { NetRequest } from '@segvue/core';
import { isNetWatch, keptWatch, NET_ANSWER, NET_ASK, RESUME_WATCH, STOP_WATCH, WATCH_STATUS, type HubToPage, type PageStatus, type PageToHub } from './net-watch';
import { PAGE_NET, pageStep, type PageEffect, type PageInput, type PageNet } from './page-machine';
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
  /** The playlists the page loaded so far, first loaded first (loadedManifests), for a watch to read again once committed. */
  manifests?(): string[];
}

export { ASK_TTL_MS, START_TIMEOUT_MS } from './page-machine';

/**
 * The page's side of the watch, in the page's isolated world for as long as
 * its document lives. It alone holds what SegVue watches here: whether the
 * person stopped it, and the network watch. Its port to the background is
 * opened when it first has something to send, and opened again after it
 * drops, for the video watch only: a network watch lives exactly as long as
 * the port it was started on, and only the person starts one.
 *
 * The network watch's rules are the state machine's (page-machine.ts); this
 * class feeds it every input and runs what it gives back.
 */
export class PageControl {
  private watcher: Watching | null;
  private port: PagePort | null = null;
  private net: PageNet = PAGE_NET;
  private stopAsk: (() => void) | null = null;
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
    if (this.net.stopped || !this.ensurePort()) return;
    this.post({ type: 'report', report });
  }

  /** Stops reading and sending (the person stopped it, or the extension was reloaded). */
  end(): void {
    this.dispatch({ type: 'stop' });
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
    const s = this.net;
    return { stopped: s.stopped, phase: s.stopped ? 'none' : s.phase, net: s.net && keptWatch(s.net), endedAt: s.endedAt, report: this.watcher?.current() ?? null };
  }

  /** One message from the popup; `answer` when it is one this page answers. */
  handle(message: unknown): { answer: unknown } | null {
    const m = message as { type?: unknown; patterns?: unknown; granted?: unknown } | null;
    switch (m?.type) {
      case NET_ASK: {
        const patterns = m.patterns;
        if (!Array.isArray(patterns) || !patterns.every((p) => typeof p === 'string')) return { answer: false };
        return { answer: this.dispatch({ type: 'ask', patterns: patterns as string[] }) ?? false };
      }
      case NET_ANSWER:
        if (typeof m.granted !== 'boolean') return { answer: false };
        return { answer: this.dispatch({ type: 'answer', granted: m.granted }) ?? false };
      case WATCH_STATUS:
        return { answer: this.status() };
      case STOP_WATCH:
        this.end();
        return { answer: true };
      case RESUME_WATCH:
        if (this.net.stopped) {
          this.dispatch({ type: 'resume' });
          this.watcher = this.begin();
        }
        return { answer: true };
      default:
        return null;
    }
  }

  /** One input to the state machine, and what it gives back done. */
  private dispatch(input: PageInput): boolean | undefined {
    // A start can begin on most inputs: the port it needs is opened first when it can be.
    if (input.type !== 'stop' && input.type !== 'lost' && !this.net.stopped) this.ensurePort();
    const step = pageStep(this.net, input, {
      now: this.host.now(),
      port: this.port !== null,
      watching: !this.net.stopped && this.watcher !== null,
      newId: () => this.host.newId(),
      manifests: () => this.host.manifests?.() ?? [],
    });
    this.net = step.state;
    for (const effect of step.effects) this.apply(effect);
    return step.answer;
  }

  private apply(effect: PageEffect): void {
    switch (effect.type) {
      case 'post':
        this.post(effect.message);
        return;
      case 'connect':
        this.ensurePort();
        return;
      case 'askTimer': {
        this.stopAsk?.();
        const key = effect.key;
        this.stopAsk = this.host.after(effect.ms, () => this.dispatch({ type: 'askExpired', key }));
        return;
      }
      case 'startTimer': {
        this.stopWait?.();
        const id = effect.id;
        this.stopWait = this.host.after(effect.ms, () => this.dispatch({ type: 'startExpired', id }));
        return;
      }
      case 'cancelAskTimer':
        this.stopAsk?.();
        this.stopAsk = null;
        return;
      case 'cancelStartTimer':
        this.stopWait?.();
        this.stopWait = null;
        return;
      case 'startNetwork':
        this.watcher?.startNetwork(effect.id);
        return;
      case 'endNetwork':
        this.watcher?.endNetwork(effect.id);
        return;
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
    if (this.port || this.net.stopped) return this.port;
    const port = this.host.connect();
    if (!port) return null;
    this.port = port;
    port.onMessage.addListener((m) => this.fromHub(port, m as HubToPage));
    port.onDisconnect.addListener(() => this.lost(port));
    return port;
  }

  /** The port dropped (the background stopped, or closed it). */
  private lost(port: PagePort): void {
    if (port !== this.port) return;
    this.port = null;
    this.dispatch({ type: 'lost' });
  }

  private fromHub(port: PagePort, m: HubToPage): void {
    if (port !== this.port || !m || typeof m !== 'object') return;
    if (m.type === 'request') {
      const net = this.net.net;
      if (net && m.watch === net.id && m.request && typeof m.request === 'object') this.watcher?.addRequest(m.request, m.watch);
      return;
    }
    if (typeof m.type !== 'string') return;
    this.dispatch({ type: 'hub', message: m });
  }
}

export { isNetWatch };
