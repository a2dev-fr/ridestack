// A GraphQL API's schema as Ridestack reads it (decisions 7A, 8A): the introspection query (with its
// fallback for older servers, which lack isOneOf, specifiedByURL, isRepeatable, the schema's
// description and deprecated arguments), an SDL as an alternative, then the index the sidebar and
// the schema search use: the three lines (Queries, Mutations, Subscriptions, whatever the roots are named),
// every type, field, argument and enum value to search, "Used by" (where a type is returned,
// expected, implemented, a member), deprecations, and Relay recognized (Node, connections).
// Pure over graphql-js (tests import it directly).
import {
  buildASTSchema,
  buildClientSchema,
  getIntrospectionQuery,
  getNamedType,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isListType,
  isNonNullType,
  isObjectType,
  isScalarType,
  isUnionType,
  parse,
  printSchema,
  type GraphQLField,
  type GraphQLNamedType,
  type GraphQLSchema,
  type GraphQLType,
  type IntrospectionQuery,
} from 'graphql';

/** The full introspection: descriptions, specifiedByURL, isRepeatable, deprecated arguments and input fields, @oneOf. */
export const INTROSPECTION_QUERY = getIntrospectionQuery({
  descriptions: true,
  specifiedByUrl: true,
  directiveIsRepeatable: true,
  schemaDescription: true,
  inputValueDeprecation: true,
  oneOf: true,
});

/** For servers that refuse the newer fields (GraphQL before 2021): the same, without them. */
export const LEGACY_INTROSPECTION_QUERY = getIntrospectionQuery({ descriptions: true });

/** Whether a refused introspection is an older server's (a field or argument it doesn't know), worth the fallback. */
export function needsLegacyIntrospection(messages: readonly string[]): boolean {
  return messages.some((m) => /isOneOf|specifiedByU[Rr][Ll]|isRepeatable|includeDeprecated|\bdescription\b.*__Schema|__Schema.*\bdescription\b|Unknown argument|Cannot query field/i.test(m));
}

/** Whether a refusal says introspection is off (Apollo's default in production, Hot Chocolate's option…). */
export function introspectionDisabled(messages: readonly string[]): boolean {
  return messages.some((m) => /introspection.*(not allowed|disabled|is not permitted|off)|GraphQL introspection|INTROSPECTION_DISABLED/i.test(m));
}

/** An introspection's data, from a response, a file ({ data: { __schema } } or { __schema }). */
export function introspectionData(value: unknown): IntrospectionQuery | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (v.__schema && typeof v.__schema === 'object') return v as unknown as IntrospectionQuery;
  if (v.data && typeof v.data === 'object') return introspectionData(v.data);
  return null;
}

/** The schema of an introspection or an SDL. Federation's and unknown directives don't stop an SDL. */
export function buildSchemaFrom(read: { introspection?: unknown; sdl?: string }): GraphQLSchema {
  if (read.introspection !== undefined) {
    const data = introspectionData(read.introspection);
    if (!data) throw new Error('This isn’t an introspection result (no __schema).');
    return buildClientSchema(data, { assumeValid: true });
  }
  if (read.sdl !== undefined) {
    const text = read.sdl.trim();
    if (text.startsWith('{')) {
      const data = introspectionData(JSON.parse(text) as unknown);
      if (!data) throw new Error('This JSON file isn’t an introspection result (no __schema).');
      return buildClientSchema(data, { assumeValid: true });
    }
    return buildASTSchema(parse(text), { assumeValidSDL: true, assumeValid: true });
  }
  throw new Error('No schema to read.');
}

/** The schema as SDL (Export). */
export function schemaSdl(schema: GraphQLSchema): string {
  return printSchema(schema);
}

// ─── The index ──────────────────────────────────────────────────────────────────────────────

export type RootKind = 'query' | 'mutation' | 'subscription';

export interface RootLine {
  kind: RootKind;
  /** The type's name: Query, or RootQuery when the schema renames it. */
  typeName: string;
  fields: { name: string; type: string; deprecated: boolean; description?: string }[];
}

export type UsedByKind = 'returns' | 'argument' | 'inputField' | 'implements' | 'member';

export interface UsedBy {
  kind: UsedByKind;
  /** The type where it is used. */
  typeName: string;
  field?: string;
  argument?: string;
}

export type SearchKind = 'type' | 'field' | 'argument' | 'enumValue' | 'inputField';

export interface SearchEntry {
  kind: SearchKind;
  /** "Order", "Order.customer", "Query.order(id)", "OrderStatus.SHIPPED". */
  label: string;
  typeName: string;
  field?: string;
  argument?: string;
  /** The type it has (fields, arguments), or its kind (types). */
  detail: string;
  description?: string;
  deprecated: boolean;
}

