import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * User-visible text belongs in the locale files, so it follows the language
 * picked in SegVue. This catches text written straight into the UI code.
 */
const ROOT = join(__dirname, '..');
const DIRS = ['src', 'entrypoints'];

/** Names and technical terms shown the same in every language. */
const ALLOWED = new Set(['URL', 'CMCD', 'SegVue', 'Seg', 'Vue', 'HTTP', 'DNS', 'TLS', 'CDN', 'HLS', 'DASH', 'SegVue CORS probe', 'ms', '×']);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(tsx|html)$/.test(name) ? [path] : [];
  });
}

const all = DIRS.flatMap((d) => files(join(ROOT, d)));

describe('UI text', () => {
  it('has no Korean or Japanese outside the locale files', () => {
    const found: string[] = [];
    expect(all.length).toBeGreaterThan(20);
    for (const path of all) {
      readFileSync(path, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          // Each language names itself in the language menu.
          if (/[\uAC00-\uD7A3\u3040-\u30FF]/.test(line) && !/한국어|日本語/.test(line) && !line.trim().startsWith('//')) found.push(`${relative(ROOT, path)}:${i + 1}`);
        });
    }
    expect(found).toEqual([]);
  });

  it('puts no words between tags without t()', () => {
    const found: string[] = [];
    for (const path of all) {
      const text = readFileSync(path, 'utf8');
      for (const m of text.matchAll(/>([^<>{}]*[A-Za-z][^<>{}]*)</g)) {
        const words = (m[1] ?? '').trim();
        if (!words || ALLOWED.has(words) || /[=;()]|=>|&&|\|\|/.test(words)) continue;
        found.push(`${relative(ROOT, path)}: ${words}`);
      }
    }
    expect(found).toEqual([]);
  });

  it('puts no words in title, aria-label or alt without t()', () => {
    const found: string[] = [];
    for (const path of all) {
      for (const m of readFileSync(path, 'utf8').matchAll(/\b(title|aria-label|alt)="([^"]*[A-Za-z][^"]*)"/g)) {
        if (!ALLOWED.has(m[2] ?? '')) found.push(`${relative(ROOT, path)}: ${m[1]}="${m[2]}"`);
      }
    }
    expect(found).toEqual([]);
  });
});
