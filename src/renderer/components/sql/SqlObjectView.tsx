// A table's or view's page (decision 2A): its head (rows, size, indexes), then the tabs Data
// (3A, SqlDataTab), Structure (columns, keys and indexes), Relations (the keys it holds, those
// pointing at it, an unindexed one flagged) and DDL (read from the catalog). A view, a procedure
// or a function has its Definition, Edit, Diff and Versions (lot 2, SqlDefinition.tsx).
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, Skeleton, SkeletonItem, Tab, TabList, Text, Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { ArrowRight16Regular, Copy16Regular, Key16Regular, Warning16Regular, WindowConsole20Regular } from '@fluentui/react-icons';
import type { SqlEngine, SqlForeignKey, SqlObjectKind, SqlTableDetails } from '../../../shared/types';
import { AppError } from '../../../shared/errors';
import { asAppError, useErrors } from '../../hooks/useErrors';
import { useResolvedTheme } from '../../hooks/useResolvedTheme';
import { LoadError } from '../LoadError';
import { CodeEditor } from '../CodeEditor';
import { SqlDataTab } from './SqlDataTab';
import { SqlDefinition, type DefinitionView } from './SqlDefinition';
import { objectIcon } from './SqlTree';
import { buildSelectPreviewSql } from '../../../shared/sqlPaging';
import { isSqlCancelled, shortCount, shortSize, useSqlTab, type SqlSelection } from './useSql';
import { sqlLanguage } from './sqlLanguage';

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' },
  head: { padding: '12px 18px 0', display: 'flex', flexDirection: 'column', gap: '2px' },
  crumbs: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  titleRow: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 },
  title: { fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  facts: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  tabs: { padding: '0 10px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  body: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' },
  scroll: { flex: 1, minHeight: 0, overflow: 'auto', padding: '14px 18px' },
  dataPane: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' },
  hidden: { display: 'none' },
  grid: { borderCollapse: 'collapse', fontSize: tokens.fontSizeBase200, minWidth: '640px' },
  th: {
    textAlign: 'left',
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground3,
    padding: '6px 12px 6px 0',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    whiteSpace: 'nowrap',
  },
  td: { padding: '5px 12px 5px 0', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, verticalAlign: 'top' },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontSize: '12px' },
  dim: { color: tokens.colorNeutralForeground3 },
  badges: { display: 'flex', flexWrap: 'wrap', gap: '4px' },
  section: { fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, letterSpacing: '0.02em', textTransform: 'uppercase', color: tokens.colorNeutralForeground3, margin: '18px 0 6px' },
  rel: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    padding: '8px 12px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    marginBottom: '6px',
    backgroundColor: tokens.colorNeutralBackground2,
  },
  relName: { fontWeight: tokens.fontWeightSemibold },
  works: { color: tokens.colorPaletteMarigoldForeground1, display: 'inline-flex', alignItems: 'center', gap: '4px' },
  editor: { flex: 1, minHeight: 0, padding: '12px 18px', display: 'flex', flexDirection: 'column', gap: '6px' },
  note: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
});

type TabName = 'data' | 'structure' | 'relations' | DefinitionView;

interface Props {
  engine: SqlEngine;
  selection: Extract<SqlSelection, { kind: 'object' }>;
  onOpen: (s: SqlSelection) => void;
  onQuery: (database: string, text: string) => void;
  onCopy: (text: string, what: string) => void;
}

const KIND_WORD: Record<SqlObjectKind, string> = { table: 'Table', view: 'View', procedure: 'Procedure', function: 'Function' };

