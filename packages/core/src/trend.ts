/** Least-squares slope of y over x; null with fewer than `minPoints` points or no spread in x. */
export function slope(xs: readonly number[], ys: readonly number[], minPoints = 3): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < minPoints) return null;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i += 1) {
    sx += xs[i] as number;
    sy += ys[i] as number;
  }
  const mx = sx / n;
  const my = sy / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = (xs[i] as number) - mx;
    num += dx * ((ys[i] as number) - my);
    den += dx * dx;
  }
  return den > 0 ? num / den : null;
}

/**
 * Total length of the union of intervals, added one at a time. Overlapping
 * downloads (audio and video at once) count once.
 */
export class BusyTime {
  private busy = 0;
  private until = -Infinity;

  add(start: number, end: number): void {
    if (end <= start) return;
    if (start >= this.until) this.busy += end - start;
    else if (end > this.until) this.busy += end - this.until;
    this.until = Math.max(this.until, end);
  }

  get ms(): number {
    return this.busy;
  }
}
