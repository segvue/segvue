import { badgeFor, type PageReport } from './page-report';

/**
 * What the popup and the toolbar show for a tab's page watch, from the
 * page's own reading and the network watch it belongs to.
 */

/** The reading to show: its network part only when it belongs to the network watch running now. */
export function viewOf(network: string | null, report: PageReport | null): PageReport | null {
  if (!report) return null;
  const shown = network !== null && report.network && report.network.watch === network ? report.network : null;
  return { ...report, network: shown };
}

/** What the toolbar button shows for a tab. */
export function badgeOf(network: string | null, report: PageReport | null): { text: string; color: string } {
  return badgeFor(viewOf(network, report));
}

/** What came of the person's last press of "Stop watching this page": the page said it stopped, or it didn't. */
export type StopResult = 'kept' | 'failed';

/**
 * What the popup's watch card shows. The page's own answer decides: a page
 * that says it stopped is stopped; a stop the page never confirmed is no
 * stop, and the card says so.
 */
export function cardMode(pageStopped: boolean, stop: StopResult | null): 'watching' | 'stopped' | 'stopFailed' {
  if (pageStopped) return 'stopped';
  return stop === 'failed' ? 'stopFailed' : 'watching';
}
