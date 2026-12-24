import type { ComponentChildren } from 'preact';
import { splitUnit } from '../lib/format';
import { countLevels, type Level, type StatKey } from '@segvue/core';
import { t } from '../lib/i18n';
import { Icon, type IconName } from './Icon';

export type Tone = 'ok' | 'warn' | 'danger';

export interface StatItem {
  label: string;
  value: string;
  /** Colour only when it means something: quiet green for a clean zero, amber or red for trouble. */
  tone?: Tone;
  /** What the figure means, shown on hover; when the value is missing, why. */
  tip: string;
  /** A short second line, such as the count behind a share. */
  sub?: string;
  /** Names the figure for the reading guide, which can flag it and scroll to it. */
  stat?: StatKey;
  /** A button under the figure that shows or hides more about it. */
  action?: { label: string; expanded: boolean; controls: string; onToggle(): void };
}

export interface StatGroup {
  title: string;
  icon: IconName;
  items: StatItem[];
}

type Levels = Partial<Record<StatKey, Level>>;

/** Element id of a figure, for the guide's links. */
export function statId(key: StatKey): string {
  return `stat-${key}`;
}

/**
 * One summary figure: the number large, its unit muted. A figure outside the
 * reading guide's limits gets a border and a warning icon, not colour alone.
 */
export function Metric({ label, value, tone, tip, sub, stat, action, level }: StatItem & { level?: Level }) {
  const { number, unit } = splitUnit(value);
  const shownTone = level === 'bad' ? 'danger' : level === 'warn' ? 'warn' : tone;
  // A word ("waiting for Play") instead of a number is set smaller, so it doesn't wrap into a tall card.
  const wordy = /\p{L}{3,}/u.test(number);
  const classes = ['metric', shownTone, level && `flag-${level}`, wordy && 'metric-text'].filter(Boolean).join(' ');
  const levelText = level === 'bad' ? t('levelBad') : level === 'warn' ? t('levelWarn') : '';
  return (
    <div class={classes} id={stat ? statId(stat) : undefined} title={levelText ? `${levelText}: ${tip}` : tip}>
      <dt>
        {level && (
          <span class="metric-flag" aria-label={levelText}>
            <Icon name="alert" size={13} />
          </span>
        )}
        {label}
      </dt>
      <dd>
        <span class="metric-value">{number}</span>
        {unit && <span class="metric-unit">{unit}</span>}
      </dd>
      {sub && <dd class="metric-sub">{sub}</dd>}
      {action && (
        <dd class="metric-action">
          <button type="button" class="link" aria-expanded={action.expanded} aria-controls={action.controls} onClick={action.onToggle}>
            {action.label} {action.expanded ? '▲' : '▼'}
          </button>
        </dd>
      )}
    </div>
  );
}

/** A section's badge: problems first, then figures worth a look. */
export function LevelBadge({ warn, bad }: { warn: number; bad: number }) {
  if (bad > 0) return <span class="pill danger level-badge">{t('badgeBad', String(bad))}</span>;
  if (warn > 0) return <span class="pill warn level-badge">{t('badgeWarn', String(warn))}</span>;
  return null;
}

/** Summary figures in labelled groups, with the reading guide's flags when given. */
export function StatGroups({ groups, levels = {} }: { groups: StatGroup[]; levels?: Levels }) {
  return (
    <div class="stat-groups">
      {groups.map((g) => {
        const counts = countLevels(levels, g.items.flatMap((i) => (i.stat ? [i.stat] : [])));
        const flag = counts.bad > 0 ? ' flag-bad' : counts.warn > 0 ? ' flag-warn' : '';
        return (
          // A group with many figures takes two columns where there is room, so it doesn't stand tall and narrow.
          <section key={g.title} class={`stat-group${flag}${g.items.length >= 5 ? ' wide' : ''}`}>
            <h4>
              <Icon name={g.icon} size={15} />
              {g.title}
              <LevelBadge {...counts} />
            </h4>
            <dl class="stat-row">
              {g.items.map((item) => (
                <Metric key={item.stat ?? item.label} {...item} level={item.stat ? levels[item.stat] : undefined} />
              ))}
            </dl>
          </section>
        );
      })}
    </div>
  );
}

