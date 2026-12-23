import { splitUnit } from '../lib/format';

/** One summary figure: the number large, its unit muted, red only when something is wrong. */
export function Metric({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  const { number, unit } = splitUnit(value);
  return (
    <div class={warn ? 'metric warn' : 'metric'}>
      <dt>{label}</dt>
      <dd>
        <span class="metric-value">{number}</span>
        {unit && <span class="metric-unit">{unit}</span>}
      </dd>
    </div>
  );
}
