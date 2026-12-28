/** Small line icons (24×24 grid, 2px stroke), drawn in the current text colour. */
const PATHS = {
  key: 'M15 5a4 4 0 1 1 0 8a4 4 0 0 1 0-8zM12.2 11.8L4 20M7 17l2 2M5 19l1.5 1.5',
  play: 'M7 4.5v15l12-7.5z',
  download: 'M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 19h14',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  trash: 'M4 7h16M10 7V4h4v3M6 7l1 13h10l1-13',
  check: 'M5 12.5l4.5 4.5L19 7',
  copy: 'M9 9h11v11H9zM5 15V4h11',
  alert: 'M12 4l9 16H3zM12 10v4m0 3v.5',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM16.5 16.5L21 21',
  chart: 'M4 19h16M7 15l4-5 3 3 5-7',
  clock: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 7v5l3 2',
  gauge: 'M4 17a8 8 0 1 1 16 0M12 17l4-5',
  shield: 'M12 3l7 3v6c0 4.5-3 7.5-7 9c-4-1.5-7-4.5-7-9V6z',
  database: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  globe: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  video: 'M4 6h11v12H4zM15 10l5-3v10l-5-3',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  const filled = name === 'play';
  return (
    <svg
      class="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      stroke-width={filled ? 0 : 2}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/** The SegVue mark next to its name, used in page headers. */
export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span class={compact ? 'brand compact' : 'brand'}>
      <img src="/icon/32.png" width={compact ? 20 : 24} height={compact ? 20 : 24} alt="" />
      <span class="brand-name">
        Seg<span class="brand-accent">Vue</span>
      </span>
    </span>
  );
}
