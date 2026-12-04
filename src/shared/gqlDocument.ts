// A GraphQL document at the counter (decisions 1A, 2A, 18A of « Ridestack — Module GraphQL »): the
// text is the truth, and the ticket is a reading of it. This module reads the document (its
// operations, the kind of each, exactly as graphql-js does), builds the ticket (the fields a
// selection asks for, the ones it could), and turns a ticket's gesture (a field checked or
// unchecked) into the smallest change of the text, at its place, so comments and layout stay.
// It also checks variables against the operation's types, and prettifies with comments kept.
// Pure over graphql-js (main reads an operation's kind with it; tests import it directly).
import {
  Kind,
  Lexer,
  Source,
  TokenKind,
  getNamedType,
  getVariableValues,
  isCompositeType,
  isInputType,
  isInterfaceType,
  isLeafType,
  isNonNullType,
  isObjectType,
  parse,
  print,
  stripIgnoredCharacters,
  typeFromAST,
  visit,
  type DocumentNode,
  type FieldNode,
  type FragmentDefinitionNode,
  type GraphQLField,
  type GraphQLNamedType,
  type GraphQLSchema,
  type OperationDefinitionNode,
  type SelectionSetNode,
  type Token,
  valueFromAST,
  type GraphQLArgument,
  type GraphQLInputField,
} from 'graphql';

/**
 * An argument's or input field's default as a value, undefined when it has none: graphql-js 17
 * keeps it as `default`, a value or a literal (from SDL or introspection), and no longer fills
 * `defaultValue`.
 */
function defaultOf(a: GraphQLArgument | GraphQLInputField): unknown {
  const d = a.default;
  if (d === undefined) return undefined;
  return d.literal !== undefined ? valueFromAST(d.literal, a.type) : d.value;
}

export type OperationKind = 'query' | 'mutation' | 'subscription';

export interface DocError {
  message: string;
  /** From 1. */
  line: number;
  column: number;
  offset: number;
}

export type ParsedDocument = { ok: true; doc: DocumentNode } | { ok: false; error: DocError };

/** Line (from 1) and column (from 1) of an offset. */
export function lineColumn(text: string, offset: number): { line: number; column: number } {
  let line = 1;
  let last = -1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      last = i;
    }
  }
  return { line, column: offset - last };
}

/** The offset of a line and column (from 1). */
export function offsetOf(text: string, line: number, column: number): number {
  let at = 0;
  for (let l = 1; l < line; l++) {
    const nl = text.indexOf('\n', at);
    if (nl < 0) return text.length;
    at = nl + 1;
  }
  return Math.min(text.length, at + Math.max(0, column - 1));
}

export function parseDocument(text: string): ParsedDocument {
  try {
    return { ok: true, doc: parse(text) };
  } catch (err) {
    const e = err as { message?: string; locations?: readonly { line: number; column: number }[]; positions?: readonly number[] };
    const loc = e.locations?.[0] ?? { line: 1, column: 1 };
    const message = (e.message ?? 'Syntax error').replace(/^Syntax Error:\s*/, '');
    return { ok: false, error: { message, line: loc.line, column: loc.column, offset: e.positions?.[0] ?? offsetOf(text, loc.line, loc.column) } };
  }
}

export interface OperationInfo {
  name?: string;
  kind: OperationKind;
  start: number;
  end: number;
  /** From 1. */
  line: number;
}

export function operationsOf(doc: DocumentNode, text: string): OperationInfo[] {
  const out: OperationInfo[] = [];
  for (const d of doc.definitions) {
    if (d.kind !== Kind.OPERATION_DEFINITION || !d.loc) continue;
    out.push({ ...(d.name ? { name: d.name.value } : {}), kind: d.operation as OperationKind, start: d.loc.start, end: d.loc.end, line: lineColumn(text, d.loc.start).line });
  }
  return out;
}

/** The operation the caret is in, else the nearest one before it, else the first. */
export function operationAt(ops: readonly OperationInfo[], offset: number): OperationInfo | undefined {
  const inside = ops.find((o) => offset >= o.start && offset <= o.end);
  if (inside) return inside;
  const before = ops.filter((o) => o.end <= offset);
  return before[before.length - 1] ?? ops[0];
}

/** The operation node of a document by its name (or the only one). */
export function operationNode(doc: DocumentNode, name?: string): OperationDefinitionNode | undefined {
  const ops = doc.definitions.filter((d): d is OperationDefinitionNode => d.kind === Kind.OPERATION_DEFINITION);
  if (name) return ops.find((o) => o.name?.value === name);
  return ops.length === 1 ? ops[0] : undefined;
}

/**
 * The kind of the operation a request runs, as graphql-js reads the document (decision 10A: exact,
 * no heuristic). An error when the document doesn't parse, or names no operation it holds.
 */
export function operationKindOf(text: string, operationName?: string): { kind: OperationKind; name?: string } | { error: string } {
  const parsed = parseDocument(text);
  if (!parsed.ok) return { error: `The operation doesn’t parse: ${parsed.error.message} (line ${parsed.error.line}).` };
  const ops = parsed.doc.definitions.filter((d): d is OperationDefinitionNode => d.kind === Kind.OPERATION_DEFINITION);
  if (!ops.length) return { error: 'The document holds no operation.' };
  if (operationName) {
    const op = ops.find((o) => o.name?.value === operationName);
    return op ? { kind: op.operation as OperationKind, name: operationName } : { error: `The document has no operation named ${operationName}.` };
  }
  if (ops.length > 1) return { error: 'The document holds several operations: say which one to run.' };
  return { kind: ops[0].operation as OperationKind, ...(ops[0].name ? { name: ops[0].name.value } : {}) };
}

