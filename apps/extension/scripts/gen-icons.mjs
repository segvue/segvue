/**
 * Draws the SegVue logo as SVG sources and PNG icons.
 *
 *   pnpm --filter @segvue/extension gen:icons
 *
 * Writes assets/brand/*.svg (repository root) and apps/extension/public/icon/{16,32,48,128}.png.
 * The mark: a play triangle cut into three segments (two received, one loading)
 * over a buffer bar, in a 120×120 box.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const here = dirname(fileURLToPath(import.meta.url));
const brandDir = resolve(here, '../../../assets/brand');
const iconDir = resolve(here, '../public/icon');

const THEMES = {
  dark: { bg: '#0F172A', border: null, slice: '#FFFFFF', accent: '#22D3EE', track: '#334155' },
  light: { bg: '#FFFFFF', border: '#CBD5E1', slice: '#0F172A', accent: '#0891B2', track: '#E2E8F0' },
};

const SLICES = [
  { points: '32,28 46,35.5 46,80.5 32,88', role: 'slice' },
  { points: '50,37.6 64,45.1 64,70.9 50,78.4', role: 'slice' },
  { points: '68,47.3 88,58 68,68.7', role: 'accent' },
];

/**
 * @param {'dark'|'light'} theme
 * @param {'full'|'solid'|'none'} bar full: track and 70% fill; solid: one full accent bar (32 px); none: no bar (16 px)
 */
function markSvg(theme, bar = 'full') {
  const c = THEMES[theme];
  const bg = c.border
    ? `<rect x="1" y="1" width="118" height="118" rx="25" fill="${c.bg}" stroke="${c.border}" stroke-width="2"/>`
    : `<rect width="120" height="120" rx="26" fill="${c.bg}"/>`;
  const slices = SLICES.map(({ points, role }) => {
    const fill = role === 'accent' ? c.accent : c.slice;
    return `<polygon points="${points}" fill="${fill}" stroke="${fill}" stroke-width="3" stroke-linejoin="round"/>`;
  }).join('\n  ');
  const bars =
    bar === 'full'
      ? `<rect x="28" y="100" width="64" height="5" rx="2.5" fill="${c.track}"/>\n  <rect x="28" y="100" width="44" height="5" rx="2.5" fill="${c.accent}"/>`
      : bar === 'solid'
        ? `<rect x="28" y="100" width="64" height="5" rx="2.5" fill="${c.accent}"/>`
        : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120">
  <title>SegVue</title>
  ${bg}
  ${slices}
  ${bars}
</svg>
`;
}

/** Logo with the name beside it. Text uses the system UI font. */
function wordmarkSvg(theme) {
  const text = theme === 'dark' ? '#F8FAFC' : '#0F172A';
  const vue = theme === 'dark' ? '#22D3EE' : '#0891B2';
  const mark = markSvg(theme).replace(/^<svg[^>]*>|<\/svg>\s*$/g, '').replace(/<title>.*<\/title>/, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 120" width="420" height="120">
  <title>SegVue</title>
  <g>${mark}</g>
  <text x="140" y="80" font-family="system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" font-size="64" font-weight="700" letter-spacing="-1"><tspan fill="${text}">Seg</tspan><tspan fill="${vue}">Vue</tspan></text>
</svg>
`;
}

function png(svg, size) {
  return new Resvg(svg, { fitTo: { mode: 'width', value: size }, background: 'rgba(0,0,0,0)' }).render().asPng();
}

mkdirSync(brandDir, { recursive: true });
mkdirSync(iconDir, { recursive: true });

const files = {
  'segvue-icon-dark.svg': markSvg('dark'),
  'segvue-icon-light.svg': markSvg('light'),
  'segvue-icon-dark-32.svg': markSvg('dark', 'solid'),
  'segvue-icon-dark-16.svg': markSvg('dark', 'none'),
  'segvue-wordmark-light.svg': wordmarkSvg('light'),
  'segvue-wordmark-dark.svg': wordmarkSvg('dark'),
};
for (const [name, svg] of Object.entries(files)) {
  writeFileSync(resolve(brandDir, name), svg);
  console.log(`wrote assets/brand/${name}`);
}

// Extension icons use the dark mark, which reads on light and dark toolbars.
const ICONS = [
  [16, markSvg('dark', 'none')],
  [32, markSvg('dark', 'solid')],
  [48, markSvg('dark')],
  [128, markSvg('dark')],
];
for (const [size, svg] of ICONS) {
  writeFileSync(resolve(iconDir, `${size}.png`), png(svg, size));
  console.log(`wrote public/icon/${size}.png`);
}
