import { useRef } from 'preact/hooks';

/**
 * Returns the same value object for as long as `version` stays the same.
 * Snapshots arrive as fresh copies from the worker; this lets memoised
 * components skip rendering when their part of the snapshot didn't change.
 */
export function useVersioned<T>(value: T, version: number | undefined): T {
  const ref = useRef<{ value: T; version: number | undefined } | null>(null);
  if (ref.current === null || ref.current.version !== version) ref.current = { value, version };
  return ref.current.value;
}
