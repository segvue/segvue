import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { isStreamUrl } from '@segvue/core';
import { localizeDocument, t } from '@/src/lib/i18n';
import { getRecent, playerUrl, removeRecent, type RecentStream } from '@/src/lib/recent';
import '@/src/styles.css';
import './popup.css';

async function openPlayer(url: string): Promise<void> {
  await browser.tabs.create({ url: playerUrl(url) });
  window.close();
}

function Popup() {
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<RecentStream[]>([]);

  useEffect(() => {
    localizeDocument();
    void getRecent().then(setRecent);
  }, []);

  return (
    <div class="popup">
      <h1>SegVue</h1>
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
          {t('popupOpen')}
        </button>
        {error && <p class="error">{error}</p>}
      </form>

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
    </div>
  );
}

render(<Popup />, document.getElementById('app')!);
