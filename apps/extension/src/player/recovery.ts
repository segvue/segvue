/**
 * Allows at most `max` attempts within `windowMs`. Recovery that keeps
 * failing gives up instead of looping; one that worked for a while gets its
 * attempts back as old ones leave the window.
 */
export class RetryBudget {
  private times: number[] = [];

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** Takes one attempt if any is left; returns false when the budget is spent. */
  take(): boolean {
    const t = this.now();
    this.times = this.times.filter((x) => t - x < this.windowMs);
    if (this.times.length >= this.max) return false;
    this.times.push(t);
    return true;
  }

  /** Attempts used within the window. */
  get used(): number {
    const t = this.now();
    return this.times.filter((x) => t - x < this.windowMs).length;
  }
}
