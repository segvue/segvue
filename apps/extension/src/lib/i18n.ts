import type { MediaKind } from '@segvue/core';
import en from '../../public/_locales/en/messages.json';
import ja from '../../public/_locales/ja/messages.json';
import ko from '../../public/_locales/ko/messages.json';
import { formatMessage, type MessageBundle } from './messages';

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

let choice: LanguageChoice = 'auto';
const listeners = new Set<() => void>();

function chromeLanguage(): Exclude<LanguageChoice, 'auto'> {
  const base = browser.i18n.getUILanguage().toLowerCase().split('-')[0];
  return base === 'ko' || base === 'ja' ? base : 'en';
}

function isChoice(value: unknown): value is LanguageChoice {
  return value === 'auto' || value === 'ko' || value === 'en' || value === 'ja';
}

/** The language pages show now. */
export function currentLanguage(): Exclude<LanguageChoice, 'auto'> {
  return choice === 'auto' ? chromeLanguage() : choice;
}

export function languageChoice(): LanguageChoice {
  return choice;
}

/** UI language for Intl formatting, e.g. "ko". */
export function uiLocale(): string {
  return choice === 'auto' ? browser.i18n.getUILanguage() : choice;
}

export function t(key: MessageKey, substitutions?: string | string[]): string {
  if (choice === 'auto') return browser.i18n.getMessage(key, substitutions) || key;
  const entry = BUNDLES[choice][key];
  return entry ? formatMessage(entry, substitutions) : key;
}

function apply(next: LanguageChoice): void {
  if (next === choice) return;
  choice = next;
  localizeDocument();
  for (const fn of listeners) fn();
}

/**
 * Reads the saved language before the first render, and follows changes made
 * on any other SegVue page.
 */
export async function initLanguage(): Promise<void> {
  try {
    const stored = await browser.storage.local.get(STORAGE_KEY);
    const value = stored[STORAGE_KEY];
    if (isChoice(value)) choice = value;
  } catch {
    // Storage unavailable: stay on Chrome's language.
  }
  browser.storage.onChanged.addListener((changes, area) => {
    const change = changes[STORAGE_KEY];
    if (area === 'local' && change) apply(isChoice(change.newValue) ? change.newValue : 'auto');
  });
}

export async function setLanguage(next: LanguageChoice): Promise<void> {
  apply(next);
  await browser.storage.local.set({ [STORAGE_KEY]: next });
}

/** Calls `fn` after the language changes; returns an unsubscribe function. */
export function onLanguageChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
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
