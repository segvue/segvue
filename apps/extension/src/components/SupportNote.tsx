import { useEffect, useState } from 'preact/hooks';
import { t } from '../lib/i18n';
import { activeSponsorLinks } from '../lib/links';

const KEY = 'supportNoteDismissed';

/**
 * One dismissible line shown after an export, and only when sponsor links
 * are set. Never shown on the measuring screens otherwise.
 */
export function SupportNote({ visible }: { visible: boolean }) {
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    void browser.storage.local.get(KEY).then((data) => setDismissed(data[KEY] === true));
  }, []);

  if (!visible || dismissed || activeSponsorLinks().length === 0) return null;

  const close = () => {
    setDismissed(true);
    void browser.storage.local.set({ [KEY]: true });
  };

  return (
    <p class="support-note">
      <span>{t('supportNote')}</span>{' '}
      <a href={browser.runtime.getURL('/options.html')} target="_blank" rel="noopener">
        {t('supportNoteLink')}
      </a>
      <button class="link" type="button" aria-label={t('close')} title={t('close')} onClick={close}>
        ×
      </button>
    </p>
  );
}
