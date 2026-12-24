/// <reference lib="webworker" />
import {
  Aggregator,
  buildExport,
  carryQuery,
  inspectDash,
  inspectHls,
  NetworkModel,
  networkRequestsCsv,
  type Fetcher,
  type FromWorker,
  type Inspection,
  type NetworkSent,
  type RequestOptions,
  type ViewSent,
  type ToWorker,
} from '@segvue/core';
import { fetchBytes, fetchText } from './fetch-text';

/**
 * Core worker: metric computation, manifest checks and export files all run
 * here, so the UI thread only drives playback and draws.
 */
const aggregator = new Aggregator();
// DevTools panel: requests made by the inspected page.
const network = new NetworkModel();
const scope = self as unknown as DedicatedWorkerGlobalScope;
let inspection: Inspection | null = null;
/**
 * Bumped on every new session, reset or new check. A check that finishes after
 * the number moved on belongs to an older page or stream and is dropped.
 */
let generation = 0;
/** What the last views carried; null sends everything next time. */
let playerSent: ViewSent | null = null;
let networkSent: NetworkSent | null = null;
/** Cancels the requests of the check in progress, when a newer one or a reset makes it pointless. */
let inspectAbort: AbortController | null = null;

function cancelInspection(): void {
  if (inspectAbort === null) return;
  inspectAbort.abort();
  inspectAbort = null;
  // The UI shows the check as running until told otherwise; its result will be dropped.
  reply({ type: 'inspectCancelled' });
}

/** Views copy chart data to the UI, so send at most this often. */
const VIEW_MS = 500;

/** Sends one view after a burst of updates instead of one per message. */
function throttled(send: () => void): { mark(): void; now(): void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last = 0;
  const fire = () => {
    timer = null;
    last = Date.now();
    send();
  };
  return {
    mark() {
      if (timer !== null) return;
      timer = setTimeout(fire, Math.max(0, VIEW_MS - (Date.now() - last)));
    },
    now() {
      if (timer !== null) clearTimeout(timer);
      fire();
    },
  };
}

const playerView = throttled(() => {
  const view = aggregator.view(playerSent);
  playerSent = aggregator.partVersions;
  reply({ type: 'view', view });
});
const networkView = throttled(() => {
  const view = network.view(networkSent);
  networkSent = network.sent;
  reply({ type: 'net', view });
});

function fetcherFor(signal: AbortSignal, request?: RequestOptions): Fetcher {
  return async (url) => {
    // In the DevTools panel, reuse manifests the page already loaded.
    const captured = network.bodyFor(url);
    if (captured !== undefined) return { ok: true, status: 200, text: captured };
    return fetchText(withQuery(url, request), { signal, request });
  };
}

/** With the carry option, requests to the stream's host get its query (a signed token) too. */
let streamUrl = '';
function withQuery(url: string, request?: RequestOptions): string {
  return request?.carryQuery && streamUrl ? carryQuery(url, streamUrl) : url;
}

function reply(msg: FromWorker): void {
  scope.postMessage(msg);
}

async function handle(msg: ToWorker): Promise<void> {
  switch (msg.type) {
    case 'reset':
      cancelInspection();
      aggregator.reset();
      inspection = null;
      generation += 1;
      playerSent = null;
      playerView.now();
      return;
    case 'events':
      aggregator.push(msg.events);
      if (msg.events.some((e) => e.type === 'session')) {
        cancelInspection();
        inspection = null;
        generation += 1;
        playerSent = null;
        playerView.now();
      } else {
        playerView.mark();
      }
      return;
    case 'inspect': {
      cancelInspection();
      const abort = new AbortController();
      inspectAbort = abort;
      generation += 1;
      const mine = generation;
      reply({ type: 'inspecting' });
      streamUrl = msg.url;
      const fetcher = fetcherFor(abort.signal, msg.request);
      const bytes = (url: string, range: { length: number; offset: number } | null) =>
        fetchBytes(withQuery(url, msg.request), range, { signal: abort.signal, request: msg.request });
      const result = msg.protocol === 'hls' ? await inspectHls(msg.url, fetcher, Date.now, bytes) : await inspectDash(msg.url, fetcher, Date.now, bytes);
      if (inspectAbort === abort) inspectAbort = null;
      if (mine !== generation) return;
      inspection = result;
      reply({ type: 'inspection', inspection: result });
      return;
    }
    case 'export':
      reply({ type: 'export', file: buildExport(msg.kind, aggregator.snapshot(), msg.meta, inspection), purpose: msg.purpose });
      return;
    case 'net':
      network.push(msg.requests);
      networkView.mark();
      return;
    case 'netReset':
      cancelInspection();
      network.reset();
      inspection = null;
      generation += 1;
      networkSent = null;
      networkView.now();
      return;
    case 'netExport':
      reply({ type: 'export', file: networkRequestsCsv(network.snapshot().requests, msg.fullUrls), purpose: 'download' });
      return;
  }
}

// One failed message is reported, and the worker carries on with the next.
scope.onmessage = (event: MessageEvent<ToWorker>) => {
  const msg = event.data;
  handle(msg).catch((err: unknown) => {
    const purpose = msg.type === 'export' ? msg.purpose : msg.type === 'netExport' ? 'download' : undefined;
    reply({ type: 'error', during: msg.type, message: err instanceof Error ? err.message : String(err), ...(purpose ? { purpose } : {}) });
  });
};
