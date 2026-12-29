import { requestFailed, requestTooEarly } from '@segvue/core';
import { DASH } from '../lib/format';

/** HTTP status as a pill: green for 2xx/3xx, amber for 425 (asked too early, no media), red for errors and failed requests. */
export function StatusPill({ status }: { status: number }) {
  const tone = requestFailed({ status }) ? 'danger' : requestTooEarly({ status }) ? 'warn' : 'ok';
  return <span class={`pill ${tone}`}>{status || DASH}</span>;
}
