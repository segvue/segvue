import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { observeWidth } from '../src/lib/resize';

type Callback = (entries: { contentRect: { width: number } }[]) => void;

let callback: Callback | null = null;
let frames: Array<() => void> = [];

beforeEach(() => {
  callback = null;
  frames = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: Callback) {
        callback = cb;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => frames.push(fn));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    if (id > 0) frames[id - 1] = () => {};
  });
});

afterEach(() => vi.unstubAllGlobals());

const resize = (width: number) => callback?.([{ contentRect: { width } }]);
const flush = () => {
  const pending = frames;
  frames = [];
  pending.forEach((fn) => fn());
};

describe('observeWidth', () => {
  it('defers the callback to the next frame', () => {
    const onWidth = vi.fn();
    observeWidth({} as Element, onWidth);
    resize(600);
    expect(onWidth).not.toHaveBeenCalled();
    flush();
    expect(onWidth).toHaveBeenCalledWith(600);
  });

  it('ignores notifications where only the height changed', () => {
    const onWidth = vi.fn();
    observeWidth({} as Element, onWidth);
    resize(600);
    flush();
    resize(600.4);
    flush();
    expect(onWidth).toHaveBeenCalledTimes(1);
  });

  it('keeps only the latest width within one frame', () => {
    const onWidth = vi.fn();
    observeWidth({} as Element, onWidth);
    resize(500);
    resize(640);
    flush();
    expect(onWidth).toHaveBeenCalledTimes(1);
    expect(onWidth).toHaveBeenCalledWith(640);
  });

  it('skips zero width (hidden panel)', () => {
    const onWidth = vi.fn();
    observeWidth({} as Element, onWidth);
    resize(0);
    flush();
    expect(onWidth).not.toHaveBeenCalled();
  });
});
