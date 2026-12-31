import { cutAddress, stripAbsolute } from '@segvue/core';
import type { PageStatus, PageToHub, SessionToViewer } from './net-watch';

/**
 * What the page's watch may send out, one channel to a row. Everything that leaves the page's watch goes through
 * `outbound()` with its channel, in the page watch's entry script (a test holds every send there to it), so a new
 * message or a new field gets the channel's rule without anyone having to remember it.
 *
 * The rule is the same for all but one: no address leaves with its query or fragment, where signed tokens and
 * sessions sit. The one exception is the playlist addresses a network watch's start carries to the background, which
 * fetches them again with the site's own permission: a fetch needs the address whole, and those addresses go to the
 * asked sites only (page-machine.ts filters them at the source).
 */
export const OUTBOUND = {
  /** The popup's status of the page's watch (WATCH_STATUS): the reading and the kept fields of a watch. */
  popupStatus: { to: 'popup', whole: [] },
  /** The popup's Copy report (PAGE_REPORT): already without query or fragment; cut again all the same. */
  popupReport: { to: 'popup', whole: [] },
  /** The page session view (SESSION_PORT): the session's views, the request and manifest rows included. */
  viewer: { to: 'page-session.html', whole: [] },
  /** The background (PAGE_PORT): the reading for the badge, and a network watch's start, stop and commit. */
  background: { to: 'background', whole: ['net.order.seed'] },
} as const satisfies Record<string, { to: string; whole: readonly string[] }>;

export type OutboundChannel = keyof typeof OUTBOUND;

interface ChannelMessage {
  popupStatus: PageStatus | boolean | null;
  popupReport: unknown;
  viewer: SessionToViewer;
  background: PageToHub;
}

/** One string with every address in it cut at its query or fragment: a bare address whole, addresses in text where they stand. */
function cutText(text: string): string {
  return /^\S*[?#]/.test(text) && !/\s/.test(text) ? cutAddress(text) : stripAbsolute(text);
}

/** A copy of `value` with every string cut, keeping the fields at `keep` (dotted paths from the top) as they are. */
function cutAll(value: unknown, keep: readonly string[], path = ''): unknown {
  if (keep.includes(path)) return value;
  if (typeof value === 'string') return cutText(value);
  if (Array.isArray(value)) return value.map((v) => cutAll(v, keep, path));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = cutAll(v, keep, path ? `${path}.${k}` : k);
    return out;
  }
  return value;
}

/** The message as `channel` may carry it. */
export function outbound<C extends OutboundChannel>(channel: C, message: ChannelMessage[C]): ChannelMessage[C] {
  const whole = OUTBOUND[channel].whole as readonly string[];
  // Paths in `whole` are named by the message type first ('net.order.seed'), so one message type keeps them and no other.
  const type = message && typeof message === 'object' && 'type' in message ? String((message as { type: unknown }).type) : '';
  const keep = whole.filter((p) => p.startsWith(`${type}.`)).map((p) => p.slice(type.length + 1));
  return cutAll(message, keep) as ChannelMessage[C];
}
