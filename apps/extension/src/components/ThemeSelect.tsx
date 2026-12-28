import { t, type MessageKey } from '../lib/i18n';
import { chooseTheme, themeSetting, type ThemeChoice } from '../lib/theme';

const LABELS: Record<ThemeChoice, MessageKey> = { system: 'themeSystem', light: 'themeLight', dark: 'themeDark' };

/** Light, dark or the system's choice, for every SegVue page. */
export function ThemeSelect() {
  const choice = themeSetting.value.value;
  return (
    <>
      <label class="setting-select">
        <span>{t('themeLabel')}</span>
        <select value={choice} onChange={(e) => void chooseTheme(e.currentTarget.value as ThemeChoice)}>
          {(Object.keys(LABELS) as ThemeChoice[]).map((c) => (
            <option key={c} value={c}>
              {t(LABELS[c])}
            </option>
          ))}
        </select>
      </label>
      <p class="hint">{t('themeHint')}</p>
    </>
  );
}