export interface SchemaIndex {
  roots: RootLine[];
  /** Named types, built-ins (__Type…) left out, by name. */
  types: { name: string; kind: string; description?: string }[];
  usedBy: Map<string, UsedBy[]>;
  entries: SearchEntry[];
  /** The schema follows Relay: Node and node(id:). */
  relayNode: boolean;
  /** Connection types (edges { node }, pageInfo) and their node's type. */
  connections: Map<string, string>;
  deprecatedCount: number;
}

/** A type's kind, in words. */
export function kindOf(type: GraphQLNamedType): string {
  if (isObjectType(type)) return 'object';
  if (isInterfaceType(type)) return 'interface';
  if (isUnionType(type)) return 'union';
  if (isEnumType(type)) return 'enum';
  if (isInputObjectType(type)) return type.isOneOf ? 'input (@oneOf)' : 'input';
  if (isScalarType(type)) return 'scalar';
  return 'type';
}

const builtIn = (name: string): boolean => name.startsWith('__');

/** A Relay connection type: edges whose items have a node, and a pageInfo. Its node's type name. */
export function connectionNode(type: GraphQLNamedType): string | null {
  if (!isObjectType(type) && !isInterfaceType(type)) return null;
  const fields = type.getFields();
  if (!fields.pageInfo) return null;
  const edges = fields.edges;
  if (edges) {
    const edge = getNamedType(edges.type);
    if (isObjectType(edge) || isInterfaceType(edge)) {
      const node = edge.getFields().node;
      if (node) return getNamedType(node.type).name;
    }
  }
  const nodes = fields.nodes;
  if (nodes && (isListType(nodes.type) || (isNonNullType(nodes.type) && isListType(nodes.type.ofType)))) return getNamedType(nodes.type).name;
  return null;
}

/** Whether a field's type is a list (once its non-null is taken off). */
export function isListField(type: GraphQLType): boolean {
  return isListType(isNonNullType(type) ? type.ofType : type);
}

function fieldEntry(type: GraphQLNamedType, name: string, f: GraphQLField<unknown, unknown>): SearchEntry {
  return {
    kind: 'field',
    label: `${type.name}.${name}`,
    typeName: type.name,
    field: name,
    detail: String(f.type),
    ...(f.description ? { description: f.description } : {}),
    deprecated: f.deprecationReason != null,
  };
}

/** The index of a schema: one pass over its types. */
export function schemaIndex(schema: GraphQLSchema): SchemaIndex {
  const usedBy = new Map<string, UsedBy[]>();
  const addUse = (target: string, u: UsedBy): void => {
    if (builtIn(target)) return;
    const list = usedBy.get(target);
    if (list) list.push(u);
    else usedBy.set(target, [u]);
  };
  const entries: SearchEntry[] = [];
  const types: SchemaIndex['types'] = [];
  const connections = new Map<string, string>();
  let deprecatedCount = 0;
  const all = Object.values(schema.getTypeMap())
    .filter((t) => !builtIn(t.name))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const type of all) {
    types.push({ name: type.name, kind: kindOf(type), ...(type.description ? { description: type.description } : {}) });
    entries.push({ kind: 'type', label: type.name, typeName: type.name, detail: kindOf(type), ...(type.description ? { description: type.description } : {}), deprecated: false });
    if (isObjectType(type) || isInterfaceType(type)) {
      const node = connectionNode(type);
      if (node) connections.set(type.name, node);
      for (const i of type.getInterfaces()) addUse(i.name, { kind: 'implements', typeName: type.name });
      for (const [name, f] of Object.entries(type.getFields())) {
        entries.push(fieldEntry(type, name, f));
        if (f.deprecationReason != null) deprecatedCount++;
        addUse(getNamedType(f.type).name, { kind: 'returns', typeName: type.name, field: name });
        for (const a of f.args) {
          entries.push({
            kind: 'argument',
            label: `${type.name}.${name}(${a.name})`,
            typeName: type.name,
            field: name,
            argument: a.name,
            detail: String(a.type),
            ...(a.description ? { description: a.description } : {}),
            deprecated: a.deprecationReason != null,
          });
          if (a.deprecationReason != null) deprecatedCount++;
          addUse(getNamedType(a.type).name, { kind: 'argument', typeName: type.name, field: name, argument: a.name });
        }
      }
    } else if (isUnionType(type)) {
      for (const m of type.getTypes()) addUse(m.name, { kind: 'member', typeName: type.name });
    } else if (isEnumType(type)) {
      for (const v of type.getValues()) {
        entries.push({
          kind: 'enumValue',
          label: `${type.name}.${v.name}`,
          typeName: type.name,
          field: v.name,
          detail: type.name,
          ...(v.description ? { description: v.description } : {}),
          deprecated: v.deprecationReason != null,
        });
        if (v.deprecationReason != null) deprecatedCount++;
      }
    } else if (isInputObjectType(type)) {
      for (const [name, f] of Object.entries(type.getFields())) {
        entries.push({
          kind: 'inputField',
          label: `${type.name}.${name}`,
          typeName: type.name,
          field: name,
          detail: String(f.type),
          ...(f.description ? { description: f.description } : {}),
          deprecated: f.deprecationReason != null,
        });
        if (f.deprecationReason != null) deprecatedCount++;
        addUse(getNamedType(f.type).name, { kind: 'inputField', typeName: type.name, field: name });
      }
    }
  }
  const roots: RootLine[] = [];
  const add = (kind: RootKind, type: ReturnType<GraphQLSchema['getQueryType']>): void => {
    if (!type) return;
    roots.push({
      kind,
      typeName: type.name,
      fields: Object.entries(type.getFields()).map(([name, f]) => ({
        name,
        type: String(f.type),
        deprecated: f.deprecationReason != null,
        ...(f.description ? { description: f.description } : {}),
      })),
    });
  };
  add('query', schema.getQueryType());
  add('mutation', schema.getMutationType());
  add('subscription', schema.getSubscriptionType());
  const nodeType = schema.getType('Node');
  const queryFields = schema.getQueryType()?.getFields() ?? {};
  const relayNode = !!nodeType && isInterfaceType(nodeType) && !!nodeType.getFields().id && !!queryFields.node;
  return { roots, types, usedBy, entries, relayNode, connections, deprecatedCount };
}

