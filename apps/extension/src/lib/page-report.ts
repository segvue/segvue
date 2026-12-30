import type { Level, NetRequest, NetworkSummary, Summary, VerdictFinding, VerdictLine, VerdictState } from '@segvue/core';

/**
 * What the watch on a site's page sends: the same verdict the SegVue player
 * gives, read from the page's own video, with a few figures. The background
 * keeps the newest one per tab in session storage for the popup, and sets the
 * toolbar badge from it.
 */

export const PAGE_REPORT = 'segvue:pageReport';
/** Session-storage key of a tab's latest report. */
export const PAGE_REPORT_PREFIX = 'page:';
export const pageReportKey = (tabId: number): string => `${PAGE_REPORT_PREFIX}${tabId}`;

/** The permission pattern for an origin's site: any port, as Chrome's grant prompt names the host. */
export function sitePattern(origin: string): string | null {
  try {
    const u = new URL(origin);
    return u.protocol === 'http:' || u.protocol === 'https:' ? `${u.protocol}//${u.hostname}/*` : null;
  } catch {
    return null;
  }
}
export const NET_REQUEST = 'segvue:netRequest';

export interface NetRequestMessage {
  type: typeof NET_REQUEST;
  request: NetRequest;
  /** The network watch the request was seen under; the page's watch starts its network reading over on a new one. */
  watch: string;
}

export function isNetRequestMessage(m: unknown): m is NetRequestMessage {
  if (!m || typeof m !== 'object') return false;
  const { type, request } = m as Partial<NetRequestMessage>;
  return type === NET_REQUEST && typeof (m as { watch?: unknown }).watch === 'string' && !!request && typeof request === 'object' && typeof request.url === 'string' && typeof request.status === 'number' && typeof request.startedAt === 'number';
}

/** How many findings a report carries: the popup shows the first few. */
const MAX_FINDINGS = 3;

/**
 * A finding as a report keeps it: what the popup shows and no more. The
 * verdict's evidence can quote request addresses, signed tokens included, so
 * it stays in the page; a headline carries only figures.
 */
export interface ReportFinding {
  id: string;
  level: Level;
  headline: VerdictLine;
}

const reportFindings = (findings: readonly VerdictFinding[]): ReportFinding[] =>
  findings.slice(0, MAX_FINDINGS).map((f) => ({ id: f.id, level: f.level, headline: { message: f.headline.message, values: f.headline.values } }));

/** The page's address as a report keeps it: no query (it can hold a session or a token) and no fragment. */
export function reportPage(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return url.replace(/[?#].*$/, '');
  }
}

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

export interface NetFigures {
  /** Stream requests seen (playlists, segments, keys) and how many failed. */
  requests: number;
  failed: number;
  medianTtfbMs: number | null;
  /** Share of segments the CDN's cache had, 0 to 1; null when the headers don't say. */
  hitRatio: number | null;
  /** The video rendition of the newest segment received, by the manifests' declarations, and how often it changed. Null until matched. */
  received: { width: number | null; height: number | null; bitrate: number | null; switches: number; downswitches: number } | null;
}

/** The DevTools panel's reading of the page's stream requests, as webRequest sees them. */
export interface NetReport {
  /** The network watch the reading belongs to: shown only while it is the tab's watch. */
  watch?: string;
  state: VerdictState;
  findings: ReportFinding[];
  figures: NetFigures;
}

export interface PageReport {
  /** The page the watch runs in, without its query or fragment. */
  page: string;
  /** Whether the page has a video to watch. */
  video: boolean;
  /** The playback verdict, read from the page's video. */
  state: VerdictState;
  findings: ReportFinding[];
  figures: PageFigures | null;
  /** Null until a stream request was seen (none are without the sites' permission). */
  network?: NetReport | null;
  /** The document that sent it, set by the background from the sender, never by the page. */
  documentId?: string;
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

const SEVERITY: Record<VerdictState, number> = { waiting: 0, unknown: 0, ok: 0, warn: 1, bad: 2, failed: 2 };

/** What the toolbar button shows for a tab: a mark only when the playback or the network is wrong. */
export function badgeFor(report: PageReport | null): { text: string; color: string } {
  if (!report) return { text: '', color: '#000000' };
  const worst = Math.max(report.video ? SEVERITY[report.state] : 0, report.network ? SEVERITY[report.network.state] : 0);
  if (worst === 2) return { text: '!', color: '#d93025' };
  if (worst === 1) return { text: '!', color: '#e37400' };
  return { text: '', color: '#000000' };
}

/** The network part of a report; null before any stream request. */
export function netReport(s: NetworkSummary, state: VerdictState, findings: readonly VerdictFinding[]): NetReport | null {
  if (s.requestCount === 0) return null;
  const d = s.delivery;
  return {
    state,
    findings: reportFindings(findings),
    figures: {
      requests: s.requestCount,
      failed: s.failedCount,
      medianTtfbMs: s.medianTtfbMs === null ? null : Math.round(s.medianTtfbMs / 10) * 10,
      hitRatio: d?.hitRatio == null ? null : Math.round(d.hitRatio * 100) / 100,
      received:
        s.receivedSwitches === undefined
          ? null
          : { width: s.receivedWidth ?? null, height: s.receivedHeight ?? null, bitrate: s.receivedBitrate ?? null, switches: s.receivedSwitches, downswitches: s.receivedDownswitches ?? 0 },
    },
  };
}

const round = (v: number | null, step: number): number | null => (v === null ? null : Math.round(v / step) * step);

/** The report for what was read; figures are rounded, so a report is sent again only when something a reader sees changed. */
export function pageReport(page: string, s: Summary | null, state: VerdictState, findings: readonly VerdictFinding[]): PageReport {
  if (!s) return { page: reportPage(page), video: false, state: 'waiting', findings: [], figures: null };
  const dropShare = s.totalFrames && s.droppedFrames !== null ? s.droppedFrames / s.totalFrames : null;
  return {
    page: reportPage(page),
    video: true,
    state,
    findings: reportFindings(findings),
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
