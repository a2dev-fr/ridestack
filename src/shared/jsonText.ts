// JSON text with the position of each value and object member, to change one
// field of a message body in place: the rest of the text (its layout, its key
// order, numbers too large for a double) stays byte for byte. Nothing here
// goes through JSON.parse → JSON.stringify. Keep free of Node/Electron imports.

export type JsonKind = 'string' | 'number' | 'boolean' | 'null' | 'object' | 'array';
export type JsonPathStep = string | number;

export interface JsonNode {
  kind: JsonKind;
  /** The value's text is text.slice(start, end). */
  start: number;
  end: number;
  /** An object's members, in order. */
  members?: JsonMember[];
  /** An array's items, in order. */
  items?: JsonNode[];
}

/** Where a text stops being JSON, and why. Line and column count from 1. */
export interface JsonError {
  offset: number;
  line: number;
  column: number;
  message: string;
}

export interface JsonMember {
  key: string;
  /** Where the key's opening quote is, and just after its closing one. */
  keyStart: number;
  keyEnd: number;
  value: JsonNode;
}

/** Look up a typed path. When keys repeat, return the first matching member. */
export function jsonNodeAt(root: JsonNode, steps: readonly JsonPathStep[]): JsonNode | undefined {
  let node: JsonNode | undefined = root;
  for (const step of steps) {
    node = typeof step === 'number' ? node?.items?.[step] : node?.members?.find(({ key }) => key === step)?.value;
    if (!node) return undefined;
  }
  return node;
}

/** A field found in a body: a value that isn't an object, reached through objects only. */
export interface JsonField {
  path: string[];
  kind: JsonKind;
  /** Its text as written ("\"PENDING\"", "90071992547409931", "[1,2]"). */
  raw: string;
}

/** Deeper than this, a body isn't read (a stack this deep is not a message). */
const MAX_DEPTH = 256;

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/**
 * Reads `text` as one JSON value; null when it isn't valid JSON. A leading
 * byte-order mark is allowed (decodeUtf8Exact keeps it).
 */
export function parseJsonText(text: string): JsonNode | null {
  const r = readJson(text);
  return 'node' in r ? r.node : null;
}

/** The text read as JSON, or where and why it isn't (for an editor to point at). */
export function checkJsonText(text: string): { node: JsonNode } | { error: JsonError } {
  return readJson(text);
}

