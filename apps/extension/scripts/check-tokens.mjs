#!/usr/bin/env node
/**
 * Keeps the theme in one place: outside src/tokens.css, styles may not hold
 * colour values, px font sizes or font weights off the scale. Use the --sv-*
 * tokens instead. A line can opt out with a trailing `tokens-ok` comment and
 * a reason.
 *
 * Usage: node scripts/check-tokens.mjs [files...]  (default: all CSS and TSX)
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// fileURLToPath, not URL.pathname: on Windows a pathname is /C:/… and matches no native path.
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TOKENS = 'src/tokens.css';
const WEIGHTS = new Set(['400', '500', '600', '700', 'normal', 'bold', 'inherit']);

/** Problems on one line of CSS (or a style string in TSX), as short messages. */
export function lineProblems(line, kind) {
  if (/tokens-ok/.test(line)) return [];
  const out = [];
  // Strip urls (data: SVGs carry their own colours) and comments.
  const code = line.replace(/url\([^)]*\)/g, 'url()').replace(/\/\*.*?\*\//g, '').replace(kind === 'tsx' ? /\/\/.*$/ : /$^/, '');
  if (/#[0-9a-fA-F]{3,8}\b/.test(code) && (kind === 'css' || /['"`]#[0-9a-fA-F]{3,8}['"`]/.test(code))) out.push('colour value');
  if (/\b(rgba?|hsla?|oklch|lab|lch)\(/.test(code)) out.push('colour function');
  if (kind === 'css') {
    for (const m of code.matchAll(/font-size\s*:\s*([^;}]+)/g)) if (/\d(px|pt)\b/.test(m[1])) out.push('font-size in px');
    for (const m of code.matchAll(/(?:^|[;{\s])font\s*:\s*([^;}]+)/g)) if (/\d(px|pt)\b/.test(m[1])) out.push('font shorthand in px');
    for (const m of code.matchAll(/font-weight\s*:\s*([^;}]+)/g)) {
      const v = m[1].trim();
      if (!v.startsWith('var(') && !WEIGHTS.has(v) && !/^\d+ \d+$/.test(v)) out.push(`font-weight ${v}`);
    }
    for (const m of code.matchAll(/\b(color|background(?:-color)?|border(?:-[a-z]+)?-color|fill|stroke)\s*:\s*(white|black)\b/g)) out.push(`named colour ${m[2]}`);
  } else {
    for (const m of code.matchAll(/fontSize\s*:\s*['"]?(\d+(?:\.\d+)?)(px)?['"]?/g)) out.push(`fontSize ${m[1]}`);
  }
  return out;
}

function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, acc);
    else if (/\.(css|tsx)$/.test(name) && !/\.test\.tsx$/.test(name)) acc.push(p);
  }
  return acc;
}

export function checkFiles(files) {
  const found = [];
  for (const file of files) {
    // Forward slashes on every system, so the tokens file is skipped on Windows too.
    const rel = relative(ROOT, resolve(file)).split(sep).join('/');
    if (rel === TOKENS) continue;
    const kind = file.endsWith('.css') ? 'css' : 'tsx';
    readFileSync(file, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        for (const p of lineProblems(line, kind)) found.push(`${rel}:${i + 1}: ${p}: ${line.trim().slice(0, 120)}`);
      });
  }
  return found;
}

// Run as a script (on Windows too, where argv[1] is a native path), not when a test imports it.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const files = args.length ? args : [...walk(join(ROOT, 'src')), ...walk(join(ROOT, 'entrypoints'))];
  // A check that found no files checked nothing: that is a failure, not a pass.
  if (files.length === 0) {
    console.error('Theme tokens: no files found to check.');
    process.exit(1);
  }
  const found = checkFiles(files);
  if (found.length) {
    console.error(`${found.length} style value(s) outside the theme tokens (${TOKENS}):\n${found.join('\n')}`);
    process.exit(1);
  }
  console.log(`Theme tokens: ${files.length} files clean.`);
}
