// @defer and @stream (feature graphql, design canvas « Ridestack — Module GraphQL », lot ③): an
// answer that comes in parts, each shown as it arrives (Nitro merges them into one JSON; Ridestack
// shows what came late, and when). Pure: the multipart/mixed reader (Apollo's deferSpec=20220824,
// Hot Chocolate, graphql-js 17), the parts merged into one answer, whichever of the three formats
// the server speaks: the 2020 one (data and path on each part), deferSpec 20220824 (incremental
// with path), and graphql-js 17's (pending ids, incremental by id, completed).
import { Kind, visit, type DocumentNode } from 'graphql';

/** The Accept header of an operation with @defer or @stream: the parts first, then plain answers. */
export const INCREMENTAL_ACCEPT = 'multipart/mixed;deferSpec=20220824, multipart/mixed;q=0.9, application/graphql-response+json;q=0.8, application/json;q=0.7';

/** Whether the document asks for parts: a @defer or a @stream anywhere in it. */
export function wantsIncremental(doc: DocumentNode): boolean {
  let found = false;
  visit(doc, {
    Directive(node) {
      if (node.name.value === 'defer' || node.name.value === 'stream') {
        found = true;
        return false;
      }
      return undefined;
    },
  });
  return found;
}

/** The directives of the document: which labels and paths may come late, for the arrivals' names. */
export function deferredLabels(doc: DocumentNode): string[] {
  const out: string[] = [];
  visit(doc, {
    Directive(node) {
      if (node.name.value !== 'defer' && node.name.value !== 'stream') return;
      const label = node.arguments?.find((a) => a.name.value === 'label');
      if (label && label.value.kind === Kind.STRING) out.push(label.value.value);
    },
  });
  return out;
}

/** multipart/mixed's boundary, or null when the answer isn't parts. */
export function boundaryOf(contentType: string): string | null {
  if (!/^\s*multipart\/mixed/i.test(contentType)) return null;
  const m = /boundary\s*=\s*("([^"]+)"|[^;,\s]+)/i.exec(contentType);
  return m ? (m[2] ?? m[1]) : '-';
}

/**
 * multipart/mixed read as it arrives: each part's body out (its headers dropped), the rest kept.
 * A part ends at the next delimiter; `--boundary--` ends the answer.
 */
export class MultipartReader {
  private buffer = '';
  private started = false;
  ended = false;
  private readonly delimiter: string;

  constructor(boundary: string) {
    this.delimiter = `--${boundary}`;
  }

  push(chunk: string): string[] {
    if (this.ended) return [];
    this.buffer += chunk;
    const out: string[] = [];
    for (;;) {
      if (!this.started) {
        const at = this.buffer.indexOf(this.delimiter);
        if (at < 0) return out;
        this.buffer = this.buffer.slice(at + this.delimiter.length);
        this.started = true;
      }
      if (this.buffer.startsWith('--')) {
        this.ended = true;
        this.buffer = '';
        return out;
      }
      // A delimiter starts a line: the same characters inside a part's JSON don't end it.
      const next = this.buffer.indexOf(`\n${this.delimiter}`);
      if (next < 0) return out;
      const part = this.buffer.slice(0, next);
      this.buffer = this.buffer.slice(next + 1 + this.delimiter.length);
      const body = partBody(part);
      if (body.trim()) out.push(body);
    }
  }
}

function partBody(part: string): string {
  const text = part.replace(/^\r?\n/, '');
  const blank = /\r?\n\r?\n/.exec(text);
  // A part without headers is its body; one with headers starts after the blank line.
  const body = blank && /^[A-Za-z-]+\s*:/.test(text) ? text.slice(blank.index + blank[0].length) : text;
  return body.replace(/\r?\n?$/, '').replace(/\r$/, '');
}

/** One part as it came: when, its size, its text. */
export interface IncomingPart {
  ms: number;
  bytes: number;
  text: string;
}

/** What a part brought, for the Arrivals list. */
export interface Arrival {
  index: number;
  ms: number;
  bytes: number;
  kind: 'initial' | 'defer' | 'stream' | 'end' | 'unreadable';
  label?: string;
  /** Where it lands in the answer ("orders.edges.3.node"). */
  path?: string;
  /** @stream: the items it added. */
  items?: number;
  errors: number;
  hasNext?: boolean;
}

export interface MergedIncremental {
  /** The answer so far, as one JSON object ({ data, errors, extensions }). */
  answer: Record<string, unknown>;
  arrivals: Arrival[];
  /** The server said it has nothing more (hasNext false). */
  done: boolean;
}

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);

function deepMerge(target: unknown, source: unknown): unknown {
  if (isObject(target) && isObject(source)) {
    const out: Json = { ...target };
    for (const [k, v] of Object.entries(source)) out[k] = k in out ? deepMerge(out[k], v) : v;
    return out;
  }
  if (Array.isArray(target) && Array.isArray(source)) return target.map((t, i) => (i < source.length ? deepMerge(t, source[i]) : t)).concat(source.slice(target.length));
  return source === undefined ? target : source;
}

/** Sets or merges `value` at `path` under `root` (objects merged, a list's index followed). */
function mergeAt(root: unknown, path: readonly (string | number)[], value: unknown, mode: 'merge' | 'append'): unknown {
  if (!path.length) {
    if (mode === 'append') return Array.isArray(root) ? [...root, ...(Array.isArray(value) ? value : [value])] : Array.isArray(value) ? value : [value];
    return deepMerge(root, value);
  }
  const [head, ...rest] = path;
  if (typeof head === 'number') {
    const list = Array.isArray(root) ? [...root] : [];
    list[head] = mergeAt(list[head], rest, value, mode);
    return list;
  }
  const o: Json = isObject(root) ? { ...root } : {};
  o[head] = mergeAt(o[head], rest, value, mode);
  return o;
}

