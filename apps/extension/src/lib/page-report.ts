import type { Summary, VerdictFinding, VerdictState } from '@segvue/core';

/**
 * What the watch on a site's page sends: the same verdict the SegVue player
 * gives, read from the page's own video, with a few figures. The background
 * keeps the newest one per tab in session storage for the popup, and sets the
 * toolbar badge from it.
 */

export const PAGE_REPORT = 'segvue:pageReport';
/** Session-storage key of a tab's latest report. */
export const pageReportKey = (tabId: number): string => `page:${tabId}`;

/** How many findings a report carries: the popup shows the first few. */
const MAX_FINDINGS = 3;

export interface PageFigures {
  stallCount: number;
  stallMs: number;
  /** Share of decoded frames dropped, 0 to 1; null before any frame. */
  dropShare: number | null;
  width: number | null;
  height: number | null;
  bufferAhead: number | null;
  live: boolean | null;
}

export interface PageReport {
  /** The page the watch runs in, without its #fragment. */
  page: string;
  /** Whether the page has a video to watch. */
  video: boolean;
  state: VerdictState;
  findings: VerdictFinding[];
  figures: PageFigures | null;
}

export interface PageReportMessage {
  type: typeof PAGE_REPORT;
  report: PageReport;
}

export function isPageReportMessage(m: unknown): m is PageReportMessage {
  if (!m || typeof m !== 'object') return false;
  const { type, report } = m as Partial<PageReportMessage>;
  return type === PAGE_REPORT && !!report && typeof report === 'object' && typeof report.page === 'string' && typeof report.state === 'string' && Array.isArray(report.findings);
}

/** What the toolbar button shows for a tab: a mark only when something is wrong. */
export function badgeFor(report: PageReport | null): { text: string; color: string } {
  if (!report || !report.video) return { text: '', color: '#000000' };
  if (report.state === 'bad' || report.state === 'failed') return { text: '!', color: '#d93025' };
  if (report.state === 'warn') return { text: '!', color: '#e37400' };
  return { text: '', color: '#000000' };
}

const round = (v: number | null, step: number): number | null => (v === null ? null : Math.round(v / step) * step);

/** The report for what was read; figures are rounded, so a report is sent again only when something a reader sees changed. */
export function pageReport(page: string, s: Summary | null, state: VerdictState, findings: readonly VerdictFinding[]): PageReport {
  if (!s) return { page, video: false, state: 'waiting', findings: [], figures: null };
  const dropShare = s.totalFrames && s.droppedFrames !== null ? s.droppedFrames / s.totalFrames : null;
  return {
    page,
    video: true,
    state,
    findings: findings.slice(0, MAX_FINDINGS),
    figures: {
      stallCount: s.stallCount,
      stallMs: round(s.totalStallMs, 100) ?? 0,
      dropShare: round(dropShare, 0.001),
      width: s.videoWidth,
      height: s.videoHeight,
      bufferAhead: round(s.bufferAhead, 1),
      live: s.live,
    },
  };
}
