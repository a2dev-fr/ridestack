// Searching the server's names (decision 16A, the Search board): databases, tables, views,
// routines and columns, across all databases in parallel with instant cached results; tokens
// narrow it (kind:table, schema:sales, db:Shop), Stop ends it.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, Spinner, Text, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import {
  Column16Regular,
  Copy16Regular,
  Database16Regular,
  Dismiss16Regular,
  Search20Regular,
  WindowConsole20Regular,
} from '@fluentui/react-icons';
import type { SqlDatabase, SqlEngine, SqlObjectKind, SqlSearchHit } from '../../../shared/types';
import { buildSelectPreviewSql, quoteIdent } from '../../../shared/sqlPaging';
import { objectIcon } from './SqlTree';
import {
  filterDatabasesByToken,
  matchesDatabaseName,
  matchesSearchHit,
  objectKindIndex,
  objectKindKey,
  objectSearchHits,
  parseFilterTokens,
  pickSearchTermForDatabase,
  rankDatabasesForScan,
  rankSearchHits,
  searchHitKey,
} from './sqlServerSearch';
import { isSqlCancelled, useSqlObjects, useSqlTab, type SqlSelection } from './useSql';

const SEARCH_CONCURRENCY = 5;
const SEARCH_DEBOUNCE_MS = 220;
/** The rows drawn: a search that finds more says so and asks for a narrower one. */
const SEARCH_ROWS_MAX = 300;

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' },
  head: { display: 'flex', alignItems: 'center', gap: '8px', padding: '14px 18px 8px' },
  input: { flex: 1, maxWidth: '720px' },
  clearBtn: { minWidth: '20px', width: '20px', height: '20px', padding: 0 },
  hint: { padding: '0 18px 8px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  list: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 10px 12px' },
  group: {
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: '0.02em',
    textTransform: 'uppercase',
    color: tokens.colorNeutralForeground3,
    padding: '10px 8px 4px',
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    borderRadius: tokens.borderRadiusMedium,
    paddingRight: '4px',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
    ':hover [data-hit-actions]': { opacity: 1 },
    ':focus-within [data-hit-actions]': { opacity: 1 },
  },
  rowActive: {
    backgroundColor: tokens.colorSubtleBackgroundSelected,
    '& [data-hit-actions]': { opacity: 1 },
  },
  hit: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flex: 1,
    minWidth: 0,
    height: '30px',
    padding: '0 8px',
    border: 'none',
    borderRadius: tokens.borderRadiusMedium,
    background: 'transparent',
    color: tokens.colorNeutralForeground1,
    cursor: 'pointer',
    textAlign: 'left',
    fontSize: tokens.fontSizeBase300,
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}` },
  },
  hitText: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
  actions: {
    display: 'flex',
    alignItems: 'center',
    gap: '2px',
    flexShrink: 0,
    opacity: 0,
  },
  actionBtn: { minWidth: '24px', width: '24px', height: '24px', padding: 0 },
  schema: { color: tokens.colorNeutralForeground3 },
  mark: { backgroundColor: 'var(--br-hit)', color: 'inherit', borderRadius: '2px' },
  type: { marginLeft: 'auto', fontFamily: tokens.fontFamilyMonospace, fontSize: '11px', color: tokens.colorNeutralForeground3, flexShrink: 0 },
  empty: { padding: '28px 18px', color: tokens.colorNeutralForeground3 },
  note: { padding: '12px 8px 4px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
});

const KINDS: (SqlObjectKind | 'column')[] = ['table', 'view', 'procedure', 'function', 'column'];

export interface ParsedSearch {
  needle: string;
  terms: string[];
  kinds: Set<string>;
  schema?: string;
  database?: string;
}

/** The search's text, its tokens taken out: kind:, schema:, db:. */
export function parseSearch(text: string): ParsedSearch {
  const kinds = new Set<string>();
  let schema: string | undefined;
  let database: string | undefined;
  const rest: string[] = [];
  for (const w of text.trim().split(/\s+/).filter(Boolean)) {
    const m = /^(kind|schema|db):(.+)$/i.exec(w);
    if (!m) rest.push(w);
    else if (m[1].toLowerCase() === 'kind') for (const k of m[2].toLowerCase().split(',')) kinds.add(k.replace(/s$/, ''));
    else if (m[1].toLowerCase() === 'schema') schema = m[2];
    else database = m[2];
  }
  const terms = parseFilterTokens(rest.join(' '));
  return { needle: terms.join(' '), terms, kinds, schema, database };
}

function Highlighted({ text, terms }: { text: string; terms: readonly string[] }) {
  const styles = useStyles();
  const lower = text.toLowerCase();
  let bestIdx = -1;
  let bestLen = 0;
  for (const t of terms) {
    if (!t) continue;
    const i = lower.indexOf(t);
    if (i >= 0 && (bestIdx < 0 || i < bestIdx || (i === bestIdx && t.length > bestLen))) {
      bestIdx = i;
      bestLen = t.length;
    }
  }
  if (bestIdx < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, bestIdx)}
      <mark className={styles.mark}>{text.slice(bestIdx, bestIdx + bestLen)}</mark>
      {text.slice(bestIdx + bestLen)}
    </>
  );
}

interface HitRowProps {
  hit: SqlSearchHit;
  hitKey: string;
  /** What the hit's table is (a column hit names its table's kind). */
  objKind: SqlObjectKind;
  active: boolean;
  terms: readonly string[];
  engine: SqlEngine;
  onOpen: (s: SqlSelection) => void;
  onQuery?: (database: string, text: string) => void;
  onCopy?: (text: string, what: string) => void;
}

/** One result: drawn again only when it becomes the active one, or stops being, or the terms change. */
const HitRow = memo(function HitRow({ hit: h, hitKey: key, objKind, active, terms, engine, onOpen, onQuery, onCopy }: HitRowProps) {
  const styles = useStyles();
  const canQuery = objKind === 'table' || objKind === 'view';
  const quoted = `${quoteIdent(engine, h.schema)}.${quoteIdent(engine, h.name)}`;
  return (
    <div data-hit-key={key} role="listitem" className={mergeClasses(styles.row, active && styles.rowActive)}>
      <button
        type="button"
        className={styles.hit}
        onClick={() => onOpen({ kind: 'object', database: h.database, schema: h.schema, name: h.name, objectKind: objKind })}
      >
        {h.kind === 'column' ? <Column16Regular /> : objectIcon(h.kind)}
        <span className={styles.hitText}>
          <span className={styles.schema}>
            <Highlighted text={h.database} terms={terms} /> › {h.schema}.
          </span>
          {h.kind === 'column' ? (
            <>
              <Highlighted text={h.name} terms={terms} />.<Highlighted text={h.column ?? ''} terms={terms} />
            </>
          ) : (
            <Highlighted text={h.name} terms={terms} />
          )}
        </span>
        {h.type && <span className={styles.type}>{h.type}</span>}
      </button>
      <div className={styles.actions} data-hit-actions="">
        {onCopy && (
          <Button
            appearance="subtle"
            size="small"
            className={styles.actionBtn}
            icon={<Copy16Regular />}
            title={`Copy ${quoted}`}
            aria-label={`Copy ${quoted}`}
            onClick={() => onCopy(quoted, 'the name')}
          />
        )}
        {onQuery && canQuery && (
          <Button
            appearance="subtle"
            size="small"
            className={styles.actionBtn}
            icon={<WindowConsole20Regular />}
            title="Query in the console"
            aria-label={`Query ${h.name} in the console`}
            onClick={() => onQuery(h.database, buildSelectPreviewSql(engine, h.schema, h.name))}
          />
        )}
      </div>
    </div>
  );
});

interface Props {
  engine: SqlEngine;
  databases: SqlDatabase[];
  defaultDatabase?: string;
  initialText?: string;
  onOpen: (s: SqlSelection) => void;
  onOpenDatabase?: (database: string) => void;
  onQuery?: (database: string, text: string) => void;
  onCopy?: (text: string, what: string) => void;
  onClose: () => void;
}

type FlatItem = { key: string; activate: () => void };

const NO_HITS: SqlSearchHit[] = [];

function SqlSearchView({
  engine,
  databases,
  defaultDatabase,
  initialText = '',
  onOpen,
  onOpenDatabase,
  onQuery,
  onCopy,
  onClose,
}: Props) {
  const styles = useStyles();
  const { runOp } = useSqlTab();
  // The lists follow the reads that go on while the search runs (this view and the tree draw them).
  const lists = useSqlObjects();
  const [text, setText] = useState(initialText);
  // What the servers answered, for the search (its key) they answered.
  const [server, setServer] = useState<{ key: string; hits: SqlSearchHit[] }>(() => {
    const first = parseSearch(initialText);
    return { key: `${first.needle}\u0000${first.database ?? ''}`, hits: NO_HITS };
  });
  const [progress, setProgress] = useState<{ done: number; total: number; failed: number } | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const run = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const query = useMemo(() => parseSearch(text), [text]);

  const targets = useMemo(
    () => rankDatabasesForScan(filterDatabasesByToken(databases, query.database), new Set(), query.terms),
    [databases, query.database, query.terms],
  );
  const exactDbMatch = !!query.database && targets.some((d) => d.name.toLowerCase() === query.database!.toLowerCase());

  // Reset server results when the query changes (adjusted during render, not in an effect).
  const nextSearchKey = `${query.needle}\u0000${query.database ?? ''}`;
  if (server.key !== nextSearchKey) {
    setServer({ key: nextSearchKey, hits: NO_HITS });
    setProgress(null);
    setActiveIndex(0);
  }
  const serverHits = server.key === nextSearchKey ? server.hits : NO_HITS;

  // The servers' answers wait for the next frame: a search of hundreds of databases that answer a few
  // milliseconds apart is one render per frame, not one per answer (each answer ranks everything again).
  const waiting = useRef<{ key: string; hits: SqlSearchHit[] } | null>(null);
  const frame = useRef(0);
  const flushHits = useCallback((): void => {
    frame.current = 0;
    const batch = waiting.current;
    waiting.current = null;
    if (!batch) return;
    // Answers of a search that is no longer the one shown are dropped.
    setServer((s) => (s.key === batch.key ? { key: s.key, hits: s.hits.length === 0 ? batch.hits : s.hits.concat(batch.hits) } : s));
  }, []);
  const queueHits = useCallback(
    (key: string, found: SqlSearchHit[]): void => {
      if (waiting.current?.key !== key) waiting.current = { key, hits: [] };
      for (const hit of found) waiting.current.hits.push(hit);
      if (!frame.current) frame.current = requestAnimationFrame(flushHits);
    },
    [flushHits],
  );
  useEffect(
    () => () => {
      if (frame.current) cancelAnimationFrame(frame.current);
    },
    [],
  );

  const stopSearch = (): void => {
    run.current++;
    abortRef.current?.abort();
    abortRef.current = null;
    setProgress(null);
  };

  useEffect(() => {
    const n = ++run.current;
    abortRef.current?.abort();
    abortRef.current = null;
    if (query.terms.length === 0 || targets.length === 0) return;

    const controller = new AbortController();
    abortRef.current = controller;
    const searchKey = `${query.needle}\u0000${query.database ?? ''}`;
    const timer = setTimeout(() => {
      if (controller.signal.aborted || n !== run.current) return;
      setProgress({ done: 0, total: targets.length, failed: 0 });
      void runOp(
        {
          verb: 'Searching',
          label: query.needle,
          signal: controller.signal,
          onCancel: () => {
            run.current++;
            setProgress(null);
          },
        },
        async (opApi, signal) => {
          let nextIdx = 0;
          let done = 0;
          let failed = 0;
          const workers = Array.from({ length: Math.min(SEARCH_CONCURRENCY, targets.length) }, async () => {
            while (!signal.aborted && n === run.current) {
              const i = nextIdx++;
              if (i >= targets.length) return;
              const d = targets[i];
              const term = pickSearchTermForDatabase(d.name, query.terms);
              try {
                const found = term ? await opApi.sqlSearch(d.name, term) : [];
                if (signal.aborted || n !== run.current) return;
                done++;
                if (found.length > 0) queueHits(searchKey, found);
              } catch (err) {
                if (signal.aborted || isSqlCancelled(err)) return;
                done++;
                failed++;
              }
              if (!signal.aborted && n === run.current) {
                setProgress({ done, total: targets.length, failed });
              }
            }
          });
          await Promise.all(workers);
          if (!signal.aborted && n === run.current) {
            setProgress((p) => (p && p.failed > 0 ? { ...p, done: p.total } : null));
          }
        },
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
      if (abortRef.current === controller) abortRef.current = null;
    };
  }, [runOp, targets, query.needle, query.database, query.terms, queueHits]);

  // Instant matches from already-loaded databases in `useSqlCaches`: each list is searched once for a query
  // (objectSearchHits keeps its answer beside the list), so a read of another database costs only that one.
  const cachedHits = useMemo(() => {
    if (query.terms.length === 0) return [];
    const out: SqlSearchHit[] = [];
    for (const d of targets) {
      const st = lists[d.name];
      if (st?.state !== 'read') continue;
      for (const hit of objectSearchHits(d.name, st.objects, query, exactDbMatch)) out.push(hit);
    }
    return out;
  }, [targets, lists, query, exactDbMatch]);

  const shown = useMemo(() => {
    const byKey = new Map<string, SqlSearchHit>();
    for (const h of cachedHits) byKey.set(searchHitKey(h), h);
    for (const h of serverHits) {
      if (matchesSearchHit(h, query, exactDbMatch)) {
        byKey.set(searchHitKey(h), h);
      }
    }
    return rankSearchHits([...byKey.values()], query.terms, defaultDatabase);
  }, [cachedHits, serverHits, query, exactDbMatch, defaultDatabase]);

  const dbHits = useMemo(() => {
    if (query.kinds.size > 0 || query.schema) return [];
    if (query.terms.length === 0 && !query.database) return [];
    return targets.filter((d) => matchesDatabaseName(d.name, query.terms));
  }, [targets, query.kinds.size, query.schema, query.terms, query.database]);

  // What a column hit's table is, by a lookup in its database's list (kept beside the list), not a search of it.
  const kindOf = useCallback(
    (h: SqlSearchHit): SqlObjectKind => {
      if (h.kind !== 'column') return h.kind;
      const state = lists[h.database];
      return (state?.state === 'read' ? objectKindIndex(state.objects).get(objectKindKey(h.schema, h.name)) : undefined) ?? 'table';
    },
    [lists],
  );

  // The rows drawn are the first SEARCH_ROWS_MAX, kind by kind in KINDS' order (each group still says how many it found).
  const { groups, drawn } = useMemo(() => {
    const byKind = new Map<string, SqlSearchHit[]>();
    for (const h of shown) {
      const list = byKind.get(h.kind);
      if (list) list.push(h);
      else byKind.set(h.kind, [h]);
    }
    let room = SEARCH_ROWS_MAX;
    const out: { kind: (typeof KINDS)[number]; total: number; hits: SqlSearchHit[] }[] = [];
    for (const kind of KINDS) {
      const all = byKind.get(kind);
      if (!all || room === 0) continue;
      const hits = all.length > room ? all.slice(0, room) : all;
      room -= hits.length;
      out.push({ kind, total: all.length, hits });
    }
    return { groups: out, drawn: SEARCH_ROWS_MAX - room };
  }, [shown]);

  const flatItems = useMemo<FlatItem[]>(() => {
    const items: FlatItem[] = [];
    for (const d of dbHits) {
      items.push({
        key: `db:${d.name}`,
        activate: () => {
          onOpenDatabase?.(d.name);
          onClose();
        },
      });
    }
    for (const g of groups) {
      for (const h of g.hits) {
        items.push({
          key: searchHitKey(h),
          activate: () => onOpen({ kind: 'object', database: h.database, schema: h.schema, name: h.name, objectKind: kindOf(h) }),
        });
      }
    }
    return items;
  }, [dbHits, groups, onOpen, onOpenDatabase, onClose, kindOf]);

  const safeIndex = flatItems.length > 0 ? Math.min(activeIndex, flatItems.length - 1) : -1;
  const activeKey = safeIndex >= 0 ? flatItems[safeIndex].key : null;

  useEffect(() => {
    if (!activeKey || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-hit-key="${CSS.escape(activeKey)}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeKey]);

  const searching = !!progress && progress.done < progress.total;
  const searchableTotal = databases.filter((d) => (!d.system || d.current) && !d.state).length;
  const totalResults = dbHits.length + shown.length;

  return (
    <div className={styles.root}>
      <div className={styles.head}>
        <Input
          autoFocus
          className={styles.input}
          contentBefore={<Search20Regular />}
          contentAfter={
            text ? (
              <Button
                appearance="transparent"
                size="small"
                className={styles.clearBtn}
                icon={<Dismiss16Regular />}
                aria-label="Clear search"
                onClick={() => setText('')}
              />
            ) : undefined
          }
          placeholder="A database, table, view, column… kind:table schema:sales db:Shop"
          value={text}
          onChange={(_, d) => setText(d.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              onClose();
            } else if (e.key === 'ArrowDown' && flatItems.length > 0) {
              e.preventDefault();
              setActiveIndex((i) => (i + 1) % flatItems.length);
            } else if (e.key === 'ArrowUp' && flatItems.length > 0) {
              e.preventDefault();
              setActiveIndex((i) => (i - 1 + flatItems.length) % flatItems.length);
            } else if (e.key === 'Enter' && safeIndex >= 0) {
              e.preventDefault();
              flatItems[safeIndex]?.activate();
            }
          }}
          aria-label="Search the names"
        />
        {searching && progress && (
          <>
            <Spinner size="tiny" label={`Searching ${progress.done}/${progress.total} databases…`} />
            <Button size="small" onClick={stopSearch}>
              Stop
            </Button>
          </>
        )}
        <Button appearance="subtle" icon={<Dismiss16Regular />} aria-label="Close the search" onClick={onClose} />
      </div>
      <Text className={styles.hint}>
        Names across {query.database ? `${targets.length} of ${searchableTotal}` : searchableTotal} database
        {(query.database ? targets.length : searchableTotal) === 1 ? '' : 's'}. Tokens: kind:table, view, procedure,
        function or column · schema:name · db:name · ↑ ↓ Enter to open.
      </Text>
      <div ref={listRef} className={styles.list} role="list">
        {(query.terms.length > 0 || query.database) && !searching && totalResults === 0 && (
          <div className={styles.empty}>Nothing is called like that.</div>
        )}
        {dbHits.length > 0 && (
          <div>
            <div className={styles.group}>Databases · {dbHits.length}</div>
            {dbHits.map((d) => {
              const key = `db:${d.name}`;
              return (
                <div
                  key={key}
                  data-hit-key={key}
                  role="listitem"
                  className={mergeClasses(styles.row, activeKey === key && styles.rowActive)}
                >
                  <button
                    type="button"
                    className={styles.hit}
                    onClick={() => {
                      onOpenDatabase?.(d.name);
                      onClose();
                    }}
                  >
                    <Database16Regular />
                    <span className={styles.hitText}>
                      <Highlighted text={d.name} terms={query.terms} />
                    </span>
                    {d.current && <span className={styles.type}>connected</span>}
                  </button>
                </div>
              );
            })}
          </div>
        )}
        {groups.map(({ kind, total, hits: group }) => (
          <div key={kind}>
            <div className={styles.group}>
              {kind === 'column' ? 'Columns' : `${kind[0].toUpperCase()}${kind.slice(1)}s`} · {total}
            </div>
            {group.map((h) => {
              const key = searchHitKey(h);
              return (
                <HitRow
                  key={key}
                  hit={h}
                  hitKey={key}
                  objKind={kindOf(h)}
                  active={activeKey === key}
                  terms={query.terms}
                  engine={engine}
                  onOpen={onOpen}
                  onQuery={onQuery}
                  onCopy={onCopy}
                />
              );
            })}
          </div>
        ))}
        {drawn < shown.length && (
          <div className={styles.note}>
            Showing the first {drawn.toLocaleString('en-US')} of {shown.length.toLocaleString('en-US')} results: refine the search to see the others.
          </div>
        )}
        {progress && progress.failed > 0 && !searching && (
          <div className={styles.note}>
            {progress.failed} database{progress.failed === 1 ? '' : 's'} couldn’t be searched.
          </div>
        )}
      </div>
    </div>
  );
}

export const SqlSearch = memo(SqlSearchView);
