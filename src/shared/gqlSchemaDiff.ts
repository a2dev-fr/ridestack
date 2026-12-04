// A schema that changes under you (design canvas « Ridestack — Module GraphQL », board « The schema
// that changes », lot ④): each reading of a connection's schema is kept (main, sealed, ten per
// connection) and compared with the one before by graphql-js's findBreakingChanges and
// findDangerousChanges, the additions counted as safe; the saved operations a change touches are
// named (valid before and not now: will fail; reading what a dangerous change touches: may
// misbehave). DEV ↔ PROD compares the tab's schema with its twin's before a release: what reaching
// PROD would do, and a drift (PROD has what DEV lacks) never left out. A schema borrowed from a twin
// (PROD hiding its introspection) is marked, and the fields the API refused while you worked are
// read from its errors. Pure over graphql-js (main and the window use it; tests import it).
import {
  Kind,
  TypeInfo,
  findBreakingChanges,
  findDangerousChanges,
  getNamedType,
  isInterfaceType,
  isObjectType,
  isInputObjectType,
  parse,
  validate,
  visit,
  visitWithTypeInfo,
  type GraphQLSchema,
} from 'graphql';

export type ChangeSeverity = 'breaking' | 'dangerous' | 'safe';

export interface SchemaChange {
  severity: ChangeSeverity;
  /** graphql-js's words, or "Order.giftMessage was added". */
  what: string;
  /** graphql-js's kind of change (FIELD_REMOVED…), or ADDED. */
  kind: string;
  /** "Order", "Order.status": what it is about, when it can be read from the words. */
  on?: string;
  /** The saved operations it touches. */
  saved: string[];
  /** DEV ↔ PROD: only on the twin (it would reach PROD), or only here (a drift). */
  side?: 'twin' | 'here';
}

export interface SchemaDiff {
  changes: SchemaChange[];
  counts: Record<ChangeSeverity, number>;
  /** Saved operations valid before and not now. */
  willFail: string[];
  /** Saved operations reading what a dangerous change touches. */
  mayMisbehave: string[];
}

export interface SavedText {
  name: string;
  query: string;
}

/** What a change is about: "Order.shippingLabel", "OrderStatus". */
export function subjectOf(description: string): string | undefined {
  // graphql-js 17: "Enum value OrderStatus.ON_HOLD was added.": the enum, not the value.
  const enumValue = /^Enum value ([A-Za-z_]\w*)\./.exec(description)?.[1];
  if (enumValue) return enumValue;
  // "Order.status …", "Argument first on Field Query.orders …": a type's field first.
  const field = /\b([A-Za-z_]\w*\.[A-Za-z_]\w*)\b/.exec(description)?.[1];
  if (field) return field;
  // "ON_HOLD was added to enum type OrderStatus.", "Note added to union type Result.", "… on input type OrderFilter …".
  const type = /\b(?:enum|union|input|interface|object|scalar) type ([A-Za-z_]\w*)/.exec(description)?.[1] ?? /\bto ([A-Z]\w*)\.$/.exec(description)?.[1];
  if (type) return type;
  return /^([A-Za-z_]\w*)/.exec(description)?.[1];
}

function fieldNames(schema: GraphQLSchema): Set<string> {
  const out = new Set<string>();
  for (const t of Object.values(schema.getTypeMap())) {
    if (t.name.startsWith('__')) continue;
    out.add(t.name);
    if (isObjectType(t) || isInterfaceType(t) || isInputObjectType(t)) for (const f of Object.keys(t.getFields())) out.add(`${t.name}.${f}`);
  }
  return out;
}

function valid(schema: GraphQLSchema, query: string): boolean {
  try {
    return validate(schema, parse(query)).length === 0;
  } catch {
    return false;
  }
}

/** What an operation reads in a schema: "Order.status" for each field, and the named types of fields and arguments. */
export function readsOf(schema: GraphQLSchema, query: string): Set<string> {
  const out = new Set<string>();
  let doc;
  try {
    doc = parse(query);
  } catch {
    return out;
  }
  const info = new TypeInfo(schema);
  visit(
    doc,
    visitWithTypeInfo(info, {
      [Kind.FIELD]() {
        const parent = info.getParentType();
        const def = info.getFieldDef();
        if (parent && def) {
          out.add(`${parent.name}.${def.name}`);
          out.add(getNamedType(def.type).name);
        }
      },
      [Kind.ARGUMENT]() {
        const arg = info.getArgument();
        const def = info.getFieldDef();
        const parent = info.getParentType();
        if (arg) out.add(getNamedType(arg.type).name);
        if (arg && def && parent) out.add(`${parent.name}.${def.name}`);
      },
    }),
  );
  return out;
}

