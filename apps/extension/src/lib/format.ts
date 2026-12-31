import type { Observed } from '@segvue/core';
import { uiLocale } from './i18n';

type Formatters = ReturnType<typeof build>;

function build(locale: string) {
  const nf = (opts: Intl.NumberFormatOptions) => new Intl.NumberFormat(locale, opts);
  return {
    gbps: nf({ style: 'unit', unit: 'gigabit-per-second', maximumSignificantDigits: 3 }),
    mbps: nf({ style: 'unit', unit: 'megabit-per-second', maximumSignificantDigits: 3 }),
    kbps: nf({ style: 'unit', unit: 'kilobit-per-second', maximumSignificantDigits: 3 }),
    sec1: nf({ style: 'unit', unit: 'second', maximumFractionDigits: 1 }),
    ratio1: nf({ maximumFractionDigits: 1 }),
    ms: nf({ style: 'unit', unit: 'millisecond', maximumFractionDigits: 0 }),
    sec: nf({ style: 'unit', unit: 'second', maximumFractionDigits: 1 }),
    mb: nf({ style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 }),
    kb: nf({ style: 'unit', unit: 'kilobyte', maximumFractionDigits: 0 }),
    ratio: nf({ maximumFractionDigits: 2 }),
    integer: nf({ maximumFractionDigits: 0 }),
    fps: nf({ maximumFractionDigits: 3 }),
    percent: nf({ style: 'percent', maximumFractionDigits: 1 }),
    minute: nf({ style: 'unit', unit: 'minute', maximumFractionDigits: 0 }),
    hour: nf({ style: 'unit', unit: 'hour', maximumFractionDigits: 1 }),
    day: nf({ style: 'unit', unit: 'day', maximumFractionDigits: 0 }),
    signedSec: nf({ style: 'unit', unit: 'second', maximumFractionDigits: 2, signDisplay: 'exceptZero' }),
  };
}

const cache = new Map<string, Formatters>();

/** Number formatters for the current UI language, which the user can change. */
function f(): Formatters {
  const locale = uiLocale();
  let found = cache.get(locale);
  if (!found) {
    found = build(locale);
    cache.set(locale, found);
  }
  return found;
}

export const DASH = '–';

export function formatBitrate(bps: number | null | undefined): string {
  // A manifest with no bitrate reads as 0: unknown, not "0 kb/s".
  if (bps == null || !Number.isFinite(bps) || bps <= 0) return DASH;
  if (bps >= 1e9) return f().gbps.format(bps / 1e9);
  return bps >= 1e6 ? f().mbps.format(bps / 1e6) : f().kbps.format(bps / 1000);
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes)) return DASH;
  return bytes >= 1_000_000 ? f().mb.format(bytes / 1_000_000) : f().kb.format(bytes / 1000);
}

export function formatMs(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return DASH;
  return value >= 10_000 ? f().sec.format(value / 1000) : f().ms.format(value);
}

export function formatSeconds(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return DASH;
  return f().sec.format(value);
}

export function formatRatio(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return DASH;
  return f().ratio.format(value);
}

export function formatInt(value: number): string {
  return f().integer.format(value);
}

export function formatFps(value: number | null | undefined): string {
  if (!value || !Number.isFinite(value)) return DASH;
  return f().fps.format(value);
}

/** A duration for summary figures: seconds from 1 s up (9.6 s), milliseconds below. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return DASH;
  return ms >= 1000 ? f().sec1.format(ms / 1000) : f().ms.format(ms);
}

/** A long span such as the time left on a signed address: minutes, then hours, then days. */
export function formatSpan(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return DASH;
  const minutes = Math.abs(ms) / 60_000;
  if (minutes < 60) return f().minute.format(Math.max(1, Math.round(minutes)));
  if (minutes < 48 * 60) return f().hour.format(minutes / 60);
  return f().day.format(Math.round(minutes / 1440));
}

/** A ratio with one decimal and a × sign, e.g. 5.1×. */
export function formatTimes(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return DASH;
  return `${f().ratio1.format(value)}×`;
}

/** One decimal and no unit, for a card's second line when the value above already shows the unit. */
export function formatNumber1(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return DASH;
  return f().ratio1.format(value);
}

/** How far into the observed window something began: `at` and the window's start in wall-clock ms; 0 with no window. */
export function sinceStart(at: number, observed: Observed | null): number {
  return observed?.startedAt != null ? at - observed.startedAt : 0;
}

/** Session clock as m:ss.s */
export function formatClock(msSinceStart: number): string {
  const total = Math.max(0, msSinceStart) / 1000;
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

/**
 * Splits a formatted value like "32.02Mb/s", "196 ms" or "5.06×" into its number
 * and unit, so the unit can be shown smaller. Text that doesn't start with a
 * number comes back whole as `number`.
 */
export function splitUnit(text: string): { number: string; unit: string } {
  const match = /^([-+−]?[\d.,\u00a0\u202f]*\d)\s*(.*)$/.exec(text);
  if (!match) return { number: text, unit: '' };
  return { number: match[1] ?? text, unit: (match[2] ?? '').trim() };
}

/** A share from 0 to 1 as a percentage, e.g. 4.2%. */
export function formatPercent(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return DASH;
  return f().percent.format(value);
}

/** A change in seconds with its sign, e.g. +0.4 s. */
export function formatSignedSeconds(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return DASH;
  return f().signedSec.format(value);
}

export function formatResolution(width: number | null | undefined, height: number | null | undefined): string {
  if (!width || !height) return DASH;
  return `${width}×${height}`;
}
