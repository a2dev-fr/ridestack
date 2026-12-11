// The GraphQL tab's sidebar (decision 8A): the three lines, Queries, Mutations, Subscriptions
// (whatever the schema names its roots), then the types by kind; a filter, Deprecated and Relay.
// A field opens its page; its + puts it in the operation at the counter.
import { memo, useMemo, useState } from 'react';
import { Button, Input, ToggleButton, Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Add16Regular, ChevronDown12Regular, ChevronRight12Regular, Search16Regular } from '@fluentui/react-icons';
import type { GraphqlSavedOperation } from '../../../shared/types';
import type { RootKind, SchemaIndex } from '../../../shared/gqlSchema';
import { Shimmer } from './GraphqlParts';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', minHeight: 0, height: '100%', borderRight: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground2 },
  tools: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '8px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}` },
  chips: { display: 'flex', gap: '4px', flexWrap: 'wrap' },
  list: { flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', padding: '4px 0 12px' },
  section: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    width: '100%',
    boxSizing: 'border-box',
    padding: '6px 10px',
    border: 'none',
    background: 'transparent',
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
    cursor: 'pointer',
    textAlign: 'left',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
  },
  count: { marginLeft: 'auto', fontWeight: tokens.fontWeightRegular, color: tokens.colorNeutralForeground3, fontVariantNumeric: 'tabular-nums' },
  row: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    width: '100%',
    boxSizing: 'border-box',
    minHeight: '26px',
    padding: '0 8px 0 26px',
    border: 'none',
    background: 'transparent',
    color: tokens.colorNeutralForeground1,
    fontSize: tokens.fontSizeBase200,
    cursor: 'pointer',
    textAlign: 'left',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
    ':hover .gq-add': { visibility: 'visible' },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '-2px' },
  },
  picked: { backgroundColor: tokens.colorSubtleBackgroundSelected, boxShadow: `inset 3px 0 0 ${tokens.colorCompoundBrandStroke}` },
  name: { fontFamily: tokens.fontFamilyMonospace, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  type: { color: tokens.colorNeutralForeground3, fontFamily: tokens.fontFamilyMonospace, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flexShrink: 1, minWidth: 0 },
  deprecated: { textDecoration: 'line-through', color: tokens.colorNeutralForeground3 },
  add: { visibility: 'hidden', marginLeft: 'auto', flexShrink: 0 },
  empty: { padding: '8px 26px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  kind: { padding: '6px 10px 2px 26px', fontSize: '11px', color: tokens.colorNeutralForeground3, textTransform: 'uppercase', letterSpacing: '0.04em' },
});

const LINE: Record<RootKind, string> = { query: 'Queries', mutation: 'Mutations', subscription: 'Subscriptions' };
const KIND_ORDER = ['object', 'interface', 'union', 'enum', 'input', 'input (@oneOf)', 'scalar'];
const KIND_LABEL: Record<string, string> = { object: 'Objects', interface: 'Interfaces', union: 'Unions', enum: 'Enums', input: 'Inputs', 'input (@oneOf)': 'Inputs (@oneOf)', scalar: 'Scalars' };

interface Props {
  index: SchemaIndex | null;
  reading: boolean;
  /** The type page open ("Order"), to mark it. */
  openType: string | null;
  onOpenType: (type: string, field?: string) => void;
  onAdd: (kind: RootKind, field: string) => void;
  onSearch: () => void;
  width: number;
  /** The connection's saved operations (14A), after the types. */
  saved: GraphqlSavedOperation[];
  onOpenSaved: (op: GraphqlSavedOperation) => void;
  onDeleteSaved: (op: GraphqlSavedOperation) => void;
}

