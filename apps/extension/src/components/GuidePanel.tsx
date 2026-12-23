import { formatBytes, formatDuration, formatInt, formatPercent, formatSeconds, formatSignedSeconds, formatTimes } from '../lib/format';
import type { Assessment, Note, NoteValue, Perspective, PerspectiveChoice } from '../lib/guide';
import { t, type MessageKey } from '../lib/i18n';
import { Icon } from './Icon';
import { LevelBadge, statId } from './Metric';

const PERSPECTIVE_LABEL: Record<Perspective, MessageKey> = {
  general: 'perspectiveGeneral',
  live: 'perspectiveLive',
  vod: 'perspectiveVod',
};

function formatValue(v: NoteValue): string {
  if ('duration' in v) return formatDuration(v.duration);
  if ('seconds' in v) return formatSeconds(v.seconds);
  if ('share' in v) return formatPercent(v.share);
  if ('times' in v) return formatTimes(v.times);
  if ('count' in v) return formatInt(v.count);
  if ('bytes' in v) return formatBytes(v.bytes);
  if ('perMinute' in v) return t('perMinute', formatSignedSeconds(v.perMinute));
  return t('perSecond', formatSignedSeconds(v.perSecond));
}

/** Brings a figure into view and outlines it for a moment. */
function reveal(note: Note): void {
  const el = document.getElementById(statId(note.key));
  if (!el) return;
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
  choice: PerspectiveChoice;
  perspective: Perspective;
  /** What auto would pick now, named in the auto option. */
  autoPick: Perspective;
  onChoose: (choice: PerspectiveChoice) => void;
  assessment: Assessment;
  watch: MessageKey[];
  /** False until there are figures to judge. */
  ready: boolean;
}

/**
 * The reading guide: pick what the viewer is after, see what to watch for
 * it, and jump to any figure outside its limits.
 */
export function GuidePanel({ choice, perspective, autoPick, onChoose, assessment, watch, ready }: Props) {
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
          <select value={choice} onChange={(e) => onChoose((e.currentTarget as HTMLSelectElement).value as PerspectiveChoice)}>
            <option value="auto">{t('perspectiveAuto', t(PERSPECTIVE_LABEL[autoPick]))}</option>
            <option value="live">{t('perspectiveLive')}</option>
            <option value="vod">{t('perspectiveVod')}</option>
            <option value="general">{t('perspectiveGeneral')}</option>
          </select>
        </label>
      </div>

      {!ready ? (
        <p class="hint">{t('guideWaiting')}</p>
      ) : notes.length === 0 ? (
        <p class="guide-clear">
          <Icon name="check" size={14} />
          {t('guideAllClear')}
        </p>
      ) : (
        <ul class="guide-notes" aria-label={t('guideNow')}>
          {notes.map((note) => (
            <li key={`${note.key}-${note.message}`}>
              <button type="button" class="guide-note" onClick={() => reveal(note)}>
                <span class={`pill ${LEVEL_PILL[note.level]}`}>
                  {note.level !== 'info' && <Icon name="alert" size={12} />}
                  {t(LEVEL_TEXT[note.level])}
                </span>
                <span class="note-text">{t(note.message, note.values.map(formatValue))}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Closed by default: the notes above are what changes; this is the reference. */}
      <details class="guide-watch">
        <summary>{t('guideWatchFor', t(PERSPECTIVE_LABEL[perspective]))}</summary>
        <ul>
          {watch.map((key) => (
            <li key={key}>{t(key)}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}
