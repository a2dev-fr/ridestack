// What the SQL explorer keeps on this computer (feature sql): object versions (lot 2), the PROD
// journal and the copies before a change (2b). Each is JSON in the data folder, encrypted with
// the OS keystore where it can be (rows and definitions may come from production), changed one
// at a time. Never sent anywhere.
import Store from 'electron-store';
import { canEncrypt, decryptText, encryptText } from '../services/secretBox';

interface Schema {
  /** The value as JSON, encrypted (base64) when `encrypted`. */
  data?: string;
  encrypted?: boolean;
}

export interface SealedStore<T> {
  read(): Promise<T>;
  /** Changes the value: `work` gets the current one and changes it in place (or returns a new one). */
  change<R>(work: (value: T) => R | Promise<R>): Promise<R>;
}

/** An encrypted JSON value kept in `<data folder>/<name>.json`. */
export function sealedStore<T extends object>(name: string, empty: () => T): SealedStore<T> {
  let store: Store<Schema> | null = null;
  const file = (): Store<Schema> => (store ??= new Store<Schema>({ name }));
  let cache: T | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  const load = async (): Promise<T> => {
    if (cache) return cache;
    const data = file().get('data');
    let parsed = empty();
    if (data) {
      try {
        const text = file().get('encrypted') ? (await decryptText(data)).text : data;
        const value: unknown = JSON.parse(text);
        if (value && typeof value === 'object') parsed = value as T;
      } catch {
        // Unreadable (another account, a damaged file): start empty rather than fail.
      }
    }
    cache = parsed;
    return parsed;
  };

  const save = async (value: T): Promise<void> => {
    cache = value;
    const text = JSON.stringify(value);
    if (canEncrypt()) file().set({ data: await encryptText(text), encrypted: true });
    else file().set({ data: text, encrypted: false });
  };

  return {
    read: () => {
      const run = queue.then(load);
      queue = run.catch(() => undefined);
      return run;
    },
    change: <R>(work: (value: T) => R | Promise<R>): Promise<R> => {
      const run = queue.then(async () => {
        const value = await load();
        const result = await work(value);
        await save(value);
        return result;
      });
      queue = run.catch(() => undefined);
      return run;
    },
  };
}
