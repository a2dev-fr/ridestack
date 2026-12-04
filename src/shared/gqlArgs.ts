// The ticket's arguments as forms (design canvas « Ridestack — Module GraphQL », decisions 1A and
// 2A, lot ②): every argument of a field with its type read from the schema (a number, a switch,
// an enum's values as chips, an input object's fields, a list, an @oneOf's choice), its value read
// from the text or from the variables it is bound to, and a change of it written back as the
// smallest change: the literal at its place, or the variable's value in the variables' JSON. The
// rehearsal's lookup (10A): a query that asks DEV for objects to rehearse a mutation on.
// Pure over graphql-js (tests import it directly).
import {
  Kind,
  getNamedType,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isListType,
  isNonNullType,
  isObjectType,
  isScalarType,
  valueFromAST,
  type ArgumentNode,
  type DocumentNode,
  type FieldNode,
  type GraphQLArgument,
  type GraphQLField,
  type GraphQLInputType,
  type GraphQLNamedType,
  type GraphQLSchema,
  type OperationDefinitionNode,
  type SelectionSetNode,
  type GraphQLInputField,
} from 'graphql';

/**
 * An argument's or input field's default as a value, undefined when it has none: graphql-js 17
 * keeps it as `default`, a value or a literal (from SDL or introspection), and no longer fills
 * `defaultValue`.
 */
export function defaultOf(a: GraphQLArgument | GraphQLInputField): unknown {
  const d = a.default;
  if (d === undefined) return undefined;
  return d.literal !== undefined ? valueFromAST(d.literal, a.type) : d.value;
}

export interface TextEdit {
  from: number;
  to: number;
  insert: string;
}

/** An input's form, from its type. */
export type InputShape =
  | { kind: 'scalar'; name: string; nonNull: boolean }
  | { kind: 'enum'; name: string; nonNull: boolean; values: { name: string; deprecated?: string; description?: string }[] }
  | { kind: 'input'; name: string; nonNull: boolean; oneOf: boolean; fields: InputFieldShape[] }
  | { kind: 'list'; nonNull: boolean; of: InputShape }
  /** An input object nested past the depth Ridestack draws: typed as JSON. */
  | { kind: 'json'; name: string; nonNull: boolean };

export interface InputFieldShape {
  name: string;
  type: string;
  description?: string;
  required: boolean;
  defaultValue?: unknown;
  deprecated?: string;
  shape: InputShape;
}

/** Input objects drawn this deep; past it, JSON. */
const MAX_DEPTH = 5;

export function inputShapeOf(type: GraphQLInputType, depth = 0): InputShape {
  const nonNull = isNonNullType(type);
  const t = nonNull ? type.ofType : type;
  if (isListType(t)) return { kind: 'list', nonNull, of: inputShapeOf(t.ofType as GraphQLInputType, depth) };
  if (isEnumType(t)) {
    return {
      kind: 'enum',
      name: t.name,
      nonNull,
      values: t.getValues().map((v) => ({ name: v.name, ...(v.deprecationReason != null ? { deprecated: v.deprecationReason || 'Deprecated' } : {}), ...(v.description ? { description: v.description } : {}) })),
    };
  }
  if (isInputObjectType(t)) {
    if (depth >= MAX_DEPTH) return { kind: 'json', name: t.name, nonNull };
    const oneOf = (t as { isOneOf?: boolean }).isOneOf === true || !!t.astNode?.directives?.some((d) => d.name.value === 'oneOf');
    return {
      kind: 'input',
      name: t.name,
      nonNull,
      oneOf,
      fields: Object.values(t.getFields()).map((f) => ({
        name: f.name,
        type: String(f.type),
        ...(f.description ? { description: f.description } : {}),
        required: isNonNullType(f.type) && defaultOf(f) === undefined,
        ...(defaultOf(f) !== undefined ? { defaultValue: defaultOf(f) } : {}),
        ...(f.deprecationReason != null ? { deprecated: f.deprecationReason || 'Deprecated' } : {}),
        shape: inputShapeOf(f.type, depth + 1),
      })),
    };
  }
  return { kind: 'scalar', name: isScalarType(t) ? t.name : String(t), nonNull };
}

