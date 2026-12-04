// The Composer's library: per connection, the last messages sent (Start from ›
// Recent) and the named templates. Kept in the data folder (composer.json),
// encrypted with the OS keystore where it can be: bodies may come from
// production. Never sent anywhere; Settings › Privacy empties it.
import Store from 'electron-store';
import { randomUUID } from 'node:crypto';
import { canEncrypt, decryptText, encryptText } from './secretBox';
import { ENTITY_KINDS, type ComposerEntry, type ComposerLibrary, type EntityKind, type MessageFile } from '../../shared/types';

/** The last messages sent kept per connection. */
export const MAX_RECENT = 10;
/** Templates kept per connection. */
export const MAX_TEMPLATES = 200;
/** A message larger than this (as JSON) isn't kept. */
const MAX_MESSAGE_CHARS = 1_000_000;
const MAX_NAME = 120;
const KINDS: readonly string[] = ENTITY_KINDS;

type Libraries = Record<string, ComposerLibrary>;

interface Schema {
  /** The libraries as JSON, encrypted (base64) when `encrypted`. */
  data?: string;
  encrypted?: boolean;
}

const store = new Store<Schema>({ name: 'composer' });

let cache: Libraries | null = null;
// One change at a time: each reads what the previous one wrote.
let queue: Promise<unknown> = Promise.resolve();

async function load(): Promise<Libraries> {
  if (cache) return cache;
  const data = store.get('data');
  let parsed: Libraries = {};
  if (data) {
    try {
      const text = store.get('encrypted') ? (await decryptText(data)).text : data;
      const value: unknown = JSON.parse(text);
      if (value && typeof value === 'object' && !Array.isArray(value)) parsed = value as Libraries;
    } catch {
      // Unreadable (another account, a damaged file): start empty rather than fail.
      parsed = {};
    }
  }
  cache = parsed;
  return parsed;
}

async function save(all: Libraries): Promise<void> {
  cache = all;
  const text = JSON.stringify(all);
  if (canEncrypt()) {
    store.set({ data: await encryptText(text), encrypted: true });
  } else {
    store.set({ data: text, encrypted: false });
  }
}

function change<T>(work: (all: Libraries) => T | Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const all = await load();
    const result = await work(all);
    await save(all);
    return result;
  });
  queue = run.catch(() => undefined);
  return run;
}

const empty = (): ComposerLibrary => ({ recent: [], templates: [] });

/** What the window sent, checked: a message file of a reasonable size, a kind, a destination. */
function checkEntry(value: unknown, withName: boolean): Omit<ComposerEntry, 'id' | 'at'> {
  if (!value || typeof value !== 'object') throw new Error('Invalid message.');
  const v = value as Record<string, unknown>;
  if (typeof v.kind !== 'string' || !KINDS.includes(v.kind)) throw new Error('Invalid destination kind.');
  if (typeof v.destination !== 'string' || v.destination.length > 1000) throw new Error('Invalid destination.');
  const message = v.message as MessageFile | undefined;
  if (!message || typeof message !== 'object' || Array.isArray(message) || message.version !== 1) throw new Error('Invalid message.');
  if (JSON.stringify(message).length > MAX_MESSAGE_CHARS) throw new Error('This message is too large to keep (1 MB at most).');
  const entry: Omit<ComposerEntry, 'id' | 'at'> = { kind: v.kind as EntityKind, destination: v.destination, message };
  if (withName) {
    const name = typeof v.name === 'string' ? v.name.trim() : '';
    if (!name || name.length > MAX_NAME) throw new Error(`A template needs a name (${MAX_NAME} characters at most).`);
    entry.name = name;
  }
  return entry;
}

export const composerStore = {
  async library(key: string): Promise<ComposerLibrary> {
    const all = await load();
    return all[key] ?? empty();
  },

  recordSent(key: string, value: unknown): Promise<void> {
    const entry = checkEntry(value, false);
    return change((all) => {
      const lib = all[key] ?? empty();
      const same = JSON.stringify([entry.kind, entry.destination, entry.message]);
      // The same message sent again moves to the top instead of filling the list.
      const others = lib.recent.filter((r) => JSON.stringify([r.kind, r.destination, r.message]) !== same);
      all[key] = { ...lib, recent: [{ ...entry, at: new Date().toISOString() }, ...others].slice(0, MAX_RECENT) };
    });
  },

  saveTemplate(key: string, value: unknown): Promise<ComposerLibrary> {
    const entry = checkEntry(value, true);
    return change((all) => {
      const lib = all[key] ?? empty();
      const kept = lib.templates.filter((t) => t.name !== entry.name);
      if (kept.length >= MAX_TEMPLATES) throw new Error(`${MAX_TEMPLATES} templates at most: delete one first.`);
      const templates = [...kept, { ...entry, id: randomUUID(), at: new Date().toISOString() }].sort((a, b) =>
        (a.name ?? '').localeCompare(b.name ?? ''),
      );
      all[key] = { ...lib, templates };
      return all[key];
    });
  },

  deleteTemplate(key: string, id: unknown): Promise<ComposerLibrary> {
    if (typeof id !== 'string') throw new Error('Invalid template.');
    return change((all) => {
      const lib = all[key] ?? empty();
      all[key] = { ...lib, templates: lib.templates.filter((t) => t.id !== id) };
      return all[key];
    });
  },

  /** A saved connection deleted: its recent messages and templates. */
  forget(key: string): Promise<void> {
    return change((all) => {
      delete all[key];
    });
  },

  /** Settings › Privacy: every connection's recent messages and templates. */
  clear(): Promise<void> {
    return change((all) => {
      for (const key of Object.keys(all)) delete all[key];
    });
  },
};
