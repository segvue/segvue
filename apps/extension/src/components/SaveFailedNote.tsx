import { t } from '../lib/i18n';
import { saveFailed } from '../lib/stored';

/** One line when a setting couldn't be saved; the control already shows the old value again. */
export function SaveFailedNote() {
  if (!saveFailed.value) return null;
  return (
    <p class="save-failed" role="alert">
      <span>{t('settingSaveFailed')}</span>
      <button class="link" type="button" aria-label={t('close')} title={t('close')} onClick={() => (saveFailed.value = false)}>
        ×
      </button>
    </p>
  );
}
