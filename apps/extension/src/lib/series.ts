/** Last finite number in a series, or null. Used for chart legends when the cursor is off the chart. */
export function lastFinite(values: ArrayLike<number | null | undefined> | undefined): number | null {
  if (!values) return null;
  for (let i = values.length - 1; i >= 0; i -= 1) {
    const v = values[i];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return null;
}

/** Log scales cannot show zero or negative values; turn them into gaps. */
export function positiveOrNull(value: number | null): number | null {
  return value !== null && value > 0 ? value : null;
}
