#!/usr/bin/env node
/**
 * Keeps dependencies pointing one way: apps use the core, the core uses no app.
 *
 * - packages/core/src imports only its own files (relative paths that stay
 *   inside packages/core/src). It runs in a Web Worker, in tests and in other
 *   apps, so it takes no package, no app code and no browser extension API.
 * - Everything else reaches the core through '@segvue/core' alone, never a
 *   file inside it, so the core can move its files without breaking callers.
 * - Nothing outside apps/<name> imports from that app.
 *
 * Usage: node scripts/check-deps.mjs   (exits 1 and lists each import that breaks a rule)
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// fileURLToPath, not URL.pathname: on Windows a pathname is /C:/… and matches no native path.
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CORE = join(ROOT, 'packages', 'core', 'src');
const SKIP = new Set(['node_modules', '.output', '.wxt', 'dist', 'test-results', 'playwright-report', 'field-report', '.git']);
const SOURCE = /\.(ts|tsx|mts|js|mjs)$/;
/** import … from '…', export … from '…', import('…'), import '…' */
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g;

function files(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path));
    else if (SOURCE.test(name) && !name.endsWith('.d.ts')) out.push(path);
  }
  return out;
}

const inside = (path, dir) => path === dir || path.startsWith(dir + sep);
const appOf = (path) => {
  const rel = relative(join(ROOT, 'apps'), path);
  return rel.startsWith('..') || isAbsolute(rel) ? null : rel.split(sep)[0];
};

/** Problems with one import in one file, as short messages. */
export function problems(file, spec) {
  const out = [];
  const relativeSpec = spec.startsWith('.');
  const target = relativeSpec ? resolve(dirname(file), spec) : null;
  if (inside(file, CORE)) {
    if (!relativeSpec) out.push(`the core imports '${spec}'; it may only import its own files`);
    else if (!inside(target, CORE)) out.push(`the core imports '${spec}', outside packages/core/src`);
    return out;
  }
  if (spec.startsWith('@segvue/core/')) out.push(`'${spec}' reaches inside the core; import '@segvue/core'`);
  if (target && inside(target, join(ROOT, 'packages', 'core')) && !inside(file, join(ROOT, 'packages', 'core'))) out.push(`'${spec}' reaches inside the core by path; import '@segvue/core'`);
  if (target) {
    const from = appOf(file);
    const to = appOf(target);
    if (to !== null && to !== from) out.push(`'${spec}' imports from apps/${to}`);
  }
  return out;
}

// Run as a script (on Windows too, where argv[1] is a native path), not when a test imports it.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const roots = ['packages', 'apps', 'scripts'].map((d) => join(ROOT, d));
  let count = 0;
  let checked = 0;
  for (const file of roots.flatMap((r) => files(r))) {
    checked += 1;
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(IMPORT)) {
      for (const p of problems(file, m[1])) {
        count += 1;
        console.error(`${relative(ROOT, file)}: ${p}`);
      }
    }
  }
  // A check that found no files checked nothing: that is a failure, not a pass.
  if (checked === 0) {
    console.error('Dependencies: no files found to check.');
    process.exit(1);
  }
  if (count > 0) {
    console.error(`\n${count} import${count === 1 ? '' : 's'} break the dependency rules (see scripts/check-deps.mjs).`);
    process.exit(1);
  }
  console.log(`Dependencies: ${checked} files point the right way.`);
}
