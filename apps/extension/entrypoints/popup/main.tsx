import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { isStreamUrl } from '@segvue/core';
import { initLanguage, t, type MessageKey } from '@/src/lib/i18n';
import { Brand, Icon } from '@/src/components/Icon';
import { LanguageMenu } from '@/src/components/LanguageMenu';
import { playerUrl, removeRecent } from '@/src/lib/recent';
import { scanTab, type TabScan } from '@/src/lib/page-scan';
import { recentStreams } from '@/src/lib/settings';
import { compareUrl } from '@/src/lib/saved-sessions';
import { AutoOpenToggle } from '@/src/components/AutoOpenToggle';
import { SaveFailedNote } from '@/src/components/SaveFailedNote';
import '@/src/styles.css';
import { initTheme } from '@/src/lib/theme';
import './popup.css';

initTheme();

async function openPlayer(url: string, protocol?: 'hls' | 'dash'): Promise<void> {
  await browser.tabs.create({ url: playerUrl(url, protocol) });
  window.close();
}

/** The HLS and DASH streams of the tab the popup was opened on, each one click from the player. */
function PageStreamList() {
  const [scan, setScan] = useState<TabScan | null>(null);
  useEffect(() => {
    void browser.tabs.query({ active: true, currentWindow: true }).then(([tab]) => scanTab(tab ?? {})).then(setScan, () => setScan({ state: 'blocked' }));
  }, []);
  return (
    <section class="page-streams" aria-label={t('popupPageStreams')}>
      <h2>{t('popupPageStreams')}</h2>
      {scan === null ? (
        <p class="muted">{t('popupScanning')}</p>
      ) : scan.state === 'blocked' ? (
        <p class="muted">{t('popupPageBlocked')}</p>
      ) : scan.result.streams.length === 0 ? (
        <p class="muted">{t(scan.result.mseVideos > 0 ? 'popupPageMseOnly' : 'popupPageNone')}</p>
      ) : (
        <ul class="recent">
          {scan.result.streams.map((s) => (
            <li key={s.url}>
              <span class="pill">{s.protocol === 'hls' ? 'HLS' : 'DASH'}</span>
              <a
                href={playerUrl(s.url, s.protocol)}
                title={s.url}
                onClick={(e) => {
                  e.preventDefault();
                  void openPlayer(s.url, s.protocol);
                }}
              >
                {s.url}
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Popup() {
  const [input, setInput] = useState('');
  // A message key, so the text follows a language change.
  const [error, setError] = useState<MessageKey | null>(null);
  const recent = recentStreams.value.value;

  return (
    <div class="popup">
      <div class="popup-head">
        <Brand compact />
        <LanguageMenu />
      </div>
      <SaveFailedNote />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const url = input.trim();
          if (!isStreamUrl(url)) {
            setError('invalidUrl');
            return;
          }
          void openPlayer(url);
        }}
      >
        <input
          type="url"
          value={input}
          placeholder={t('urlPlaceholder')}
          onInput={(e) => setInput(e.currentTarget.value)}
          autoFocus
        />
        <button class="primary" type="submit">
          <Icon name="play" size={14} />
          {t('popupOpen')}
        </button>
        {error && <p class="error">{t(error)}</p>}
      </form>

      <PageStreamList />

      <AutoOpenToggle />

      <h2>{t('popupRecent')}</h2>
      {recent.length === 0 ? (
        <p class="muted">{t('popupRecentEmpty')}</p>
      ) : (
        <ul class="recent">
          {recent.map((item) => (
            <li key={item.url}>
              <a
                href={playerUrl(item.url)}
                title={item.url}
                onClick={(e) => {
                  e.preventDefault();
                  void openPlayer(item.url);
                }}
              >
                {item.url}
              </a>
              <button
                class="link"
                type="button"
                aria-label={t('remove')}
                title={t('remove')}
                onClick={() => void removeRecent(item.url)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <footer class="popup-footer">
        <a
          href={compareUrl()}
          onClick={(e) => {
            e.preventDefault();
            void browser.tabs.create({ url: compareUrl() });
            window.close();
          }}
        >
          {t('compareTitle')}
        </a>
        <a
          href={browser.runtime.getURL('/options.html')}
          onClick={(e) => {
            e.preventDefault();
            void browser.runtime.openOptionsPage();
            window.close();
          }}
        >
          {t('popupAbout')}
        </a>
      </footer>
    </div>
  );
}

// The recent list is read before the first render, so the popup doesn't open empty and then fill in.
void Promise.all([initLanguage(), recentStreams.load()]).then(() => render(<Popup />, document.getElementById('app')!));
