import { computed, effect, signal } from '@preact/signals';
import type { MediaKind } from '@segvue/core';
import en from '../../public/_locales/en/messages.json';
import ja from '../../public/_locales/ja/messages.json';
import ko from '../../public/_locales/ko/messages.json';
import { formatMessage, type MessageBundle } from './messages';
import { bindStored, type StoredBinding } from './stored';

/** Message keys from public/_locales/en/messages.json. */
export type MessageKey = keyof typeof en;

/** 'auto' follows Chrome's display language. */
export type LanguageChoice = 'auto' | 'ko' | 'en' | 'ja';
export const LANGUAGES: Exclude<LanguageChoice, 'auto'>[] = ['ko', 'en', 'ja'];
/** Each language named in itself, so it can be found whatever the current language. */
export const LANGUAGE_NAMES: Record<Exclude<LanguageChoice, 'auto'>, string> = {
  ko: '한국어',
  en: 'English',
  ja: '日本語',
};

const BUNDLES: Record<Exclude<LanguageChoice, 'auto'>, MessageBundle> = { en, ko, ja };
const STORAGE_KEY = 'uiLanguage';

/**
 * The chosen language. Components that call t() during render read this
 * signal, so they re-render by themselves when the language changes.
 */
const choice = signal<LanguageChoice>('auto');
let stored: StoredBinding<LanguageChoice> | null = null;

function chromeLanguage(): Exclude<LanguageChoice, 'auto'> {
  const base = browser.i18n.getUILanguage().toLowerCase().split('-')[0];
  return base === 'ko' || base === 'ja' ? base : 'en';
}

function parseChoice(value: unknown): LanguageChoice {
  return value === 'ko' || value === 'en' || value === 'ja' ? value : 'auto';
}

const language = computed(() => (choice.value === 'auto' ? chromeLanguage() : choice.value));

/** The language pages show now. */
export function currentLanguage(): Exclude<LanguageChoice, 'auto'> {
  return language.value;
}

export function languageChoice(): LanguageChoice {
  return choice.value;
}

/** UI language for Intl formatting, e.g. "ko". */
export function uiLocale(): string {
  return choice.value === 'auto' ? browser.i18n.getUILanguage() : choice.value;
}

export function t(key: MessageKey, substitutions?: string | string[]): string {
  const value = choice.value;
  if (value === 'auto') return browser.i18n.getMessage(key, substitutions) || key;
  const entry = BUNDLES[value][key];
  return entry ? formatMessage(entry, substitutions) : key;
}

/**
 * Reads the saved language before the first render, follows changes made on
 * any other SegVue page, and keeps the static page text in step.
 */
export async function initLanguage(): Promise<void> {
  try {
    stored = bindStored(choice, STORAGE_KEY, parseChoice);
    await stored.ready;
  } catch {
    // Storage unavailable: stay on Chrome's language.
  }
  effect(localizeDocument);
}

export async function setLanguage(next: LanguageChoice): Promise<void> {
  if (stored) await stored.save(next);
  else choice.value = next;
}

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
  document.documentElement.lang = currentLanguage();
  for (const el of document.querySelectorAll<HTMLElement>('[data-i18n]')) {
    el.textContent = t(el.dataset.i18n as MessageKey);
  }
}
