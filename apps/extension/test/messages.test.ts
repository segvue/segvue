import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatMessage, type MessageBundle } from '../src/lib/messages';

const ko = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../public/_locales/ko/messages.json'), 'utf8'),
) as MessageBundle;

describe('formatMessage', () => {
  it('fills named placeholders in order', () => {
    const entry = { message: '$DURATION$ at $POSITION$', placeholders: { duration: { content: '$1' }, position: { content: '$2' } } };
    expect(formatMessage(entry, ['1.2 s', '30 s'])).toBe('1.2 s at 30 s');
  });

  it('takes a single substitution as a string', () => {
    const entry = { message: 'Version $V$', placeholders: { v: { content: '$1' } } };
    expect(formatMessage(entry, '0.1.0')).toBe('Version 0.1.0');
  });

  it('leaves text without placeholders as it is', () => {
    expect(formatMessage({ message: 'Play' })).toBe('Play');
  });

  it('works with the bundled Korean messages', () => {
    const entry = ko.logStallDetail;
    expect(entry).toBeDefined();
    const out = formatMessage(entry!, ['500ms', '12초']);
    expect(out).toContain('500ms');
    expect(out).toContain('12초');
    expect(out).not.toContain('$');
  });
});
