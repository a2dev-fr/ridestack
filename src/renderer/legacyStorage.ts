// What the window kept under the app's former name. Ridestack was called Busrider, and so were the
// keys of its localStorage (busrider.settings, busrider.sidebarWidth…) and the `app` marker of the
// files it exports (a settings backup, a theme). A data folder brought over from the former name
// still holds the keys, and a file saved earlier still carries the marker: both are read as they
// were, and written back under the new name. No import: tests/legacyStorage.test.mjs runs this
// file as it is.

/** What a key started with before the rename, and what it starts with now. */
export const FORMER_KEY_PREFIX = 'busrider.';
export const KEY_PREFIX = 'ridestack.';

/** The `app` marker of an exported file: the current name's, or the former one's. */
export const isAppMarker = (value: unknown): boolean => value === 'ridestack' || value === 'busrider';

/** The key under the current name: `busrider.settings` is `ridestack.settings`; any other key stays as it is. */
export function currentKey(key: string): string {
  return key.startsWith(FORMER_KEY_PREFIX) ? KEY_PREFIX + key.slice(FORMER_KEY_PREFIX.length) : key;
}

/** What localStorage offers, so this can be tried on a plain object. */
export interface KeyValueStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * Moves every `busrider.*` entry to its `ridestack.*` key, once. An entry already under the new
 * key stays (it is the newer one); the former key goes either way. Returns how many were moved.
 */
export function moveFormerKeys(storage: KeyValueStorage): number {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key?.startsWith(FORMER_KEY_PREFIX)) keys.push(key);
  }
  let moved = 0;
  for (const key of keys) {
    const value = storage.getItem(key);
    const next = currentKey(key);
    if (value !== null && storage.getItem(next) === null) {
      storage.setItem(next, value);
      moved++;
    }
    storage.removeItem(key);
  }
  return moved;
}
