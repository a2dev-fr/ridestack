// The SQL tab's left panel (decisions 2A, 16A): a Fluent tree of the server's databases ›
// Tables, Views, Procedures, Functions › each object; a table always unfolds on its columns,
// read when it opens, with a shimmer meanwhile. Arrows move, → opens, ← closes, Enter shows.
// Lot 5: the server's Activity and Health under the Overview. Lot 6: each database's message
// tables (NServiceBus, MassTransit, pgmq), found by their columns, open as the tab's queues.
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Button,
  Input,
  Menu,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Skeleton,
  SkeletonItem,
  Spinner,
  Tree,
  TreeItem,
  TreeItemLayout,
  makeStyles,
  mergeClasses,
  tokens,
  type TreeItemValue,
  type TreeOpenChangeData,
} from '@fluentui/react-components';
import {
  Code16Regular,
  Copy16Regular,
  Database16Regular,
  Dismiss16Regular,
  Eye16Regular,
  Filter16Regular,
  Grid16Regular,
  Key16Regular,
  MathFormula16Regular,
  Search16Regular,
  Table16Regular,
  Column16Regular,
  WindowConsole20Regular,
  Pulse20Regular,
  HeartPulse20Regular,
  MailInbox16Regular,
  ErrorCircle16Regular,
} from '@fluentui/react-icons';
import type { EntityNode, SqlColumn, SqlDatabase, SqlEngine, SqlMessageQueue, SqlObject, SqlObjectKind } from '../../../shared/types';
import { buildSelectPreviewSql, quoteIdent } from '../../../shared/sqlPaging';
import {
  matchesDatabaseName,
  matchObjects,
  parseFilterTokens,
  rankDatabasesForScan,
  type ObjectMatches,
} from './sqlServerSearch';
import { shortCount, useSqlObjects, useSqlTab, type ObjectsState, type SqlSelection } from './useSql';