export interface ArgForm {
  name: string;
  type: string;
  description?: string;
  required: boolean;
  defaultValue?: unknown;
  deprecated?: string;
  shape: InputShape;
  /** The value now: from the text's literal, or the variables; undefined: not given. */
  value: unknown;
  source: 'literal' | 'variable' | 'none';
  /** The variable it is bound to. */
  variable?: string;
  /** The value it gets when none is given: the variable's own default ($first: Int = 50), else the schema's. */
  fallback?: unknown;
  /** A literal holding variables inside it, or a value the form can't read: edited in Text. */
  textOnly?: boolean;
}

function fieldsOf(type: GraphQLNamedType | null | undefined): Record<string, GraphQLField<unknown, unknown>> {
  return type && (isObjectType(type) || isInterfaceType(type)) ? type.getFields() : {};
}

function opNode(doc: DocumentNode, start: number): OperationDefinitionNode | undefined {
  return doc.definitions.find((d): d is OperationDefinitionNode => d.kind === Kind.OPERATION_DEFINITION && d.loc?.start === start);
}

function rootOf(schema: GraphQLSchema, op: OperationDefinitionNode): GraphQLNamedType | null | undefined {
  return op.operation === 'query' ? schema.getQueryType() : op.operation === 'mutation' ? schema.getMutationType() : schema.getSubscriptionType();
}

/** The field node at a path of response keys, and its definition. */
function fieldAt(schema: GraphQLSchema, op: OperationDefinitionNode, path: readonly string[]): { node: FieldNode; def: GraphQLField<unknown, unknown> } | null {
  let type = rootOf(schema, op);
  let set: SelectionSetNode | undefined = op.selectionSet;
  let found: { node: FieldNode; def: GraphQLField<unknown, unknown> } | null = null;
  for (const key of path) {
    const node: FieldNode | undefined = set?.selections.find((s): s is FieldNode => s.kind === Kind.FIELD && (s.alias?.value ?? s.name.value) === key);
    const def = node ? fieldsOf(type)[node.name.value] : undefined;
    if (!node || !def) return null;
    found = { node, def };
    type = getNamedType(def.type);
    set = node.selectionSet;
  }
  return found;
}

function parseVars(json: string): Record<string, unknown> | null {
  if (!json.trim()) return {};
  try {
    const v = JSON.parse(json) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function hasVariable(node: ArgumentNode['value']): boolean {
  if (node.kind === Kind.VARIABLE) return true;
  if (node.kind === Kind.LIST) return node.values.some(hasVariable);
  if (node.kind === Kind.OBJECT) return node.fields.some((f) => hasVariable(f.value));
  return false;
}

/** The arguments of the field at `path` (response keys from the root), with their forms and values. */
export function argFormsOf(schema: GraphQLSchema, doc: DocumentNode, opStart: number, path: readonly string[], variablesJson: string): ArgForm[] | null {
  const op = opNode(doc, opStart);
  if (!op) return null;
  const at = fieldAt(schema, op, path);
  if (!at) return null;
  const vars = parseVars(variablesJson) ?? {};
  return at.def.args.map((a: GraphQLArgument) => {
    const given = at.node.arguments?.find((x) => x.name.value === a.name);
    const base = {
      name: a.name,
      type: String(a.type),
      ...(a.description ? { description: a.description } : {}),
      required: isNonNullType(a.type) && defaultOf(a) === undefined,
      ...(defaultOf(a) !== undefined ? { defaultValue: defaultOf(a) } : {}),
      ...(a.deprecationReason != null ? { deprecated: a.deprecationReason || 'Deprecated' } : {}),
      shape: inputShapeOf(a.type),
    };
    if (!given) return { ...base, value: undefined, source: 'none' as const, ...(defaultOf(a) !== undefined ? { fallback: defaultOf(a) } : {}) };
    if (given.value.kind === Kind.VARIABLE) {
      const name = given.value.name.value;
      const def = op.variableDefinitions?.find((v) => v.variable.name.value === name)?.defaultValue;
      let own: unknown;
      try {
        own = def ? valueFromAST(def, a.type) : undefined;
      } catch {
        own = undefined;
      }
      const fallback = own !== undefined ? own : defaultOf(a);
      return { ...base, value: vars[name], source: 'variable' as const, variable: name, ...(fallback !== undefined ? { fallback } : {}) };
    }
    if (hasVariable(given.value)) return { ...base, value: undefined, source: 'literal' as const, textOnly: true };
    let value: unknown;
    try {
      value = valueFromAST(given.value, a.type);
    } catch {
      value = undefined;
    }
    return { ...base, value, source: 'literal' as const, ...(value === undefined ? { textOnly: true } : {}) };
  });
}

/** A value as a GraphQL literal: enum values bare, keys bare, strings quoted as JSON (valid GraphQL). */
export function literalOf(value: unknown, shape: InputShape): string {
  if (value === null || value === undefined) return 'null';
  if (shape.kind === 'list') {
    const items = Array.isArray(value) ? value : [value];
    return `[${items.map((v) => literalOf(v, shape.of)).join(', ')}]`;
  }
  if (shape.kind === 'enum' && typeof value === 'string' && /^[_A-Za-z][_0-9A-Za-z]*$/.test(value)) return value;
  if (shape.kind === 'input' && typeof value === 'object' && !Array.isArray(value)) {
    const parts = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => {
        const f = shape.fields.find((x) => x.name === k);
        return `${k}: ${literalOf(v, f?.shape ?? { kind: 'json', name: '', nonNull: false })}`;
      });
    return `{ ${parts.join(', ')} }`.replace('{  }', '{}');
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => literalOf(v, { kind: 'json', name: '', nonNull: false })).join(', ')}]`;
  if (typeof value === 'object') {
    return `{ ${Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${k}: ${literalOf(v, { kind: 'json', name: '', nonNull: false })}`)
      .join(', ')} }`;
  }
  return JSON.stringify(String(value));
}

