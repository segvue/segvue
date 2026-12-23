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
/**
 * Bumped on every new session, reset or new check. A check that finishes after
 * the number moved on belongs to an older page or stream and is dropped.
 */
let generation = 0;

/** Snapshots copy whole series to the UI, so send at most this often. */
const SNAPSHOT_MS = 500;

/** Sends one snapshot after a burst of updates instead of one per message. */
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
      timer = setTimeout(fire, Math.max(0, SNAPSHOT_MS - (Date.now() - last)));
    },
    now() {
      if (timer !== null) clearTimeout(timer);
      fire();
    },
  };
}

const playerSnapshot = throttled(() => reply({ type: 'snapshot', snapshot: aggregator.snapshot() }));
const networkSnapshot = throttled(() => reply({ type: 'net', snapshot: network.snapshot() }));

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
      generation += 1;
      playerSnapshot.now();
      return;
    case 'events':
      aggregator.push(msg.events);
      if (msg.events.some((e) => e.type === 'session')) {
        inspection = null;
        generation += 1;
        playerSnapshot.now();
      } else {
        playerSnapshot.mark();
      }
      return;
    case 'inspect': {
      generation += 1;
      const mine = generation;
      reply({ type: 'inspecting' });
      const result = msg.protocol === 'hls' ? await inspectHls(msg.url, fetcher) : await inspectDash(msg.url, fetcher);
      if (mine !== generation) return;
      inspection = result;
      reply({ type: 'inspection', inspection: result });
      return;
    }
    case 'export':
      reply({ type: 'export', file: buildExport(msg.kind, aggregator.snapshot(), msg.meta, inspection) });
      return;
    case 'net':
      network.push(msg.requests);
      networkSnapshot.mark();
      return;
    case 'netReset':
      network.reset();
      inspection = null;
      generation += 1;
      networkSnapshot.now();
      return;
    case 'netExport':
      reply({ type: 'export', file: networkRequestsCsv(network.snapshot().requests) });
      return;
  }
};
