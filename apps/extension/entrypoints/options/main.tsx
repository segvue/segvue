import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { initLanguage, localizeDocument, t, type MessageKey } from '@/src/lib/i18n';
import { LanguageMenu, useLanguage } from '@/src/components/LanguageMenu';
import { ISSUES_URL, PRIVACY_URL, REPO_URL, activeSponsorLinks, type SponsorLink } from '@/src/lib/links';
import { ALL_SITES, getAutoOpen, hasAllSitesAccess, setAutoOpen } from '@/src/lib/auto-open';
import '@/src/styles.css';
import './options.css';

const SPONSOR_LABEL: Record<SponsorLink['id'], MessageKey> = {
  githubSponsors: 'sponsorGithub',
  paypal: 'sponsorPaypal',
};

function About() {
  useLanguage();
  const [autoOpen, setAutoOpenState] = useState(false);
  const [denied, setDenied] = useState(false);
  const sponsors = activeSponsorLinks();

  useEffect(() => {
    localizeDocument();
    void Promise.all([getAutoOpen(), hasAllSitesAccess()]).then(([on, access]) => setAutoOpenState(on && access));
  }, []);

  const toggle = (on: boolean) => {
    setDenied(false);
    if (!on) {
      setAutoOpenState(false);
      void setAutoOpen(false).then(() => browser.permissions.remove({ origins: ALL_SITES }));
      return;
    }
    void setAutoOpen(true);
    void browser.permissions.request({ origins: ALL_SITES }).then((granted) => {
      setAutoOpenState(granted);
      if (!granted) {
        setDenied(true);
        void setAutoOpen(false);
      }
    });
  };

  return (
    <div class="about">
      <header>
        <img src="/icon/128.png" alt="" />
        <div>
          <h1>SegVue</h1>
          <span class="version">{t('aboutVersion', browser.runtime.getManifest().version)}</span>
        </div>
        <span class="spacer" />
        <LanguageMenu />
      </header>

      <section class="panel">
        <p>{t('extDescription')}</p>
        <p class="hint">{t('aboutPrivacy')}</p>
      </section>

      <section class="panel">
        <h2>{t('aboutSettings')}</h2>
        <label class="toggle">
          <input type="checkbox" checked={autoOpen} onChange={(e) => toggle(e.currentTarget.checked)} />
          <span>{t('autoOpenLabel')}</span>
        </label>
        <p class="hint">{t('autoOpenHint')}</p>
        {denied && <p class="error">{t('autoOpenDenied')}</p>}
      </section>

      <section class="panel">
        <h2>{t('aboutSupport')}</h2>
        <p>{t('aboutSupportText')}</p>
        {sponsors.length > 0 ? (
          <div class="sponsors">
            {sponsors.map((s) => (
              <a key={s.id} class="btn primary" href={s.url} target="_blank" rel="noopener noreferrer">
                {t(SPONSOR_LABEL[s.id])}
              </a>
            ))}
          </div>
        ) : (
          <p class="hint">{t('aboutSupportSoon')}</p>
        )}
      </section>

      <section class="panel">
        <h2>{t('aboutLinks')}</h2>
        <ul class="links">
          <li>
            <a href={REPO_URL} target="_blank" rel="noopener noreferrer">{t('aboutSource')}</a>
          </li>
          <li>
            <a href={ISSUES_URL} target="_blank" rel="noopener noreferrer">{t('aboutIssues')}</a>
          </li>
          <li>
            <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">{t('aboutPrivacyPolicy')}</a>
          </li>
        </ul>
        <p class="hint">{t('aboutLicense')}</p>
      </section>
    </div>
  );
}

void initLanguage().then(() => render(<About />, document.getElementById('app')!));