/** Sets a key of the variables' JSON (undefined takes it out), two spaces, the other keys kept in order. */
export function setVariable(json: string, name: string, value: unknown): string | null {
  const vars = parseVars(json);
  if (!vars) return null;
  const next: Record<string, unknown> = { ...vars };
  if (value === undefined) delete next[name];
  else next[name] = value;
  return Object.keys(next).length ? JSON.stringify(next, null, 2) : '';
}

/**
 * The change that sets an argument (undefined: takes it out). Bound to a variable: the variables'
 * JSON changes, the text doesn't. A literal: replaced at its place. Not given: written after the
 * field's other arguments, or in new parentheses after its name. Null: the path isn't a field.
 */
export function setArgumentEdit(
  schema: GraphQLSchema,
  doc: DocumentNode,
  text: string,
  opStart: number,
  path: readonly string[],
  argName: string,
  value: unknown,
  variablesJson: string,
): { changes: TextEdit[]; variables?: string } | null {
  const op = opNode(doc, opStart);
  if (!op) return null;
  const at = fieldAt(schema, op, path);
  if (!at) return null;
  const def = at.def.args.find((a) => a.name === argName);
  if (!def) return null;
  const shape = inputShapeOf(def.type);
  const args = at.node.arguments ?? [];
  const given = args.find((a) => a.name.value === argName);
  if (given?.value.kind === Kind.VARIABLE) {
    const vars = setVariable(variablesJson, given.value.name.value, value);
    return vars === null ? null : { changes: [], variables: vars };
  }
  if (value === undefined) {
    if (!given?.loc) return { changes: [] };
    if (args.length === 1) {
      const open = text.lastIndexOf('(', given.loc.start);
      const close = text.indexOf(')', given.loc.end);
      return open >= 0 && close >= 0 ? { changes: [{ from: open, to: close + 1, insert: '' }] } : null;
    }
    const idx = args.indexOf(given);
    if (idx > 0) return { changes: [{ from: args[idx - 1].loc!.end, to: given.loc.end, insert: '' }] };
    let to = given.loc.end;
    while (text[to] === ',' || text[to] === ' ' || text[to] === '\t') to++;
    return { changes: [{ from: given.loc.start, to, insert: '' }] };
  }
  const literal = literalOf(value, shape);
  if (given?.value.loc) return { changes: [{ from: given.value.loc.start, to: given.value.loc.end, insert: literal }] };
  if (args.length) {
    const last = args[args.length - 1].loc!;
    return { changes: [{ from: last.end, to: last.end, insert: `, ${argName}: ${literal}` }] };
  }
  const after = at.node.name.loc!.end;
  return { changes: [{ from: after, to: after, insert: `(${argName}: ${literal})` }] };
}

