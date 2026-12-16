// Home password tries (#68): one shared count for the lock screen and the password settings in Home, for this run.
// Five wrong tries are free; after that each try waits longer (2, 4, 8 ... seconds, at most 60) before it is
// checked again. A right password clears the count. Nothing typed is kept or logged.
export const FREE_TRIES = 5;
export const MAX_WAIT_MS = 60_000;

export class PasswordTries {
  #wrong = 0;
  #until = 0;
  #busy = false;
  #now: () => number;
  constructor(now: () => number = Date.now) { this.#now = now; }
  /** Milliseconds to wait before the next try is checked (0 = now). */
  wait(): number { return Math.max(0, this.#until - this.#now()); }
  /** Starts a try: null when it may be checked now (call done() after), else why not. One try at a time. */
  begin(): string | null {
    if (this.#busy) return 'Another try is being checked. Wait a moment.';
    const w = this.wait();
    if (w > 0) return `Too many wrong tries. Wait ${Math.ceil(w / 1000)} seconds, then try again.`;
    this.#busy = true;
    return null;
  }
  done(right: boolean): void {
    this.#busy = false;
    if (right) { this.#wrong = 0; this.#until = 0; return; }
    this.#wrong++;
    if (this.#wrong > FREE_TRIES) this.#until = this.#now() + Math.min(MAX_WAIT_MS, 1000 * 2 ** (this.#wrong - FREE_TRIES));
  }
  /** Ends a try that was neither right nor wrong (a new password too short): the count stays as it was. */
  cancel(): void { this.#busy = false; }
  wrongTries(): number { return this.#wrong; }
}
