// A table (decision 7A): the query as a sentence of chips ("Show entities where PartitionKey is
// checkout and status is FAILED"), values offered with their counts from what was read, a cell
// clicked to filter on it (Alt: leave it out), a gauge of how much of the table the query reads,
// the OData it sends (copied, or edited by hand and read back), saved queries, and an entity opened
// at the right to edit with its types (refused if it changed since it was read).
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  Button,
  Dropdown,
  Input,
  Option,
  Popover,
  PopoverSurface,
  PopoverTrigger,
  Skeleton,
  SkeletonItem,
  ToggleButton,
  makeStyles,
  shorthands,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import {
  Add16Regular,
  Bookmark16Regular,
  Copy16Regular,
  Delete16Regular,
  Dismiss12Regular,
  Dismiss16Regular,
  Edit16Regular,
  Flash16Regular,
  Save16Regular,
} from '@fluentui/react-icons';
import type { StorageEdmType, StorageTableEntity, StorageTableValue } from '../../../shared/types';
import { AppError } from '../../../shared/errors';
import {
  chipFields,
  columnsOf,
  fieldText,
  opWords,
  opsFor,
  parseOData,
  querySpeed,
  toOData,
  valueChips,
  valueProblem,
  type QueryCondition,
  type QueryOp,
} from '../../../shared/tableQuery';
import { useErrors } from '../../hooks/useErrors';
import { useNotify } from '../../hooks/useNotify';
import { LoadError } from '../LoadError';
import { LockedTooltip } from '../Locked';
import { ConfirmDialog } from '../ConfirmDialog';
import { useStorageTab } from './useStorage';

const PAGE = 100;
const TYPES: StorageEdmType[] = ['String', 'Int32', 'Int64', 'Double', 'Boolean', 'DateTime', 'Guid', 'Binary'];