// ─── The ticket ─────────────────────────────────────────────────────────────────────────────

export interface TicketArg {
  name: string;
  type: string;
  required: boolean;
  /** As written in the text ("$id", "5"), when given. */
  value?: string;
}

export interface TicketRow {
  /** The response keys from the root, joined with ".". */
  key: string;
  path: string[];
  name: string;
  alias?: string;
  type: string;
  /** Has fields of its own (an object, an interface, a union). */
  composite: boolean;
  /** Its named type. */
  typeName: string;
  list: boolean;
  selected: boolean;
  deprecated?: string;
  description?: string;
  args: TicketArg[];
  /** Where the field is in the text (selected rows). */
  start?: number;
  end?: number;
  line?: number;
  /** Selected composite rows: what they select, then what they could. */
  children?: TicketRow[];
  /** What the ticket doesn't show inside it (fragments, inline fragments): counted, opened in Text. */
  hidden?: TicketExtra[];
  /** A fragment's spread (shown as a node, its fields read only) or a field inside one: edited in Text, or inlined. */
  readOnly?: boolean;
  /** The spread's fragment: its name (Inline it into the ticket). */
  fragment?: string;
}

/** What a selection holds that the ticket shows as a chip only (lot ②'s full ticket shows them). */
export interface TicketExtra {
  kind: 'fragment' | 'inline' | 'alias' | 'directive' | 'unknown';
  label: string;
  line: number;
  start: number;
}

export interface Ticket {
  operation: OperationInfo;
  rootType: string;
  rows: TicketRow[];
  hidden: TicketExtra[];
  selectedCount: number;
}

function fieldsOfType(type: GraphQLNamedType | undefined | null): Record<string, GraphQLField<unknown, unknown>> {
  return type && (isObjectType(type) || isInterfaceType(type)) ? type.getFields() : {};
}

function rootTypeOf(schema: GraphQLSchema, kind: OperationKind): GraphQLNamedType | null | undefined {
  return kind === 'query' ? schema.getQueryType() : kind === 'mutation' ? schema.getMutationType() : schema.getSubscriptionType();
}

function argsOf(f: GraphQLField<unknown, unknown> | undefined, node: FieldNode | undefined, text: string): TicketArg[] {
  if (!f) {
    return (node?.arguments ?? []).map((a) => ({ name: a.name.value, type: '?', required: false, value: a.value.loc ? text.slice(a.value.loc.start, a.value.loc.end) : undefined }));
  }
  return f.args.map((a) => {
    const given = node?.arguments?.find((x) => x.name.value === a.name);
    return {
      name: a.name,
      type: String(a.type),
      required: isNonNullType(a.type) && defaultOf(a) === undefined,
      ...(given?.value.loc ? { value: text.slice(given.value.loc.start, given.value.loc.end) } : {}),
    };
  });
}

function rowsOf(
  schema: GraphQLSchema,
  parent: GraphQLNamedType | null | undefined,
  set: SelectionSetNode | undefined,
  base: string[],
  text: string,
  hidden: TicketExtra[],
  depth: number,
  fragments: ReadonlyMap<string, FragmentDefinitionNode> = new Map(),
  readOnly = false,
): TicketRow[] {
  const fields = fieldsOfType(parent);
  const rows: TicketRow[] = [];
  const taken = new Set<string>();
  for (const sel of set?.selections ?? []) {
    if (sel.kind === Kind.FIELD) {
      const name = sel.name.value;
      if (name === '__typename' && !fields[name]) {
        rows.push(simpleRow(base, sel, 'String!', text));
        taken.add(name);
        continue;
      }
      const f = fields[name];
      const key = sel.alias?.value ?? name;
      if (!sel.alias) taken.add(name);
      const named = f ? getNamedType(f.type) : undefined;
      const path = [...base, key];
      const row: TicketRow = {
        key: path.join('.'),
        path,
        name,
        ...(sel.alias ? { alias: sel.alias.value } : {}),
        type: f ? String(f.type) : '?',
        composite: !!named && isCompositeType(named),
        typeName: named?.name ?? '?',
        list: !!f && /^\[|\]!?$/.test(String(f.type)),
        selected: true,
        ...(f?.deprecationReason != null ? { deprecated: f.deprecationReason || 'Deprecated' } : {}),
        ...(f?.description ? { description: f.description } : {}),
        args: argsOf(f, sel, text),
        ...(sel.loc ? { start: sel.loc.start, end: sel.loc.end, line: lineColumn(text, sel.loc.start).line } : {}),
      };
      if (readOnly) row.readOnly = true;
      if (sel.alias && sel.loc) hidden.push({ kind: 'alias', label: `alias ${sel.alias.value}`, line: lineColumn(text, sel.loc.start).line, start: sel.loc.start });
      for (const d of sel.directives ?? []) if (d.loc) hidden.push({ kind: 'directive', label: `@${d.name.value} on ${key}`, line: lineColumn(text, d.loc.start).line, start: d.loc.start });
      if (row.composite && depth < 12) {
        const inner: TicketExtra[] = [];
        row.children = rowsOf(schema, named, sel.selectionSet, path, text, inner, depth + 1, fragments, readOnly);
        if (readOnly) row.children = row.children.filter((c) => c.selected);
        if (inner.length) row.hidden = inner;
      }
      rows.push(row);
    } else if (sel.loc) {
      const at = lineColumn(text, sel.loc.start).line;
      if (sel.kind === Kind.FRAGMENT_SPREAD) {
        hidden.push({ kind: 'fragment', label: `...${sel.name.value}`, line: at, start: sel.loc.start });
        // The fragment as a node: its fields read only (the text edits them; Inline it makes them boxes).
        const frag = fragments.get(sel.name.value);
        const fragType = frag ? schema.getType(frag.typeCondition.name.value) : undefined;
        const path = [...base, `...${sel.name.value}`];
        const children = frag && depth < 12 ? rowsOf(schema, fragType ?? parent, frag.selectionSet, base, text, [], depth + 1, new Map([...fragments].filter(([k]) => k !== sel.name.value)), true).filter((r) => r.selected) : [];
        rows.push({
          key: path.join('.'),
          path,
          name: `...${sel.name.value}`,
          type: `fragment on ${frag?.typeCondition.name.value ?? '?'}`,
          composite: true,
          typeName: frag?.typeCondition.name.value ?? '?',
          list: false,
          selected: true,
          args: [],
          start: sel.loc.start,
          end: sel.loc.end,
          line: at,
          children,
          readOnly: true,
          fragment: sel.name.value,
        });
      } else hidden.push({ kind: 'inline', label: `... on ${sel.typeCondition?.name.value ?? '?'}`, line: at, start: sel.loc.start });
    }
  }
  if (readOnly) return rows;
  for (const [name, f] of Object.entries(fields)) {
    if (taken.has(name)) continue;
    const named = getNamedType(f.type);
    const path = [...base, name];
    rows.push({
      key: path.join('.'),
      path,
      name,
      type: String(f.type),
      composite: isCompositeType(named),
      typeName: named.name,
      list: /^\[|\]!?$/.test(String(f.type)),
      selected: false,
      ...(f.deprecationReason != null ? { deprecated: f.deprecationReason || 'Deprecated' } : {}),
      ...(f.description ? { description: f.description } : {}),
      args: argsOf(f, undefined, text),
    });
  }
  return rows;
}