function readJson(text: string): { node: JsonNode } | { error: JsonError } {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  // The first failure, where it happened.
  let failure: { at: number; message: string } | null = null;
  const fail = (message: string, at = i): null => {
    if (!failure) failure = { at, message };
    return null;
  };
  const describe = (at: number): string =>
    at >= text.length ? 'the end of the text' : `“${text[at] === '\n' ? '↵' : text[at]}”`;

  const ws = (): void => {
    for (;;) {
      const c = text.charCodeAt(i);
      if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09) i += 1;
      else return;
    }
  };

  // Returns the position after the closing quote, or -1 (the failure recorded).
  const string = (): number => {
    if (text[i] !== '"') {
      fail(`Expected a name in quotes, found ${describe(i)}`);
      return -1;
    }
    let j = i + 1;
    while (j < text.length) {
      const c = text.charCodeAt(j);
      if (c === 0x22) return j + 1;
      if (c < 0x20) {
        fail(c === 0x0a ? 'A string can’t go on to the next line: close its quote' : 'A control character must be escaped in a string', j);
        return -1;
      }
      if (c === 0x5c) {
        const e = text[j + 1];
        if (e === 'u') {
          if (!/^[0-9a-fA-F]{4}$/.test(text.slice(j + 2, j + 6))) {
            fail('\\u must be followed by 4 hexadecimal digits', j);
            return -1;
          }
          j += 6;
        } else if (e !== undefined && '"\\/bfnrt'.includes(e)) {
          j += 2;
        } else {
          fail(`“\\${e ?? ''}” isn’t an escape JSON knows`, j);
          return -1;
        }
      } else {
        j += 1;
      }
    }
    fail('The string is never closed', i);
    return -1;
  };

  const value = (depth: number): JsonNode | null => {
    if (depth > MAX_DEPTH) return fail('Nested too deep');
    ws();
    const start = i;
    const c = text[i];
    if (c === '{') {
      i += 1;
      const members: JsonMember[] = [];
      ws();
      if (text[i] === '}') {
        i += 1;
        return { kind: 'object', start, end: i, members };
      }
      for (;;) {
        ws();
        const keyStart = i;
        const keyEnd = string();
        if (keyEnd < 0) return null;
        let key: string;
        try {
          key = JSON.parse(text.slice(keyStart, keyEnd)) as string;
        } catch {
          return fail('This name isn’t a valid string', keyStart);
        }
        i = keyEnd;
        ws();
        if (text[i] !== ':') return fail(`Expected “:” after the name, found ${describe(i)}`);
        i += 1;
        const v = value(depth + 1);
        if (!v) return null;
        members.push({ key, keyStart, keyEnd, value: v });
        ws();
        if (text[i] === ',') {
          i += 1;
          ws();
          if (text[i] === '}') return fail('A comma can’t come before “}”');
          continue;
        }
        if (text[i] === '}') {
          i += 1;
          return { kind: 'object', start, end: i, members };
        }
        return fail(`Expected “,” or “}”, found ${describe(i)}`);
      }
    }
    if (c === '[') {
      i += 1;
      const items: JsonNode[] = [];
      ws();
      if (text[i] === ']') {
        i += 1;
        return { kind: 'array', start, end: i, items };
      }
      for (;;) {
        const v = value(depth + 1);
        if (!v) return null;
        items.push(v);
        ws();
        if (text[i] === ',') {
          i += 1;
          ws();
          if (text[i] === ']') return fail('A comma can’t come before “]”');
          continue;
        }
        if (text[i] === ']') {
          i += 1;
          return { kind: 'array', start, end: i, items };
        }
        return fail(`Expected “,” or “]”, found ${describe(i)}`);
      }
    }
    if (c === '"') {
      const end = string();
      if (end < 0) return null;
      i = end;
      return { kind: 'string', start, end };
    }
    for (const [word, kind] of [
      ['true', 'boolean'],
      ['false', 'boolean'],
      ['null', 'null'],
    ] as const) {
      if (text.startsWith(word, i)) {
        i += word.length;
        return { kind, start, end: i };
      }
    }
    NUMBER.lastIndex = i;
    const m = NUMBER.exec(text);
    if (m && m[0].length > 0) {
      i += m[0].length;
      return { kind: 'number', start, end: i };
    }
    if (c === "'") return fail('Strings take double quotes in JSON');
    return fail(i >= text.length ? 'The text ends where a value was expected' : `Expected a value, found ${describe(i)}`);
  };

  const root = value(0);
  if (root) {
    ws();
    if (i === text.length) return { node: root };
    fail(`Unexpected ${describe(i)} after the value`);
  }
  const f: { at: number; message: string } = failure ?? { at: i, message: 'Not JSON' };
  const before = text.slice(0, f.at);
  const line = before.split('\n').length;
  const column = f.at - (before.lastIndexOf('\n') + 1) + 1;
  return { error: { offset: f.at, line, column, message: f.message } };
}

/**
 * The JSON text re-indented (`indent` spaces), its strings and numbers copied
 * as written: nothing is converted, so nothing is rounded. Null when `text`
 * isn't JSON.
 */
export function formatJsonText(text: string, indent = 2): string | null {
  const root = parseJsonText(text);
  if (!root) return null;
  const pad = (depth: number): string => ' '.repeat(indent * depth);
  const out = (node: JsonNode, depth: number): string => {
    if (node.kind === 'object') {
      const members = node.members ?? [];
      if (members.length === 0) return '{}';
      const inner = members.map(
        (m) => `${pad(depth + 1)}${text.slice(m.keyStart, m.keyEnd)}: ${out(m.value, depth + 1)}`,
      );
      return `{\n${inner.join(',\n')}\n${pad(depth)}}`;
    }
    if (node.kind === 'array') {
      const items = node.items ?? [];
      if (items.length === 0) return '[]';
      return `[\n${items.map((v) => pad(depth + 1) + out(v, depth + 1)).join(',\n')}\n${pad(depth)}]`;
    }
    return text.slice(node.start, node.end);
  };
  // A byte-order mark stays where it was.
  return (text.charCodeAt(0) === 0xfeff ? '﻿' : '') + out(root, 0);
}