const pathOf = (v: unknown): (string | number)[] => (Array.isArray(v) ? v.filter((p): p is string | number => typeof p === 'string' || typeof p === 'number') : []);
const pathText = (p: readonly (string | number)[]): string => p.join('.');

/** The parts merged: the answer as it stands after each one, and what each brought. */
export function mergeIncremental(parts: readonly IncomingPart[]): MergedIncremental {
  let answer: Json = {};
  const arrivals: Arrival[] = [];
  let done = false;
  // graphql-js 17: what each pending id stands for.
  const pending = new Map<string, { path: (string | number)[]; label?: string }>();
  const errorsOut: unknown[] = [];

  parts.forEach((part, index) => {
    let body: Json;
    try {
      const v = JSON.parse(part.text) as unknown;
      if (!isObject(v)) throw new Error('not an object');
      body = v;
    } catch {
      arrivals.push({ index, ms: part.ms, bytes: part.bytes, kind: 'unreadable', errors: 0 });
      return;
    }
    const hasNext = typeof body.hasNext === 'boolean' ? body.hasNext : undefined;
    if (hasNext === false) done = true;
    for (const p of Array.isArray(body.pending) ? body.pending : []) {
      if (isObject(p) && (typeof p.id === 'string' || typeof p.id === 'number')) pending.set(String(p.id), { path: pathOf(p.path), ...(typeof p.label === 'string' ? { label: p.label } : {}) });
    }
    const ownErrors = Array.isArray(body.errors) ? body.errors : [];
    if (index === 0 || (!('incremental' in body) && !('path' in body) && 'data' in body && !arrivals.some((a) => a.kind === 'initial'))) {
      // The first part: the initial answer.
      answer = { ...body };
      delete answer.hasNext;
      delete answer.pending;
      errorsOut.push(...ownErrors);
      arrivals.push({ index, ms: part.ms, bytes: part.bytes, kind: 'initial', errors: ownErrors.length, ...(hasNext !== undefined ? { hasNext } : {}) });
      return;
    }
    errorsOut.push(...ownErrors);
    let brought = 0;
    const incremental = Array.isArray(body.incremental) ? body.incremental : 'path' in body ? [body] : [];
    for (const inc of incremental) {
      if (!isObject(inc)) continue;
      const known = typeof inc.id === 'string' || typeof inc.id === 'number' ? pending.get(String(inc.id)) : undefined;
      const path = known ? [...known.path, ...pathOf(inc.subPath)] : pathOf(inc.path);
      const label = typeof inc.label === 'string' ? inc.label : known?.label;
      const errs = Array.isArray(inc.errors) ? inc.errors : [];
      errorsOut.push(...errs);
      if (Array.isArray(inc.items)) {
        // deferSpec 20220824's path names the item's index; graphql-js 17's names the list.
        const listPath = !known && typeof path[path.length - 1] === 'number' ? path.slice(0, -1) : path;
        answer.data = mergeAt(answer.data, listPath, inc.items, 'append');
        arrivals.push({ index, ms: part.ms, bytes: part.bytes, kind: 'stream', ...(label ? { label } : {}), path: pathText(listPath), items: inc.items.length, errors: errs.length, ...(hasNext !== undefined ? { hasNext } : {}) });
      } else {
        answer.data = mergeAt(answer.data, path, inc.data ?? {}, 'merge');
        arrivals.push({ index, ms: part.ms, bytes: part.bytes, kind: 'defer', ...(label ? { label } : {}), path: pathText(path), errors: errs.length, ...(hasNext !== undefined ? { hasNext } : {}) });
      }
      brought++;
    }
    for (const c of Array.isArray(body.completed) ? body.completed : []) {
      if (!isObject(c)) continue;
      const errs = Array.isArray(c.errors) ? c.errors : [];
      errorsOut.push(...errs);
      if (errs.length) {
        const known = pending.get(String(c.id));
        arrivals.push({ index, ms: part.ms, bytes: part.bytes, kind: 'defer', ...(known?.label ? { label: known.label } : {}), ...(known ? { path: pathText(known.path) } : {}), errors: errs.length });
        brought++;
      }
      pending.delete(String(c.id));
    }
    if (isObject(body.extensions)) answer.extensions = deepMerge(answer.extensions, body.extensions);
    if (!brought) arrivals.push({ index, ms: part.ms, bytes: part.bytes, kind: 'end', errors: ownErrors.length, ...(hasNext !== undefined ? { hasNext } : {}) });
  });
  if (errorsOut.length) answer.errors = errorsOut;
  else delete answer.errors;
  return { answer, arrivals, done };
}

/** The arrival in words: "orders.0 · @defer “details” · +312 ms". */
export function arrivalText(a: Arrival): string {
  const what = a.kind === 'initial' ? 'The first answer' : a.kind === 'stream' ? `@stream · ${a.items ?? 0} item${a.items === 1 ? '' : 's'}` : a.kind === 'defer' ? '@defer' : a.kind === 'end' ? 'The end' : 'A part that isn’t JSON';
  return [what, a.label ? `“${a.label}”` : '', a.path ? `at ${a.path}` : ''].filter(Boolean).join(' ');
}