function simpleRow(base: string[], sel: FieldNode, type: string, text: string): TicketRow {
  const key = sel.alias?.value ?? sel.name.value;
  const path = [...base, key];
  return {
    key: path.join('.'),
    path,
    name: sel.name.value,
    type,
    composite: false,
    typeName: 'String',
    list: false,
    selected: true,
    args: [],
    ...(sel.loc ? { start: sel.loc.start, end: sel.loc.end, line: lineColumn(text, sel.loc.start).line } : {}),
  };
}

/** The rows of a type that isn't selected yet (a row opened in the ticket before it is checked). */
export function unselectedRows(schema: GraphQLSchema, typeName: string, base: string[]): TicketRow[] {
  return rowsOf(schema, schema.getType(typeName), undefined, base, '', [], 0);
}

/** The ticket of an operation: its rows, selected first in the text's order, then what it could select. */
export function ticketOf(schema: GraphQLSchema, doc: DocumentNode, text: string, op: OperationInfo): Ticket | null {
  const node = doc.definitions.find((d): d is OperationDefinitionNode => d.kind === Kind.OPERATION_DEFINITION && d.loc?.start === op.start);
  if (!node) return null;
  const root = rootTypeOf(schema, op.kind);
  const hidden: TicketExtra[] = [];
  const rows = rowsOf(schema, root, node.selectionSet, [], text, hidden, 0, fragmentsOf(doc));
  let selectedCount = 0;
  const count = (list: TicketRow[]): void => {
    for (const r of list) {
      if (r.selected && !r.fragment) selectedCount++;
      if (r.children) count(r.children);
    }
  };
  count(rows);
  return { operation: op, rootType: root?.name ?? op.kind, rows, hidden, selectedCount };
}

/** The fragments a document defines, by name. */
export function fragmentsOf(doc: DocumentNode): Map<string, FragmentDefinitionNode> {
  return new Map(doc.definitions.filter((d): d is FragmentDefinitionNode => d.kind === Kind.FRAGMENT_DEFINITION).map((f) => [f.name.value, f]));
}

/** Every row of a ticket's tree, depth first (the selected ones and what they could select). */
export function flatRows(rows: readonly TicketRow[]): TicketRow[] {
  return rows.flatMap((r) => [r, ...(r.children ? flatRows(r.children) : [])]);
}

// ─── Gestures as text changes ───────────────────────────────────────────────────────────────

export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

function opNodeAt(doc: DocumentNode, op: OperationInfo): OperationDefinitionNode | undefined {
  return doc.definitions.find((d): d is OperationDefinitionNode => d.kind === Kind.OPERATION_DEFINITION && d.loc?.start === op.start);
}

function fieldIn(set: SelectionSetNode | undefined, key: string): FieldNode | undefined {
  return set?.selections.find((s): s is FieldNode => s.kind === Kind.FIELD && (s.alias?.value ?? s.name.value) === key);
}

/** The whitespace a line starts with. */
function indentAt(text: string, offset: number): string {
  const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
  return /^[ \t]*/.exec(text.slice(lineStart))![0];
}

/** Whether only spaces sit between the start of the line and `offset`. */
function aloneBefore(text: string, offset: number): boolean {
  const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
  return /^[ \t]*$/.test(text.slice(lineStart, offset));
}

