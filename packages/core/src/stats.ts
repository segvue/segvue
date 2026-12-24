import { RingBuffer } from './ring';

/** Small numeric helpers. All return null for empty input, except maxOf and minOf. */

/** Largest value without spreading into Math.max, which overflows the stack on long arrays. -Infinity when empty. */
export function maxOf(values: readonly number[]): number {
  let out = -Infinity;
  for (const v of values) if (v > out) out = v;
  return out;
}

/** Smallest value; Infinity when empty. */
export function minOf(values: readonly number[]): number {
  let out = Infinity;
  for (const v of values) if (v < out) out = v;
  return out;
}

export function median(values: readonly number[]): number | null {
  return percentile(values, 50);
}

/** Nearest-rank percentile (p in 0..100). */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  return sorted[index] ?? null;
}

/**
 * The most recent values, up to `max`, with percentiles. Keeps memory bounded
 * in long sessions; the sorted copy is reused until a value is added.
 */
export class RollingValues {
  private readonly values: RingBuffer<number>;
  private sorted: number[] | null = null;

  constructor(max: number) {
    this.values = new RingBuffer(max);
  }

  push(value: number): void {
    this.values.push(value);
    this.sorted = null;
  }

  get size(): number {
    return this.values.length;
  }

  percentile(p: number): number | null {
    if (this.values.length === 0) return null;
    this.sorted ??= this.values.toArray().sort((a, b) => a - b);
    const rank = Math.ceil((p / 100) * this.sorted.length);
    return this.sorted[Math.min(this.sorted.length - 1, Math.max(0, rank - 1))] ?? null;
  }
}
