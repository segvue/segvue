import { useEffect, useState } from 'preact/hooks';
import { ALL_SITES, getAutoOpen, hasAllSitesAccess, setAutoOpen } from '../lib/auto-open';
import { t } from '../lib/i18n';

/** The auto-open setting with its hint, shared by the popup and the about page. */
export function AutoOpenToggle() {
  const [on, setOn] = useState(false);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([getAutoOpen(), hasAllSitesAccess()]).then(([enabled, access]) => {
      if (!cancelled) setOn(enabled && access);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggle = (next: boolean) => {
    setDenied(false);
    if (!next) {
      setOn(false);
      void setAutoOpen(false).then(() => browser.permissions.remove({ origins: ALL_SITES }));
      return;
    }
    // Save first: Chrome may close the popup while it shows the prompt,
    // and the background turns the rule on once access is granted.
    void setAutoOpen(true);
    void browser.permissions.request({ origins: ALL_SITES }).then((granted) => {
      setOn(granted);
      if (!granted) {
        setDenied(true);
        void setAutoOpen(false);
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