/** The field to put under a new composite field: id, else the first leaf without required arguments, else __typename. */
function firstLeaf(type: GraphQLNamedType): string {
  const fields = fieldsOfType(type);
  const usable = Object.entries(fields).filter(([, f]) => isLeafType(getNamedType(f.type)) && !f.args.some((a) => isNonNullType(a.type) && defaultOf(a) === undefined));
  return usable.find(([n]) => n === 'id')?.[0] ?? usable.find(([, f]) => f.deprecationReason == null)?.[0] ?? '__typename';
}

interface NewVariable {
  name: string;
  type: string;
}

function usedVariableNames(node: OperationDefinitionNode): Set<string> {
  const names = new Set<string>();
  for (const v of node.variableDefinitions ?? []) names.add(v.variable.name.value);
  return names;
}

/** `name(arg: $arg)` for a field's required arguments, the variables they need added. */
function fieldCall(f: GraphQLField<unknown, unknown>, taken: Set<string>, added: NewVariable[]): string {
  const required = f.args.filter((a) => isNonNullType(a.type) && defaultOf(a) === undefined);
  if (!required.length) return f.name;
  const parts = required.map((a) => {
    let name = a.name;
    for (let n = 2; taken.has(name); n++) name = `${a.name}${n}`;
    taken.add(name);
    added.push({ name, type: String(a.type) });
    return `${a.name}: $${name}`;
  });
  return `${f.name}(${parts.join(', ')})`;
}

/**
 * The change that checks a field in the ticket: the field (and the parents it needs) written at
 * the end of its selection, indented as its neighbours, with the variables its required arguments
 * need added to the operation. Null when it is already there, or the path isn't a field.
 */
export function addFieldEdit(schema: GraphQLSchema, doc: DocumentNode, text: string, op: OperationInfo, path: readonly string[]): TextChange[] | null {
  const node = opNodeAt(doc, op);
  if (!node || !path.length) return null;
  let type: GraphQLNamedType | null | undefined = rootTypeOf(schema, op.kind);
  let set: SelectionSetNode | undefined = node.selectionSet;
  let k = 0;
  for (; k < path.length; k++) {
    const f = fieldIn(set, path[k]);
    if (!f) break;
    const def = fieldsOfType(type)[f.name.value];
    if (!def) return null;
    type = getNamedType(def.type);
    set = f.selectionSet;
    if (!set && k < path.length - 1) return null;
  }
  if (k === path.length || !set?.loc) return null;
  // The block to write: path[k…], each a field of the type before it.
  const taken = usedVariableNames(node);
  const added: NewVariable[] = [];
  const names: string[] = [];
  let t: GraphQLNamedType | null | undefined = type;
  for (let i = k; i < path.length; i++) {
    const def = fieldsOfType(t)[path[i]];
    if (!def) return null;
    names.push(fieldCall(def, taken, added));
    t = getNamedType(def.type);
  }
  const leaf = t && isCompositeType(t) ? firstLeaf(t) : null;
  const close = set.loc.end - 1;
  const multiline = aloneBefore(text, close) || (set.selections.length > 0 && text.slice(set.loc.start, set.loc.end).includes('\n'));
  const changes: TextChange[] = [];
  if (multiline) {
    const first = set.selections[0]?.loc;
    const indent = first ? indentAt(text, first.start) : `${indentAt(text, set.loc.start)}  `;
    const lines: string[] = [];
    names.forEach((n, i) => lines.push(`${indent}${'  '.repeat(i)}${n}${i < names.length - 1 || leaf ? ' {' : ''}`));
    if (leaf) lines.push(`${indent}${'  '.repeat(names.length)}${leaf}`);
    for (let i = names.length - (leaf ? 1 : 2); i >= 0; i--) lines.push(`${indent}${'  '.repeat(i)}}`);
    if (aloneBefore(text, close)) {
      const lineStart = text.lastIndexOf('\n', close - 1) + 1;
      changes.push({ from: lineStart, to: lineStart, insert: `${lines.join('\n')}\n` });
    } else {
      changes.push({ from: close, to: close, insert: `\n${lines.join('\n')}\n${indentAt(text, set.loc.start)}` });
    }
  } else {
    let block = leaf ? `${names[names.length - 1]} { ${leaf} }` : names[names.length - 1];
    for (let i = names.length - 2; i >= 0; i--) block = `${names[i]} { ${block} }`;
    const before = text.slice(0, close);
    const space = /\s$/.test(before) ? '' : ' ';
    changes.push({ from: close, to: close, insert: `${space}${block} ` });
  }
  if (added.length) changes.unshift(variablesChange(node, text, added));
  return changes;
}

/** The change that declares new variables on the operation. */
function variablesChange(node: OperationDefinitionNode, text: string, added: NewVariable[]): TextChange {
  const defs = added.map((v) => `$${v.name}: ${v.type}`).join(', ');
  const existing = node.variableDefinitions ?? [];
  if (existing.length) {
    const last = existing[existing.length - 1].loc!;
    return { from: last.end, to: last.end, insert: `, ${defs}` };
  }
  if (node.name?.loc) return { from: node.name.loc.end, to: node.name.loc.end, insert: `(${defs})` };
  const start = node.loc!.start;
  if (text.startsWith('{', start)) return { from: start, to: start, insert: `query (${defs}) ` };
  // "query {": after the keyword.
  const keyword = /^(query|mutation|subscription)/.exec(text.slice(start))?.[0] ?? '';
  return { from: start + keyword.length, to: start + keyword.length, insert: ` (${defs})` };
}

