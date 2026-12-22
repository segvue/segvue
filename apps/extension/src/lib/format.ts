import { uiLocale } from './i18n';

const nf = (opts: Intl.NumberFormatOptions) => new Intl.NumberFormat(uiLocale, opts);

const mbps = nf({ style: 'unit', unit: 'megabit-per-second', maximumFractionDigits: 2 });
const kbps = nf({ style: 'unit', unit: 'kilobit-per-second', maximumFractionDigits: 0 });
const ms = nf({ style: 'unit', unit: 'millisecond', maximumFractionDigits: 0 });
const sec = nf({ style: 'unit', unit: 'second', maximumFractionDigits: 1 });
const mb = nf({ style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 });
const kb = nf({ style: 'unit', unit: 'kilobyte', maximumFractionDigits: 0 });
const ratio = nf({ maximumFractionDigits: 2 });
const integer = nf({ maximumFractionDigits: 0 });
const fps = nf({ maximumFractionDigits: 3 });

export const DASH = '–';

export function formatBitrate(bps: number | null | undefined): string {
  if (bps == null || !Number.isFinite(bps)) return DASH;
  return bps >= 1_000_000 ? mbps.format(bps / 1_000_000) : kbps.format(bps / 1000);
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes)) return DASH;
  return bytes >= 1_000_000 ? mb.format(bytes / 1_000_000) : kb.format(bytes / 1000);
}

export function formatMs(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return DASH;
  return value >= 10_000 ? sec.format(value / 1000) : ms.format(value);
}

export function formatSeconds(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return DASH;
  return sec.format(value);
}

export function formatRatio(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return DASH;
  return ratio.format(value);
}

export function formatInt(value: number): string {
  return integer.format(value);
}

export function formatFps(value: number | null | undefined): string {
  if (!value || !Number.isFinite(value)) return DASH;
  return fps.format(value);
}

/** Session clock as m:ss.s */
export function formatClock(msSinceStart: number): string {
  const total = Math.max(0, msSinceStart) / 1000;
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}
