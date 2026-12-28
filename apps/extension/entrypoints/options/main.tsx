import { render } from 'preact';
import { initLanguage, t, type MessageKey } from '@/src/lib/i18n';
import { LanguageMenu } from '@/src/components/LanguageMenu';
import { ISSUES_URL, PRIVACY_URL, REPO_URL, activeSponsorLinks, type SponsorLink } from '@/src/lib/links';
import { AutoOpenToggle } from '@/src/components/AutoOpenToggle';
import { PrivacyToggles } from '@/src/components/PrivacyToggles';
import { ThemeSelect } from '@/src/components/ThemeSelect';
import '@/src/styles.css';
import { initTheme } from '@/src/lib/theme';
import './options.css';
import { SaveFailedNote } from '@/src/components/SaveFailedNote';

initTheme();

const SPONSOR_LABEL: Record<SponsorLink['id'], MessageKey> = {
  githubSponsors: 'sponsorGithub',
  paypal: 'sponsorPaypal',
};

function About() {
  const sponsors = activeSponsorLinks();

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
      <SaveFailedNote />

      <section class="panel">
        <p>{t('extDescription')}</p>
        <p class="hint">{t('aboutPrivacy')}</p>
      </section>

      <section class="panel">
        <h2>{t('aboutSettings')}</h2>
        <ThemeSelect />
        <AutoOpenToggle />
        <PrivacyToggles />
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
