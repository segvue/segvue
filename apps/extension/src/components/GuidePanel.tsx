import { formatBytes, formatDuration, formatInt, formatPercent, formatSeconds, formatSignedSeconds, formatTimes } from '../lib/format';
import type { Assessment, Goal, GoalChoice, Note, NoteValue } from '@segvue/core';
import { t, type MessageKey } from '../lib/i18n';
import { Icon } from './Icon';
import { LevelBadge, statId } from './Metric';

export const GOAL_LABEL: Record<Goal, MessageKey> = {
  general: 'perspectiveGeneral',
  live: 'perspectiveLive',
  vod: 'perspectiveVod',
};

/** A note or verdict value in the reader's language. */
export function formatValue(v: NoteValue): string {
  if ('duration' in v) return formatDuration(v.duration);
  if ('seconds' in v) return formatSeconds(v.seconds);
  if ('share' in v) return formatPercent(v.share);
  if ('times' in v) return formatTimes(v.times);
  if ('count' in v) return formatInt(v.count);
  if ('bytes' in v) return formatBytes(v.bytes);
  return t('perMinute', formatSignedSeconds(v.perMinute));
}

/** Brings a figure into view and outlines it for a moment. */
function reveal(note: Note): void {
  const el = document.getElementById(statId(note.key));
  if (!el) return;
  // Figures are folded under the verdict; open the fold first.
  const fold = el.closest('details');
  if (fold && !fold.open) fold.open = true;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.remove('flash');
  // Restart the animation when the same note is clicked twice.
  void el.offsetWidth;
  el.classList.add('flash');
  el.addEventListener('animationend', () => el.classList.remove('flash'), { once: true });
}

const LEVEL_TEXT: Record<Note['level'], MessageKey> = { bad: 'levelBad', warn: 'levelWarn', info: 'levelInfo' };
const LEVEL_PILL: Record<Note['level'], string> = { bad: 'danger', warn: 'warn', info: 'accent' };

interface Props {
  choice: GoalChoice;
  goal: Goal;
  /** What auto would pick now, named in the auto option. */
  autoPick: Goal;
  onChoose: (choice: GoalChoice) => void;
  assessment: Assessment;
  /** Message keys of the lines to watch. */
  watch: readonly string[];
  /** False until there are figures to judge. */
  ready: boolean;
  /** What the figures come from, so the verdicts aren't read as the site's own player. */
  basis: string;
  /**
   * The notes under the verdict finding they belong to (core groupNotes), with
   * the finding's headline as text; a group with no headline holds the rest.
   * Without it, the notes show as one list.
   */
  groups?: readonly { headline: string | null; level: 'warn' | 'bad' | null; notes: readonly Note[] }[];
}

/** The guide's notes, worst first; each brings its figure into view. */
export function NoteList({ notes }: { notes: readonly Note[] }) {
  return (
    <ul class="guide-notes" aria-label={t('guideNow')}>
      {notes.map((note) => (
        <li key={`${note.key}-${note.message}`}>
          <button type="button" class="guide-note" onClick={() => reveal(note)}>
            <span class={`pill ${LEVEL_PILL[note.level]}`}>
              {note.level !== 'info' && <Icon name="alert" size={12} />}
              {t(LEVEL_TEXT[note.level])}
            </span>
            <span class="note-text">
              {t(note.message as MessageKey, note.values.map(formatValue))}
              {note.limit && <span class="note-limit">{t('guideLimit', formatValue(note.limit))}</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * The reading guide: pick what the viewer is after, see what to watch for
 * it, and jump to any figure outside its limits.
 */
export function GuidePanel({ choice, goal, autoPick, onChoose, assessment, watch, ready, basis, groups }: Props) {
  const { notes } = assessment;
  const warn = notes.filter((n) => n.level === 'warn').length;
  const bad = notes.filter((n) => n.level === 'bad').length;
  return (
    <section class="guide" aria-label={t('guideTitle')}>
      <div class="guide-head">
        <h3>
          <Icon name="search" size={15} />
          {t('guideTitle')}
          {ready && <LevelBadge warn={warn} bad={bad} />}
        </h3>
        <label class="guide-select">
          <span>{t('guidePerspective')}</span>
          <select value={choice} onChange={(e) => onChoose((e.currentTarget as HTMLSelectElement).value as GoalChoice)}>
            <option value="auto">{t('perspectiveAuto', t(GOAL_LABEL[autoPick]))}</option>
            <option value="live">{t('perspectiveLive')}</option>
            <option value="vod">{t('perspectiveVod')}</option>
            <option value="general">{t('perspectiveGeneral')}</option>
          </select>
        </label>
      </div>
      <p class="guide-basis">{basis}</p>

      {!ready ? (
        <p class="hint">{t('guideWaiting')}</p>
      ) : notes.length === 0 ? (
        <p class="guide-clear">
          <Icon name="check" size={14} />
          {t('guideAllClear')}
        </p>
      ) : groups && groups.some((g) => g.headline !== null) ? (
        // Each finding with the notes it explains, so a warning beside the verdict reads as part of it.
        groups.map((g, i) => (
          <div class="guide-group" key={g.headline ?? `rest-${i}`}>
            <h4 class="guide-group-head">
              {g.headline !== null && g.level && <span class={`pill ${g.level === 'bad' ? 'danger' : 'warn'}`}>{t(g.level === 'bad' ? 'vStateBad' : 'vStateWarn')}</span>}
              {g.headline ?? t('guideOtherNotes')}
            </h4>
            <NoteList notes={g.notes} />
          </div>
        ))
      ) : (
        <NoteList notes={notes} />
      )}

      {/* Closed by default: the notes above are what changes; this is the reference. */}
      <details class="guide-watch">
        <summary>{t('guideWatchFor', t(GOAL_LABEL[goal]))}</summary>
        <ul>
          {watch.map((key) => (
            <li key={key}>{t(key as MessageKey)}</li>
          ))}
        </ul>
        <p class="guide-limits-note">{t('guideLimitsNote')}</p>
      </details>
    </section>
  );
}
