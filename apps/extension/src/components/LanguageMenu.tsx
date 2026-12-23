import { useEffect, useState } from 'preact/hooks';
import { LANGUAGE_NAMES, LANGUAGES, languageChoice, onLanguageChange, setLanguage, t, type LanguageChoice } from '../lib/i18n';

/** Re-renders the calling component when the language changes. Returns the language choice. */
export function useLanguage(): LanguageChoice {
  const [value, setValue] = useState(languageChoice());
  useEffect(() => onLanguageChange(() => setValue(languageChoice())), []);
  return value;
}

export function LanguageMenu() {
  const value = useLanguage();
  return (
    <label class="lang-menu" title={t('languageLabel')}>
      <span class="sr-only">{t('languageLabel')}</span>
      <svg class="icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z" />
      </svg>
      <select value={value} onChange={(e) => void setLanguage(e.currentTarget.value as LanguageChoice)}>
        <option value="auto">{t('languageAuto')}</option>
        {LANGUAGES.map((l) => (
          <option key={l} value={l}>
            {LANGUAGE_NAMES[l]}
          </option>
        ))}
      </select>
    </label>
  );
}