/** Key of a figure for picking it out: its stat key, else its label. */
export function itemKey(item: StatItem): string {
  return item.stat ?? item.label;
}

/**
 * The figures shown large: those outside their limits first (problems,
 * then those worth a look), then the goal's key figures, up to `max`.
 */
export function pickHero(groups: StatGroup[], levels: Levels, preferred: readonly string[], max = 5): string[] {
  const items = groups.flatMap((g) => g.items);
  const keys = new Set(items.map(itemKey));
  const flagged = (level: Level) => items.filter((i) => i.stat && levels[i.stat] === level).map(itemKey);
  const picked: string[] = [];
  for (const key of [...flagged('bad'), ...flagged('warn'), ...preferred]) {
    if (picked.length >= max) break;
    if (keys.has(key) && !picked.includes(key)) picked.push(key);
  }
  return picked;
}

function MetricRow({ label, value, tone, tip, sub, stat, action, level }: StatItem & { level?: Level }) {
  const { number, unit } = splitUnit(value);
  const shownTone = level === 'bad' ? 'danger' : level === 'warn' ? 'warn' : tone;
  const levelText = level === 'bad' ? t('levelBad') : level === 'warn' ? t('levelWarn') : '';
  return (
    <div class={['stat-line', shownTone].filter(Boolean).join(' ')} id={stat ? statId(stat) : undefined} title={levelText ? `${levelText}: ${tip}` : tip}>
      <dt>
        {level && (
          <span class="metric-flag" aria-label={levelText}>
            <Icon name="alert" size={12} />
          </span>
        )}
        {label}
      </dt>
      <dd>
        <span class="stat-line-value">
          {number}
          {unit && <span class="metric-unit">{unit}</span>}
        </span>
        {sub && <span class="stat-line-sub">{sub}</span>}
        {action && (
          <button type="button" class="link" aria-expanded={action.expanded} aria-controls={action.controls} onClick={action.onToggle}>
            {action.label} {action.expanded ? '▲' : '▼'}
          </button>
        )}
      </dd>
    </div>
  );
}

/**
 * Key figures large on top, the rest as a compact list by group, so a few
 * figures don't leave a group half empty and problems stand out first.
 */
export function StatSummary({ groups, levels = {}, hero, after }: { groups: StatGroup[]; levels?: Levels; hero: readonly string[]; after?: ComponentChildren }) {
  const top = hero
    .map((key) => groups.flatMap((g) => g.items).find((i) => itemKey(i) === key))
    .filter((i): i is StatItem => i !== undefined);
  const rest = groups.map((g) => ({ ...g, items: g.items.filter((i) => !hero.includes(itemKey(i))) })).filter((g) => g.items.length > 0);
  return (
    <div class="stat-summary">
      {top.length > 0 && (
        <dl class="stat-hero">
          {top.map((item) => (
            <Metric key={itemKey(item)} {...item} level={item.stat ? levels[item.stat] : undefined} />
          ))}
        </dl>
      )}
      {after}
      {rest.length > 0 && (
        <div class="stat-list">
          {rest.map((g) => {
            const counts = countLevels(levels, g.items.flatMap((i) => (i.stat ? [i.stat] : [])));
            return (
              <section key={g.title} class="stat-list-group">
                <h4>
                  <Icon name={g.icon} size={13} />
                  {g.title}
                  <LevelBadge {...counts} />
                </h4>
                <dl>
                  {g.items.map((item) => (
                    <MetricRow key={itemKey(item)} {...item} level={item.stat ? levels[item.stat] : undefined} />
                  ))}
                </dl>
              </section>
            );
          })}
        </div>
      )}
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
