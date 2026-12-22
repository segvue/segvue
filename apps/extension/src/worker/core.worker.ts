/// <reference lib="webworker" />
import {
  Aggregator,
  buildExport,
  inspectDash,
  inspectHls,
  NetworkModel,
  networkRequestsCsv,
  type Fetcher,
  type FromWorker,
  type Inspection,
  type ToWorker,
} from '@segvue/core';

/**
 * Core worker: metric computation, manifest checks and export files all run
 * here, so the UI thread only drives playback and draws.
 */
const aggregator = new Aggregator();
// DevTools panel: requests made by the inspected page.
const network = new NetworkModel();
const scope = self as unknown as DedicatedWorkerGlobalScope;
let inspection: Inspection | null = null;

const fetcher: Fetcher = async (url) => {
  // In the DevTools panel, reuse manifests the page already loaded.
  const captured = network.bodyFor(url);
  if (captured !== undefined) return { ok: true, status: 200, text: captured };
  const res = await fetch(url, { cache: 'no-store', credentials: 'omit' });
  return { ok: res.ok, status: res.status, text: res.ok ? await res.text() : '' };
};

function reply(msg: FromWorker): void {
  scope.postMessage(msg);
}

scope.onmessage = async (event: MessageEvent<ToWorker>) => {
  const msg = event.data;
  switch (msg.type) {
    case 'reset':
      aggregator.reset();
      inspection = null;
      reply({ type: 'snapshot', snapshot: aggregator.snapshot() });
      return;
    case 'events':
      aggregator.push(msg.events);
      if (msg.events.some((e) => e.type === 'session')) inspection = null;
      reply({ type: 'snapshot', snapshot: aggregator.snapshot() });
      return;
    case 'inspect':
      reply({ type: 'inspecting' });
      inspection = msg.protocol === 'hls' ? await inspectHls(msg.url, fetcher) : await inspectDash(msg.url, fetcher);
      reply({ type: 'inspection', inspection });
      return;
    case 'export':
      reply({ type: 'export', file: buildExport(msg.kind, aggregator.snapshot(), msg.meta, inspection) });
      return;
    case 'net':
      network.push(msg.requests);
      reply({ type: 'net', snapshot: network.snapshot() });
      return;
    case 'netReset':
      network.reset();
      inspection = null;
      reply({ type: 'net', snapshot: network.snapshot() });
      return;
    case 'netExport':
      reply({ type: 'export', file: networkRequestsCsv(network.snapshot().requests) });
      return;
  }
};
