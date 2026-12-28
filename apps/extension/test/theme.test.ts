import { describe, expect, it } from 'vitest';
import { parseThemeChoice, resolveTheme } from '../src/lib/theme';
// @ts-expect-error plain JS script
import { lineProblems } from '../scripts/check-tokens.mjs';

describe('theme choice', () => {
  it('reads only known values', () => {
    expect(parseThemeChoice('dark')).toBe('dark');
    expect(parseThemeChoice('light')).toBe('light');
    expect(parseThemeChoice('blue')).toBe('system');
    expect(parseThemeChoice(undefined)).toBe('system');
  });

  it('follows the pick, then DevTools, then the system', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false, 'default')).toBe('dark');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    // In the DevTools panel, DevTools' own theme wins over the system's.
    expect(resolveTheme('system', true, 'default')).toBe('light');
    expect(resolveTheme('system', false, 'dark')).toBe('dark');
  });
});

describe('token check', () => {
  it('flags raw colours, px font sizes and off-scale weights in CSS', () => {
    expect(lineProblems('.a { color: #fff; }', 'css')).toEqual(['colour value']);
    expect(lineProblems('.a { background: rgb(0 0 0 / 0.2); }', 'css')).toEqual(['colour function']);
    expect(lineProblems('.a { font-size: 11px; }', 'css')).toEqual(['font-size in px']);
    expect(lineProblems('.a { font: 600 13px sans-serif; }', 'css')).toEqual(['font shorthand in px']);
    expect(lineProblems('.a { font-weight: 650; }', 'css')).toEqual(['font-weight 650']);
    expect(lineProblems('.a { color: white; }', 'css')).toEqual(['named colour white']);
  });

  it('lets tokens, data URLs and marked lines through', () => {
    expect(lineProblems('.a { color: var(--sv-text); font-size: var(--sv-fs-2); font-weight: 600; }', 'css')).toEqual([]);
    expect(lineProblems(".a { background: url(\"data:image/svg+xml,%23fff\"); }", 'css')).toEqual([]);
    expect(lineProblems('.a { color: #000; } /* tokens-ok: printing */', 'css')).toEqual([]);
    expect(lineProblems('font-weight: 100 900;', 'css')).toEqual([]);
  });

  it('flags colour strings in TSX but not ids or comments', () => {
    expect(lineProblems("const c = '#0891b2';", 'tsx')).toEqual(['colour value']);
    expect(lineProblems('<a href="#top">', 'tsx')).toEqual([]);
    expect(lineProblems('// see #123', 'tsx')).toEqual([]);
  });
});
