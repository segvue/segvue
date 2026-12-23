/**
 * A sandboxed page with an opaque origin and no extension privileges, so its
 * requests get the same CORS checks a web page on another site would. The
 * player asks it whether a stream URL can be read cross-origin; the
 * extension's own requests skip CORS and can't tell.
 */
import { CORS_PROBE_TIMEOUT_MS, isProbeRequest, type ProbeResult } from '@/src/player/cors-protocol';

/** Only plain string pairs pass; anything else in the message is dropped. */
function safeHeaders(h: unknown): Record<string, string> {
  if (!h || typeof h !== 'object') return {};
  return Object.fromEntries(Object.entries(h).filter((e): e is [string, string] => typeof e[1] === 'string'));
}

window.addEventListener('message', async (event) => {
  // Only the page that embeds this one may ask; other frames can't reach it.
  if (event.source !== window.parent || !isProbeRequest(event.data)) return;
  const { id, url, headers } = event.data;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, CORS_PROBE_TIMEOUT_MS);
  let result: ProbeResult['result'];
  try {
    await fetch(url, { mode: 'cors', credentials: 'omit', cache: 'no-store', headers: safeHeaders(headers), signal: controller.signal });
    result = 'open';
  } catch {
    result = timedOut ? 'unknown' : 'blocked';
  } finally {
    clearTimeout(timer);
    // Headers are enough; don't download the body.
    controller.abort();
  }
  const reply: ProbeResult = { type: 'segvue-cors-result', id, result };
  // The parent is an extension page; this sandbox's opaque origin can't name it.
  window.parent.postMessage(reply, '*');
});
