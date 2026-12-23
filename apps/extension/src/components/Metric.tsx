import { splitUnit } from '../lib/format';
import { Icon, type IconName } from './Icon';

export type Tone = 'ok' | 'warn' | 'danger';

export interface StatItem {
  label: string;
  value: string;
  /** Colour only when it means something: quiet green for a clean zero, amber or red for trouble. */
  tone?: Tone;
  /** What the figure means, shown on hover; when the value is missing, why. */
  tip: string;
}

export interface StatGroup {
  title: string;
  icon: IconName;
  items: StatItem[];
}

/** One summary figure: the number large, its unit muted. */
export function Metric({ label, value, tone, tip }: StatItem) {
  const { number, unit } = splitUnit(value);
  return (
    <div class={tone ? `metric ${tone}` : 'metric'} title={tip}>
      <dt>{label}</dt>
      <dd>
        <span class="metric-value">{number}</span>
        {unit && <span class="metric-unit">{unit}</span>}
      </dd>
    </div>
  );
}

/** Summary figures in labelled groups (timing, throughput, stability, data). */
export function StatGroups({ groups }: { groups: StatGroup[] }) {
  return (
    <div class="stat-groups">
      {groups.map((g) => (
        <section key={g.title} class="stat-group">
          <h4>
            <Icon name={g.icon} size={15} />
            {g.title}
          </h4>
          <dl class="stat-row">
            {g.items.map((item) => (
              <Metric key={item.label} {...item} />
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

/** Tone for a count where zero is good. */
export function countTone(n: number): Tone {
  return n > 0 ? 'danger' : 'ok';
}

/** Tone for download headroom: below 1× is trouble, below 1.5× is tight. */
export function headroomTone(h: number | null): Tone | undefined {
  if (h === null) return undefined;
  if (h < 1) return 'danger';
  return h < 1.5 ? 'warn' : undefined;
}
