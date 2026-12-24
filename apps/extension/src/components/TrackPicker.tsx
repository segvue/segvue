import type { ReadonlySignal } from '@preact/signals';
import type { TrackKind } from '@segvue/core';
import { memo } from '../lib/memo';
import { t } from '../lib/i18n';
import type { EngineTracks } from '../player/engine';

interface Props {
  tracks: ReadonlySignal<EngineTracks>;
  onPick(kind: TrackKind, id: number): void;
}

// The language after the name, unless the name is the language code itself.
const name = (label: string, language: string | null) => (language && label.toLowerCase() !== language.toLowerCase() ? `${label} (${language})` : label);

/** Audio and subtitle menus under the video; hidden when the stream offers no choice. */
export const TrackPicker = memo(function TrackPicker({ tracks, onPick }: Props) {
  const { audio, subtitle, audioId, subtitleId } = tracks.value;
  if (audio.length < 2 && subtitle.length === 0) return null;
  return (
    <div class="tracks">
      {audio.length > 1 && (
        <label>
          <span>{t('trackAudio')}</span>
          <select value={audioId ?? ''} onChange={(e) => onPick('audio', Number(e.currentTarget.value))}>
            {audioId === null && <option value="">–</option>}
            {audio.map((track) => (
              <option key={track.id} value={track.id}>
                {name(track.label, track.language)}
              </option>
            ))}
          </select>
        </label>
      )}
      {subtitle.length > 0 && (
        <label>
          <span>{t('trackSubtitles')}</span>
          <select value={subtitleId ?? -1} onChange={(e) => onPick('subtitle', Number(e.currentTarget.value))}>
            <option value={-1}>{t('subtitlesOff')}</option>
            {subtitle.map((track) => (
              <option key={track.id} value={track.id}>
                {track.captions ? `${name(track.label, track.language)} · ${t('trackCaptions')}` : name(track.label, track.language)}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
});