export const GraphqlSidebar = memo(function GraphqlSidebar({ index, reading, openType, onOpenType, onAdd, onSearch, width, saved, onOpenSaved, onDeleteSaved }: Props) {
  const styles = useStyles();
  const [filter, setFilter] = useState('');
  const [deprecatedOnly, setDeprecatedOnly] = useState(false);
  const [relayOnly, setRelayOnly] = useState(false);
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set(['types']));
  const toggle = (id: string): void =>
    setClosed((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const q = filter.trim().toLowerCase();
  const deprecatedTypes = useMemo(() => new Set(index?.entries.filter((e) => e.deprecated).map((e) => e.typeName) ?? []), [index]);
  const relayTypes = useMemo(() => {
    if (!index) return new Set<string>();
    const set = new Set<string>([...index.connections.keys(), ...index.connections.values()]);
    for (const u of index.usedBy.get('Node') ?? []) if (u.kind === 'implements') set.add(u.typeName);
    if (index.relayNode) set.add('Node');
    set.add('PageInfo');
    return set;
  }, [index]);

  if (!index) {
    return (
      <div className={styles.root} style={{ width: `min(${width}px, 100%)` }}>
        <div className={styles.tools}>
          <Input size="small" disabled value="" placeholder="Filter fields and types" contentBefore={<Search16Regular />} />
        </div>
        <div className={styles.list}>{reading ? <Shimmer rows={10} /> : <div className={styles.empty}>No schema yet.</div>}</div>
      </div>
    );
  }

  const types = index.types.filter(
    (t) => !index.roots.some((r) => r.typeName === t.name) && (!q || t.name.toLowerCase().includes(q)) && (!deprecatedOnly || deprecatedTypes.has(t.name)) && (!relayOnly || relayTypes.has(t.name)),
  );
  const byKind = KIND_ORDER.map((k) => ({ kind: k, list: types.filter((t) => t.kind === k) })).filter((g) => g.list.length);

  return (
    <div className={styles.root} style={{ width: `min(${width}px, 100%)` }}>
      <div className={styles.tools}>
        <Input size="small" value={filter} onChange={(_, d) => setFilter(d.value)} placeholder="Filter fields and types" contentBefore={<Search16Regular />} aria-label="Filter fields and types" />
        <div className={styles.chips}>
          <ToggleButton size="small" checked={deprecatedOnly} onClick={() => setDeprecatedOnly((v) => !v)}>
            Deprecated{index.deprecatedCount ? ` ${index.deprecatedCount}` : ''}
          </ToggleButton>
          {(index.relayNode || index.connections.size > 0) && (
            <ToggleButton size="small" checked={relayOnly} onClick={() => setRelayOnly((v) => !v)}>
              Relay
            </ToggleButton>
          )}
          <Button size="small" appearance="subtle" icon={<Search16Regular />} onClick={onSearch}>
            Ctrl Shift F
          </Button>
        </div>
      </div>
      <div className={styles.list} role="tree" aria-label="Schema">
        {index.roots.map((line) => {
          const fields = line.fields.filter((f) => (!q || f.name.toLowerCase().includes(q)) && (!deprecatedOnly || f.deprecated) && (!relayOnly || /Connection!?$|^Node!?$/.test(f.type) || f.name === 'node'));
          const open = !closed.has(line.kind);
          return (
            <div key={line.kind} role="group">
              <button type="button" className={styles.section} aria-expanded={open} onClick={() => toggle(line.kind)}>
                {open ? <ChevronDown12Regular /> : <ChevronRight12Regular />}
                {LINE[line.kind]}
                {line.typeName !== { query: 'Query', mutation: 'Mutation', subscription: 'Subscription' }[line.kind] && <span style={{ textTransform: 'none' }}>· {line.typeName}</span>}
                <span className={styles.count}>{q || deprecatedOnly || relayOnly ? `${fields.length} / ${line.fields.length}` : line.fields.length}</span>
              </button>
              {open &&
                fields.map((f) => (
                  <div
                    key={f.name}
                    role="treeitem"
                    tabIndex={0}
                    className={mergeClasses(styles.row, openType === line.typeName && styles.picked)}
                    title={f.deprecated ? 'Deprecated' : f.description}
                    onClick={() => onOpenType(line.typeName, f.name)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') onOpenType(line.typeName, f.name);
                      if (e.key === '+' || (e.key === 'Enter' && e.altKey)) onAdd(line.kind, f.name);
                    }}
                  >
                    <span className={mergeClasses(styles.name, f.deprecated && styles.deprecated)}>{f.name}</span>
                    <span className={styles.type}>{f.type}</span>
                    {line.kind !== 'subscription' && (
                      <Tooltip content={`Put ${f.name} in the operation`} relationship="label">
                        <Button
                          className={mergeClasses(styles.add, 'gq-add')}
                          size="small"
                          appearance="subtle"
                          icon={<Add16Regular />}
                          onClick={(e) => {
                            e.stopPropagation();
                            onAdd(line.kind, f.name);
                          }}
                        />
                      </Tooltip>
                    )}
                  </div>
                ))}
              {open && !fields.length && <div className={styles.empty}>{line.fields.length ? 'None matches.' : 'None.'}</div>}
            </div>
          );
        })}
        <div role="group">
          <button type="button" className={styles.section} aria-expanded={!closed.has('types')} onClick={() => toggle('types')}>
            {closed.has('types') ? <ChevronRight12Regular /> : <ChevronDown12Regular />}
            Types
            <span className={styles.count}>{types.length}</span>
          </button>
          {!closed.has('types') &&
            byKind.map((g) => (
              <div key={g.kind}>
                <div className={styles.kind}>{KIND_LABEL[g.kind] ?? g.kind}</div>
                {g.list.map((t) => (
                  <div
                    key={t.name}
                    role="treeitem"
                    tabIndex={0}
                    className={mergeClasses(styles.row, openType === t.name && styles.picked)}
                    title={t.description}
                    onClick={() => onOpenType(t.name)}
                    onKeyDown={(e) => e.key === 'Enter' && onOpenType(t.name)}
                  >
                    <span className={styles.name}>{t.name}</span>
                  </div>
                ))}
              </div>
            ))}
        </div>
        <div role="group">
          <button type="button" className={styles.section} aria-expanded={!closed.has('saved')} onClick={() => toggle('saved')}>
            {closed.has('saved') ? <ChevronRight12Regular /> : <ChevronDown12Regular />}
            Saved
            <span className={styles.count}>{saved.length}</span>
          </button>
          {!closed.has('saved') && saved.length === 0 && <div className={styles.kind}>Ctrl S at the counter saves the operation here.</div>}
          {!closed.has('saved') &&
            saved.map((o) => (
              <div
                key={o.id}
                role="treeitem"
                tabIndex={0}
                className={styles.row}
                title={`${o.query.replace(/\s+/g, ' ').slice(0, 200)}
Updated ${new Date(o.updatedAt).toLocaleString()} · Delete: take it out`}
                onClick={() => onOpenSaved(o)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onOpenSaved(o);
                  if (e.key === 'Delete') onDeleteSaved(o);
                }}
              >
                <span className={styles.name}>{o.name}</span>
              </div>
            ))}
        </div>
      </div>
    </div>
  );
});
