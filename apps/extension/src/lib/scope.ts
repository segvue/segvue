/**
 * The owner of the work started for one thing: a port, or a network watch
 * from its start to its end. Every job that waits on something outside
 * (a Chrome check, a copy being fetched) is run through the scope that owns
 * it, so nothing is started for an owner that ended, a job is counted
 * against its owner's limits (and its owners' owners') until it returns,
 * and everything the owner holds goes in one call to end(): its jobs are
 * told to stop, its own scopes end, and what it registered to drop is
 * dropped. A job a scope can't stop (Chrome's permission check takes no
 * signal) still counts until it returns, so jobs that hang can't pile up.
 */
export class Scope {
  private readonly controller = new AbortController();
  private readonly counts = new Map<string, number>();
  private readonly children = new Set<Scope>();
  private readonly drops: Array<() => void> = [];
  private done = false;

  constructor(
    private readonly parent: Scope | null = null,
    /** How many jobs of each kind may run at once in this scope and those it owns. */
    private readonly limits: Readonly<Record<string, number>> = {},
  ) {
    parent?.children.add(this);
  }

  get ended(): boolean {
    return this.done;
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  /** Jobs of `kind` running in this scope and those it owns, ended ones included until they return. */
  running(kind: string): number {
    return this.counts.get(kind) ?? 0;
  }

  /**
   * Starts a job of `kind`, or gives null when this scope ended or this scope
   * or one that owns it already runs as many of that kind as it allows.
   */
  run<T>(kind: string, job: (signal: AbortSignal) => Promise<T>): Promise<T> | null {
    if (this.done) return null;
    const chain: Scope[] = [];
    for (let s: Scope | null = this; s; s = s.parent) chain.push(s);
    if (chain.some((s) => s.limits[kind] !== undefined && s.running(kind) >= s.limits[kind]!)) return null;
    for (const s of chain) s.counts.set(kind, s.running(kind) + 1);
    let started: Promise<T>;
    try {
      started = job(this.controller.signal);
    } catch (e) {
      started = Promise.reject(e);
    }
    return started.finally(() => {
      for (const s of chain) s.counts.set(kind, s.running(kind) - 1);
    });
  }

  /** Something the scope holds, dropped when it ends (at once if it already has). */
  onEnd(drop: () => void): void {
    if (this.done) drop();
    else this.drops.push(drop);
  }

  /** Ends the scope and those it owns, first those it owns. Safe to call again. */
  end(): void {
    if (this.done) return;
    this.done = true;
    for (const child of [...this.children]) child.end();
    this.controller.abort();
    for (const drop of this.drops.splice(0)) {
      try {
        drop();
      } catch {
        // One drop failing doesn't keep the others.
      }
    }
    this.parent?.children.delete(this);
  }
}
