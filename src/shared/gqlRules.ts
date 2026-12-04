// GraphQL's rules on an environment (design canvas « Ridestack — Module GraphQL », decisions 10A and
// 11A, lot ②): the kind of an operation is exact (graphql-js reads it, never a heuristic), and a
// change under rules goes by the name of its root fields: delete*, remove*, purge* never on PROD;
// cancel*, refund* ask for the name typed and a reason; the others take a reason; exceptions per
// connection (a query that writes is a change, a mutation that doesn't is a read). Before it goes:
// Rehearse on DEV, the same operation on the DEV twin. A cost ceiling (10,000 objects at worst)
// refuses or asks. Main decides with it (ipc/graphql.ts), the window shows the same lights.
// Pure: no imports but types (tests/gqlRules.test.mjs reads it directly).
import type { GqlAllow, GqlAssessment, GqlCheck, GqlNameRule, GqlNeed, GqlRuleException, GqlRules } from './types';

/** A reason counts from this many characters (the canvas's "Reason, kept in the journal"). */
export const GQL_REASON_MIN = 4;

/** The cost ceiling on PROD by default (11A). */
export const DEFAULT_MAX_NODES = 10_000;

export const MAX_NODES_STEPS = [1000, 5000, 10_000, 50_000, 100_000];

/** PROD's rules as the canvas proposes them. */
export const DEFAULT_GQL_RULES: GqlRules = {
  on: true,
  patterns: [
    { pattern: 'delete*', allow: 'never', needs: [] },
    { pattern: 'remove*', allow: 'never', needs: [] },
    { pattern: 'purge*', allow: 'never', needs: [] },
    { pattern: 'cancel*', allow: 'asks', needs: ['reason'] },
    { pattern: 'refund*', allow: 'asks', needs: ['reason'] },
  ],
  other: { allow: 'yes', needs: ['reason'] },
  maxNodes: DEFAULT_MAX_NODES,
  overMax: 'refuse',
  exceptions: [],
};

/** Rules switched off: what a new environment starts with. */
export const NO_GQL_RULES: GqlRules = { ...DEFAULT_GQL_RULES, on: false };

const ALLOWS: readonly GqlAllow[] = ['never', 'asks', 'yes'];
const NEEDS: readonly GqlNeed[] = ['reason', 'rehearse'];
const STRICT: Record<GqlAllow, number> = { never: 0, asks: 1, yes: 2 };

const isPattern = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z_*][\w*]{0,127}$/.test(v.trim());

function needsOf(v: unknown): GqlNeed[] {
  return Array.isArray(v) ? NEEDS.filter((n) => (v as unknown[]).includes(n)) : [];
}

/** Rules from the window or the store, checked (anything unknown takes the fallback's). */
export function checkGqlRules(v: unknown, fallback: GqlRules = DEFAULT_GQL_RULES): GqlRules {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const patterns = (Array.isArray(o.patterns) ? o.patterns : fallback.patterns).slice(0, 100).flatMap((x): GqlNameRule[] => {
    const r = (x ?? {}) as Record<string, unknown>;
    if (!isPattern(r.pattern)) return [];
    return [{ pattern: (r.pattern as string).trim(), allow: ALLOWS.includes(r.allow as GqlAllow) ? (r.allow as GqlAllow) : 'asks', needs: needsOf(r.needs) }];
  });
  const otherIn = (o.other && typeof o.other === 'object' ? o.other : fallback.other) as Record<string, unknown>;
  const other = { allow: ALLOWS.includes(otherIn.allow as GqlAllow) ? (otherIn.allow as GqlAllow) : fallback.other.allow, needs: Array.isArray(otherIn.needs) ? needsOf(otherIn.needs) : fallback.other.needs };
  const maxNodes = typeof o.maxNodes === 'number' && o.maxNodes > 0 ? Math.min(Math.round(o.maxNodes), 1e9) : o.maxNodes === null ? null : fallback.maxNodes;
  const exceptions = (Array.isArray(o.exceptions) ? o.exceptions : fallback.exceptions).slice(0, 100).flatMap((x): GqlRuleException[] => {
    const e = (x ?? {}) as Record<string, unknown>;
    if (!isPattern(e.field)) return [];
    const treat = e.treat === 'read' || ALLOWS.includes(e.treat as GqlAllow) ? (e.treat as GqlRuleException['treat']) : null;
    if (!treat) return [];
    return [
      {
        field: (e.field as string).trim(),
        treat,
        ...(typeof e.connection === 'string' && e.connection.trim() ? { connection: e.connection.trim().slice(0, 100) } : {}),
        ...(typeof e.note === 'string' && e.note.trim() ? { note: e.note.trim().slice(0, 300) } : {}),
      },
    ];
  });
  return {
    on: typeof o.on === 'boolean' ? o.on : fallback.on,
    patterns,
    other,
    maxNodes,
    overMax: o.overMax === 'asks' || o.overMax === 'refuse' ? o.overMax : fallback.overMax,
    exceptions,
  };
}

