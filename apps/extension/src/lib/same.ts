/** True when both objects have the same keys with identical values. */
export function sameFields<T extends object>(a: T, b: T): boolean {
  const keys = Object.keys(a) as Array<keyof T>;
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

/**
 * True when two lists from the same worker hold the same rows. Rows are never
 * changed after they are added and ids only grow, so the ends decide it.
 */
export function sameRows(a: ReadonlyArray<{ id: number }>, b: ReadonlyArray<{ id: number }>): boolean {
  return a.length === b.length && a[0]?.id === b[0]?.id && a[a.length - 1]?.id === b[b.length - 1]?.id;
}
