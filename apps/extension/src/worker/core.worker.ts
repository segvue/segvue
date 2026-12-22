/// <reference lib="webworker" />
import { Aggregator, type FromWorker, type ToWorker } from '@segvue/core';

/**
 * Core worker: all metric computation runs here so the UI thread only
 * drives playback and draws.
 */
const aggregator = new Aggregator();
const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = (event: MessageEvent<ToWorker>) => {
  const msg = event.data;
  if (msg.type === 'reset') aggregator.reset();
  else if (msg.type === 'events') aggregator.push(msg.events);
  const reply: FromWorker = { type: 'snapshot', snapshot: aggregator.snapshot() };
  scope.postMessage(reply);
};