/** Whether an operation reads what a change is about: the field, or a field of that type. */
function touches(reads: Set<string>, on: string | undefined): boolean {
  return !!on && reads.has(on);
}

/** The changes from `before` to `after`, breaking first, and the saved operations they touch. */
export function diffSchemas(before: GraphQLSchema, after: GraphQLSchema, saved: readonly SavedText[] = []): SchemaDiff {
  const changes: SchemaChange[] = [];
  for (const c of findBreakingChanges(before, after)) changes.push({ severity: 'breaking', what: c.description, kind: c.type, ...(subjectOf(c.description) ? { on: subjectOf(c.description) } : {}), saved: [] });
  for (const c of findDangerousChanges(before, after)) changes.push({ severity: 'dangerous', what: c.description, kind: c.type, ...(subjectOf(c.description) ? { on: subjectOf(c.description) } : {}), saved: [] });
  const was = fieldNames(before);
  for (const n of [...fieldNames(after)].sort()) {
    if (was.has(n)) continue;
    // A field of a type added is said with its type.
    if (n.includes('.') && !was.has(n.split('.')[0])) continue;
    changes.push({ severity: 'safe', what: `${n} was added.`, kind: 'ADDED', on: n, saved: [] });
  }
  const willFail: string[] = [];
  const mayMisbehave: string[] = [];
  for (const op of saved) {
    const failsNow = valid(before, op.query) && !valid(after, op.query);
    const reads = new Set([...readsOf(before, op.query), ...readsOf(after, op.query)]);
    let touched = false;
    for (const c of changes) {
      if (c.severity === 'safe' || !touches(reads, c.on)) continue;
      if (c.severity === 'breaking' && !failsNow && c.kind !== 'FIELD_CHANGED_KIND' && c.kind !== 'ARG_CHANGED_KIND') continue;
      c.saved.push(op.name);
      touched = true;
    }
    if (failsNow) willFail.push(op.name);
    else if (touched) mayMisbehave.push(op.name);
  }
  const counts = { breaking: 0, dangerous: 0, safe: 0 };
  for (const c of changes) counts[c.severity]++;
  return { changes, counts, willFail, mayMisbehave };
}

/** "2 breaking, 2 dangerous, 14 safe" (the banner's line). */
export function diffWords(d: SchemaDiff): string {
  const parts = (['breaking', 'dangerous', 'safe'] as const).filter((k) => d.counts[k]).map((k) => `${d.counts[k]} ${k}`);
  return parts.length ? parts.join(', ') : 'nothing changed';
}

/** What the saved operations risk, in a sentence. */
export function savedWords(d: SchemaDiff): string {
  const fail = d.willFail.length;
  const maybe = d.mayMisbehave.length;
  const a = fail ? `${fail === 1 ? 'One' : fail} of your saved operations will fail` : '';
  const b = maybe ? `${maybe === 1 ? 'one' : maybe} may misbehave` : '';
  const text = [a, b].filter(Boolean).join('; ');
  // A sentence of its own after the counts: "3 safe. One may misbehave."
  return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}.` : '';
}

/**
 * DEV ↔ PROD: what the twin (DEV) has that would reach here (PROD) on a release, and what only
 * here has (a drift: usually a hotfix that never came back), never left out.
 */
export function driftOf(here: GraphQLSchema, twin: GraphQLSchema, saved: readonly SavedText[] = []): SchemaDiff & { drift: number } {
  const d = diffSchemas(here, twin, saved);
  for (const c of d.changes) c.side = /REMOVED/.test(c.kind) ? 'here' : 'twin';
  return { ...d, drift: d.changes.filter((c) => c.side === 'here').length };
}

/** The fields an API refused ("Cannot query field "x" on type "Y"."), as Y.x: marked on a borrowed schema. */
export function refusedFields(messages: readonly string[]): string[] {
  const out = new Set<string>();
  for (const m of messages) {
    const r = /Cannot query field ["“]([\w]+)["”] on type ["“]([\w]+)["”]/.exec(m);
    if (r) out.add(`${r[2]}.${r[1]}`);
  }
  return [...out];
}

/** A short fingerprint of an SDL (FNV-1a), so a reading the same as the last isn't kept twice. */
export function sdlHash(sdl: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < sdl.length; i++) {
    h ^= sdl.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}
