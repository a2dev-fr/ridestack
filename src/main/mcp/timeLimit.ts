// A time limit for work that may never end (changes.ts: a change Ridestack
// makes itself). Pure: no imports, tested by tests/timeLimit.test.mjs.

/**
 * `work`, unless it hasn't ended within `ms`: then the result rejects with
 * `message` and `abort` is aborted with the same error, so the work can stop.
 */
export function withinTime<T>(work: Promise<T>, ms: number, abort: AbortController, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const err = new Error(message);
      abort.abort(err);
      reject(err);
    }, ms);
  });
  return Promise.race([work, late]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}
