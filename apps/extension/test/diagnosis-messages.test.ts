import { NETWORK_RULES, PLAYBACK_RULES, WATCH, WATCH_DEVTOOLS } from '@segvue/core';
import { describe, expect, it } from 'vitest';
import en from '../public/_locales/en/messages.json';

describe('diagnosis messages', () => {
  it('has a translation for every note and watch line', () => {
    const keys = [...PLAYBACK_RULES, ...NETWORK_RULES].map((r) => r.message).concat(Object.values(WATCH).flat(), WATCH_DEVTOOLS);
    const missing = keys.filter((k) => !(k in en));
    expect(missing).toEqual([]);
  });
});

describe('check messages', () => {
  it('has a translation for every manifest check', async () => {
    const { CHECKS } = await import('@segvue/core');
    const missing = Object.values(CHECKS).map((c) => c.message).filter((k) => !(k in en));
    expect(missing).toEqual([]);
  });
});

describe('verdict messages', () => {
  it('has a translation for every message key the verdict can return', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../../../packages/core/src/verdict.ts', import.meta.url), 'utf8');
    const keys = [...new Set(source.match(/'v(?:[A-Z][A-Za-z]+)'/g)?.map((k) => k.slice(1, -1)) ?? [])];
    expect(keys.length).toBeGreaterThan(40);
    expect(keys.filter((k) => !(k in en))).toEqual([]);
  });
});
