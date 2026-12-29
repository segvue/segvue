import { classifyResponse, RESPONSE_TONE } from '@segvue/core';
import { DASH } from '../lib/format';

/** HTTP status as a pill, coloured by the core's status table: green when it brought media or was a redirect or 304, amber for no media (425, 204, a cancel), red for errors and no answer. */
export function StatusPill({ status, cancelled }: { status: number; cancelled?: boolean }) {
  const tone = RESPONSE_TONE[classifyResponse({ status, cancelled })];
  return <span class={`pill ${tone}`}>{status || DASH}</span>;
}