/** A value to start an input's form with: an input's required fields, a list's first item, nothing for a scalar. */
export function emptyValueOf(shape: InputShape): unknown {
  if (shape.kind === 'input') {
    if (shape.oneOf) return {};
    const out: Record<string, unknown> = {};
    for (const f of shape.fields) if (f.required) out[f.name] = emptyValueOf(f.shape);
    return out;
  }
  if (shape.kind === 'list') return [];
  if (shape.kind === 'enum') return shape.values.find((v) => !v.deprecated)?.name ?? shape.values[0]?.name ?? null;
  if (shape.kind === 'scalar') return shape.name === 'Boolean' ? false : shape.name === 'Int' || shape.name === 'Float' ? 0 : '';
  return null;
}

/** What a value lacks for its type: the required fields left empty, an @oneOf with none or more than one. */
export function inputProblems(value: unknown, shape: InputShape, at = ''): string[] {
  const where = at || 'the value';
  if (value === undefined || value === null) return shape.nonNull ? [`${where} is required`] : [];
  if (shape.kind === 'list') return Array.isArray(value) ? value.flatMap((v, i) => inputProblems(v, shape.of, `${where}[${i}]`)) : inputProblems(value, shape.of, where);
  if (shape.kind === 'input') {
    if (typeof value !== 'object' || Array.isArray(value)) return [`${where} is an object`];
    const o = value as Record<string, unknown>;
    if (shape.oneOf) {
      const set = Object.entries(o).filter(([, v]) => v !== undefined && v !== null);
      if (set.length !== 1) return [`${where}: exactly one of ${shape.fields.map((f) => f.name).join(', ')}`];
      const f = shape.fields.find((x) => x.name === set[0][0]);
      return f ? inputProblems(set[0][1], { ...f.shape, nonNull: true }, at ? `${at}.${f.name}` : f.name) : [];
    }
    return shape.fields.flatMap((f) => (f.required || o[f.name] !== undefined ? inputProblems(o[f.name], f.shape, at ? `${at}.${f.name}` : f.name) : []));
  }
  if (shape.kind === 'scalar') {
    if ((shape.name === 'Int' && !Number.isInteger(value)) || (shape.name === 'Float' && typeof value !== 'number')) return [`${where} is a number`];
    if (shape.name === 'Boolean' && typeof value !== 'boolean') return [`${where} is true or false`];
    if (shape.nonNull && value === '' && shape.name === 'ID') return [`${where} is required`];
  }
  if (shape.kind === 'enum' && !shape.values.some((v) => v.name === value)) return [`${where} is one of ${shape.values.map((v) => v.name).join(', ')}`];
  return [];
}

// ─── Rehearse on DEV: an object of DEV to rehearse on ───────────────────────────────────────

/** "orderId" → "Order", "customer_id" → "Customer", "id" → null. */
export function typeOfIdName(name: string): string | null {
  const m = /^(.+?)_?(?:Id|ID|id|Ids|IDs)$/.exec(name);
  if (!m || !m[1]) return null;
  const base = m[1].replace(/_(.)/g, (_, c: string) => c.toUpperCase());
  return base.charAt(0).toUpperCase() + base.slice(1);
}

/**
 * A query that asks a twin for objects of a type (orders(first: 5) { … id }), and the path to
 * their ids in the answer: a root list or connection returning that type, without required
 * arguments. Null when the schema has none.
 */
