import { t } from '../lib/i18n';
import { activeSponsorLinks } from '../lib/links';
import { supportNoteDismissed } from '../lib/settings';

/**
 * One dismissible line shown after an export, and only when sponsor links
 * are set. Never shown on the measuring screens otherwise.
 */
export function SupportNote({ visible }: { visible: boolean }) {
  // Wait for the saved choice, so a note closed before doesn't flash up again.
  if (!visible || activeSponsorLinks().length === 0 || !supportNoteDismissed.loaded.value || supportNoteDismissed.value.value) return null;

  return (
    <p class="support-note">
      <span>{t('supportNote')}</span>{' '}
      <a href={browser.runtime.getURL('/options.html')} target="_blank" rel="noopener">
        {t('supportNoteLink')}
      </a>
      <button class="link" type="button" aria-label={t('close')} title={t('close')} onClick={() => void supportNoteDismissed.save(true)}>
        ×
      </button>
    </p>
  );
}
