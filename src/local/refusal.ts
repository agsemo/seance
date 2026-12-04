/**
 * A local action stopped on purpose. `reason` says what happened, `next` says what to do.
 * Actions throw it from deep inside and turn it into a `refusal` result at the top.
 */
export class LocalRefusal extends Error {
  readonly reason: string;
  readonly next: string;

  constructor(reason: string, next: string) {
    super(reason);
    this.name = "LocalRefusal";
    this.reason = reason;
    this.next = next;
  }
}
