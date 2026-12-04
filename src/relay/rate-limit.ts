// Per-address sliding window for failed pairing-code redemptions.

export const PAIRING_FAILURE_LIMIT = 10;
export const PAIRING_WINDOW_MS = 60_000;

export class PairingRateLimiter {
  readonly #failures = new Map<string, number[]>();
  readonly #now: () => number;

  constructor(now: () => number) {
    this.#now = now;
  }

  #recent(address: string): number[] {
    const cutoff = this.#now() - PAIRING_WINDOW_MS;
    const kept = (this.#failures.get(address) ?? []).filter((at) => at > cutoff);
    if (kept.length === 0) this.#failures.delete(address);
    else this.#failures.set(address, kept);
    return kept;
  }

  /** True while the address has made the limit of failed attempts within the window. */
  isBlocked(address: string): boolean {
    return this.#recent(address).length >= PAIRING_FAILURE_LIMIT;
  }

  recordFailure(address: string): void {
    const kept = this.#recent(address);
    kept.push(this.#now());
    this.#failures.set(address, kept);
  }

  /** Drops addresses whose failures are all older than the window. */
  sweep(): void {
    for (const address of [...this.#failures.keys()]) this.#recent(address);
  }
}
