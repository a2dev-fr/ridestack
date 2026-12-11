// Optimize's « Mute this rule here » (10A): a rule of Ridestack's muted for one query (its
// fingerprint, literals aside) and one table, on one connection, kept on this computer. No text
// of the query is kept, only its fingerprint. The optimization journal (lot ③) will hold them.
import { muteKey } from '../../shared/sqlTune';
import type { SqlTuneReview, SqlTuneRule } from '../../shared/types';
import { sealedStore } from './sealedStore';

/** Fingerprints a connection may keep mutes for (the oldest go first). */
const MAX_QUERIES = 500;

/** By connection scope, then fingerprint: the mute keys, and when last changed. */
type Mutes = Record<string, Record<string, { keys: string[]; at: number }>>;

const store = sealedStore<Mutes>('sql-tune-mutes', () => ({}));

/** The review with the findings muted here moved out of its list. */
export async function withMutes(scope: string, review: SqlTuneReview): Promise<SqlTuneReview> {
  const all = await store.read();
  const keys = new Set(all[scope]?.[review.fingerprint]?.keys ?? []);
  if (!keys.size) return review;
  return {
    ...review,
    findings: review.findings.filter((f) => !keys.has(muteKey(f))),
    muted: review.findings.filter((f) => keys.has(muteKey(f))).map((f) => ({ rule: f.rule, ...(f.table ? { table: f.table } : {}), title: f.title })),
  };
}

/** Mutes (or unmutes) a rule for this query and table, on this connection. */
export function setMute(scope: string, fingerprint: unknown, rule: unknown, table: unknown, muted: unknown): Promise<void> {
  if (typeof fingerprint !== 'string' || !/^[0-9a-f]{16}$/.test(fingerprint)) throw new Error('The query is missing.');
  if (typeof rule !== 'string' || !/^[a-zA-Z]{3,24}$/.test(rule)) throw new Error('The rule is missing.');
  const key = muteKey({ rule: rule as SqlTuneRule, ...(typeof table === 'string' && table ? { table: table.slice(0, 300) } : {}) });
  return store.change((all) => {
    const conn = (all[scope] ??= {});
    const entry = conn[fingerprint] ?? { keys: [], at: 0 };
    const keys = new Set(entry.keys);
    if (muted) keys.add(key);
    else keys.delete(key);
    if (keys.size) conn[fingerprint] = { keys: [...keys], at: Date.now() };
    else delete conn[fingerprint];
    const fps = Object.keys(conn);
    if (fps.length > MAX_QUERIES) {
      for (const fp of fps.sort((a, b) => conn[a].at - conn[b].at).slice(0, fps.length - MAX_QUERIES)) delete conn[fp];
    }
    if (!Object.keys(conn).length) delete all[scope];
  });
}