const useStyles = makeStyles({
  root: { display: 'flex', minHeight: 0, flex: 1 },
  main: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 },
  head: { display: 'flex', flexDirection: 'column', padding: '12px 20px 4px' },
  crumb: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  titleRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' },
  title: { margin: 0, fontSize: tokens.fontSizeBase500, lineHeight: tokens.lineHeightBase500, fontWeight: tokens.fontWeightSemibold },
  kind: {
    display: 'inline-flex',
    alignItems: 'center',
    height: '20px',
    padding: '0 6px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground6,
    color: tokens.colorNeutralForeground2,
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
  },
  grow: { flex: 1, minWidth: 0 },
  body: { flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: '12px', padding: '8px 20px 20px' },
  builder: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    padding: '12px 14px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusXLarge,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  sentence: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', fontSize: tokens.fontSizeBase400 },
  cond: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    height: '32px',
    padding: '0 2px 0 10px',
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralBackground1,
    fontSize: tokens.fontSizeBase300,
  },
  condKey: { ...shorthands.borderColor(tokens.colorCompoundBrandStroke), backgroundColor: tokens.colorBrandBackground2, color: tokens.colorBrandForeground2 },
  condNot: { ...shorthands.borderColor(tokens.colorPaletteDarkOrangeBorder1), backgroundColor: tokens.colorPaletteDarkOrangeBackground1, color: tokens.colorPaletteDarkOrangeForeground1 },
  op: { opacity: 0.75 },
  value: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
  x: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '24px',
    height: '24px',
    padding: 0,
    border: 'none',
    borderRadius: tokens.borderRadiusCircular,
    background: 'transparent',
    color: 'inherit',
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
  },
  facet: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' },
  facetLabel: { width: '110px', flexShrink: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, overflow: 'hidden', textOverflow: 'ellipsis' },
  chipCount: { marginLeft: '4px', color: tokens.colorNeutralForeground3, fontWeight: tokens.fontWeightRegular },
  cards: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))', gap: '12px' },
  card: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px 14px', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1 },
  label: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  gauge: { display: 'flex', gap: '4px' },
  seg: { flex: 1, height: '8px', borderRadius: tokens.borderRadiusCircular, backgroundColor: tokens.colorNeutralBackground6 },
  s1: { backgroundColor: tokens.colorPaletteMarigoldBorderActive },
  s2: { backgroundColor: tokens.colorCompoundBrandBackground },
  s3: { backgroundColor: tokens.colorPaletteGreenForeground1 },
  c1: { color: tokens.colorPaletteMarigoldForeground1 },
  c2: { color: tokens.colorBrandForeground1 },
  c3: { color: tokens.colorPaletteGreenForeground1 },
  odata: {
    margin: 0,
    padding: '8px 12px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
  oKey: { color: tokens.colorPaletteBlueForeground2 },
  oOp: { color: tokens.colorPaletteDarkOrangeForeground1 },
  oVal: { color: tokens.colorPaletteGreenForeground1 },
  resultsHead: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' },
  note: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  table: { display: 'flex', flexDirection: 'column' },
  thead: { display: 'grid', alignItems: 'center', height: '32px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground3 },
  tr: { display: 'grid', alignItems: 'center', height: '36px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover } },
  trOpen: { backgroundColor: tokens.colorSubtleBackgroundSelected },
  cell: { minWidth: 0, padding: '0 8px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
  type: { marginLeft: '4px', padding: '0 5px', borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground6, color: tokens.colorNeutralForeground3, fontFamily: tokens.fontFamilyMonospace, fontSize: '11px', fontWeight: tokens.fontWeightRegular },
  cellBtn: {
    maxWidth: '100%',
    padding: '0 2px',
    border: 'none',
    borderRadius: tokens.borderRadiusSmall,
    background: 'transparent',
    color: 'inherit',
    font: 'inherit',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    ':hover': { backgroundColor: 'rgba(255, 196, 0, 0.28)' },
  },
  openBtn: { padding: 0, border: 'none', background: 'transparent', color: tokens.colorBrandForeground1, cursor: 'pointer', display: 'inline-flex' },
  panel: { width: '380px', flexShrink: 0, display: 'flex', flexDirection: 'column', minHeight: 0, backgroundColor: tokens.colorNeutralBackground2, borderLeft: `1px solid ${tokens.colorNeutralStroke2}` },
  panelTop: { display: 'flex', alignItems: 'center', gap: '4px', padding: '12px 14px 8px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  panelBody: { flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px 14px' },
  propRow: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 96px minmax(0, 1.3fr) 28px', gap: '6px', alignItems: 'center' },
  err: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorPaletteRedForeground1 },
  panelFoot: { display: 'flex', flexWrap: 'wrap', gap: '8px', padding: '10px 14px', borderTop: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground1 },
  addForm: { display: 'flex', flexDirection: 'column', gap: '8px', width: '300px' },
  suggest: { display: 'flex', flexWrap: 'wrap', gap: '4px' },
});

interface QueryResult {
  filter: string;
  items: StorageTableEntity[];
  token?: string;
  ms: number | null;
  error: AppError | null;
}

interface Draft {
  partitionKey: string;
  rowKey: string;
  props: { key: string; type: StorageEdmType; value: string }[];
  etag?: string;
}

function savedQueriesKey(account: string, table: string): string {
  return `ridestack.storage.queries.${account}.${table}`;
}

function readSaved(key: string): { name: string; filter: string }[] {
  try {
    const raw = localStorage.getItem(key);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.filter((q) => q && typeof q.name === 'string' && typeof q.filter === 'string') : [];
  } catch {
    return [];
  }
}

interface Props {
  table: string;
}

export function TableView({ table }: Props) {
  const styles = useStyles();
  const { api, info, locks } = useStorageTab();
  const { report } = useErrors();
  const notify = useNotify();
  const [conds, setConds] = useState<QueryCondition[]>([]);
  const [rawFilter, setRawFilter] = useState<string | null>(null);
  const [editText, setEditText] = useState<string | null>(null);
  // What a query read, tagged with its filter: a new filter shows the skeleton until it answers.
  const [result, setResult] = useState<QueryResult | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const asked = useRef(0);
  const [seen, setSeen] = useState<StorageTableEntity[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [saved, setSaved] = useState(() => readSaved(savedQueriesKey(info.accountName, table)));
  const [addOpen, setAddOpen] = useState(false);
  const [addField, setAddField] = useState('PartitionKey');
  const [addOp, setAddOp] = useState<QueryOp>('eq');
  const [addValue, setAddValue] = useState('');

  const filter = rawFilter ?? toOData(conds);
  const current = result && result.filter === filter ? result : null;
  const items = current?.items ?? null;
  const token = current?.token;
  const error = current?.error ?? null;
  const ms = current?.ms ?? null;
  const writeLock = locks.locked('write');
  const deleteLock = locks.locked('delete');

  const landed = useCallback((f: string, more: string | undefined, page: { items: StorageTableEntity[]; continuationToken?: string }, took: number): void => {
    setResult((prev) => ({
      filter: f,
      items: more && prev?.filter === f ? [...prev.items, ...page.items] : page.items,
      token: page.continuationToken,
      ms: took,
      error: null,
    }));
    // What was read feeds the chips (the first unfiltered page counts most).
    setSeen((prev) => {
      const keys = new Set(prev.map((e) => `${e.partitionKey}\u0000${e.rowKey}`));
      return [...prev, ...page.items.filter((e) => !keys.has(`${e.partitionKey}\u0000${e.rowKey}`))].slice(-2000);
    });
  }, []);

  /** A query; its answer is kept only if no newer one was asked since. */
  const query = useCallback(
    (f: string, more?: string): Promise<void> => {
      const n = ++asked.current;
      const started = performance.now();
      return api.storageQueryTable(table, f || undefined, more, PAGE).then(
        (page) => {
          if (n === asked.current) landed(f, more, page, Math.round(performance.now() - started));
        },
        (err: unknown) => {
          if (n === asked.current) setResult({ filter: f, items: [], ms: null, error: report(err, { source: 'storage', message: `Couldn’t query ${table}` }) });
        },
      );
    },
    [api, table, report, landed],
  );

  /** From a click: the next page, or the same filter read again. */
  const run = (f: string, more?: string): Promise<void> => {
    if (more) setLoadingMore(true);
    return query(f, more).finally(() => setLoadingMore(false));
  };

  // The query runs when its filter changes.
  useEffect(() => {
    void query(filter);
  }, [query, filter]);

  const columns = useMemo(() => columnsOf(items && items.length ? items : seen), [items, seen]);
  const chips = useMemo(() => chipFields(seen), [seen]);
  const speed = rawFilter !== null ? 1 : querySpeed(conds);
  const gridCols = `28px ${columns.map((c, i) => (i < 2 ? '140px' : 'minmax(110px, 1fr)')).join(' ')}`;

  const setOne = (c: QueryCondition): void => {
    setRawFilter(null);
    setConds((prev) => [...prev.filter((x) => !(x.field === c.field && (c.op === 'eq' || c.op === 'ne') && (x.op === 'eq' || x.op === 'ne'))), c]);
  };
  const typeOf = (field: string): StorageEdmType => columns.find((c) => c.name === field)?.type ?? 'String';
  const onCell = (e: MouseEvent, field: string, value: string): void => setOne({ field, op: e.altKey ? 'ne' : 'eq', value, type: typeOf(field) });

  const openEntity = (e: StorageTableEntity): void => {
    setIsNew(false);
    setDraft({ partitionKey: e.partitionKey, rowKey: e.rowKey, etag: e.etag, props: Object.entries(e.properties).map(([key, v]) => ({ key, type: v.type, value: v.value })) });
  };

  const saveDraft = async (): Promise<void> => {
    if (!draft) return;
    const properties: Record<string, StorageTableValue> = {};
    for (const p of draft.props) if (p.key.trim()) properties[p.key.trim()] = { type: p.type, value: p.value };
    const entity = { partitionKey: draft.partitionKey, rowKey: draft.rowKey, properties };
    try {
      if (isNew) await api.storageCreateTableEntity(table, entity);
      else await api.storageUpdateTableEntity(table, entity, draft.etag ?? '*');
      notify.done(isNew ? 'Entity added' : 'Entity saved', `${draft.partitionKey} / ${draft.rowKey} in ${table}.`);
      setDraft(null);
      void run(filter);
    } catch (err) {
      report(err, { source: 'storage', message: `Couldn’t save the entity in ${table}`, toast: { title: 'Couldn’t save the entity' } });
    }
  };

  const [queryName, setQueryName] = useState<string | null>(null);
  const saveQuery = (name: string): void => {
    setQueryName(null);
    if (!name.trim()) return;
    const next = [...saved.filter((q) => q.name !== name.trim()), { name: name.trim(), filter }];
    setSaved(next);
    try {
      localStorage.setItem(savedQueriesKey(info.accountName, table), JSON.stringify(next));
    } catch {
      // A preference: not kept if storage is off.
    }
  };

  const applyText = (t: string): void => {
    const parsed = parseOData(t);
    if (parsed) {
      setRawFilter(null);
      setConds(parsed);
    } else setRawFilter(t.trim());
    setEditText(null);
  };

  const propProblems = draft?.props.map((p) => (p.key.trim() ? valueProblem(p.type, p.value) : null)) ?? [];
  const canSave = draft !== null && draft.partitionKey !== '' && propProblems.every((p) => !p);

  return (
    <section className={styles.root} aria-label={table}>
      <div className={styles.main}>
        <div className={styles.head}>
          <span className={styles.crumb}>{info.accountName} · Tables</span>
          <div className={styles.titleRow}>
            <h1 className={styles.title}>{table}</h1>
            <span className={styles.kind}>Table</span>
            <span className={styles.grow} />
            {saved.map((q) => (
              <Button key={q.name} size="small" shape="circular" icon={<Bookmark16Regular />} onClick={() => applyText(q.filter)}>
                {q.name}
              </Button>
            ))}
          </div>
        </div>

        <div className={styles.body}>
          <div className={styles.builder}>
            <div className={styles.sentence}>
              <b>Show</b>
              {rawFilter !== null ? (
                <span>
                  entities where <span className={styles.value}>{rawFilter}</span>
                </span>
              ) : (
                <span>{conds.length ? 'entities where' : 'every entity'}</span>
              )}
              {rawFilter === null &&
                conds.map((c, i) => (
                  <span key={`${c.field}-${i}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                    {i > 0 && <span className={styles.note}>and</span>}
                    <span className={mergeClasses(styles.cond, (c.field === 'PartitionKey' || c.field === 'RowKey') && c.op === 'eq' && styles.condKey, c.op === 'ne' && styles.condNot)}>
                      <b>{c.field}</b>
                      <span className={styles.op}>{opWords(c.op, c.type)}</span>
                      <span className={styles.value}>{c.value}</span>
                      <button type="button" className={styles.x} aria-label={`Remove ${c.field} ${opWords(c.op, c.type)} ${c.value}`} onClick={() => setConds((p) => p.filter((_, j) => j !== i))}>
                        <Dismiss12Regular />
                      </button>
                    </span>
                  </span>
                ))}
              <Popover open={addOpen} onOpenChange={(_, d) => setAddOpen(d.open)} trapFocus>
                <PopoverTrigger disableButtonEnhancement>
                  <Button appearance="subtle" icon={<Add16Regular />}>
                    condition
                  </Button>
                </PopoverTrigger>
                <PopoverSurface>
                  <div className={styles.addForm}>
                    <Dropdown aria-label="Column" value={addField} selectedOptions={[addField]} onOptionSelect={(_, d) => {
                      setAddField(d.optionValue ?? 'PartitionKey');
                      setAddOp('eq');
                      setAddValue('');
                    }}>
                      {columns.map((c) => (
                        <Option key={c.name} value={c.name} text={c.name}>
                          {c.name} <span className={styles.type}>{c.type}</span>
                        </Option>
                      ))}
                    </Dropdown>
                    <Dropdown aria-label="Operator" value={opWords(addOp, typeOf(addField))} selectedOptions={[addOp]} onOptionSelect={(_, d) => setAddOp((d.optionValue as QueryOp) ?? 'eq')}>
                      {opsFor(typeOf(addField)).map((op) => (
                        <Option key={op} value={op}>
                          {opWords(op, typeOf(addField))}
                        </Option>
                      ))}
                    </Dropdown>
                    <Input aria-label="Value" placeholder={typeOf(addField) === 'DateTime' ? '2026-11-15T17:00:00Z' : 'Value'} value={addValue} onChange={(_, d) => setAddValue(d.value)} />
                    <div className={styles.suggest}>
                      {valueChips(seen, addField, 6).map((v) => (
                        <Button key={v.value} size="small" shape="circular" onClick={() => setAddValue(v.value)}>
                          {v.value}
                          <span className={styles.chipCount}>{v.count}</span>
                        </Button>
                      ))}
                    </div>
                    {valueProblem(typeOf(addField), addValue) && addValue !== '' && <p className={styles.err}>{valueProblem(typeOf(addField), addValue)}</p>}
                    <Button
                      appearance="primary"
                      disabled={!!valueProblem(typeOf(addField), addValue)}
                      onClick={() => {
                        setOne({ field: addField, op: addOp, value: addValue, type: typeOf(addField) });
                        setAddOpen(false);
                        setAddValue('');
                      }}
                    >
                      Add
                    </Button>
                  </div>
                </PopoverSurface>
              </Popover>
              {(conds.length > 0 || rawFilter !== null) && (
                <Button appearance="subtle" size="small" onClick={() => {
                  setConds([]);
                  setRawFilter(null);
                }}>
                  Clear
                </Button>
              )}
            </div>
            {chips.map((field) => (
              <div key={field} className={styles.facet}>
                <span className={styles.facetLabel} title={field}>
                  {field}
                </span>
                {valueChips(seen, field, 8).map((v) => {
                  const on = conds.some((c) => c.field === field && c.op === 'eq' && c.value === v.value);
                  return (
                    <ToggleButton
                      key={v.value}
                      size="small"
                      shape="circular"
                      checked={on}
                      onClick={() => {
                        if (on) setConds((p) => p.filter((c) => !(c.field === field && c.op === 'eq' && c.value === v.value)));
                        else setOne({ field, op: 'eq', value: v.value, type: typeOf(field) });
                      }}
                    >
                      {v.value}
                      <span className={styles.chipCount}>{v.count}</span>
                    </ToggleButton>
                  );
                })}
              </div>
            ))}
          </div>

          <div className={styles.cards}>
            <div className={styles.card}>
              <p className={styles.label}>
                <Flash16Regular /> How fast
              </p>
              <div className={styles.gauge} role="img" aria-label={`Speed ${speed} of 3`}>
                {[1, 2, 3].map((n) => (
                  <span key={n} className={mergeClasses(styles.seg, n <= speed && (speed === 1 ? styles.s1 : speed === 2 ? styles.s2 : styles.s3))} />
                ))}
              </div>
              <b className={speed === 1 ? styles.c1 : speed === 2 ? styles.c2 : styles.c3}>
                {speed === 3 ? 'Instant: one entity, read directly' : speed === 2 ? 'Fast: one partition scanned' : 'Slow: the whole table is read'}
              </b>
              <p className={styles.note}>
                {speed === 3
                  ? 'PartitionKey and RowKey: Azure goes straight to it.'
                  : speed === 2
                    ? 'Add a RowKey (click one in the list) to go straight to an entity.'
                    : 'Pick a PartitionKey first: Azure then reads one partition instead of every one.'}
              </p>
            </div>
            <div className={styles.card}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <p className={styles.label} style={{ flex: 1 }}>
                  What Ridestack sends ($filter)
                </p>
                <Button size="small" appearance="subtle" icon={<Copy16Regular />} onClick={() => void navigator.clipboard?.writeText(filter).then(() => notify.done('Copied the $filter'))}>
                  Copy
                </Button>
                <Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => setEditText(filter)}>
                  Edit as text
                </Button>
              </div>
              {editText !== null ? (
                <Input
                  autoFocus
                  aria-label="OData filter"
                  value={editText}
                  onChange={(_, d) => setEditText(d.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') applyText(editText);
                    if (e.key === 'Escape') setEditText(null);
                  }}
                  placeholder="PartitionKey eq 'checkout' and status eq 'FAILED'"
                />
              ) : (
                <pre className={styles.odata}>
                  {filter ? (
                    filter.split(/(\s+(?:and|or)\s+|\s+(?:eq|ne|gt|ge|lt|le)\s+)/).map((part, i) =>
                      /^\s+(and|or)\s+$/.test(part) || /^\s+(eq|ne|gt|ge|lt|le)\s+$/.test(part) ? (
                        <span key={i} className={styles.oOp}>
                          {part}
                        </span>
                      ) : (
                        <span key={i} className={i % 4 === 0 ? styles.oKey : styles.oVal}>
                          {part}
                        </span>
                      ),
                    )
                  ) : (
                    <span className={styles.label}>(no filter: every entity)</span>
                  )}
                </pre>
              )}
            </div>
          </div>

          <div className={styles.resultsHead}>
            <b>
              {items === null
                ? `Querying ${table}…`
                : `${items.length}${token ? '+' : ''} entit${items.length === 1 ? 'y' : 'ies'}${ms !== null ? ` · ${ms} ms` : ''}`}
            </b>
            <span className={styles.note}>click a value to filter on it, Alt-click to leave it out</span>
            <span className={styles.grow} />
            <Popover open={queryName !== null} onOpenChange={(_, d) => setQueryName(d.open ? conds.map((c) => `${c.field} ${opWords(c.op, c.type)} ${c.value}`).join(', ') || 'Every entity' : null)} trapFocus>
              <PopoverTrigger disableButtonEnhancement>
                <Button size="small" appearance="subtle" icon={<Bookmark16Regular />}>
                  Save this query…
                </Button>
              </PopoverTrigger>
              <PopoverSurface>
                <div className={styles.addForm}>
                  <Input autoFocus aria-label="The query’s name" value={queryName ?? ''} onChange={(_, d) => setQueryName(d.value)} onKeyDown={(e) => e.key === 'Enter' && saveQuery(queryName ?? '')} />
                  <Button appearance="primary" onClick={() => saveQuery(queryName ?? '')}>
                    Save with this table
                  </Button>
                </div>
              </PopoverSurface>
            </Popover>
            {writeLock ? (
              <LockedTooltip reason={writeLock}>
                <Button size="small" icon={<Add16Regular />} disabled>
                  New entity
                </Button>
              </LockedTooltip>
            ) : (
              <Button
                size="small"
                icon={<Add16Regular />}
                onClick={() => {
                  setIsNew(true);
                  setDraft({ partitionKey: conds.find((c) => c.field === 'PartitionKey' && c.op === 'eq')?.value ?? '', rowKey: '', props: [] });
                }}
              >
                New entity
              </Button>
            )}
          </div>

          {error ? (
            <LoadError error={error} title={`Couldn’t query ${table}`} size="section" onRetry={() => {
              setResult(null);
              void run(filter);
            }} />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <div className={styles.table} role="table" aria-label="Entities" style={{ minWidth: `${180 + columns.length * 120}px` }}>
                <div className={styles.thead} role="row" style={{ gridTemplateColumns: gridCols }}>
                  <span />
                  {columns.map((c) => (
                    <span key={c.name} className={styles.cell} style={{ fontFamily: 'inherit' }}>
                      {c.name}
                      {c.name !== 'PartitionKey' && c.name !== 'RowKey' && <span className={styles.type}>{c.type}</span>}
                    </span>
                  ))}
                </div>
                {items === null ? (
                  <Skeleton aria-label="Querying">
                    {[0, 1, 2, 3, 4].map((i) => (
                      <div key={i} className={styles.tr} style={{ gridTemplateColumns: gridCols }}>
                        <span />
                        {columns.map((c, j) => (
                          <span key={c.name} className={styles.cell}>
                            <SkeletonItem shape="rectangle" size={16} style={{ width: `${50 + ((i + j) % 4) * 10}%` }} />
                          </span>
                        ))}
                      </div>
                    ))}
                  </Skeleton>
                ) : (
                  items.map((e) => (
                    <div key={`${e.partitionKey}\u0000${e.rowKey}`} className={mergeClasses(styles.tr, !!draft && !isNew && draft.partitionKey === e.partitionKey && draft.rowKey === e.rowKey && styles.trOpen)} role="row" style={{ gridTemplateColumns: gridCols }}>
                      <span style={{ display: 'flex', justifyContent: 'center' }}>
                        <button type="button" className={styles.openBtn} aria-label={`Open ${e.partitionKey} / ${e.rowKey}`} onClick={() => openEntity(e)}>
                          <Edit16Regular />
                        </button>
                      </span>
                      {columns.map((c) => {
                        const v = fieldText(e, c.name);
                        return (
                          <span key={c.name} className={styles.cell} data-copy-value={v} data-copy-what={`Property · ${c.name}`}>
                            {v !== undefined && (
                              <button type="button" className={styles.cellBtn} title={`Filter on ${c.name} = ${v} (Alt: leave it out)`} onClick={(ev) => onCell(ev, c.name, v)}>
                                {v}
                              </button>
                            )}
                          </span>
                        );
                      })}
                    </div>
                  ))
                )}
              </div>
              {token && (
                <div style={{ display: 'flex', justifyContent: 'center', padding: '8px' }}>
                  <Button size="small" disabled={loadingMore} onClick={() => void run(filter, token)}>
                    {loadingMore ? 'Reading…' : `Read the next ${PAGE}`}
                  </Button>
                </div>
              )}
              {items && items.length === 0 && <p className={styles.note} style={{ padding: '16px', textAlign: 'center' }}>No entity matches.</p>}
            </div>
          )}
        </div>
      </div>

      {draft && (
        <aside className={styles.panel} aria-label="Entity">
          <div className={styles.panelTop}>
            <b style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{isNew ? 'New entity' : `${draft.partitionKey} / ${draft.rowKey}`}</b>
            <Button appearance="subtle" icon={<Dismiss16Regular />} aria-label="Close" onClick={() => setDraft(null)} />
          </div>
          <div className={styles.panelBody}>
            <Input aria-label="PartitionKey" contentBefore={<span className={styles.label}>PartitionKey</span>} value={draft.partitionKey} disabled={!isNew} onChange={(_, d) => setDraft({ ...draft, partitionKey: d.value })} />
            <Input aria-label="RowKey" contentBefore={<span className={styles.label}>RowKey</span>} value={draft.rowKey} disabled={!isNew} onChange={(_, d) => setDraft({ ...draft, rowKey: d.value })} />
            {draft.props.map((p, i) => (
              <div key={i}>
                <div className={styles.propRow}>
                  <Input size="small" aria-label="Property" value={p.key} disabled={!!writeLock} onChange={(_, d) => setDraft({ ...draft, props: draft.props.map((x, j) => (j === i ? { ...x, key: d.value } : x)) })} />
                  <Dropdown size="small" aria-label="Type" value={p.type} selectedOptions={[p.type]} disabled={!!writeLock} onOptionSelect={(_, d) => setDraft({ ...draft, props: draft.props.map((x, j) => (j === i ? { ...x, type: (d.optionValue as StorageEdmType) ?? x.type } : x)) })}>
                    {TYPES.map((t) => (
                      <Option key={t} value={t}>
                        {t}
                      </Option>
                    ))}
                  </Dropdown>
                  <Input size="small" aria-label="Value" value={p.value} disabled={!!writeLock} onChange={(_, d) => setDraft({ ...draft, props: draft.props.map((x, j) => (j === i ? { ...x, value: d.value } : x)) })} />
                  <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label="Remove" disabled={!!writeLock} onClick={() => setDraft({ ...draft, props: draft.props.filter((_, j) => j !== i) })} />
                </div>
                {propProblems[i] && <p className={styles.err}>{propProblems[i]}</p>}
              </div>
            ))}
            <Button size="small" appearance="subtle" icon={<Add16Regular />} disabled={!!writeLock} onClick={() => setDraft({ ...draft, props: [...draft.props, { key: '', type: 'String', value: '' }] })}>
              Add a property
            </Button>
            {!isNew && <p className={styles.label}>Saved only if nobody changed it since it was read.</p>}
          </div>
          <div className={styles.panelFoot}>
            {writeLock ? (
              <LockedTooltip reason={writeLock}>
                <Button appearance="primary" icon={<Save16Regular />} disabled>
                  {isNew ? 'Add' : 'Save'}
                </Button>
              </LockedTooltip>
            ) : (
              <Button appearance="primary" icon={<Save16Regular />} disabled={!canSave} onClick={() => void saveDraft()}>
                {isNew ? 'Add' : 'Save'}
              </Button>
            )}
            {!isNew &&
              (deleteLock ? (
                <LockedTooltip reason={deleteLock}>
                  <Button icon={<Delete16Regular />} disabled>
                    Delete…
                  </Button>
                </LockedTooltip>
              ) : (
                <Button icon={<Delete16Regular />} onClick={() => setDeleting(true)}>
                  Delete…
                </Button>
              ))}
          </div>
        </aside>
      )}

      <ConfirmDialog
        open={deleting && !!draft}
        title="Delete this entity?"
        confirmLabel="Delete"
        confirmIcon={<Delete16Regular />}
        confirmName={table}
        onCancel={() => setDeleting(false)}
        onConfirm={async () => {
          if (!draft) return;
          await api.storageDeleteTableEntity(table, draft.partitionKey, draft.rowKey, draft.etag);
          notify.done('Entity deleted', `${draft.partitionKey} / ${draft.rowKey} from ${table}.`);
          setDeleting(false);
          setDraft(null);
          void run(filter);
        }}
      >
        {draft?.partitionKey} / {draft?.rowKey} goes from {table}. It can’t be brought back.
      </ConfirmDialog>
    </section>
  );
}