export function objectLookup(schema: GraphQLSchema, typeName: string, count = 5): { query: string; field: string; path: ('edges' | 'nodes' | 'list')[] } | null {
  const query = schema.getQueryType();
  if (!query) return null;
  const candidates = Object.values(query.getFields()).filter((f) => !f.args.some((a) => isNonNullType(a.type) && defaultOf(a) === undefined));
  const limitArg = (f: GraphQLField<unknown, unknown>): string => {
    const a = f.args.find((x) => ['first', 'limit', 'top', 'take'].includes(x.name));
    return a ? `(${a.name}: ${count})` : '';
  };
  const idField = (t: GraphQLNamedType): string | null => (fieldsOf(t).id ? 'id' : null);
  for (const f of candidates) {
    let t = f.type;
    if (isNonNullType(t)) t = t.ofType;
    const named = getNamedType(f.type);
    if (isListType(t) && named.name === typeName && idField(named)) return { query: `query RidestackRehearsalLookup {\n  ${f.name}${limitArg(f)} {\n    id\n  }\n}\n`, field: f.name, path: ['list'] };
    const fs = fieldsOf(named);
    const edgeNode = fs.edges ? fieldsOf(getNamedType(fs.edges.type)).node : undefined;
    if (edgeNode && getNamedType(edgeNode.type).name === typeName && idField(getNamedType(edgeNode.type))) {
      return { query: `query RidestackRehearsalLookup {\n  ${f.name}${limitArg(f)} {\n    edges {\n      node {\n        id\n      }\n    }\n  }\n}\n`, field: f.name, path: ['edges'] };
    }
    if (fs.nodes && getNamedType(fs.nodes.type).name === typeName && idField(getNamedType(fs.nodes.type))) {
      return { query: `query RidestackRehearsalLookup {\n  ${f.name}${limitArg(f)} {\n    nodes {\n      id\n    }\n  }\n}\n`, field: f.name, path: ['nodes'] };
    }
  }
  return null;
}

/** The ids of an answer to objectLookup's query. */
export function idsOfLookup(body: unknown, lookup: { field: string; path: ('edges' | 'nodes' | 'list')[] }): string[] {
  const data = (body as { data?: Record<string, unknown> } | null)?.data;
  const v = data?.[lookup.field] as Record<string, unknown> | unknown[] | null | undefined;
  if (!v) return [];
  const items: unknown[] = lookup.path[0] === 'list' ? (Array.isArray(v) ? v : []) : lookup.path[0] === 'edges' ? ((v as { edges?: { node?: unknown }[] }).edges ?? []).map((e) => e?.node) : ((v as { nodes?: unknown[] }).nodes ?? []);
  return items.flatMap((x) => {
    const id = (x as { id?: unknown } | null)?.id;
    return typeof id === 'string' || typeof id === 'number' ? [String(id)] : [];
  });
}

/** The id-like places of a mutation's variables to rehearse with an object of DEV: "input.orderId" (Order). */
export function idSlots(schema: GraphQLSchema, doc: DocumentNode, opStart: number): { path: string[]; variable: string; typeName: string }[] {
  const op = opNode(doc, opStart);
  if (!op) return [];
  const out: { path: string[]; variable: string; typeName: string }[] = [];
  const visit = (shape: InputShape, name: string, path: string[], variable: string): void => {
    if (shape.kind === 'scalar' && shape.name === 'ID') {
      const t = typeOfIdName(name);
      if (t && schema.getType(t)) out.push({ path, variable, typeName: t });
    } else if (shape.kind === 'input') {
      for (const f of shape.fields) visit(f.shape, f.name, [...path, f.name], variable);
    }
  };
  for (const d of op.variableDefinitions ?? []) {
    const name = d.variable.name.value;
    let typeNode = d.type;
    while (typeNode.kind !== Kind.NAMED_TYPE) typeNode = typeNode.type;
    const t = schema.getType(typeNode.name.value);
    if (!t) continue;
    if (isScalarType(t) && t.name === 'ID') {
      // `$id: ID!` on a field: the type comes from the field it is given to, else from its name.
      const owner = typeOfIdName(name) ?? rootReturnFor(schema, op, name);
      const ownerType = owner ? schema.getType(owner) : undefined;
      if (owner && ownerType && (isObjectType(ownerType) || isInterfaceType(ownerType))) out.push({ path: [], variable: name, typeName: owner });
    } else if (isInputObjectType(t)) visit(inputShapeOf(t), name, [], name);
  }
  return out;
}

/** `cancelOrder(id: $id)`: the root field's return type names what the id is of. */
function rootReturnFor(schema: GraphQLSchema, op: OperationDefinitionNode, variable: string): string | null {
  const root = rootOf(schema, op);
  for (const s of op.selectionSet.selections) {
    if (s.kind !== Kind.FIELD) continue;
    if (!s.arguments?.some((a) => a.value.kind === Kind.VARIABLE && a.value.name.value === variable)) continue;
    const def = fieldsOf(root)[s.name.value];
    if (def) return getNamedType(def.type).name;
  }
  return null;
}
