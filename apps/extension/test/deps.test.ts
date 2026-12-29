import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS script
import { problems } from '../../../scripts/check-deps.mjs';

// Native paths, as the script walks them: URL.pathname would be /C:/… on Windows.
const root = fileURLToPath(new URL('../../../', import.meta.url));
const core = join(root, 'packages', 'core', 'src', 'network.ts');
const app = join(root, 'apps', 'extension', 'src', 'components', 'StatusPill.tsx');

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