const useStyles = makeStyles({
  root: {
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    height: '100%',
    backgroundColor: tokens.colorNeutralBackground2,
    borderRight: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  head: { padding: '10px 10px 4px', display: 'flex', flexDirection: 'column', gap: '4px' },
  clearBtn: { minWidth: '20px', width: '20px', height: '20px', padding: 0 },
  scanBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '6px',
    padding: '2px 2px 0',
    fontSize: tokens.fontSizeBase100,
    color: tokens.colorNeutralForeground3,
  },
  scanText: { display: 'inline-flex', alignItems: 'center', gap: '6px', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  scanBtn: { minWidth: 0, height: '20px', padding: '0 6px', fontSize: tokens.fontSizeBase100 },
  emptyFilter: { padding: '14px 10px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, display: 'flex', flexDirection: 'column', gap: '8px', alignItems: 'flex-start' },
  list: { flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', scrollbarGutter: 'stable', padding: '2px 6px 8px' },
  section: {
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: '0.02em',
    textTransform: 'uppercase',
    color: tokens.colorNeutralForeground3,
  },
  count: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, fontVariantNumeric: 'tabular-nums' },
  layout: { borderRadius: tokens.borderRadiusMedium, position: 'relative' },
  selected: {
    backgroundColor: tokens.colorSubtleBackgroundSelected,
    fontWeight: tokens.fontWeightSemibold,
    '::before': {
      content: '""',
      position: 'absolute',
      left: 0,
      top: '50%',
      width: '3px',
      height: '16px',
      marginTop: '-8px',
      borderRadius: tokens.borderRadiusCircular,
      backgroundColor: tokens.colorCompoundBrandStroke,
    },
    '& .fui-TreeItemLayout__iconBefore': { color: tokens.colorCompoundBrandForeground1 },
  },
  icon: { color: tokens.colorNeutralForeground3 },
  errorIcon: { color: tokens.colorPaletteRedForeground1 },
  errorCount: { color: tokens.colorPaletteRedForeground1, fontWeight: tokens.fontWeightSemibold },
  key: { color: tokens.colorPaletteMarigoldForeground1 },
  name: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  schema: { color: tokens.colorNeutralForeground3 },
  column: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
  type: { fontFamily: tokens.fontFamilyMonospace, fontSize: '11px', color: tokens.colorNeutralForeground3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '120px', display: 'inline-block' },
  skeleton: { width: '100%', padding: '6px 4px' },
  skeletonMain: { flex: 1, minWidth: 0 },
  note: { padding: '4px 8px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  current: { fontSize: '10px', color: tokens.colorNeutralForeground3, marginLeft: '6px' },
  foot: {
    display: 'flex',
    alignItems: 'center',
    height: '36px',
    padding: '0 14px',
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
  },
});

const FOLDERS: { kind: SqlObjectKind; label: string }[] = [
  { kind: 'table', label: 'Tables' },
  { kind: 'view', label: 'Views' },
  { kind: 'procedure', label: 'Procedures' },
  { kind: 'function', label: 'Functions' },
];

export function objectIcon(kind: SqlObjectKind): ReactNode {
  return kind === 'table' ? <Table16Regular /> : kind === 'view' ? <Eye16Regular /> : kind === 'procedure' ? <Code16Regular /> : <MathFormula16Regular />;
}

/** PostgreSQL's long type names, short as psql's \d writes them: varchar(20), timestamptz. */
export function shortType(type: string): string {
  return type
    .replace(/^character varying/, 'varchar')
    .replace(/^character\b/, 'char')
    .replace(/^timestamp(\(\d\))? with time zone$/, 'timestamptz$1')
    .replace(/^timestamp(\(\d\))? without time zone$/, 'timestamp$1')
    .replace(/^time(\(\d\))? with time zone$/, 'timetz$1')
    .replace(/^double precision$/, 'float8');
}

function ReadingRows({ id, widths }: { id: string; widths: number[] }) {
  const styles = useStyles();
  return (
    <>
      {widths.map((w, i) => (
        <TreeItem key={i} itemType="leaf" value={`skeleton:${id}:${i}`} aria-busy="true">
          <TreeItemLayout main={{ className: styles.skeletonMain }}>
            <Skeleton aria-label="Reading" className={styles.skeleton} style={{ width: `${w}%` }}>
              <SkeletonItem shape="rectangle" size={16} />
            </Skeleton>
          </TreeItemLayout>
        </TreeItem>
      ))}
    </>
  );
}

/** A table's columns, read when it opens. */
function Columns({ database, schema, name }: { database: string; schema: string; name: string }) {
  const styles = useStyles();
  const { table } = useSqlTab();
  const [columns, setColumns] = useState<SqlColumn[] | null | 'failed'>(null);
  useEffect(() => {
    let live = true;
    table(database, schema, name).then(
      (d) => live && setColumns(d.columns),
      () => live && setColumns('failed'),
    );
    return () => {
      live = false;
    };
  }, [table, database, schema, name]);
  if (columns === null) return <ReadingRows id={`${database}.${schema}.${name}`} widths={[64, 52, 58]} />;
  if (columns === 'failed') {
    return (
      <TreeItem itemType="leaf" value={`colerr:${database}:${schema}.${name}`}>
        <TreeItemLayout>
          <span className={styles.note}>Couldn’t read its columns</span>
        </TreeItemLayout>
      </TreeItem>
    );
  }
  return (
    <>
      {columns.map((c) => (
        <TreeItem key={c.name} itemType="leaf" value={`col:${database}:${schema}.${name}.${c.name}`}>
          <TreeItemLayout
            className={styles.layout}
            iconBefore={<span className={c.primaryKey ? styles.key : styles.icon}>{c.primaryKey ? <Key16Regular /> : <Column16Regular />}</span>}
            aside={<span className={styles.type}>{shortType(c.type)}{c.nullable ? '' : ' ·'}</span>}
          >
            <span className={mergeClasses(styles.name, styles.column)} data-copy-value={c.name} data-copy-what="Column name" title={`${c.name} ${c.type}${c.nullable ? ' NULL' : ' NOT NULL'}`}>
              {c.name}
            </span>
          </TreeItemLayout>
        </TreeItem>
      ))}
    </>
  );
}

/** The tab's queues, for a database's message tables (lot 6). */
export interface SqlTreeQueues {
  /** The queue open, by id. */
  selectedId: string | null;
  open: (node: EntityNode) => void;
  /** The counts the tab's broker views read last (fresher than the tree's). */
  nodes: EntityNode[] | null;
  /** The tab's broker views list them again (a database's tables found for the first time). */
  relist: () => void;
  /** The tree's refresh counter: the catalogs are read for message tables once per Refresh. */
  generation: number;
}

type QueuesState = { state: 'reading' } | { state: 'read'; queues: SqlMessageQueue[] } | { state: 'failed' };

/** A database's message tables, read when the database opens. */
const MessageTables = memo(function MessageTables({
  database,
  queues,
  onShowTable,
  onCopy,
  onMissing,
}: {
  database: string;
  queues: SqlTreeQueues;
  onShowTable: (database: string, q: SqlMessageQueue) => void;
  onCopy: (text: string, what: string) => void;
  /** Found tables the tab's views don't list: asked for once each, by the tree. */
  onMissing: (ids: string[]) => void;
}) {
  const styles = useStyles();
  const { runOp } = useSqlTab();
  const [state, setState] = useState<QueuesState>({ state: 'reading' });
  const { nodes, generation } = queues;
  const fresh = useMemo(() => new Map((nodes ?? []).map((n) => [n.id, n])), [nodes]);
  const [reads, setReads] = useState(0);
  useEffect(() => {
    let live = true;
    runOp({ verb: 'Checking message tables', label: database }, (opApi) => opApi.sqlMessageTables(database, generation)).then(
      (r) => live && setState({ state: 'read', queues: r.queues }),
      () => live && setState({ state: 'failed' }),
    );
    return () => {
      live = false;
    };
  }, [runOp, database, reads, generation]);
  // Tables the tab's views don't list yet: they list again (counts, receipts).
  const found = state.state === 'read' ? state.queues : null;
  const missing = useMemo(() => (found && nodes !== null ? found.filter((q) => !fresh.has(q.node.id)).map((q) => q.node.id) : []), [found, nodes, fresh]);
  useEffect(() => {
    if (missing.length > 0) onMissing(missing);
  }, [missing, onMissing]);
  if (state.state === 'reading') return <ReadingRows id={`mq:${database}`} widths={[50]} />;
  if (state.state === 'failed') {
    return (
      <TreeItem itemType="leaf" value={`mqerr:${database}`}>
        <TreeItemLayout onClick={() => setReads((r) => r + 1)}>
          <span className={styles.note}>Couldn’t look for message tables: click to try again</span>
        </TreeItemLayout>
      </TreeItem>
    );
  }
  if (state.queues.length === 0) return null;
  const fv = `mq:${database}`;
  return (
    <TreeItem itemType="branch" value={fv}>
      <TreeItemLayout aside={<span className={styles.count}>{state.queues.length}</span>}>
        <span className={styles.section}>Message tables</span>
      </TreeItemLayout>
      <Tree>
        {state.queues.map((q) => {
          const node = fresh.get(q.node.id) ?? q.node;
          const count = node.counts?.active;
          const error = node.role === 'dead-letter';
          return (
            <Menu key={q.node.id} openOnContext>
              <MenuTrigger disableButtonEnhancement>
                <TreeItem itemType="leaf" value={`q:${q.node.id}`}>
                  <TreeItemLayout
                    className={mergeClasses(styles.layout, queues.selectedId === q.node.id && styles.selected)}
                    iconBefore={<span className={error ? styles.errorIcon : styles.icon}>{error ? <ErrorCircle16Regular /> : <MailInbox16Regular />}</span>}
                    aside={count !== undefined ? <span className={mergeClasses(styles.count, error && count > 0 && styles.errorCount)}>{shortCount(count)}</span> : undefined}
                    onClick={() => queues.open(node)}
                  >
                    <span className={styles.name} title={`${q.kind}: ${q.table}. Opens as a queue: read without taking its messages.`}>
                      {q.node.name}
                    </span>
                  </TreeItemLayout>
                </TreeItem>
              </MenuTrigger>
              <MenuPopover>
                <MenuList>
                  <MenuItem icon={<MailInbox16Regular />} onClick={() => queues.open(node)}>
                    Open as a queue
                  </MenuItem>
                  <MenuItem icon={<Table16Regular />} onClick={() => onShowTable(database, q)}>
                    Show as a table
                  </MenuItem>
                  <MenuItem icon={<Copy16Regular />} onClick={() => onCopy(q.table, 'the table’s name')}>
                    Copy the table’s name
                  </MenuItem>
                </MenuList>
              </MenuPopover>
            </Menu>
          );
        })}
      </Tree>
    </TreeItem>
  );
});

const objectValue = (database: string, o: SqlObject): string => `o:${database}:${o.kind}:${o.schema}.${o.name}`;

interface ObjectRowProps {
  database: string;
  o: SqlObject;
  engine: SqlEngine;
  /** A table or view whose columns are shown. */
  open: boolean;
  selected: boolean;
  onSelect: (s: SqlSelection) => void;
  onPin?: (s: SqlSelection) => void;
  onCopy: (text: string, what: string) => void;
  onQuery: (database: string, text: string) => void;
}

/** One table, view, procedure or function: drawn again only when its own props change, not with the list around it. */
const ObjectRow = memo(function ObjectRow({ database, o, engine, open, selected, onSelect, onPin, onCopy, onQuery }: ObjectRowProps) {
  const styles = useStyles();
  const value = objectValue(database, o);
  const label = (
    <span className={styles.name} data-copy-value={o.name} data-copy-what={`Name · ${o.schema}.${o.name}`} title={`${o.schema}.${o.name}`}>
      {o.schema !== 'dbo' && o.schema !== 'public' && <span className={styles.schema}>{o.schema}.</span>}
      {o.name}
    </span>
  );
  const picked: SqlSelection = { kind: 'object', database, schema: o.schema, name: o.name, objectKind: o.kind };
  const select = (): void => onSelect(picked);
  const quoted = `${quoteIdent(engine, o.schema)}.${quoteIdent(engine, o.name)}`;
  return (
    <Menu openOnContext>
      <MenuTrigger disableButtonEnhancement>
        <TreeItem
          itemType={o.kind === 'table' || o.kind === 'view' ? 'branch' : 'leaf'}
          value={value}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              e.stopPropagation();
              select();
            }
          }}
        >
          <TreeItemLayout
            className={mergeClasses(styles.layout, selected && styles.selected)}
            iconBefore={<span className={styles.icon}>{objectIcon(o.kind)}</span>}
            aside={o.rows !== undefined ? <span className={styles.count}>{shortCount(o.rows)}</span> : undefined}
            onClick={select}
            onDoubleClick={() => onPin?.(picked)}
          >
            {label}
          </TreeItemLayout>
          {(o.kind === 'table' || o.kind === 'view') && <Tree>{open ? <Columns database={database} schema={o.schema} name={o.name} /> : null}</Tree>}
        </TreeItem>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          <MenuItem icon={<Copy16Regular />} onClick={() => onCopy(quoted, 'the name')}>
            Copy the name
          </MenuItem>
          {(o.kind === 'table' || o.kind === 'view') && (
            <MenuItem icon={<WindowConsole20Regular />} onClick={() => onQuery(database, buildSelectPreviewSql(engine, o.schema, o.name))}>
              Query in the console
            </MenuItem>
          )}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
});

// What is worked out from a database's list is kept beside it, until Refresh reads the list again.
const kindLists = new WeakMap<readonly SqlObject[], Map<SqlObjectKind, SqlObject[]>>();

/** The objects of a kind in a database's list: tables in the order of their relations. */
function listOfKind(state: Extract<ObjectsState, { state: 'read' }>, kind: SqlObjectKind): readonly SqlObject[] {
  if (kind === 'table') return state.orderedTables;
  let byKind = kindLists.get(state.objects);
  if (!byKind) {
    byKind = new Map();
    kindLists.set(state.objects, byKind);
  }
  let list = byKind.get(kind);
  if (!list) {
    list = state.objects.filter((o) => o.kind === kind);
    byKind.set(kind, list);
  }
  return list;
}

interface Props {
  databases: SqlDatabase[] | null;
  selection: SqlSelection;
  onSelect: (s: SqlSelection) => void;
  /** An object double-clicked: its tab is kept (a click opens a preview the next click replaces). */
  onPin?: (s: SqlSelection) => void;
  onCopy: (text: string, what: string) => void;
  onQuery: (database: string, text: string) => void;
  /** Opens full-server search (Ctrl Shift F), optionally prefilled with the sidebar filter. */
  onOpenSearch?: (initialText?: string) => void;
  /** Database to expand in the tree (e.g. chosen from the server search). */
  expandRequest?: { database: string; at: number } | null;
  /** The tab's queues, where its message tables open (lot 6). */
  queues?: SqlTreeQueues;
}

const SCAN_CONCURRENCY = 4;
const SCAN_DEBOUNCE_MS = 220;

function SqlTreeView({ databases, selection, onSelect, onPin, onCopy, onQuery, onOpenSearch, expandRequest, queues }: Props) {
  const styles = useStyles();
  const { objectsStore, ensureObjects, server } = useSqlTab();
  // The lists follow the reads (this tree and the search draw them; the rest of the tab doesn't).
  const lists = useSqlObjects();
  const [filter, setFilter] = useState('');
  // The tree follows the typing a beat behind it: the box answers at once, the rows catch up.
  const deferredFilter = useDeferredValue(filter);
  const home = server?.database;
  const [openItems, setOpenItems] = useState<Set<TreeItemValue>>(() => new Set(home ? [`db:${home}`, `f:${home}:table`] : []));
  const [preFilterOpen, setPreFilterOpen] = useState<Set<TreeItemValue> | null>(null);
  const [collapsedDuringFilter, setCollapsedDuringFilter] = useState<Set<TreeItemValue>>(() => new Set());
  const [scanStopped, setScanStopped] = useState(false);
  const [filterDatabaseOrder, setFilterDatabaseOrder] = useState<string[]>([]);

  const [prevExpandAt, setPrevExpandAt] = useState<number | null>(null);
  if (expandRequest && expandRequest.at !== prevExpandAt) {
    setPrevExpandAt(expandRequest.at);
    setOpenItems((prev) => {
      const next = new Set(prev);
      next.add(`db:${expandRequest.database}`);
      return next;
    });
  }

  const tokensList = useMemo(() => parseFilterTokens(deferredFilter), [deferredFilter]);
  const filtering = tokensList.length > 0;
  const shown = useMemo(() => (databases ?? []).filter((d) => !d.system || d.current), [databases]);
  const system = useMemo(() => (databases ?? []).filter((d) => d.system && !d.current), [databases]);
  const searchable = useMemo(() => shown.filter((d) => !d.state), [shown]);

  // What the filter keeps of a database's objects: one pass per list and tokens (matchObjects keeps it), read by
  // the databases kept, the folders opened and the rows drawn.
  const matchesOf = (database: string): ObjectMatches<SqlObject> | null => {
    const state = lists[database];
    return state?.state === 'read' ? matchObjects(database, state.objects, tokensList) : null;
  };

  const matchingDatabases = useMemo(() => {
    if (!filtering) return new Map<string, SqlDatabase>();
    const matches = shown.filter((d) => {
      if (matchesDatabaseName(d.name, tokensList)) return true;
      const state = lists[d.name];
      return state?.state === 'read' && matchObjects(d.name, state.objects, tokensList).all.length > 0;
    });
    return new Map(matches.map((d) => [d.name, d]));
  }, [filtering, shown, tokensList, lists]);

  // Keep the selected table's database first if it already matches when the filter starts.
  // Append each newly discovered database so results already on screen keep their positions.
  const seenDatabases = new Set(filterDatabaseOrder);
  const newMatches = Array.from(matchingDatabases.keys()).filter((name) => !seenDatabases.has(name));
  if (newMatches.length > 0) {
    const selectedIndex = filterDatabaseOrder.length === 0 && selection.kind === 'object'
      ? newMatches.indexOf(selection.database)
      : -1;
    if (selectedIndex > 0) newMatches.unshift(...newMatches.splice(selectedIndex, 1));
    setFilterDatabaseOrder([...filterDatabaseOrder, ...newMatches]);
  }

  const openRef = useRef(openItems);
  useEffect(() => {
    openRef.current = openItems;
  });

  // The databases open are read (the connection's own at once).
  useEffect(() => {
    for (const v of openItems) {
      const value = String(v);
      if (value.startsWith('db:')) void ensureObjects(value.slice(3));
    }
  }, [openItems, ensureObjects]);

  // When filtering, scan unread online databases in priority order with bounded concurrency.
  useEffect(() => {
    if (!filtering || scanStopped || searchable.length === 0) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      const openIds = new Set(Array.from(openRef.current, String));
      const targets = rankDatabasesForScan(searchable, openIds, tokensList).filter((d) => !objectsStore.get()[d.name]);
      if (targets.length === 0) return;
      let nextIndex = 0;
      const workers = Array.from({ length: Math.min(SCAN_CONCURRENCY, targets.length) }, async () => {
        while (!cancelled) {
          const i = nextIndex++;
          if (i >= targets.length) return;
          await ensureObjects(targets[i].name);
        }
      });
      void Promise.all(workers);
    }, SCAN_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [filtering, scanStopped, searchable, tokensList, ensureObjects, objectsStore]);

  const updateFilter = (next: string): void => {
    const hadFilter = filter.trim().length > 0;
    const hasFilter = next.trim().length > 0;
    if (!hadFilter && hasFilter) {
      setPreFilterOpen(openItems);
      setCollapsedDuringFilter(new Set());
    } else if (hadFilter && !hasFilter) {
      if (preFilterOpen) setOpenItems(preFilterOpen);
      setPreFilterOpen(null);
      setCollapsedDuringFilter(new Set());
    } else if (hasFilter) {
      setCollapsedDuringFilter(new Set());
    }
    if (parseFilterTokens(next).join(' ') !== parseFilterTokens(filter).join(' ')) setFilterDatabaseOrder([]);
    setScanStopped(false);
    setFilter(next);
  };

  const effectiveOpenItems = useMemo(() => {
    if (!filtering) return openItems;
    const next = new Set(openItems);
    for (const id of collapsedDuringFilter) next.delete(id);
    for (const d of shown) {
      const st = lists[d.name];
      if (st?.state !== 'read') continue;
      const matches = matchObjects(d.name, st.objects, tokensList);
      let anyDbMatch = false;
      for (const f of FOLDERS) {
        if (matches.of(f.kind).length > 0) {
          anyDbMatch = true;
          const fv = `f:${d.name}:${f.kind}`;
          if (!collapsedDuringFilter.has(fv)) next.add(fv);
        }
      }
      if (anyDbMatch) {
        const dv = `db:${d.name}`;
        if (!collapsedDuringFilter.has(dv)) next.add(dv);
      }
    }
    return next;
  }, [filtering, openItems, collapsedDuringFilter, shown, lists, tokensList]);

  const onOpenChange = (_e: unknown, data: TreeOpenChangeData): void => {
    const v = String(data.value);
    if (filtering) {
      setCollapsedDuringFilter((prev) => {
        const next = new Set(prev);
        if (data.open) next.delete(v);
        else next.add(v);
        return next;
      });
    }
    setOpenItems((prev) => {
      const next = new Set(prev);
      if (data.open) next.add(v);
      else next.delete(v);
      return next;
    });
  };

  const pendingCount = filtering
    ? searchable.filter((d) => {
        const st = lists[d.name];
        return !st || st.state === 'reading';
      }).length
    : 0;
  const scannedCount = searchable.length - pendingCount;
  const failedDatabases = filtering ? searchable.filter((d) => lists[d.name]?.state === 'failed') : [];
  const engine: SqlEngine = server?.engine === 'postgres' ? 'postgres' : 'sqlserver';

  const objectRow = (database: string, o: SqlObject): ReactNode => {
    const value = objectValue(database, o);
    return (
      <ObjectRow
        key={value}
        database={database}
        o={o}
        engine={engine}
        open={effectiveOpenItems.has(value)}
        selected={selection.kind === 'object' && selection.database === database && selection.schema === o.schema && selection.name === o.name}
        onSelect={onSelect}
        onPin={onPin}
        onCopy={onCopy}
        onQuery={onQuery}
      />
    );
  };

  // A message table found for the first time in a database the tab's views don't list: they list again, once for each.
  const relist = queues?.relist;
  const relisted = useRef(new Set<string>());
  const onMissing = useCallback(
    (ids: string[]): void => {
      const fresh = ids.filter((id) => !relisted.current.has(id));
      if (fresh.length === 0) return;
      for (const id of fresh) relisted.current.add(id);
      relist?.();
    },
    [relist],
  );
  const showTable = useCallback(
    (database: string, q: SqlMessageQueue): void => {
      const [schema, ...rest] = q.table.split('.');
      onSelect({ kind: 'object', database, schema, name: rest.join('.'), objectKind: 'table' });
    },
    [onSelect],
  );

  const databaseRow = (d: SqlDatabase): ReactNode => {
    const value = `db:${d.name}`;
    const open = effectiveOpenItems.has(value);
    const state: ObjectsState | undefined = lists[d.name];
    return (
      <TreeItem key={d.name} itemType="branch" value={value}>
        <TreeItemLayout className={styles.layout} iconBefore={<span className={styles.icon}><Database16Regular /></span>}>
          <span className={styles.name} data-copy-value={d.name} data-copy-what="Database">
            {d.name}
          </span>
          {d.current && <span className={styles.current}>connected</span>}
          {d.state && <span className={styles.current}>{d.state.toLowerCase()}</span>}
        </TreeItemLayout>
        <Tree>
          {!open ? null : !state || state.state === 'reading' ? (
            <ReadingRows id={d.name} widths={[56, 44, 50]} />
          ) : state.state === 'failed' ? (
            <TreeItem
              itemType="leaf"
              value={`err:${d.name}`}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  void ensureObjects(d.name, true);
                }
              }}
            >
              <TreeItemLayout onClick={() => void ensureObjects(d.name, true)}>
                <span className={styles.note}>Couldn’t list it: click to try again</span>
              </TreeItemLayout>
            </TreeItem>
          ) : (
            (() => {
              const matches = filtering ? matchesOf(d.name) : null;
              const anyObjectMatch = !!matches && matches.all.length > 0;
              return [
                ...(!filtering && queues
                  ? [<MessageTables key="mq" database={d.name} queues={queues} onCopy={onCopy} onShowTable={showTable} onMissing={onMissing} />]
                  : []),
                ...FOLDERS.map((f) => {
                  const objectsOfKind = listOfKind(state, f.kind);
                  const list = anyObjectMatch && matches ? objectsOfKind.filter((o) => matches.has(o)) : objectsOfKind;
                  const fv = `f:${d.name}:${f.kind}`;
                  if (filtering && anyObjectMatch && list.length === 0) return null;
                  if (list.length === 0 && f.kind !== 'table') return null;
                  return (
                    <TreeItem key={f.kind} itemType="branch" value={fv}>
                      <TreeItemLayout aside={<span className={styles.count}>{list.length}</span>}>
                        <span className={styles.section}>{f.label}</span>
                      </TreeItemLayout>
                      <Tree>
                        {effectiveOpenItems.has(fv) &&
                          (list.length === 0 ? (
                            <TreeItem itemType="leaf" value={`none:${fv}`}>
                              <TreeItemLayout>
                                <span className={styles.note}>{filtering ? 'None matches' : 'None'}</span>
                              </TreeItemLayout>
                            </TreeItem>
                          ) : (
                            list.map((o) => objectRow(d.name, o))
                          ))}
                      </Tree>
                    </TreeItem>
                  );
                }),
              ];
            })()
          )}
        </Tree>
      </TreeItem>
    );
  };

  const visibleDatabases = filtering
    ? filterDatabaseOrder.flatMap((name) => {
        const database = matchingDatabases.get(name);
        return database ? [database] : [];
      })
    : shown;
  const renderedDatabases = databases === null ? null : visibleDatabases.map(databaseRow);
  const scanning = filtering && !scanStopped && pendingCount > 0;

  return (
    <nav className={styles.root} aria-label="Database server">
      <div className={styles.head}>
        <Input
          size="small"
          contentBefore={<Filter16Regular />}
          contentAfter={
            filter ? (
              <Button
                appearance="transparent"
                size="small"
                className={styles.clearBtn}
                icon={<Dismiss16Regular />}
                aria-label="Clear filter"
                onClick={() => updateFilter('')}
              />
            ) : undefined
          }
          placeholder="Filter databases, tables, views…"
          aria-label="Filter the tree"
          value={filter}
          onChange={(_, d) => updateFilter(d.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && filter) {
              e.preventDefault();
              updateFilter('');
            }
          }}
        />
        {filtering && (
          <div className={styles.scanBar}>
            {scanning ? (
              <>
                <span className={styles.scanText}>
                  <Spinner size="extra-tiny" />
                  Searching {scannedCount}/{searchable.length} databases…
                </span>
                <Button appearance="subtle" size="small" className={styles.scanBtn} onClick={() => setScanStopped(true)}>
                  Stop
                </Button>
              </>
            ) : (
              <>
                <span className={styles.scanText}>
                  {scanStopped && pendingCount > 0
                    ? `Stopped (${scannedCount}/${searchable.length} searched)`
                    : `${searchable.length} database${searchable.length === 1 ? '' : 's'} searched`}
                </span>
                {onOpenSearch && (
                  <Button
                    appearance="subtle"
                    size="small"
                    className={styles.scanBtn}
                    icon={<Search16Regular />}
                    onClick={() => onOpenSearch(filter)}
                  >
                    Columns (Ctrl Shift F)
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </div>
      <div className={styles.list}>
        <Tree aria-label="Database server" size="small" openItems={effectiveOpenItems} onOpenChange={onOpenChange}>
          {!filtering && (
            <>
              <TreeItem
                itemType="leaf"
                value="overview"
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect({ kind: 'overview' });
                  }
                }}
              >
                <TreeItemLayout
                  className={mergeClasses(styles.layout, selection.kind === 'overview' && styles.selected)}
                  iconBefore={<span className={styles.icon}><Grid16Regular /></span>}
                  onClick={() => onSelect({ kind: 'overview' })}
                >
                  Overview
                </TreeItemLayout>
              </TreeItem>
              <TreeItem
                itemType="leaf"
                value="activity"
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect({ kind: 'activity' });
                  }
                }}
              >
                <TreeItemLayout
                  className={mergeClasses(styles.layout, selection.kind === 'activity' && styles.selected)}
                  iconBefore={<span className={styles.icon}><Pulse20Regular style={{ fontSize: '16px' }} /></span>}
                  onClick={() => onSelect({ kind: 'activity' })}
                >
                  Activity
                </TreeItemLayout>
              </TreeItem>
              <TreeItem
                itemType="leaf"
                value="health"
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect({ kind: 'health' });
                  }
                }}
              >
                <TreeItemLayout
                  className={mergeClasses(styles.layout, selection.kind === 'health' && styles.selected)}
                  iconBefore={<span className={styles.icon}><HeartPulse20Regular style={{ fontSize: '16px' }} /></span>}
                  onClick={() => onSelect({ kind: 'health' })}
                >
                  Health
                </TreeItemLayout>
              </TreeItem>
            </>
          )}
          {renderedDatabases === null ? <ReadingRows id="databases" widths={[60, 48]} /> : renderedDatabases}
          {!filtering && system.length > 0 && (
            <TreeItem itemType="branch" value="sec:system">
              <TreeItemLayout aside={<span className={styles.count}>{system.length}</span>}>
                <span className={styles.section}>System databases</span>
              </TreeItemLayout>
              <Tree>{effectiveOpenItems.has('sec:system') ? system.map(databaseRow) : null}</Tree>
            </TreeItem>
          )}
        </Tree>
        {filtering && renderedDatabases && renderedDatabases.length === 0 && !scanning && (
          <div className={styles.emptyFilter}>
            <span>Nothing matches “{filter.trim()}”.</span>
            {onOpenSearch && (
              <Button size="small" icon={<Search16Regular />} onClick={() => onOpenSearch(filter)}>
                Search columns too (Ctrl Shift F)
              </Button>
            )}
          </div>
        )}
        {filtering && failedDatabases.length > 0 && (
          <div className={styles.emptyFilter}>
            <span>
              {failedDatabases.length} database{failedDatabases.length === 1 ? '' : 's'} couldn’t be searched.
            </span>
            <Button
              size="small"
              appearance="subtle"
              onClick={() => {
                for (const d of failedDatabases) void ensureObjects(d.name, true);
              }}
            >
              Retry failed
            </Button>
          </div>
        )}
      </div>
      <div className={styles.foot}>↑ ↓ move · → opens · ← closes · right-click: actions</div>
    </nav>
  );
}

export const SqlTree = memo(SqlTreeView);
