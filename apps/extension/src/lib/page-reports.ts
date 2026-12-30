import { badgeFor, isPageReportMessage, netWatchKey, pageReportKey, type PageReport } from './page-report';

/** The parts of the extension APIs the background needs for page reports, so tests can pass fakes. */
export interface ReportsHost {
  store: { set(items: Record<string, unknown>): Promise<void>; remove(key: string): Promise<void> };
  badge(tabId: number, text: string, color: string): Promise<void>;
  /** Whether the person stopped the watch on this tab: a report still on its way is dropped. */
  stopped?(tabId: number): boolean;
}

/**
 * Background side of the page watch. A report is kept in session storage
 * as soon as it comes (the service worker can stop at any time, so it keeps
 * nothing itself) and the tab's badge follows it. A tab that closes or moves
 * to another address drops its report.
 */
export class PageReports {
  constructor(private readonly host: ReportsHost) {}

  /**
   * Handles a runtime message; false when it isn't a page report from a tab's
   * top frame. `documentId` is the sender's document, as Chrome names it: the
   * page's stream requests go to that document only.
   */
  receive(message: unknown, tabId: number | undefined, frameId?: number, documentId?: string): boolean {
    if (tabId === undefined || (frameId !== undefined && frameId !== 0) || !isPageReportMessage(message)) return false;
    if (this.host.stopped?.(tabId)) return true;
    void this.save(tabId, { ...message.report, documentId });
    return true;
  }

  async save(tabId: number, report: PageReport): Promise<void> {
    await this.host.store.set({ [pageReportKey(tabId)]: report }).catch(() => undefined);
    const { text, color } = badgeFor(report);
    await this.host.badge(tabId, text, color).catch(() => undefined);
  }

  /** The tab closed or loads another page: its reading and its request watch go. */
  async drop(tabId: number): Promise<void> {
    await this.host.store.remove(pageReportKey(tabId)).catch(() => undefined);
    await this.host.store.remove(netWatchKey(tabId)).catch(() => undefined);
    await this.host.badge(tabId, '', '#000000').catch(() => undefined);
  }
}