/** The range that removes a node and what only it leaves: its line when alone on it, a comma after it. */
function removalRange(text: string, start: number, end: number): { from: number; to: number } {
  let to = end;
  while (text[to] === ' ' || text[to] === '\t') to++;
  if (text[to] === ',') {
    to++;
    while (text[to] === ' ' || text[to] === '\t') to++;
  }
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  if (/^[ \t]*$/.test(text.slice(lineStart, start)) && (text[to] === '\n' || text[to] === '\r' || to >= text.length)) {
    let lineEnd = to;
    if (text[lineEnd] === '\r') lineEnd++;
    if (text[lineEnd] === '\n') lineEnd++;
    return { from: lineStart, to: lineEnd };
  }
  // Inline: one space of the two around it goes too.
  let from = start;
  if (to === end && from > 0 && text[from - 1] === ' ') from--;
  return { from, to };
}

/**
 * The change that unchecks a field: its text goes (its line when alone on it), a parent left with
 * nothing selected goes too (GraphQL refuses an empty selection), and the variables only it used
 * are taken off the operation. Comments elsewhere stay where they are.
 */
export function removeFieldEdit(doc: DocumentNode, text: string, op: OperationInfo, path: readonly string[]): TextChange[] | null {
  const node = opNodeAt(doc, op);
  if (!node || !path.length) return null;
  const chain: { field: FieldNode; set: SelectionSetNode }[] = [];
  let set: SelectionSetNode | undefined = node.selectionSet;
  for (const key of path) {
    const f = fieldIn(set, key);
    if (!f || !set) return null;
    chain.push({ field: f, set });
    set = f.selectionSet;
  }
  // Up while the parent would be left empty (never past the operation's own selection).
  let i = chain.length - 1;
  while (i > 0 && chain[i].set.selections.length === 1) i--;
  const target = chain[i].field;
  if (!target.loc) return null;
  const range = removalRange(text, target.loc.start, target.loc.end);
  const changes: TextChange[] = [{ from: range.from, to: range.to, insert: '' }];
  // Variables used only inside what goes.
  const usedOutside = new Set<string>();
  visit(node.selectionSet, {
    Variable(v) {
      if (v.loc && (v.loc.start < target.loc!.start || v.loc.end > target.loc!.end)) usedOutside.add(v.name.value);
    },
  });
  for (const d of node.directives ?? []) visit(d, { Variable: (v) => void usedOutside.add(v.name.value) });
  const defs = node.variableDefinitions ?? [];
  const unused = defs.filter((d) => !usedOutside.has(d.variable.name.value));
  const usedInside = new Set<string>();
  visit(target, { Variable: (v) => void usedInside.add(v.name.value) });
  const dropping = unused.filter((d) => usedInside.has(d.variable.name.value));
  const firstLoc = defs[0]?.loc;
  const lastLoc = defs[defs.length - 1]?.loc;
  if (dropping.length && dropping.length === defs.length && firstLoc && lastLoc) {
    const open = text.lastIndexOf('(', firstLoc.start);
    const close = text.indexOf(')', lastLoc.end);
    if (open >= 0 && close >= 0) changes.unshift({ from: open, to: close + 1, insert: '' });
  } else {
    for (const d of dropping) {
      if (!d.loc) continue;
      const idx = defs.indexOf(d);
      let from = d.loc.start;
      let to = d.loc.end;
      if (idx > 0) {
        // ", $x: T" after the one before it.
        from = defs[idx - 1].loc!.end;
      } else {
        while (text[to] === ',' || text[to] === ' ') to++;
      }
      changes.unshift({ from, to, insert: '' });
    }
  }
  return mergeChanges(changes);
}

/** Sorted, non-overlapping (CodeMirror takes them in one transaction: one undo). */
function mergeChanges(changes: TextChange[]): TextChange[] {
  const sorted = [...changes].sort((a, b) => a.from - b.from);
  const out: TextChange[] = [];
  for (const c of sorted) {
    const last = out[out.length - 1];
    if (last && c.from < last.to) {
      last.to = Math.max(last.to, c.to);
      last.insert += c.insert;
    } else out.push({ ...c });
  }
  return out;
}

/** A text with changes applied (tests, and the window before CodeMirror takes them). */
export function applyChanges(text: string, changes: readonly TextChange[]): string {
  let out = text;
  for (const c of [...changes].sort((a, b) => b.from - a.from)) out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  return out;
}

// ─── Variables ──────────────────────────────────────────────────────────────────────────────

/** Variables (JSON text) checked against the operation's types before anything is sent. */
export function checkVariables(schema: GraphQLSchema, doc: DocumentNode, operationName: string | undefined, json: string): { ok: true; value: Record<string, unknown> } | { ok: false; problems: string[] } {
  let value: unknown = {};
  if (json.trim()) {
    try {
      value = JSON.parse(json) as unknown;
    } catch (err) {
      return { ok: false, problems: [`The variables aren’t JSON: ${(err as Error).message}`] };
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, problems: ['The variables are an object: { "id": "…" }.'] };
  const op = operationNode(doc, operationName);
  if (!op) return { ok: true, value: value as Record<string, unknown> };
  for (const d of op.variableDefinitions ?? []) {
    const t = typeFromAST(schema, d.type);
    if (!t || !isInputType(t)) return { ok: true, value: value as Record<string, unknown> };
  }
  const result = getVariableValues(schema, op.variableDefinitions ?? [], value as Record<string, unknown>, { maxErrors: 10 });
  if (result.errors) return { ok: false, problems: result.errors.map((e) => e.message) };
  return { ok: true, value: value as Record<string, unknown> };
}

/** The variables an operation declares and the JSON a new one would start with. */
export function variablesTemplate(doc: DocumentNode, operationName: string | undefined, current: string): string | null {
  const op = operationNode(doc, operationName);
  if (!op?.variableDefinitions?.length) return null;
  let value: Record<string, unknown> = {};
  try {
    const parsed = current.trim() ? (JSON.parse(current) as unknown) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) value = parsed as Record<string, unknown>;
    else return null;
  } catch {
    return null;
  }
  let changed = false;
  for (const d of op.variableDefinitions) {
    const name = d.variable.name.value;
    if (name in value || d.defaultValue) continue;
    value[name] = d.type.kind === Kind.NON_NULL_TYPE ? null : null;
    changed = true;
  }
  return changed ? JSON.stringify(value, null, 2) : null;
}