/** Whether a root field's name matches a pattern: `*` is any run of characters, case ignored. */
export function matchesPattern(name: string, pattern: string): boolean {
  const re = new RegExp(`^${pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i');
  return re.test(name);
}

/** The exception for a field on a connection: one naming the connection first, then the environment's. */
export function exceptionFor(rules: GqlRules, field: string, connection: string | undefined): GqlRuleException | null {
  const hits = rules.exceptions.filter((e) => matchesPattern(field, e.field) && (!e.connection || e.connection === connection));
  return hits.find((e) => e.connection) ?? hits[0] ?? null;
}

/** The rule a root field of a mutation falls under: the first pattern that names it, else the others'. */
export function ruleFor(rules: GqlRules, field: string): { allow: GqlAllow; needs: GqlNeed[]; pattern?: string } {
  const p = rules.patterns.find((r) => matchesPattern(field, r.pattern));
  return p ? { allow: p.allow, needs: p.needs, pattern: p.pattern } : { allow: rules.other.allow, needs: rules.other.needs };
}

/** What an operation is, for the verdict. */
export interface GqlShape {
  kind: 'query' | 'mutation' | 'subscription';
  /** Its root fields' names (not their aliases). */
  rootFields: string[];
  /** Objects it asks for at worst (shared/gqlCost.ts); null: unknown (no schema). */
  nodes: number | null;
  /** Lists without first or last, counted as 1. */
  unbounded?: number;
  /** The saved connection (exceptions name it). */
  connection?: string;
  /** The operation's name: what an over-the-ceiling query asks to type. */
  operationName?: string;
}

/** Where the user stands. */
export interface GqlState {
  reason?: string;
  /** What was typed in the name's field. */
  typed?: string;
  /** The DEV twin this very operation was rehearsed on. */
  rehearsed?: { connection: string; at: number } | null;
  /** The connection has a DEV twin to rehearse on. */
  devTwin?: string | null;
  /** The environment asks to type names (lot ①'s confirm). */
  confirm?: boolean;
  /** The run is itself the rehearsal (on DEV): the needs it fulfills don't hold it back. */
  rehearsal?: boolean;
}

const n = (x: number): string => x.toLocaleString('en-US');

/** The verdict on an operation, light by light (the PROD panel and main's gate). */
export function assessGql(rules: GqlRules, shape: GqlShape, state: GqlState): GqlAssessment {
  const checks: GqlCheck[] = [];
  const needs: GqlAssessment['needs'] = { reason: false, rehearse: false, name: null };
  // What changes: a mutation's root fields unless an exception reads them, a query's that an exception makes a change.
  const changing: { field: string; allow: GqlAllow; needs: GqlNeed[]; how: string }[] = [];
  const read: string[] = [];
  for (const field of shape.rootFields) {
    const exc = rules.on ? exceptionFor(rules, field, shape.connection) : null;
    if (shape.kind === 'mutation') {
      if (exc?.treat === 'read') read.push(field);
      else if (exc) changing.push({ field, allow: exc.treat as GqlAllow, needs: ruleFor(rules, field).needs, how: `exception: ${exc.field}` });
      else {
        const r = ruleFor(rules, field);
        changing.push({ field, allow: rules.on ? r.allow : 'yes', needs: rules.on ? r.needs : [], how: rules.on ? (r.pattern ? `${r.pattern}: ${r.allow === 'yes' ? 'Yes' : r.allow === 'asks' ? 'Asks' : 'Never'}` : 'rule: Yes') : 'no rules' });
      }
    } else if (shape.kind === 'query' && exc && exc.treat !== 'read') {
      changing.push({ field, allow: exc.treat, needs: rules.other.needs, how: `exception: ${exc.field}` });
    }
  }
  const change = changing.length > 0;
  const fields = changing.map((c) => c.field);
  if (shape.kind === 'mutation' && read.length && !change) {
    checks.push({ light: 'go', title: `${read.join(', ')}: read by exception`, text: 'This connection treats it as a read: no rule, no journal.' });
  }
  if (!rules.on && !change) {
    if (!checks.length) checks.push({ light: 'go', title: 'A read', text: 'Queries run here: they read.' });
    return finish(false, checks, false, fields, needs, 'no rules');
  }

  // The cost ceiling (11A), for reads and changes alike.
  if (rules.on && rules.maxNodes !== null && shape.kind !== 'subscription') {
    if (shape.nodes === null) checks.push({ light: 'info', title: 'Cost unknown', text: `Without the schema Ridestack can’t count the objects: the ceiling is ${n(rules.maxNodes)}.` });
    else if (shape.nodes <= rules.maxNodes) {
      checks.push({
        light: 'go',
        title: `≤ ${n(shape.nodes)} object${shape.nodes === 1 ? '' : 's'}`,
        text: `The rule keeps each request under ${n(rules.maxNodes)}.${shape.unbounded ? ` ${shape.unbounded} list${shape.unbounded === 1 ? '' : 's'} without first counted as 1.` : ''}`,
      });
    } else if (rules.overMax === 'refuse') {
      checks.push({ light: 'stop', title: `${n(shape.nodes)} objects at worst`, text: `This environment refuses more than ${n(rules.maxNodes)}: lower first or last, or ask for fewer levels.` });
    } else {
      const name = shape.operationName ?? shape.rootFields[0] ?? 'the operation';
      needs.name = name;
      checks.push({ light: 'info', title: `${n(shape.nodes)} objects at worst`, text: `Over the ceiling of ${n(rules.maxNodes)}: type its name to send it anyway.` });
    }
  }

  if (!change) {
    if (!checks.some((c) => c.light !== 'info')) checks.unshift({ light: 'go', title: 'A read', text: 'Queries run here: they read.' });
    nameCheck(checks, needs, state);
    return finish(rules.on, checks, false, fields, needs, 'a read');
  }

  // The strictest rule of the fields that change.
  const strictest = [...changing].sort((a, b) => STRICT[a.allow] - STRICT[b.allow])[0];
  const allNeeds = new Set(changing.flatMap((c) => c.needs));
  for (const c of changing) {
    checks.push({
      light: c.allow === 'yes' ? 'go' : c.allow === 'asks' ? 'info' : 'stop',
      title: `${c.field}: ${c.allow === 'yes' ? 'Yes' : c.allow === 'asks' ? 'Asks' : 'Never'}`,
      text: c.allow === 'never' ? 'Never on this environment. Run it on DEV, or change the rule.' : c.allow === 'asks' ? 'Type its name to run it.' : c.how === 'no rules' ? 'No rules here: the receipt and the journal still keep what was sent.' : 'It runs, with the checks below.',
    });
  }
  if (strictest.allow === 'never') return finish(rules.on, checks, true, fields, needs, strictest.how);

  if (!state.rehearsal) {
    if (allNeeds.has('rehearse')) {
      needs.rehearse = true;
      if (state.rehearsed) checks.push({ light: 'go', title: `Rehearsed on ${state.rehearsed.connection}`, text: 'Same operation, an object of DEV: it proves the shape, your rights and the userErrors path, not PROD’s data.' });
      else if (!state.devTwin) checks.push({ light: 'stop', title: 'A rehearsal on DEV', text: 'This rule asks for one, and this connection has no DEV twin: declare it with Run on ▾.', need: 'twin' });
      else checks.push({ light: 'wait', title: 'Rehearse it on DEV first', text: `The same operation on ${state.devTwin}, with an object of DEV.`, need: 'rehearse' });
    } else if (state.rehearsed) {
      checks.push({ light: 'go', title: `Rehearsed on ${state.rehearsed.connection}`, text: 'It proves the shape, your rights and the userErrors path, not PROD’s data.' });
    } else if (state.devTwin && rules.on) {
      checks.push({ light: 'info', title: 'Rehearse on DEV if you like', text: `The same operation on ${state.devTwin} first, with an object of DEV.` });
    }
    if (allNeeds.has('reason')) {
      needs.reason = true;
      const ok = (state.reason ?? '').trim().length >= GQL_REASON_MIN;
      checks.push(ok ? { light: 'go', title: 'A reason', text: `« ${state.reason!.trim()} », into the journal.` } : { light: 'wait', title: 'A reason', text: 'What and why, kept in the journal.', need: 'reason' });
    }
    if (strictest.allow === 'asks') needs.name = strictest.field;
    else if (state.confirm && !needs.name) needs.name = strictest.field;
    nameCheck(checks, needs, state);
  }
  checks.push({ light: 'info', title: 'No undo', text: 'GraphQL has none: the receipt says what the API answered, the journal keeps it 30 days.' });
  return finish(rules.on, checks, true, fields, needs, strictest.how);
}

function nameCheck(checks: GqlCheck[], needs: GqlAssessment['needs'], state: GqlState): void {
  if (!needs.name) return;
  const ok = (state.typed ?? '').trim() === needs.name;
  checks.push(ok ? { light: 'go', title: 'The name typed', text: needs.name } : { light: 'wait', title: 'The name', text: `Type ${needs.name} to run it.`, need: 'name' });
}

function finish(on: boolean, checks: GqlCheck[], change: boolean, fields: string[], needs: GqlAssessment['needs'], how: string): GqlAssessment {
  const verdict = checks.some((c) => c.light === 'stop') ? 'stop' : checks.some((c) => c.light === 'wait') ? 'wait' : 'go';
  return { on, verdict, checks, change, fields, needs, how };
}

/** The first light that holds an operation back, in words: what main says when it refuses. */
export function gqlHeldBy(a: GqlAssessment): string | null {
  const c = a.checks.find((x) => x.light === 'stop') ?? a.checks.find((x) => x.light === 'wait');
  return c ? `${c.title}: ${c.text}` : null;
}
