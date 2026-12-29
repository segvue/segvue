import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

type Messages = Record<string, { message: string; placeholders?: Record<string, { content: string }> }>;

const LOCALES = ['en', 'ko', 'ja'] as const;

function load(locale: string): Messages {
  const path = resolve(import.meta.dirname, '../public/_locales', locale, 'messages.json');
  return JSON.parse(readFileSync(path, 'utf8')) as Messages;
}

const messages = Object.fromEntries(LOCALES.map((l) => [l, load(l)])) as Record<(typeof LOCALES)[number], Messages>;

describe('locale files', () => {
  it('have the same keys in every language', () => {
    const base = Object.keys(messages.en).sort();
    for (const locale of LOCALES) {
      expect(Object.keys(messages[locale]).sort(), locale).toEqual(base);
    }
  });

  it('have no empty messages', () => {
    for (const locale of LOCALES) {
      for (const [key, value] of Object.entries(messages[locale])) {
        expect(value.message.trim(), `${locale}.${key}`).not.toBe('');
      }
    }
  });

  it('use every declared placeholder, and only declared ones', () => {
    for (const locale of LOCALES) {
      for (const [key, value] of Object.entries(messages[locale])) {
        const declared = Object.keys(value.placeholders ?? {}).map((n) => n.toUpperCase()).sort();
        const used = [...value.message.matchAll(/\$([A-Z_]+)\$/g)].map((m) => m[1]).sort();
        expect([...new Set(used)], `${locale}.${key}`).toEqual(declared);
        expect(declared, `${locale}.${key} vs en`).toEqual(
          Object.keys(messages.en[key]?.placeholders ?? {}).map((n) => n.toUpperCase()).sort(),
        );
      }
    }
  });
  it('give each singular "_one" form a plural base whose values sit in the same places', () => {
    const singles = Object.keys(messages.en).filter((k) => k.endsWith('_one'));
    expect(singles.length).toBeGreaterThan(0);
    for (const key of singles) {
      const base = messages.en[key.slice(0, -'_one'.length)];
      expect(base, key).toBeDefined();
      for (const [name, { content }] of Object.entries(messages.en[key]!.placeholders ?? {})) {
        expect(base!.placeholders?.[name]?.content, `${key}.${name}`).toBe(content);
      }
    }
  });
});
