import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS script
import { problems } from '../../../scripts/check-deps.mjs';

const root = new URL('../../../', import.meta.url).pathname;
const core = `${root}packages/core/src/network.ts`;
const app = `${root}apps/extension/src/components/StatusPill.tsx`;

describe('dependency rules', () => {
  it('lets the core import only its own files', () => {
    expect(problems(core, './verdict')).toEqual([]);
    expect(problems(core, './metrics/context')).toEqual([]);
    expect(problems(core, 'preact')).toHaveLength(1);
    expect(problems(core, '../../../apps/extension/src/lib/i18n')).toHaveLength(1);
  });

  it('lets an app reach the core only through its package name', () => {
    expect(problems(app, '@segvue/core')).toEqual([]);
    expect(problems(app, '../lib/format')).toEqual([]);
    expect(problems(app, '@segvue/core/src/verdict')).toHaveLength(1);
    expect(problems(app, '../../../../packages/core/src/verdict')).toHaveLength(1);
  });
});
