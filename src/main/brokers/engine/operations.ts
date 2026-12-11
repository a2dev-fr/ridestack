// A connection tab's long-running operation slot (purge or bulk message
// action). A tab's purges and bulk actions share one cancel switch and one
// progress stream, so a second one would mix its progress with the first and
// make one of them impossible to cancel.

export const OPERATION_RUNNING_ERROR =
  'A purge or bulk action is already running on this connection: wait for it to end, or cancel it from the status bar.';

export class OperationSlot {
  private current: AbortController | null = null;

  /** Claims the slot; throws before anything is sent, so the running one is untouched. */
  start(): AbortController {
    if (this.current) throw new Error(OPERATION_RUNNING_ERROR);
    this.current = new AbortController();
    return this.current;
  }

  /** Releases the slot, only if `abort` still holds it (a reset may have cleared it). */
  end(abort: AbortController): void {
    if (this.current === abort) this.current = null;
  }

  cancel(): void {
    this.current?.abort();
  }

  /** Cancels the running operation and frees the slot. */
  reset(): void {
    this.current?.abort();
    this.current = null;
  }
}
