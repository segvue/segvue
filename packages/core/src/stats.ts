/** Small numeric helpers. All return null for empty input. */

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
  private values: number[] = [];
  private sorted: number[] | null = null;

  constructor(private readonly max: number) {}

  push(value: number): void {
    this.values.push(value);
    if (this.values.length > this.max) this.values.splice(0, this.values.length - this.max);
    this.sorted = null;
  }

  get size(): number {
    return this.values.length;
  }

  percentile(p: number): number | null {
    if (this.values.length === 0) return null;
    this.sorted ??= [...this.values].sort((a, b) => a - b);
    const rank = Math.ceil((p / 100) * this.sorted.length);
    return this.sorted[Math.min(this.sorted.length - 1, Math.max(0, rank - 1))] ?? null;
  }
}
