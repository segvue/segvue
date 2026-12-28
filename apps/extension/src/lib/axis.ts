// Chart axis helpers, kept apart from uPlot so they can be tested alone.

/** Tick labels with repeats left blank, so 0.2 ms steps don't read "0 ms, 0 ms, 1 ms, 1 ms". */
export function distinctLabels(labels: string[]): string[] {
  const seen = new Set<string>();
  return labels.map((l) => {
    if (l === '' || seen.has(l)) return '';
    seen.add(l);
    return l;
  });
}

/** The span of a log axis: the data with a fifth of a decade either side, at least one decade tall. */
export function logRange(min: number | null, max: number | null): [number, number] {
  if (min === null || max === null || !(min > 0) || !(max > 0)) return [1, 10];
  let lo = Math.log10(min) - 0.2;
  let hi = Math.log10(max) + 0.2;
  if (hi - lo < 1) {
    const mid = (hi + lo) / 2;
    lo = mid - 0.5;
    hi = mid + 0.5;
  }
  // uPlot counts log ticks up from the bottom of the range, so start and end on 1, 2 or 5 of a decade.
  return [roundLog(10 ** lo, 'down'), roundLog(10 ** hi, 'up')];
}

/** The nearest 1, 2 or 5 times a power of ten, below or above. */
function roundLog(v: number, way: 'down' | 'up'): number {
  const power = 10 ** Math.floor(Math.log10(v));
  const steps = [1, 2, 5, 10];
  const m = v / power;
  const step = way === 'down' ? [...steps].reverse().find((x) => x <= m + 1e-9) ?? 1 : steps.find((x) => x >= m - 1e-9) ?? 10;
  return step * power;
}
