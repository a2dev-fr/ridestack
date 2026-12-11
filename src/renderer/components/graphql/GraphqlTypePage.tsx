// A type's page (decision 8A): its fields and their arguments with defaults, the interfaces it
// implements and its implementations, a union's members, an enum's values, an input's fields (and
// @oneOf), a scalar's specifiedBy, deprecations with their reason, Relay recognized, and "Used by":
// where the type is returned, expected as an argument, implemented, a member. "@directives" lists
// the schema's directives.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Link, Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Add16Regular, ArrowLeft16Regular, Table16Regular } from '@fluentui/react-icons';
import {
  getNamedType,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isObjectType,
  isScalarType,
  isUnionType,
  type GraphQLArgument,
  type GraphQLNamedType,
  type GraphQLSchema,
} from 'graphql';
import { defaultOf } from '../../../shared/gqlArgs';
import { connectionNode, kindOf, usedByOf, type RootKind, type SchemaIndex } from '../../../shared/gqlSchema';

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 20px 32px', display: 'flex', flexDirection: 'column', gap: '16px' },
  head: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' },
  name: { fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold, fontFamily: tokens.fontFamilyMonospace },
  desc: { color: tokens.colorNeutralForeground2, whiteSpace: 'pre-wrap', maxWidth: '900px' },
  section: { display: 'flex', flexDirection: 'column', gap: '6px' },
  h: { fontSize: tokens.fontSizeBase300, fontWeight: tokens.fontWeightSemibold, margin: 0 },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: tokens.fontSizeBase200 },
  th: { textAlign: 'left', fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground3, padding: '4px 8px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  td: { padding: '5px 8px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, verticalAlign: 'top' },
  focus: { backgroundColor: tokens.colorBrandBackground2 },
  mono: { fontFamily: tokens.fontFamilyMonospace },
  deprecated: { textDecoration: 'line-through', color: tokens.colorNeutralForeground3 },
  reason: { color: tokens.colorPaletteMarigoldForeground1, fontSize: '11px' },
  muted: { color: tokens.colorNeutralForeground3 },
  chips: { display: 'flex', gap: '6px', flexWrap: 'wrap' },
  arg: { display: 'block' },
  addCell: { width: '1%', whiteSpace: 'nowrap' },
});

interface Props {
  schema: GraphQLSchema;
  index: SchemaIndex;
  typeName: string;
  field?: string;
  onOpen: (type: string, field?: string) => void;
  onBack?: () => void;
  onAdd?: (kind: RootKind, field: string) => void;
  /** Lot ⑤ (15A): the type's table in the database behind the API (a database is linked). */
  onOpenTable?: (type: string) => void;
  /** Lot ⑤ (22A): the fields' requests in production, read in the registry (one is linked). */
  usage?: (type: string, fields: string[]) => Promise<Record<string, number>>;
}

function TypeLink({ type, onOpen }: { type: string; onOpen: (t: string) => void }) {
  // "[Order!]!": the named type is the link, the wrapping stays text.
  const m = /^([[\]!]*)(\w+)([[\]!]*)$/.exec(type.replace(/\s/g, '')) ?? ['', '', type, ''];
  const lead = type.slice(0, type.indexOf(m[2]));
  const tail = type.slice(type.indexOf(m[2]) + m[2].length);
  return (
    <span style={{ fontFamily: 'var(--fontFamilyMonospace)' }}>
      {lead}
      <Link inline onClick={() => onOpen(m[2])}>
        {m[2]}
      </Link>
      {tail}
    </span>
  );
}

function Args({ args, onOpen }: { args: readonly GraphQLArgument[]; onOpen: (t: string) => void }) {
  const styles = useStyles();
  if (!args.length) return null;
  return (
    <>
      {args.map((a) => (
        <span key={a.name} className={styles.arg} title={a.description ?? undefined}>
          <span className={mergeClasses(styles.mono, a.deprecationReason != null && styles.deprecated)}>{a.name}</span>: <TypeLink type={String(a.type)} onOpen={onOpen} />
          {defaultOf(a) !== undefined && <span className={styles.muted}> = {JSON.stringify(defaultOf(a))}</span>}
          {a.deprecationReason != null && <span className={styles.reason}> deprecated: {a.deprecationReason || 'no reason given'}</span>}
        </span>
      ))}
    </>
  );
}

const USED: Record<string, string> = { returns: 'Returned by', argument: 'Expected as an argument by', inputField: 'A field of the input', implements: 'Implemented by', member: 'A member of' };

