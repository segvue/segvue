import { Component, h, type FunctionComponent } from 'preact';

/** True when both props objects hold the same values under the same keys. */
export function shallowEqual<P extends object>(a: P, b: P): boolean {
  const keys = Object.keys(a) as Array<keyof P>;
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

/**
 * Skips re-rendering `fn` when its props are unchanged, like React.memo, without
 * pulling in preact/compat. Signals the component reads still update it.
 */
export function memo<P extends object>(fn: FunctionComponent<P>, same: (prev: P, next: P) => boolean = shallowEqual): FunctionComponent<P> {
  class Memo extends Component<P> {
    static override displayName = `Memo(${fn.displayName ?? fn.name})`;

    override shouldComponentUpdate(next: P): boolean {
      return !same(this.props as P, next);
    }

    override render() {
      return h(fn, this.props as P);
    }
  }
  return Memo as unknown as FunctionComponent<P>;
}