/**
 * The fields of an object, depth first: every value that isn't an object
 * (arrays included, not entered), down to `maxDepth` objects deep.
 */
export function jsonFields(root: JsonNode, text: string, maxDepth = 8): JsonField[] {
  const out: JsonField[] = [];
  const walk = (node: JsonNode, path: string[]): void => {
    for (const m of node.members ?? []) {
      const p = [...path, m.key];
      if (m.value.kind === 'object') {
        if (p.length < maxDepth) walk(m.value, p);
      } else {
        out.push({ path: p, kind: m.value.kind, raw: text.slice(m.value.start, m.value.end) });
      }
    }
  };
  if (root.kind === 'object') walk(root, []);
  return out;
}

/** The object at `path` (the root for []), or null. A repeated key: its last occurrence, as JSON.parse reads it. */
function objectAt(root: JsonNode, path: string[]): JsonNode | null {
  let node = root;
  for (const key of path) {
    if (node.kind !== 'object') return null;
    const m = lastMember(node, key);
    if (!m) return null;
    node = m.value;
  }
  return node.kind === 'object' ? node : null;
}

function lastMember(node: JsonNode, key: string): JsonMember | undefined {
  const members = node.members ?? [];
  for (let k = members.length - 1; k >= 0; k--) if (members[k].key === key) return members[k];
  return undefined;
}

/** The field's text at `path`, or undefined when the body has no such field. */
export function jsonFieldText(text: string, path: string[]): string | undefined {
  const root = parseJsonText(text);
  const parent = root && path.length > 0 ? objectAt(root, path.slice(0, -1)) : null;
  const m = parent ? lastMember(parent, path[path.length - 1]) : undefined;
  return m ? text.slice(m.value.start, m.value.end) : undefined;
}

/**
 * `text` with the field at `path` set to `literal` (a JSON value as written).
 * A missing field is added to its object when `addMissing`, laid out like the
 * object's other members. Null when nothing changes: the text isn't a JSON
 * object, or the field (or the object that would hold it) isn't there.
 */
export function setJsonField(text: string, path: string[], literal: string, addMissing: boolean): string | null {
  if (path.length === 0) return null;
  const root = parseJsonText(text);
  if (!root || root.kind !== 'object') return null;
  const parent = objectAt(root, path.slice(0, -1));
  if (!parent) return null;
  const key = path[path.length - 1];
  const existing = lastMember(parent, key);
  if (existing) {
    return text.slice(0, existing.value.start) + literal + text.slice(existing.value.end);
  }
  if (!addMissing) return null;
  const members = parent.members ?? [];
  const name = JSON.stringify(key);
  if (members.length === 0) {
    return text.slice(0, parent.start + 1) + name + ':' + literal + text.slice(parent.start + 1);
  }
  // Laid out like the first member: its indentation, its "key: value" spacing.
  const first = members[0];
  const indent = text.slice(parent.start + 1, first.keyStart);
  const colon = text.slice(first.keyEnd, first.value.start);
  const last = members[members.length - 1];
  return text.slice(0, last.value.end) + ',' + indent + name + colon + literal + text.slice(last.value.end);
}

/** `text` without the field at `path` (and its comma); null when it has no such field. */
export function removeJsonField(text: string, path: string[]): string | null {
  if (path.length === 0) return null;
  const root = parseJsonText(text);
  if (!root || root.kind !== 'object') return null;
  const parent = objectAt(root, path.slice(0, -1));
  if (!parent) return null;
  const members = parent.members ?? [];
  const m = lastMember(parent, path[path.length - 1]);
  if (!m) return null;
  const index = members.indexOf(m);
  if (members.length === 1) return text.slice(0, parent.start + 1) + text.slice(parent.end - 1);
  if (index < members.length - 1) return text.slice(0, m.keyStart) + text.slice(members[index + 1].keyStart);
  return text.slice(0, members[index - 1].value.end) + text.slice(m.value.end);
}

/** "$.customer.country", or $["two words"] for a name that isn't an identifier. */
export function formatJsonPath(path: string[]): string {
  return (
    '$' +
    path.map((key) => (/^[A-Za-z_$][\w$]*$/.test(key) ? `.${key}` : `[${JSON.stringify(key)}]`)).join('')
  );
}
