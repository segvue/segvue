import type { MediaKind } from '@segvue/core';

/** Message keys from public/_locales/en/messages.json. */
export type MessageKey = keyof typeof import('../../public/_locales/en/messages.json');

export function t(key: MessageKey, substitutions?: string | string[]): string {
  return browser.i18n.getMessage(key, substitutions) || key;
}

/** UI language for Intl formatting, e.g. "ko". */
export const uiLocale: string = browser.i18n.getUILanguage();

export function kindLabel(kind: MediaKind): string {
  switch (kind) {
    case 'main':
      return t('kindMain');
    case 'video':
      return t('kindVideo');
    case 'audio':
      return t('kindAudio');
    case 'subtitle':
      return t('kindSubtitle');
    default:
      return t('kindUnknown');
  }
}

/** Sets document language and fills elements marked with data-i18n. */
export function localizeDocument(): void {
  document.documentElement.lang = uiLocale;
  for (const el of document.querySelectorAll<HTMLElement>('[data-i18n]')) {
    el.textContent = t(el.dataset.i18n as MessageKey);
  }
}