function SqlObjectViewImpl({ engine, selection, onOpen, onQuery, onCopy }: Props) {
  const styles = useStyles();
  const { table } = useSqlTab();
  const { report } = useErrors();
  const { database, schema, name, objectKind } = selection;
  const readable = objectKind === 'table' || objectKind === 'view';
  const [details, setDetails] = useState<SqlTableDetails | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [tab, setTab] = useState<TabName>(readable ? 'data' : 'ddl');
  const [attempt, setAttempt] = useState(0);
  // The Data tab stays mounted once it has shown, hidden while another tab does: coming back finds its rows, filters,
  // sort and column widths where they were, instead of reading the first page again.
  const dataShown = readable && tab === 'data' && !!details;
  const [dataSeen, setDataSeen] = useState(false);
  if (dataShown && !dataSeen) setDataSeen(true);
  const queryTable = useCallback((text: string) => onQuery(database, text), [onQuery, database]);

  useEffect(() => {
    if (!readable) return;
    let live = true;
    table(database, schema, name).then(
      (d) => live && setDetails(d),
      (err: unknown) => live && setError(report(err, { source: 'sql', message: `Couldn’t read ${schema}.${name}` })),
    );
    return () => {
      live = false;
    };
  }, [readable, table, database, schema, name, report, attempt]);

  const q = engine === 'postgres' ? (n: string) => `"${n.replace(/"/g, '""')}"` : (n: string) => `[${n.replace(/]/g, ']]')}]`;
  const full = `${q(schema)}.${q(name)}`;
  const facts = details
    ? [
        details.rows !== undefined ? `${shortCount(details.rows)} rows${engine === 'postgres' ? ' (estimate)' : ''}` : null,
        details.sizeKb !== undefined ? shortSize(details.sizeKb) : null,
        `${details.columns.length} columns`,
        details.indexes.length ? `${details.indexes.length} index${details.indexes.length > 1 ? 'es' : ''}` : null,
        details.key ? `key ${details.key.join(', ')}` : details.kind === 'table' ? 'no key' : null,
      ].filter(Boolean)
    : [];

  return (
    <div className={styles.root}>
      <div className={styles.head}>
        <span className={styles.crumbs}>
          {database} › {schema} › {KIND_WORD[objectKind]}s
        </span>
        <div className={styles.titleRow}>
          {objectIcon(objectKind)}
          <span className={styles.title}>{name}</span>
          <Badge appearance="tint" color="informative" size="small">
            {KIND_WORD[objectKind]}
          </Badge>
          <Tooltip content="Copy the name" relationship="label">
            <Button appearance="subtle" size="small" icon={<Copy16Regular />} onClick={() => onCopy(full, 'the name')} />
          </Tooltip>
          <span style={{ flex: 1 }} />
          {readable && (
            <Button
              size="small"
              icon={<WindowConsole20Regular />}
              onClick={() => onQuery(database, buildSelectPreviewSql(engine, schema, name))}
            >
              Query
            </Button>
          )}
        </div>
        <span className={styles.facts}>{facts.join(' · ')}</span>
      </div>
      <TabList className={styles.tabs} size="small" selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as TabName)}>
        {readable && <Tab value="data">Data</Tab>}
        {readable && <Tab value="structure">Structure</Tab>}
        {readable && <Tab value="relations">Relations</Tab>}
        <Tab value="ddl">{readable && objectKind === 'table' ? 'DDL' : 'Definition'}</Tab>
        {objectKind !== 'table' && <Tab value="edit">Edit</Tab>}
        {objectKind !== 'table' && <Tab value="diff">Diff</Tab>}
        {objectKind !== 'table' && <Tab value="versions">Versions</Tab>}
      </TabList>
      <div className={styles.body}>
        {readable && details && (dataSeen || dataShown) && (
          <div className={dataShown ? styles.dataPane : styles.hidden}>
            <SqlDataTab database={database} details={details} onQuery={queryTable} />
          </div>
        )}
        {dataShown ? null : readable && error && !details ? (
          <LoadError size="page" title={`Couldn’t read ${name}`} error={error} onRetry={() => { setError(null); setAttempt((a) => a + 1); }} />
        ) : objectKind !== 'table' && (tab === 'ddl' || tab === 'edit' || tab === 'diff' || tab === 'versions') ? (
          <SqlDefinition engine={engine} database={database} schema={schema} name={name} kind={objectKind} view={tab} onView={setTab} />
        ) : readable && !details && tab !== 'ddl' ? (
          <div className={styles.scroll}>
            <Skeleton aria-label="Reading the table" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {[90, 76, 84, 60, 70].map((w, i) => (
                <SkeletonItem key={i} shape="rectangle" size={16} style={{ width: `${w}%` }} />
              ))}
            </Skeleton>
          </div>
        ) : tab === 'structure' && details ? (
          <Structure details={details} />
        ) : tab === 'relations' && details ? (
          <Relations details={details} database={database} onOpen={onOpen} />
        ) : (
          <Ddl engine={engine} database={database} schema={schema} name={name} kind={objectKind} />
        )}
      </div>
    </div>
  );
}

