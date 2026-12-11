// What a login is allowed to see and do changes rarely, and the activity board is read every 5 s:
// read once per database and kept, read again after a minute, when asked, or when the server
// refuses what the rights said it could do. Pure: no imports (tests/sqlRightsCache.test.mjs reads it).

/** How long rights are kept before they are read again. */
export const RIGHTS_TTL = 60_000;

export class RightsCache<R> {
  private known = new Map<string, { at: number; rights: Promise<R> }>();

  // Plain fields, no parameter properties: Node strips the types of this module for its tests.
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** The rights of `home`: the ones kept, or `read` now (always when `fresh`). `cached`: they were read before this call. */
  async get(home: string, read: () => Promise<R>, fresh = false): Promise<{ rights: R; cached: boolean }> {
    const kept = this.known.get(home);
    if (kept && !fresh && this.now() - kept.at < RIGHTS_TTL) return { rights: await kept.rights, cached: true };
    const rights = read();
    this.known.set(home, { at: this.now(), rights });
    // A read that failed is not kept.
    rights.catch(() => {
      if (this.known.get(home)?.rights === rights) this.known.delete(home);
    });
    return { rights: await rights, cached: false };
  }
}

/**
 * Runs `ask` with the rights of `home`. When it is refused and the rights were kept from before
 * (`refused` says whether the error is the server refusing), they are read again and `ask` is run
 * once more with them; any other failure, or a refusal with rights just read, is thrown.
 */
export async function usingRights<R, T>(
  cache: RightsCache<R>,
  home: string,
  read: () => Promise<R>,
  ask: (rights: R) => Promise<T>,
  refused: (err: unknown) => boolean,
  fresh = false,
): Promise<{ value: T; rights: R }> {
  const first = await cache.get(home, read, fresh);
  try {
    return { value: await ask(first.rights), rights: first.rights };
  } catch (err) {
    if (!first.cached || !refused(err)) throw err;
    const again = await cache.get(home, read, true);
    return { value: await ask(again.rights), rights: again.rights };
  }
}