// ─── Prettify ───────────────────────────────────────────────────────────────────────────────

type Ctx = 'top' | 'sel' | 'paren' | 'obj' | 'list';

const VALUE_START = new Set<string>([TokenKind.NAME, TokenKind.INT, TokenKind.FLOAT, TokenKind.STRING, TokenKind.BLOCK_STRING, TokenKind.DOLLAR, TokenKind.BRACKET_L, TokenKind.BRACE_L]);

/**
 * The document re-indented (two spaces, a field per line, arguments on one line), its comments
 * kept where they were: what graphql-js's print would lose. Null when it doesn't parse.
 */
export function prettify(text: string): string | null {
  if (!parseDocument(text).ok) return null;
  const lexer = new Lexer(new Source(text));
  const sof = lexer.token;
  try {
    while (lexer.advance().kind !== TokenKind.EOF);
  } catch {
    return null;
  }
  let out = '';
  const stack: Ctx[] = ['top'];
  let atLineStart = true;
  let prev: Token | null = null;
  let prevPrev: Token | null = null;
  let lastSourceLine = 0;
  const ctx = (): Ctx => stack[stack.length - 1];
  const depth = (): number => stack.filter((c) => c === 'sel').length;
  const newline = (): void => {
    out = out.replace(/[ \t]+$/, '');
    if (!out.endsWith('\n') || !atLineStart) out += '\n';
    atLineStart = true;
  };
  const write = (s: string, space: boolean): void => {
    if (atLineStart) {
      out += '  '.repeat(depth());
      atLineStart = false;
    } else if (space) out += ' ';
    out += s;
  };
  const nextReal = (t: Token): Token | null => {
    let n = t.next;
    while (n && n.kind === TokenKind.COMMENT) n = n.next;
    return n;
  };
  const kind = (t: Token | null): string | undefined => t?.kind;
  for (let t = sof.next; t && t.kind !== TokenKind.EOF; t = t.next) {
    const raw = text.slice(t.start, t.end);
    if (t.kind === TokenKind.COMMENT) {
      if (!atLineStart && t.line === lastSourceLine) {
        write(raw, true);
        newline();
      } else {
        if (!atLineStart) newline();
        write(raw, false);
        newline();
      }
      lastSourceLine = t.line;
      continue;
    }
    const c = ctx();
    const pk = kind(prev);
    // A new definition at the top: a blank line before it.
    if (c === 'top' && prev && pk === TokenKind.BRACE_R && (t.kind === TokenKind.NAME || t.kind === TokenKind.BRACE_L)) {
      newline();
      out += '\n';
    }
    switch (t.kind) {
      case TokenKind.BRACE_L:
        if (c === 'paren' || c === 'list' || c === 'obj') {
          if (c === 'list' && pk !== TokenKind.BRACKET_L) write(',', false);
          write('{', pk !== TokenKind.PAREN_L && pk !== TokenKind.BRACKET_L);
          stack.push('obj');
        } else {
          write('{', !!prev);
          stack.push('sel');
          newline();
        }
        break;
      case TokenKind.BRACE_R:
        if (c === 'obj') {
          write('}', pk !== TokenKind.BRACE_L);
          stack.pop();
        } else {
          stack.pop();
          if (!atLineStart) newline();
          write('}', false);
          if (ctx() === 'top') newline();
        }
        break;
      case TokenKind.PAREN_L:
        write('(', false);
        stack.push('paren');
        break;
      case TokenKind.PAREN_R:
        stack.pop();
        write(')', false);
        break;
      case TokenKind.BRACKET_L:
        if (c === 'list' && pk !== TokenKind.BRACKET_L) write(',', false);
        write('[', pk !== TokenKind.PAREN_L && pk !== TokenKind.BRACKET_L && pk !== TokenKind.COLON ? !!prev : pk === TokenKind.COLON);
        stack.push('list');
        break;
      case TokenKind.BRACKET_R:
        stack.pop();
        write(']', false);
        break;
      case TokenKind.COLON:
        write(':', false);
        break;
      case TokenKind.BANG:
        write('!', false);
        break;
      case TokenKind.EQUALS:
        write('=', true);
        break;
      case TokenKind.AT:
        write('@', !!prev && pk !== TokenKind.PAREN_L);
        break;
      case TokenKind.DOLLAR: {
        const argStart = c === 'paren' && pk !== TokenKind.PAREN_L && pk !== TokenKind.COLON && pk !== TokenKind.EQUALS;
        const listItem = c === 'list' && pk !== TokenKind.BRACKET_L;
        if (argStart || listItem) write(',', false);
        write('$', pk !== TokenKind.PAREN_L && pk !== TokenKind.BRACKET_L && pk !== TokenKind.BRACE_L ? true : c === 'obj');
        break;
      }
      case TokenKind.SPREAD:
        if (c === 'sel' && !atLineStart) newline();
        write('...', !atLineStart);
        break;
      case TokenKind.AMP:
      case TokenKind.PIPE:
        write(raw, true);
        break;
      default: {
        // NAME, INT, FLOAT, STRING, BLOCK_STRING.
        if (c === 'sel' && t.kind === TokenKind.NAME) {
          const continues = pk === TokenKind.COLON || pk === TokenKind.AT || pk === TokenKind.SPREAD || (pk === TokenKind.NAME && prev && text.slice(prev.start, prev.end) === 'on' && kind(prevPrev) === TokenKind.SPREAD);
          if (!continues && !atLineStart) newline();
          write(raw, !atLineStart && pk !== TokenKind.AT && pk !== TokenKind.SPREAD ? true : pk === TokenKind.SPREAD && raw === 'on');
        } else if (c === 'paren' || c === 'obj') {
          const next = nextReal(t);
          const argStart = t.kind === TokenKind.NAME && kind(next) === TokenKind.COLON && pk !== TokenKind.PAREN_L && pk !== TokenKind.BRACE_L && pk !== TokenKind.DOLLAR;
          if (argStart) write(',', false);
          const space = !(pk === TokenKind.PAREN_L || pk === TokenKind.DOLLAR || pk === TokenKind.AT || pk === TokenKind.BRACKET_L);
          write(raw, space);
        } else if (c === 'list') {
          const item = VALUE_START.has(t.kind) && pk !== TokenKind.BRACKET_L && pk !== TokenKind.DOLLAR;
          if (item) write(',', false);
          write(raw, pk !== TokenKind.BRACKET_L && pk !== TokenKind.DOLLAR);
        } else {
          write(raw, !!prev && pk !== TokenKind.AT && pk !== TokenKind.DOLLAR && pk !== TokenKind.PAREN_L && pk !== TokenKind.BRACKET_L);
        }
      }
    }
    prevPrev = prev;
    prev = t;
    lastSourceLine = t.line;
  }
  return out.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

// ─── Lot ②: what each view keeps of the others (2A), fragments inlined, the rules' facts ─────

/**
 * "Inline it into the ticket": a fragment's spread replaced by the fragment's fields, indented
 * as the spread was, and the fragment's definition taken out when nothing else spreads it.
 */
export function inlineFragmentEdit(doc: DocumentNode, text: string, spreadStart: number): TextChange[] | null {
  let found: { name: string; start: number; end: number } | null = null;
  visit(doc, {
    FragmentSpread(node) {
      if (node.loc?.start === spreadStart) found = { name: node.name.value, start: node.loc.start, end: node.loc.end };
    },
  });
  const spread = found as { name: string; start: number; end: number } | null;
  if (!spread) return null;
  let uses = 0;
  visit(doc, {
    FragmentSpread(node) {
      if (node.name.value === spread.name) uses++;
    },
  });
  const frag = fragmentsOf(doc).get(spread.name);
  if (!frag?.selectionSet.loc || !frag.loc) return null;
  const inner = text.slice(frag.selectionSet.loc.start + 1, frag.selectionSet.loc.end - 1);
  const body = inner
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .filter((l) => l.trim());
  const minIndent = Math.min(...body.map((l) => /^[ \t]*/.exec(l)![0].length));
  const indent = indentAt(text, spread.start);
  const block = aloneBefore(text, spread.start) ? body.map((l, i) => (i === 0 ? '' : indent) + l.slice(minIndent)).join('\n') : body.map((l) => l.trim()).join(' ');
  const changes: TextChange[] = [{ from: spread.start, to: spread.end, insert: block }];
  if (uses <= 1) {
    // The definition goes, with the blank lines before it.
    let from = frag.loc.start;
    let to = frag.loc.end;
    while (from > 0 && /\s/.test(text[from - 1])) from--;
    if (from === 0) while (to < text.length && /\s/.test(text[to])) to++;
    changes.push({ from, to, insert: '' });
  }
  return mergeChanges(changes);
}

/** The root fields an operation runs (their names, fragments at the root spread): what the rules judge. */
export function rootFieldsOf(doc: DocumentNode, operationName?: string): string[] {
  const op = operationNode(doc, operationName);
  if (!op) return [];
  const frags = fragmentsOf(doc);
  const out: string[] = [];
  const walk = (set: SelectionSetNode, seen: Set<string>): void => {
    for (const s of set.selections) {
      if (s.kind === Kind.FIELD) {
        if (!s.name.value.startsWith('__') && !out.includes(s.name.value)) out.push(s.name.value);
      } else if (s.kind === Kind.INLINE_FRAGMENT) walk(s.selectionSet, seen);
      else if (!seen.has(s.name.value)) {
        const f = frags.get(s.name.value);
        if (f) walk(f.selectionSet, new Set([...seen, s.name.value]));
      }
    }
  };
  walk(op.selectionSet, new Set());
  return out;
}

/**
 * The operation as the rules and the rehearsal see it: the operation and the fragments it spreads,
 * printed by graphql-js without comments or spaces. Two texts that differ only in layout, comments
 * or other operations give the same; a different field or argument doesn't. Null: no such operation.
 */
export function normalizedOperation(text: string, operationName?: string): string | null {
  const parsed = parseDocument(text);
  if (!parsed.ok) return null;
  const op = operationNode(parsed.doc, operationName);
  if (!op) return null;
  const frags = fragmentsOf(parsed.doc);
  const used = new Set<string>();
  const collect = (node: OperationDefinitionNode | FragmentDefinitionNode): void => {
    visit(node, {
      FragmentSpread(s) {
        if (used.has(s.name.value)) return;
        used.add(s.name.value);
        const f = frags.get(s.name.value);
        if (f) collect(f);
      },
    });
  };
  collect(op);
  const defs = [op, ...[...used].sort().flatMap((name) => {
    const f = frags.get(name);
    return f ? [f] : [];
  })];
  return stripIgnoredCharacters(print({ kind: Kind.DOCUMENT, definitions: defs }));
}

/** What sits at the caret (the Text view's « At the caret »): the path to it, its type, its description. */
export interface CaretInfo {
  /** "Query › orders › edges › node › customer". */
  path: string;
  /** The field or argument's type as written: "Customer!", "Int". */
  type: string;
  typeName: string;
  description?: string;
  kind: 'operation' | 'field' | 'argument';
}

export function caretInfo(schema: GraphQLSchema, doc: DocumentNode, offset: number): CaretInfo | null {
  const op = doc.definitions.find((d): d is OperationDefinitionNode => d.kind === Kind.OPERATION_DEFINITION && !!d.loc && offset >= d.loc.start && offset <= d.loc.end);
  if (!op) return null;
  const root = rootTypeOf(schema, op.operation as OperationKind);
  if (!root) return null;
  const names = [root.name];
  let type: GraphQLNamedType = root;
  let set: SelectionSetNode | undefined = op.selectionSet;
  let info: CaretInfo = { path: root.name, type: root.name, typeName: root.name, ...(root.description ? { description: root.description } : {}), kind: 'operation' };
  for (let guard = 0; set && guard < 30; guard++) {
    const field: FieldNode | undefined = set.selections.find((s): s is FieldNode => s.kind === Kind.FIELD && !!s.loc && offset >= s.loc.start && offset <= s.loc.end);
    if (!field) break;
    const def = fieldsOfType(type)[field.name.value];
    if (!def) break;
    names.push(field.alias ? `${field.alias.value}: ${field.name.value}` : field.name.value);
    const arg = field.arguments?.find((a) => a.loc && offset >= a.loc.start && offset <= a.loc.end);
    if (arg) {
      const a = def.args.find((x) => x.name === arg.name.value);
      if (a) return { path: `${names.join(' › ')}(${a.name})`, type: String(a.type), typeName: getNamedType(a.type).name, ...(a.description ? { description: a.description } : {}), kind: 'argument' };
    }
    const named = getNamedType(def.type);
    const description = def.description ?? named.description ?? undefined;
    info = { path: names.join(' › '), type: String(def.type), typeName: named.name, ...(description ? { description } : {}), kind: 'field' };
    type = named;
    set = field.selectionSet?.loc && offset > field.selectionSet.loc.start ? field.selectionSet : undefined;
  }
  return info;
}

/** A box in the Text view's margin, one per field of the operation: a click takes the field out. */
export interface FieldMark {
  /** From 1. */
  line: number;
  path: string[];
  start: number;
}

export function fieldMarks(doc: DocumentNode, text: string, op: OperationInfo): FieldMark[] {
  const node = opNodeAt(doc, op);
  if (!node) return [];
  const out: FieldMark[] = [];
  const seen = new Set<number>();
  const walk = (set: SelectionSetNode | undefined, base: string[]): void => {
    for (const s of set?.selections ?? []) {
      if (s.kind !== Kind.FIELD || !s.loc) continue;
      const path = [...base, s.alias?.value ?? s.name.value];
      const line = lineColumn(text, s.loc.start).line;
      if (!seen.has(line)) {
        seen.add(line);
        out.push({ line, path, start: s.loc.start });
      }
      walk(s.selectionSet, path);
    }
  };
  walk(node.selectionSet, []);
  return out;
}

/** The ghost line under a selection (« + 5 more fields of Order »): where, of which type, what it could add. */
export interface GhostLine {
  /** The line of the selection's closing brace (from 1): the ghost sits just above it. */
  line: number;
  /** Where the closing brace's line starts. */
  at: number;
  path: string[];
  typeName: string;
  fields: { name: string; type: string; description?: string }[];
}

export function ghostLines(schema: GraphQLSchema, doc: DocumentNode, text: string, op: OperationInfo): GhostLine[] {
  const node = opNodeAt(doc, op);
  const root = rootTypeOf(schema, op.kind);
  if (!node || !root) return [];
  const out: GhostLine[] = [];
  const walk = (set: SelectionSetNode | undefined, type: GraphQLNamedType, base: string[]): void => {
    if (!set?.loc) return;
    const fields = fieldsOfType(type);
    const taken = new Set(set.selections.flatMap((s) => (s.kind === Kind.FIELD && !s.alias ? [s.name.value] : [])));
    const close = set.loc.end - 1;
    if (aloneBefore(text, close)) {
      const free = Object.values(fields).filter((f) => !taken.has(f.name) && f.deprecationReason == null);
      if (free.length) {
        out.push({
          line: lineColumn(text, close).line,
          at: text.lastIndexOf('\n', close - 1) + 1,
          path: base,
          typeName: type.name,
          fields: free.map((f) => ({ name: f.name, type: String(f.type), ...(f.description ? { description: f.description } : {}) })),
        });
      }
    }
    for (const s of set.selections) {
      if (s.kind !== Kind.FIELD || !s.selectionSet) continue;
      const def = fields[s.name.value];
      if (def) walk(s.selectionSet, getNamedType(def.type), [...base, s.alias?.value ?? s.name.value]);
    }
  };
  walk(node.selectionSet, root, []);
  return out;
}
