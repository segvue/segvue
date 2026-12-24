import { RECENT_KEY } from '../lib/recent';
import { t } from '../lib/i18n';
import { fullUrlsSetting, keepRecentSetting } from '../lib/settings';

/** What SegVue keeps of the addresses it plays: the recent list, and tokens in exported files. */
export function PrivacyToggles() {
  const keepRecent = keepRecentSetting.value.value;
  const fullUrls = fullUrlsSetting.value.value;
  return (
    <>
      <label class="toggle">
        <input
          type="checkbox"
          checked={keepRecent}
          onChange={(e) => {
            const next = e.currentTarget.checked;
            void keepRecentSetting.save(next);
            if (!next) void browser.storage.local.set({ [RECENT_KEY]: [] });
          }}
        />
        <span>{t('keepRecentLabel')}</span>
      </label>
      <p class="hint">{t('keepRecentHint')}</p>
      <label class="toggle">
        <input type="checkbox" checked={fullUrls} onChange={(e) => void fullUrlsSetting.save(e.currentTarget.checked)} />
        <span>{t('fullUrlsLabel')}</span>
      </label>
      <p class="hint">{t('fullUrlsHint')}</p>
    </>
  );
}