function Structure({ details }: { details: SqlTableDetails }) {
  const styles = useStyles();
  const fkOf = (col: string): SqlForeignKey | undefined => details.foreignKeys.find((f) => f.columns.includes(col));
  return (
    <div className={styles.scroll}>
      <table className={styles.grid}>
        <thead>
          <tr>
            <th className={styles.th}>Column</th>
            <th className={styles.th}>Type</th>
            <th className={styles.th}>Null</th>
            <th className={styles.th}>Default</th>
            <th className={styles.th}>Keys and indexes</th>
          </tr>
        </thead>
        <tbody>
          {details.columns.map((c) => {
            const fk = fkOf(c.name);
            const ixs = details.indexes.filter((i) => !i.primary && i.columns.some((x) => x === c.name || x === `"${c.name}"`));
            return (
              <tr key={c.name}>
                <td className={mergeClasses(styles.td, styles.mono)}>
                  {c.primaryKey ? <Key16Regular style={{ verticalAlign: 'text-bottom', marginRight: 4 }} /> : null}
                  {c.name}
                </td>
                <td className={mergeClasses(styles.td, styles.mono)}>{c.type}</td>
                <td className={styles.td}>{c.nullable ? 'NULL' : <span className={styles.dim}>NOT NULL</span>}</td>
                <td className={mergeClasses(styles.td, styles.mono, styles.dim)}>{c.computed ? `= ${c.computed}` : c.identity && !c.default ? 'identity' : (c.default ?? '')}</td>
                <td className={styles.td}>
                  <span className={styles.badges}>
                    {c.primaryKey && <Badge appearance="filled" color="warning" size="small">PK</Badge>}
                    {fk && (
                      <Badge appearance="tint" color="brand" size="small">
                        FK → {fk.refTable}
                      </Badge>
                    )}
                    {c.rowVersion && <Badge appearance="tint" size="small">rowversion</Badge>}
                    {c.heavy && (
                      <Tooltip relationship="description" content="Cut to 200 characters in the Data tab, read in full when the row opens.">
                        <Badge appearance="outline" size="small">heavy</Badge>
                      </Tooltip>
                    )}
                    {ixs.map((i) => (
                      <Badge key={i.name} appearance="outline" size="small">
                        {i.unique ? 'UQ ' : ''}
                        {i.name}
                      </Badge>
                    ))}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {details.indexes.length > 0 && (
        <>
          <div className={styles.section}>Indexes</div>
          <table className={styles.grid}>
            <thead>
              <tr>
                <th className={styles.th}>Name</th>
                <th className={styles.th}>Columns</th>
                <th className={styles.th}>Kind</th>
              </tr>
            </thead>
            <tbody>
              {details.indexes.map((i) => (
                <tr key={i.name}>
                  <td className={mergeClasses(styles.td, styles.mono)}>{i.name}</td>
                  <td className={mergeClasses(styles.td, styles.mono)}>
                    {i.columns.join(', ')}
                    {i.include?.length ? <span className={styles.dim}> include {i.include.join(', ')}</span> : null}
                    {i.filter ? <span className={styles.dim}> where {i.filter}</span> : null}
                  </td>
                  <td className={styles.td}>{[i.primary ? 'primary key' : i.unique ? 'unique' : null, i.kind].filter(Boolean).join(' · ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {!details.key && details.kind === 'table' && (
        <Text className={styles.note} block style={{ marginTop: 12 }}>
          No primary key nor unique index without NULL: the Data tab reads its first 1,000 rows, then stops.
        </Text>
      )}
    </div>
  );
}

function Relations({ details, database, onOpen }: { details: SqlTableDetails; database: string; onOpen: (s: SqlSelection) => void }) {
  const styles = useStyles();
  const open = (schema: string, name: string): void => onOpen({ kind: 'object', database, schema, name, objectKind: 'table' });
  const row = (fk: SqlForeignKey, out: boolean) => (
    <div key={fk.name} className={styles.rel}>
      <ArrowRight16Regular style={{ transform: out ? undefined : 'scaleX(-1)' }} />
      <Button appearance="transparent" size="small" className={styles.relName} onClick={() => (out ? open(fk.refSchema, fk.refTable) : open(fk.schema, fk.table))}>
        {out ? `${fk.refSchema}.${fk.refTable}` : `${fk.schema}.${fk.table}`}
      </Button>
      <span className={mergeClasses(styles.mono, styles.dim)}>
        {out
          ? `${fk.columns.join(', ')} → ${fk.refColumns.join(', ')}`
          : `${fk.table}.${fk.columns.join(', ')} → ${fk.refColumns.join(', ')}`}
      </span>
      {fk.onDelete && <Badge appearance="outline" size="small">on delete {fk.onDelete.toLowerCase()}</Badge>}
      <span style={{ flex: 1 }} />
      {!fk.indexed && (
        <Tooltip
          relationship="description"
          content={`No index starts with ${fk.table}.${fk.columns.join(', ')}: a join or a delete from ${fk.refTable} reads all of ${fk.table}.`}
        >
          <span className={styles.works}>
            <Warning16Regular /> no index
          </span>
        </Tooltip>
      )}
    </div>
  );
  return (
    <div className={styles.scroll}>
      <div className={styles.section} style={{ marginTop: 0 }}>
        Points at ({details.foreignKeys.length})
      </div>
      {details.foreignKeys.length === 0 ? <Text className={styles.note}>This table holds no foreign key.</Text> : details.foreignKeys.map((f) => row(f, true))}
      <div className={styles.section}>Referenced by ({details.referencedBy.length})</div>
      {details.referencedBy.length === 0 ? <Text className={styles.note}>No foreign key points at this table.</Text> : details.referencedBy.map((f) => row(f, false))}
    </div>
  );
}

function Ddl({ engine, database, schema, name, kind }: { engine: SqlEngine; database: string; schema: string; name: string; kind: SqlObjectKind }) {
  const styles = useStyles();
  const { runOp } = useSqlTab();
  const { report } = useErrors();
  const dark = useResolvedTheme() === 'dark';
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [attempt, setAttempt] = useState(0);
  const language = useMemo(() => sqlLanguage(engine, null), [engine]);
  useEffect(() => {
    let live = true;
    runOp({ verb: 'Reading DDL', label: `${schema}.${name}` }, (opApi) => opApi.sqlDdl(database, schema, name, kind)).then(
      (t) => live && setText(t),
      (err: unknown) => {
        if (!live) return;
        setError(isSqlCancelled(err) ? asAppError(err, 'sqlDdl') : report(err, { source: 'sql', message: `Couldn’t read the definition of ${schema}.${name}` }));
      },
    );
    return () => {
      live = false;
    };
  }, [runOp, database, schema, name, kind, report, attempt]);
  if (error) return <LoadError size="page" title="Couldn’t read the definition" error={error} onRetry={() => { setError(null); setAttempt((a) => a + 1); }} />;
  if (text === null) {
    return (
      <div className={styles.scroll}>
        <Skeleton aria-label="Reading the definition" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {[50, 70, 64, 40].map((w, i) => (
            <SkeletonItem key={i} shape="rectangle" size={16} style={{ width: `${w}%` }} />
          ))}
        </Skeleton>
      </div>
    );
  }
  return (
    <div className={styles.editor}>
      <div style={{ flex: 1, minHeight: 0 }}>
        <CodeEditor value={text} onChange={() => undefined} json={false} language={language} dark={dark} ariaLabel={`Definition of ${name}`} disabled />
      </div>
      <span className={styles.note}>
        {kind === 'table' ? 'Written from the server’s catalog.' : 'As the server keeps it.'} Changes come in a later version: this tab reads only.
      </span>
    </div>
  );
}

export const SqlObjectView = memo(SqlObjectViewImpl);
