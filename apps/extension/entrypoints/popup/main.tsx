import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { isStreamUrl } from '@segvue/core';
import { initLanguage, localizeDocument, t } from '@/src/lib/i18n';
import { Brand, Icon } from '@/src/components/Icon';
import { LanguageMenu, useLanguage } from '@/src/components/LanguageMenu';
import { getRecent, playerUrl, removeRecent, type RecentStream } from '@/src/lib/recent';
import { AutoOpenToggle } from '@/src/components/AutoOpenToggle';
import '@/src/styles.css';
import './popup.css';

async function openPlayer(url: string): Promise<void> {
  await browser.tabs.create({ url: playerUrl(url) });
  window.close();
}

function Popup() {
  useLanguage();
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<RecentStream[]>([]);

  useEffect(() => {
    localizeDocument();
    void getRecent().then(setRecent);
  }, []);

  return (
    <div class="popup">
      <div class="popup-head">
        <Brand compact />
        <LanguageMenu />
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const url = input.trim();
          if (!isStreamUrl(url)) {
            setError(t('invalidUrl'));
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
        {error && <p class="error">{error}</p>}
      </form>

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
                onClick={() => void removeRecent(item.url).then(setRecent)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <footer class="popup-footer">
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

void initLanguage().then(() => render(<Popup />, document.getElementById('app')!));
