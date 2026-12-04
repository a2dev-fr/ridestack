// Service Bus admin listings (queues, topics, subscriptions), read page by page.

/** An admin listing, read page by page (the SDK's paged iterators). */
export interface PagedListing<T> {
  byPage(settings?: { continuationToken?: string }): AsyncIterableIterator<T[] & { continuationToken?: string }>;
}

type Page<T> = T[] & { continuationToken?: string };

/** Tries again of a listing page that failed (after 1, 2, 4, 8 s), before giving up with an error. */
const PAGE_RETRIES = 4;
/** Pages read ahead of the one handed out. */
const PAGES_AHEAD = 3;

// Parts of the emulator's management API answer in a shape the SDK can't
// parse (queue runtime counts), and older emulators had no management API at
// all: treat that as "not available" rather than a hard failure so the UI
// still works.
export function isUnsupportedAdminError(err: unknown): boolean {
  const msg = (err as { message?: string } | undefined)?.message ?? '';
  return msg.includes('cannot form a list of') || msg.includes('parsing the response body');
}

/**
 * One page, tried again a few times when it fails: the service now and then
 * answers a page with something the SDK can't read ("cannot form a list of
 * …"), and stopping there would cut the list short without a word. Null when
 * the first page fails that way: the listing ends quietly (the emulator can't
 * list).
 */
async function readPage<T>(
  listing: () => PagedListing<T>,
  token: string | undefined,
  first: boolean,
  wait: (ms: number) => Promise<void>,
): Promise<Page<T> | undefined | null> {
  for (let attempt = 0; ; attempt++) {
    try {
      const next = await listing().byPage({ continuationToken: token }).next();
      return next.done ? undefined : next.value;
    } catch (err) {
      if (first && attempt === 0 && isUnsupportedAdminError(err)) return null;
      if (attempt >= PAGE_RETRIES) throw err;
      await wait(1000 * 2 ** attempt);
    }
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The pages of an admin listing, in order. The continuation token is the
 * number of entities to skip ($skip), so the pages after the first one are
 * known in advance: a few are read at once rather than one round trip each.
 * If the service pages otherwise than foreseen (a token that isn't the next
 * offset), the pages read ahead are dropped and the listing goes on from its
 * token. Reading ahead costs a page or two past the end.
 */
export async function* listPages<T>(
  listing: () => PagedListing<T>,
  wait: (ms: number) => Promise<void> = sleep,
): AsyncGenerator<T[]> {
  const first = await readPage(listing, undefined, true, wait);
  if (!first) return;
  if (first.length > 0) yield first;
  const step = first.length;
  let token = first.continuationToken;
  const ahead: { offset: number; page: Promise<Page<T> | undefined | null> }[] = [];
  // Pages nobody waits for any more (past the end, or the listing stopped): their failure is no one's.
  const drop = (): void => {
    for (const a of ahead.splice(0)) a.page.catch(() => undefined);
  };
  try {
    while (token) {
      const offset = Number(token);
      let page: Page<T> | undefined | null;
      if (step > 0 && Number.isSafeInteger(offset) && offset > 0) {
        if (ahead.length > 0 && ahead[0].offset !== offset) drop();
        let next = ahead.length > 0 ? ahead[ahead.length - 1].offset + step : offset;
        while (ahead.length < PAGES_AHEAD) {
          ahead.push({ offset: next, page: readPage(listing, String(next), false, wait) });
          next += step;
        }
        page = await ahead.shift()!.page;
      } else {
        // A token that isn't an offset: one page at a time.
        page = await readPage(listing, token, false, wait);
      }
      if (!page) return;
      if (page.length > 0) yield page;
      token = page.continuationToken;
    }
  } finally {
    drop();
  }
}
