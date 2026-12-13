/**
 * Counts the outside calls a run makes, because a Worker on the free plan may make only 50 per invocation and a call
 * past the limit fails. Every database, storage and email call takes from this before it is made.
 */
export class SubrequestBudget {
  private used = 0;
  constructor(readonly total: number) {}

  get remaining(): number { return Math.max(0, this.total - this.used); }
  get spent(): number { return this.used; }
  can(n = 1): boolean { return this.remaining >= n; }

  /** Takes n calls from the budget. Returns false, taking nothing, when there are not enough left. */
  take(n = 1): boolean {
    if (!this.can(n)) return false;
    this.used += n;
    return true;
  }

  /** Takes n calls even when over budget. Only for the final log entry of a run, which must always be written. */
  force(n = 1): void { this.used += n; }
}
