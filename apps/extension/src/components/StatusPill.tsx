import { DASH } from '../lib/format';

/** HTTP status as a pill: green for 2xx/3xx, red for errors and failed requests. */
export function StatusPill({ status }: { status: number }) {
  const tone = status === 0 || status >= 400 ? 'danger' : 'ok';
  return <span class={`pill ${tone}`}>{status || DASH}</span>;
}