export function GraphqlTypePage({ schema, index, typeName, field, onOpen, onBack, onAdd, onOpenTable, usage }: Props) {
  const styles = useStyles();
  const focusRow = useRef<HTMLTableRowElement | null>(null);
  useEffect(() => {
    focusRow.current?.scrollIntoView({ block: 'center' });
  }, [typeName, field]);
  const rootKind = index.roots.find((r) => r.typeName === typeName)?.kind;
  const type: GraphQLNamedType | undefined = typeName === '@directives' ? undefined : (schema.getType(typeName) ?? undefined);
  const usedBy = useMemo(() => (type ? usedByOf(index, type.name) : []), [index, type]);
  // The registry's use in production, beside Used by (22A): read when the page opens.
  const [used, setUsed] = useState<{ type: string; counts: Record<string, number> | null; error?: string } | null>(null);
  useEffect(() => {
    if (!usage || !type || !(isObjectType(type) || isInterfaceType(type))) return;
    let live = true;
    const name = type.name;
    usage(name, Object.keys(type.getFields())).then(
      (counts) => live && setUsed({ type: name, counts }),
      (err: unknown) => live && setUsed({ type: name, counts: null, error: (err as Error).message }),
    );
    return () => {
      live = false;
    };
  }, [usage, type]);
  const counts = used?.type === type?.name ? used?.counts : null;

  if (typeName === '@directives') {
    return (
      <div className={styles.root}>
        <div className={styles.head}>
          {onBack && <Button size="small" appearance="subtle" icon={<ArrowLeft16Regular />} onClick={onBack} aria-label="Back" />}
          <span className={styles.name}>Directives</span>
        </div>
        <table className={styles.table}>
          <thead>
            <tr>
              <th className={styles.th}>Directive</th>
              <th className={styles.th}>Arguments</th>
              <th className={styles.th}>Where</th>
            </tr>
          </thead>
          <tbody>
            {schema.getDirectives().map((d) => (
              <tr key={d.name}>
                <td className={mergeClasses(styles.td, styles.mono)} title={d.description ?? undefined}>
                  @{d.name}
                  {d.isRepeatable && <span className={styles.muted}> repeatable</span>}
                </td>
                <td className={styles.td}>
                  <Args args={d.args} onOpen={(t) => onOpen(t)} />
                </td>
                <td className={mergeClasses(styles.td, styles.muted)}>{d.locations.join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (!type) {
    return (
      <div className={styles.root}>
        <span className={styles.muted}>The schema has no type {typeName}.</span>
      </div>
    );
  }

  const relayNode = connectionNode(type);
  const implementsNode = (isObjectType(type) || isInterfaceType(type)) && type.getInterfaces().some((i) => i.name === 'Node');

  return (
    <div className={styles.root}>
      <div className={styles.head}>
        {onBack && <Button size="small" appearance="subtle" icon={<ArrowLeft16Regular />} onClick={onBack} aria-label="Back" />}
        <span className={styles.name}>{type.name}</span>
        <Badge appearance="tint" size="small">
          {rootKind ? { query: 'Queries', mutation: 'Mutations', subscription: 'Subscriptions' }[rootKind] : kindOf(type)}
        </Badge>
        {relayNode && (
          <Badge appearance="tint" color="brand" size="small">
            Relay connection of {relayNode}
          </Badge>
        )}
        {implementsNode && (
          <Badge appearance="tint" color="brand" size="small">
            Node: node(id:) finds it
          </Badge>
        )}
        {onOpenTable && !rootKind && isObjectType(type) && (
          <Button size="small" icon={<Table16Regular />} onClick={() => onOpenTable(type.name)}>
            Open the table
          </Button>
        )}
        {used?.type === type.name && used.error && <span className={styles.muted}>Production use unread: {used.error}</span>}
      </div>
      {type.description && <div className={styles.desc}>{type.description}</div>}

      {(isObjectType(type) || isInterfaceType(type)) && (
        <section className={styles.section}>
          <h3 className={styles.h}>Fields</h3>
          <table className={styles.table}>
            <thead>
              <tr>
                <th className={styles.th}>Field</th>
                <th className={styles.th}>Arguments</th>
                <th className={styles.th}>Type</th>
                <th className={styles.th}>Description</th>
                {counts && (
                  <th className={styles.th} title="Requests in production over the last 7 days, from the API’s registry">
                    In production
                  </th>
                )}
                {rootKind && rootKind !== 'subscription' && onAdd && <th className={styles.th} />}
              </tr>
            </thead>
            <tbody>
              {Object.values(type.getFields()).map((f) => {
                const focused = f.name === field;
                return (
                  <tr key={f.name} ref={focused ? focusRow : undefined} className={focused ? styles.focus : undefined}>
                    <td className={mergeClasses(styles.td, styles.mono, f.deprecationReason != null && styles.deprecated)}>{f.name}</td>
                    <td className={styles.td}>
                      <Args args={f.args} onOpen={(t) => onOpen(t)} />
                    </td>
                    <td className={styles.td}>
                      <TypeLink type={String(f.type)} onOpen={(t) => onOpen(t)} />
                    </td>
                    <td className={styles.td}>
                      {f.description && <span className={styles.desc}>{f.description}</span>}
                      {f.deprecationReason != null && <div className={styles.reason}>Deprecated: {f.deprecationReason || 'no reason given'}</div>}
                    </td>
                    {counts && <td className={mergeClasses(styles.td, styles.mono)}>{counts[f.name] === undefined ? '—' : counts[f.name].toLocaleString()}</td>}
                    {rootKind && rootKind !== 'subscription' && onAdd && (
                      <td className={mergeClasses(styles.td, styles.addCell)}>
                        <Tooltip content={`Put ${f.name} in the operation`} relationship="label">
                          <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => onAdd(rootKind, f.name)} />
                        </Tooltip>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      {(isObjectType(type) || isInterfaceType(type)) && type.getInterfaces().length > 0 && (
        <section className={styles.section}>
          <h3 className={styles.h}>Implements</h3>
          <div className={styles.chips}>
            {type.getInterfaces().map((i) => (
              <Link key={i.name} onClick={() => onOpen(i.name)}>
                {i.name}
              </Link>
            ))}
          </div>
        </section>
      )}

      {(isInterfaceType(type) || isUnionType(type)) && (
        <section className={styles.section}>
          <h3 className={styles.h}>{isUnionType(type) ? 'Members' : 'Implementations'}</h3>
          <div className={styles.chips}>
            {schema.getPossibleTypes(type).map((t) => (
              <Link key={t.name} onClick={() => onOpen(t.name)}>
                {t.name}
              </Link>
            ))}
          </div>
        </section>
      )}

      {isEnumType(type) && (
        <section className={styles.section}>
          <h3 className={styles.h}>Values</h3>
          <table className={styles.table}>
            <tbody>
              {type.getValues().map((v) => (
                <tr key={v.name} ref={v.name === field ? focusRow : undefined} className={v.name === field ? styles.focus : undefined}>
                  <td className={mergeClasses(styles.td, styles.mono, v.deprecationReason != null && styles.deprecated)}>{v.name}</td>
                  <td className={styles.td}>
                    {v.description}
                    {v.deprecationReason != null && <div className={styles.reason}>Deprecated: {v.deprecationReason || 'no reason given'}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {isInputObjectType(type) && (
        <section className={styles.section}>
          <h3 className={styles.h}>Input fields</h3>
          {type.isOneOf && <span className={styles.muted}>@oneOf: exactly one of these fields, never null.</span>}
          <table className={styles.table}>
            <tbody>
              {Object.values(type.getFields()).map((f) => (
                <tr key={f.name} ref={f.name === field ? focusRow : undefined} className={f.name === field ? styles.focus : undefined}>
                  <td className={mergeClasses(styles.td, styles.mono, f.deprecationReason != null && styles.deprecated)}>{f.name}</td>
                  <td className={styles.td}>
                    <TypeLink type={String(f.type)} onOpen={(t) => onOpen(t)} />
                    {defaultOf(f) !== undefined && <span className={styles.muted}> = {JSON.stringify(defaultOf(f))}</span>}
                  </td>
                  <td className={styles.td}>
                    {f.description}
                    {f.deprecationReason != null && <div className={styles.reason}>Deprecated: {f.deprecationReason || 'no reason given'}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {isScalarType(type) && (
        <section className={styles.section}>
          <h3 className={styles.h}>Scalar</h3>
          <span className={styles.muted}>{type.specifiedByURL ? `Specified by ${type.specifiedByURL}` : 'No specification given (specifiedByURL).'}</span>
        </section>
      )}

      <section className={styles.section}>
        <h3 className={styles.h}>Used by</h3>
        {usedBy.length === 0 ? (
          <span className={styles.muted}>Nothing in the schema uses {type.name}.</span>
        ) : (
          <table className={styles.table}>
            <tbody>
              {usedBy.map((u, i) => (
                <tr key={i}>
                  <td className={mergeClasses(styles.td, styles.muted)}>{USED[u.kind]}</td>
                  <td className={mergeClasses(styles.td, styles.mono)}>
                    <Link inline onClick={() => onOpen(u.typeName, u.field)}>
                      {u.typeName}
                      {u.field ? `.${u.field}` : ''}
                      {u.argument ? `(${u.argument})` : ''}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {(isObjectType(type) || isInterfaceType(type)) && relayNode && (
        <span className={styles.muted}>
          Load all pages follows its pageInfo: ask for pageInfo {'{'} hasNextPage endCursor {'}'} and give the field an after: $after argument. Each item is a{' '}
          <Link inline onClick={() => onOpen(getNamedType(schema.getType(relayNode) ?? type).name)}>
            {relayNode}
          </Link>
          .
        </span>
      )}
    </div>
  );
}
