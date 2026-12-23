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
