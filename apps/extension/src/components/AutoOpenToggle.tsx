import { useState } from 'preact/hooks';
import { ALL_SITES } from '../lib/auto-open';
import { t } from '../lib/i18n';
import { allSitesAccess, autoOpenSetting } from '../lib/settings';

/**
 * The auto-open setting with its hint, shared by the popup and the about
 * page. It follows the saved setting and the site access, so a change on one
 * page shows on the other.
 */
export function AutoOpenToggle() {
  const [asking, setAsking] = useState(false);
  const [denied, setDenied] = useState(false);
  const on = asking || (autoOpenSetting.value.value && allSitesAccess().value);

  const toggle = (next: boolean) => {
    setDenied(false);
    if (!next) {
      // Access stays while the setting still reads on, so the two don't disagree.
      void autoOpenSetting.save(false).then((saved) => saved && browser.permissions.remove({ origins: ALL_SITES }));
      return;
    }
    // Save first: Chrome may close the popup while it shows the prompt,
    // and the background turns the rule on once access is granted.
    setAsking(true);
    void autoOpenSetting.save(true);
    void browser.permissions.request({ origins: ALL_SITES }).then((granted) => {
      setAsking(false);
      if (!granted) {
        setDenied(true);
        void autoOpenSetting.save(false);
      }
    });
  };

  return (
    <>
      <label class="toggle">
        <input type="checkbox" checked={on} onChange={(e) => toggle(e.currentTarget.checked)} />
        <span>{t('autoOpenLabel')}</span>
      </label>
      <p class="hint">{t('autoOpenHint')}</p>
      {denied && <p class="error">{t('autoOpenDenied')}</p>}
    </>
  );
}
