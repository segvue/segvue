import type { NetRequest } from '@segvue/core';
import { NET_ENDED, NET_START, RESUME_WATCH, STOP_WATCH, WATCH_STATUS } from './net-watch';
import { NET_REQUEST, type PageReport } from './page-report';
import { isNetWatch, type NetWatch, type PageStatus } from './tab-watch';

/** What the page's watch does with what it reads (PageWatcher, or a fake in tests). */
export interface Watching {
  startNetwork(id: string): void;
  endNetwork(id: string): void;
  addRequest(request: NetRequest, watch: string): void;
  current(): PageReport | null;
  report(force: boolean): void;
  stop(): void;
}

/**
 * The page's side of the watch, in the page's isolated world for as long as
 * its document lives: the authority on whether the person stopped the watch
 * here and which network watch the page took. It answers every message from
 * SegVue (`handle`), so a stop or a network watch counts only once it said so.
 */
export class PageControl {
  private watcher: Watching | null;
  private stopped = false;
  private net: NetWatch | null = null;

  constructor(private readonly begin: () => Watching) {
    this.watcher = begin();
  }

  /** The popup injected the script again: a fresh reading, unless stopped. */
  again(): void {
    this.watcher?.report(true);
  }

  /** Stops reading and sending (the person stopped it, or the extension was reloaded). */
  end(): void {
    this.stopped = true;
    this.net = null;
    this.watcher?.stop();
    this.watcher = null;
  }

  status(): PageStatus {
    return { stopped: this.stopped, net: this.net && { ...this.net, patterns: [...this.net.patterns] }, report: this.watcher?.current() ?? null };
  }

  /** One message from SegVue; `answer` when it is one this page answers. */
  handle(message: unknown): { answer: unknown } | null {
    const m = message as { type?: unknown; watch?: unknown; request?: unknown } | null;
    switch (m?.type) {
      case NET_REQUEST:
        // Only requests of the network watch this page took are read.
        if (this.net && m.watch === this.net.id && m.request && typeof m.request === 'object') this.watcher?.addRequest(m.request as NetRequest, this.net.id);
        return null;
      case NET_START: {
        const w = m.watch;
        if (this.stopped || !this.watcher || !isNetWatch(w)) return { answer: false };
        this.net = { id: w.id, patterns: [...w.patterns], since: w.since };
        this.watcher.startNetwork(w.id);
        return { answer: true };
      }
      case NET_ENDED:
        if (this.net && m.watch === this.net.id) {
          this.watcher?.endNetwork(this.net.id);
          this.net = null;
        }
        return { answer: true };
      case WATCH_STATUS:
        return { answer: this.status() };
      case STOP_WATCH:
        this.end();
        return { answer: true };
      case RESUME_WATCH:
        if (this.stopped) {
          this.stopped = false;
          this.watcher = this.begin();
        }
        return { answer: true };
      default:
        return null;
    }
  }
}
