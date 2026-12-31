/**
 * A fake chrome.runtime port pair, with Chrome's rules: messages arrive in
 * order and later (never during postMessage); a disconnect reaches only the
 * other side; nothing arrives after a disconnect; and a test can hold or
 * drop the line to put a delay or a stop anywhere.
 */
export interface FakeEnd {
  postMessage(m: unknown): void;
  disconnect(): void;
  onMessage: { addListener(cb: (m: unknown) => void): void };
  onDisconnect: { addListener(cb: () => void): void };
}

export interface FakePair {
  page: FakeEnd;
  hub: FakeEnd;
  /** Whether either side disconnected (or the line dropped). */
  closed(): boolean;
  /** Drops the line as Chrome does when the worker stops or the page goes: both sides told. */
  drop(): void;
  /** Delivers every message on its way, in order; gives the count. */
  flush(): number;
  /** Messages on their way. */
  queued(): number;
  /** Delivers the first message on its way, if any (from either side, in send order). */
  step(): boolean;
  /** Delivers the first message on its way to one side, if any: each direction keeps its order, but not against the other. */
  stepTo(to: 'page' | 'hub'): boolean;
  /** Messages on their way to one side. */
  queuedTo(to: 'page' | 'hub'): number;
}

export function fakePair(): FakePair {
  let closed = false;
  const queue: Array<{ to: 'page' | 'hub'; m: unknown }> = [];
  const listeners = { page: [] as Array<(m: unknown) => void>, hub: [] as Array<(m: unknown) => void> };
  const gone = { page: [] as Array<() => void>, hub: [] as Array<() => void> };
  const end = (self: 'page' | 'hub'): FakeEnd => {
    const other = self === 'page' ? 'hub' : 'page';
    return {
      postMessage: (m) => {
        if (closed) throw new Error('Attempting to use a disconnected port object');
        queue.push({ to: other, m: JSON.parse(JSON.stringify(m)) });
      },
      disconnect: () => {
        if (closed) return;
        closed = true;
        queue.length = 0;
        for (const cb of gone[other]) cb();
      },
      onMessage: { addListener: (cb) => void listeners[self].push(cb) },
      onDisconnect: { addListener: (cb) => void gone[self].push(cb) },
    };
  };
  const pair: FakePair = {
    page: end('page'),
    hub: end('hub'),
    closed: () => closed,
    drop: () => {
      if (closed) return;
      closed = true;
      queue.length = 0;
      for (const cb of gone.page) cb();
      for (const cb of gone.hub) cb();
    },
    step: () => {
      const next = queue.shift();
      if (!next || closed) return false;
      for (const cb of listeners[next.to]) cb(next.m);
      return true;
    },
    stepTo: (to) => {
      const i = queue.findIndex((q) => q.to === to);
      if (i < 0 || closed) return false;
      const [next] = queue.splice(i, 1);
      for (const cb of listeners[to]) cb(next!.m);
      return true;
    },
    queuedTo: (to) => queue.filter((q) => q.to === to).length,
    flush: () => {
      let n = 0;
      while (pair.step()) n += 1;
      return n;
    },
    queued: () => queue.length,
  };
  return pair;
}
