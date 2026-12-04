// One API, a connection per environment (design canvas « Ridestack — Module GraphQL », decision
// 19A, lot ②): DEV, QA, PROD, each with its own address, token and rules, recognized as twins when
// their names look alike (orders-api, orders-api DEV; orders-api.dev.contoso.com and
// orders-api.contoso.com), so "Run on ▾" sends the same operation to one of them under its own
// rules, with no switch that moves every tab to PROD. {{vName}} holds values that aren't secrets (a
// tenant, a region), per connection, filled into the variables at each send; a secret is never a
// variable. Pure: no imports but types (tests/gqlTwins.test.mjs reads it directly).

/** The words that name an environment in a label or an address. */
const ENV_WORDS = ['dev', 'develop', 'development', 'test', 'tst', 'qa', 'uat', 'int', 'integration', 'rec', 'recette', 'staging', 'stage', 'stg', 'preprod', 'pre-prod', 'preproduction', 'prod', 'prd', 'production', 'sandbox', 'local'];

const WORD = new RegExp(`(^|[^a-z0-9])(${ENV_WORDS.map((w) => w.replace('-', '\\-')).join('|')})(?=$|[^a-z0-9])`, 'gi');

/** The environment a label or an address names ("orders-api QA" → "qa"), if any. */
export function environmentWordOf(text: string): string | null {
  const m = new RegExp(WORD.source, 'i').exec(text.toLowerCase());
  return m ? m[2].toLowerCase() : null;
}

/** A label without its environment's word: "Orders API (PROD)" → "orders api". */
export function labelBase(label: string): string {
  return label
    .toLowerCase()
    .replace(WORD, '$1')
    .replace(/[()[\]]/g, ' ')
    .replace(/[\s_\-·:|/]+/g, ' ')
    .trim();
}

/** An address without its environment: orders-api.dev.contoso.com/graphql → orders-api.contoso.com/graphql. */
export function addressBase(url: string): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname
      .toLowerCase()
      .split('.')
      .map((part) => part.replace(WORD, '$1').replace(/^-+|-+$/g, ''))
      .filter(Boolean)
      .join('.');
    return `${host}${u.port ? `:${u.port}` : ''}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

export interface TwinCandidate {
  id: string;
  label: string;
  endpoint?: string;
  url?: string;
}

/**
 * The connections that look like the same API as `self`: the same label once the environment's
 * word is taken out, or the same address once its environment's part is. Never `self`; never one
 * whose label and address are both the same as self's (that's a copy, not a twin).
 */
export function suggestTwins(self: TwinCandidate, others: readonly TwinCandidate[]): TwinCandidate[] {
  const base = labelBase(self.label);
  const addr = self.url ? addressBase(self.url) : self.endpoint ? addressBase(`https://${self.endpoint}`) : null;
  return others.filter((o) => {
    if (o.id === self.id) return false;
    const oAddr = o.url ? addressBase(o.url) : o.endpoint ? addressBase(`https://${o.endpoint}`) : null;
    const sameLabel = !!base && labelBase(o.label) === base && o.label.trim().toLowerCase() !== self.label.trim().toLowerCase();
    const sameAddr = !!addr && oAddr === addr && (o.url ?? o.endpoint) !== (self.url ?? self.endpoint);
    return sameLabel || sameAddr;
  });
}

// ─── {{vName}} ──────────────────────────────────────────────────────────────────────────────

const VALUE = /\{\{\s*(v[A-Z0-9_][\w]*)\s*\}\}/g;

/** The {{vName}} a text uses, in order, once each. */
export function valueNames(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(VALUE)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

/**
 * {{vName}} filled with the connection's values. In JSON a placeholder inside a string takes the
 * value as text; standing alone it takes it as JSON when it reads as JSON (a number, true), else
 * as a string. A name without a value is an error: nothing goes with a hole in it.
 */
export function fillValues(text: string, values: Readonly<Record<string, string>>): { text: string } | { error: string; missing: string[] } {
  const missing = valueNames(text).filter((n) => !(n in values));
  if (missing.length) return { error: `${missing.map((n) => `{{${n}}}`).join(', ')} ${missing.length === 1 ? 'has' : 'have'} no value on this connection.`, missing };
  let out = '';
  let last = 0;
  for (const m of text.matchAll(VALUE)) {
    const at = m.index ?? 0;
    const before = text.slice(0, at);
    const quotes = (before.match(/(?<!\\)"/g) ?? []).length;
    const value = values[m[1]];
    let insert: string;
    if (quotes % 2 === 1) insert = JSON.stringify(value).slice(1, -1);
    else {
      try {
        JSON.parse(value);
        insert = value;
      } catch {
        insert = JSON.stringify(value);
      }
    }
    out += text.slice(last, at) + insert;
    last = at + m[0].length;
  }
  return { text: out + text.slice(last) };
}

/** A name a value may take: v then a capital or a digit ("vTenant", "vRegion2"). */
export function isValueName(name: string): boolean {
  return /^v[A-Z0-9_]\w{0,62}$/.test(name);
}