/** The schema search: types, fields, arguments, enum values and descriptions, best first. */
export function searchSchema(index: SchemaIndex, text: string, limit = 60): SearchEntry[] {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  const words = q.split(/\s+/);
  const scored: { e: SearchEntry; score: number }[] = [];
  for (const e of index.entries) {
    const name = (e.argument ?? e.field ?? e.typeName).toLowerCase();
    const label = e.label.toLowerCase();
    const desc = e.description?.toLowerCase() ?? '';
    if (!words.every((w) => label.includes(w) || desc.includes(w))) continue;
    let score = 0;
    if (name === q) score += 100;
    else if (name.startsWith(q)) score += 60;
    else if (label.includes(q)) score += 30;
    else score += 5;
    if (e.kind === 'type') score += 15;
    else if (e.kind === 'field' && index.roots.some((r) => r.typeName === e.typeName)) score += 12;
    if (e.deprecated) score -= 20;
    score -= Math.min(10, e.label.length / 10);
    scored.push({ e, score });
  }
  scored.sort((a, b) => b.score - a.score || a.e.label.localeCompare(b.e.label));
  return scored.slice(0, limit).map((s) => s.e);
}

/** "Used by", sorted: where a type is returned, expected as an argument or input, implemented, a member. */
export function usedByOf(index: SchemaIndex, typeName: string): UsedBy[] {
  const order: UsedByKind[] = ['returns', 'argument', 'inputField', 'implements', 'member'];
  return [...(index.usedBy.get(typeName) ?? [])].sort(
    (a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.typeName.localeCompare(b.typeName) || (a.field ?? '').localeCompare(b.field ?? ''),
  );
}

/** Counts for the gate and the overview. */
export function schemaCounts(index: SchemaIndex): { types: number; queries: number; mutations: number; subscriptions: number } {
  const count = (k: RootKind): number => index.roots.find((r) => r.kind === k)?.fields.length ?? 0;
  return { types: index.types.length, queries: count('query'), mutations: count('mutation'), subscriptions: count('subscription') };
}

/** Counts from an introspection's JSON without building the schema (main's probe). */
export function introspectionCounts(data: unknown): { types: number; queries: number; mutations: number; subscriptions: number } | null {
  const d = introspectionData(data);
  if (!d) return null;
  const s = d.__schema;
  const fieldsOf = (name: string | undefined): number => {
    if (!name) return 0;
    const t = s.types.find((x) => x.name === name);
    return t && 'fields' in t && Array.isArray(t.fields) ? t.fields.length : 0;
  };
  return {
    types: s.types.filter((t) => !builtIn(t.name)).length,
    queries: fieldsOf(s.queryType?.name),
    mutations: fieldsOf(s.mutationType?.name ?? undefined),
    subscriptions: fieldsOf(s.subscriptionType?.name ?? undefined),
  };
}
