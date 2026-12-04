// A folder opened as a workspace (lot 4, decision 15A), shown in place of the tabs like Settings:
// its .sql queries (edited here, saved as typed with the file's own line endings, run on the
// connection chosen each time with Run on ▾, in that connection's console and through its
// rules), its migrations' state in each database it names (EF Core or Flyway: applied, pending,
// checksum differs; a pending Flyway version runs on a connection from here, as a migration for
// the rules), and .ridestack/workspace.json (connections by name and environment, never a
// secret). A password found in a file is masked, the file read only, and Move to Ridestack keeps
// it in Ridestack's connections. Ridestack reads and writes only inside the folder.
import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  Menu,
  MenuDivider,
  MenuGroupHeader,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Spinner,
  Tooltip,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import {
  ArrowClockwise16Regular,
  Braces16Regular,
  ChevronDown12Regular,
  Database16Regular,
  Dismiss16Regular,
  DocumentText16Regular,
  FolderOpen16Regular,
  Info16Regular,
  LockClosed16Regular,
  Play16Filled,
  Save16Regular,
  Warning16Regular,
} from '@fluentui/react-icons';
import type { ConnectionEnvironment, SavedConnection, SqlWorkspaceConnection, SqlWorkspaceFileText, SqlWorkspaceMigrations, SqlWorkspaceView } from '../../../../shared/types';
import { classifySql } from '../../../../shared/sqlClassify';
import { matchConnection } from '../../../../shared/sqlWorkspace';
import { electronAPI } from '../../../electronApi';
import { useErrors } from '../../../hooks/useErrors';
import { useNotify } from '../../../hooks/useNotify';
import { useResolvedTheme } from '../../../hooks/useResolvedTheme';
import { CodeEditor } from '../../CodeEditor';
import { LoadError } from '../../LoadError';
import type { AppError } from '../../../../shared/errors';
import { runOnConnection } from '../sqlRequests';
import { FEATURE_GRAPHQL } from '../../../../shared/features';
import { sqlLanguage } from '../sqlLanguage';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, backgroundColor: tokens.colorNeutralBackground1 },
  head: { display: 'flex', alignItems: 'center', gap: '10px', minHeight: '44px', padding: '0 12px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground2, flexWrap: 'wrap' },
  name: { fontWeight: tokens.fontWeightSemibold, fontSize: tokens.fontSizeBase400 },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  spacer: { flex: 1 },
  body: { display: 'flex', flex: 1, minHeight: 0 },
  tree: { width: '280px', flexShrink: 0, borderRight: `1px solid ${tokens.colorNeutralStroke2}`, overflow: 'auto', padding: '8px 0', display: 'flex', flexDirection: 'column', '& > *': { flexShrink: 0 } },
  group: { fontSize: '11px', fontWeight: tokens.fontWeightSemibold, textTransform: 'uppercase', letterSpacing: '0.04em', color: tokens.colorNeutralForeground3, padding: '10px 14px 4px', display: 'flex', alignItems: 'center', gap: '6px' },
  node: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    minHeight: '28px',
    padding: '0 10px 0 22px',
    border: 'none',
    background: 'none',
    width: '100%',
    textAlign: 'left',
    cursor: 'pointer',
    color: tokens.colorNeutralForeground1,
    fontSize: tokens.fontSizeBase200,
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
  },
  nodeSel: { backgroundColor: tokens.colorNeutralBackground1Selected, fontWeight: tokens.fontWeightSemibold },
  nodeText: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  badge: { fontSize: '10px', padding: '0 6px', borderRadius: tokens.borderRadiusCircular, backgroundColor: tokens.colorNeutralBackground3, color: tokens.colorNeutralForeground3, whiteSpace: 'nowrap' },
  attn: { backgroundColor: tokens.colorPaletteRedBackground1, color: tokens.colorPaletteRedForeground1 },
  main: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 },
  fileBar: { display: 'flex', alignItems: 'center', gap: '8px', minHeight: '40px', padding: '0 12px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, flexWrap: 'wrap' },
  editor: { flex: 1, minHeight: 0, display: 'flex', '& > *': { flex: 1, minWidth: 0 } },
  banner: { display: 'flex', alignItems: 'flex-start', gap: '10px', padding: '8px 14px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, fontSize: tokens.fontSizeBase200 },
  warn: { backgroundColor: tokens.colorPaletteMarigoldBackground1 },
  danger: { backgroundColor: tokens.colorPaletteRedBackground1 },
  info: { backgroundColor: tokens.colorNeutralBackground3 },
  bannerText: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '4px' },
  bannerTitle: { fontWeight: tokens.fontWeightSemibold },
  secret: { display: 'flex', alignItems: 'center', gap: '8px' },
  pane: { flex: 1, overflow: 'auto', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '12px', '& > *': { flexShrink: 0 } },
  table: { borderCollapse: 'collapse', fontSize: tokens.fontSizeBase200, width: '100%' },
  th: { textAlign: 'left', padding: '6px 8px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, color: tokens.colorNeutralForeground3, fontWeight: tokens.fontWeightSemibold, whiteSpace: 'nowrap' },
  td: { padding: '6px 8px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, verticalAlign: 'top' },
  state: { whiteSpace: 'nowrap' },
  pending: { color: tokens.colorPaletteMarigoldForeground1, fontWeight: tokens.fontWeightSemibold },
  bad: { color: tokens.colorPaletteRedForeground1, fontWeight: tokens.fontWeightSemibold },
  ok: { color: tokens.colorPaletteGreenForeground1 },
  conn: { display: 'flex', alignItems: 'center', gap: '6px', padding: '3px 14px 3px 22px', fontSize: tokens.fontSizeBase200 },
  empty: { padding: '24px', color: tokens.colorNeutralForeground3, textAlign: 'center' },
});

type View = { kind: 'file'; path: string } | { kind: 'migrations' } | { kind: 'none' };

interface Props {
  id: string;
  saved: SavedConnection[];
  environments: ConnectionEnvironment[];
  onClose: () => void;
  onCloseWorkspace: () => void;
}

const engineOf = (c: SavedConnection): 'sqlserver' | 'postgres' | null => (c.broker === 'sqlserver' || c.broker === 'postgres' ? c.broker : null);

export function WorkspacePage({ id, saved, environments, onClose, onCloseWorkspace }: Props) {
  const styles = useStyles();
  const { report } = useErrors();
  const notify = useNotify();
  const dark = useResolvedTheme() === 'dark';
  const [ws, setWs] = useState<SqlWorkspaceView | null>(null);
  const [loadError, setLoadError] = useState<AppError | null>(null);
  const [reads, setReads] = useState(0);
  const [view, setView] = useState<View>({ kind: 'none' });
  const [file, setFile] = useState<SqlWorkspaceFileText | null>(null);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [migrations, setMigrations] = useState<SqlWorkspaceMigrations | null>(null);
  const [migReads, setMigReads] = useState(0);
  const [moving, setMoving] = useState<{ index: number; label: string } | null>(null);
  const [creating, setCreating] = useState<{ name: string; picked: string[] } | null>(null);

  const sqlSaved = useMemo(() => saved.filter((c) => engineOf(c) && !c.unreadable), [saved]);
  const envName = (envId: string | undefined): string | undefined => environments.find((e) => e.id === envId)?.name;

  useEffect(() => {
    let live = true;
    electronAPI.wsView(id).then(
      (v) => {
        if (!live) return;
        setWs(v);
        setLoadError(null);
        setView((cur) => (cur.kind !== 'none' ? cur : v.lastFile && v.files.some((f) => f.path === v.lastFile) ? { kind: 'file', path: v.lastFile } : v.migrations ? { kind: 'migrations' } : v.files[0] ? { kind: 'file', path: v.files[0].path } : cur));
      },
      (err: unknown) => live && setLoadError(report(err, { source: 'sql', message: 'Couldn’t read the folder' })),
    );
    return () => {
      live = false;
    };
  }, [id, reads, report]);

  // The file shown: read (secrets masked), remembered for when the workspace opens again.
  const path = view.kind === 'file' ? view.path : null;
  useEffect(() => {
    if (!path) return;
    let live = true;
    electronAPI.wsReadFile(id, path).then(
      (f) => {
        if (!live) return;
        setFile(f);
        setText(f.text);
      },
      (err: unknown) => live && report(err, { source: 'sql', message: 'Couldn’t read the file', toast: { title: 'Couldn’t read the file' } }),
    );
    void electronAPI.wsSetLastFile(id, path).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [id, path, report]);

  useEffect(() => {
    if (view.kind !== 'migrations') return;
    let live = true;
    electronAPI.wsMigrations(id).then(
      (m) => live && setMigrations(m),
      (err: unknown) => live && report(err, { source: 'sql', message: 'Couldn’t read the migrations', toast: { title: 'Couldn’t read the migrations' } }),
    );
    return () => {
      live = false;
    };
  }, [id, view.kind, migReads, report]);

  const shownFile = file && file.path === path ? file : null;
  const dirty = !!shownFile && text !== shownFile.text;
  const save = useCallback(() => {
    if (!shownFile || shownFile.readOnly || !dirty) return;
    setSaving(true);
    electronAPI
      .wsSaveFile(id, shownFile.path, text)
      .then(
        (f) => {
          setFile(f);
          setText(f.text);
          notify.done(`Saved ${f.path.split('/').pop()}`, `Line endings kept as in the file (${f.eol === '\r\n' ? 'CRLF' : 'LF'}).`);
          if (f.path === '.ridestack/workspace.json') setReads((r) => r + 1);
        },
        (err: unknown) => report(err, { source: 'sql', message: 'Couldn’t save the file', toast: { title: 'Couldn’t save it' } }),
      )
      .finally(() => setSaving(false));
  }, [id, shownFile, text, dirty, notify, report]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        save();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save]);

  // The workspace's connections, matched with the saved ones by their name.
  const conns = useMemo(
    () => (ws?.config?.connections ?? []).map((c) => ({ ...c, saved: matchConnection(c, sqlSaved) })),
    [ws, sqlSaved],
  );

  const runOn = (c: SavedConnection, database?: string): void => {
    if (!shownFile) return;
    const engine = engineOf(c) ?? 'sqlserver';
    const reads = classifySql(engine, text).kind === 'read';
    const migration = shownFile.migration?.tool === 'flyway' && text === shownFile.text ? { workspaceId: id, path: shownFile.path, name: shownFile.path.split('/').pop() ?? shownFile.path } : undefined;
    runOnConnection(c.id, { kind: 'console', request: { text, ...(database ? { database } : {}), ...(reads ? { run: true } : {}), ...(migration ? { migration } : {}) } });
    onClose();
  };

  const runMigration = (savedId: string, wc: SqlWorkspaceConnection, filePath: string): void => {
    electronAPI.wsReadFile(id, filePath).then(
      (f) => {
        if (f.readOnly) {
          notify.done('This migration holds a password', 'Move it to Ridestack first, then run the migration.');
          return;
        }
        runOnConnection(savedId, { kind: 'console', request: { text: f.text, ...(wc.database ? { database: wc.database } : {}), migration: { workspaceId: id, path: filePath, name: filePath.split('/').pop() ?? filePath } } });
        onClose();
      },
      (err: unknown) => report(err, { source: 'sql', message: 'Couldn’t read the migration', toast: { title: 'Couldn’t read it' } }),
    );
  };

  const moveSecret = (): void => {
    if (!moving || !shownFile) return;
    electronAPI.wsMoveSecret(id, shownFile.path, moving.index, moving.label).then(
      ({ connection, file: f }) => {
        setFile(f);
        setText(f.text);
        setMoving(null);
        setReads((r) => r + 1);
        notify.done(`Kept in Ridestack as ${connection.label}`, 'Its password is sealed with Ridestack’s connections; the file no longer holds it.');
      },
      (err: unknown) => report(err, { source: 'sql', message: 'Couldn’t move the password', toast: { title: 'Couldn’t move it' } }),
    );
  };

  const createConfig = (): void => {
    if (!creating || !ws) return;
    const picked = sqlSaved.filter((c) => creating.picked.includes(c.id));
    electronAPI
      .wsSaveConfig(id, {
        ridestack: 1,
        name: creating.name.trim() || ws.name,
        connections: picked.map((c) => ({ name: c.label, engine: engineOf(c)!, ...(envName(c.environment) ? { environment: envName(c.environment) } : {}) })),
        ...(ws.migrations ? { migrations: { tool: ws.migrations.tool === 'ef' ? 'ef-core' : ws.migrations.tool, path: ws.migrations.path } } : {}),
      })
      .then(
        (v) => {
          setWs(v);
          setCreating(null);
          setView({ kind: 'file', path: '.ridestack/workspace.json' });
          notify.done('Wrote .ridestack/workspace.json', 'Commit it: the team opens the same connections, by name; each keeps their own sign-in.');
        },
        (err: unknown) => report(err, { source: 'sql', message: 'Couldn’t write workspace.json', toast: { title: 'Couldn’t write it' } }),
      );
  };

  const language = useMemo(() => sqlLanguage(conns[0]?.engine ?? 'sqlserver', null), [conns]);

  if (loadError && !ws) {
    return (
      <div className={styles.root}>
        <LoadError size="page" title="Couldn’t read the folder" error={loadError} onRetry={() => setReads((r) => r + 1)} />
      </div>
    );
  }
  if (!ws) {
    return (
      <div className={styles.root}>
        <div className={styles.empty}>
          <Spinner size="small" label="Reading the folder…" />
        </div>
      </div>
    );
  }

  const queries = ws.files.filter((f) => f.kind === 'query');
  const migs = ws.files.filter((f) => f.kind === 'migration');
  const docs = ws.files.filter((f) => f.kind === 'doc' || (f.kind === 'other' && f.path !== '.ridestack/workspace.json'));
  const node = (p: string, label: string, icon: ReactElement, secrets = 0, badge?: string) => (
    <button key={p} type="button" className={mergeClasses(styles.node, path === p && styles.nodeSel)} onClick={() => setView({ kind: 'file', path: p })} title={p}>
      {icon}
      <span className={styles.nodeText}>{label}</span>
      {path === p && dirty && <span className={styles.badge}>changed</span>}
      {secrets > 0 && <span className={mergeClasses(styles.badge, styles.attn)}>password</span>}
      {badge && <span className={styles.badge}>{badge}</span>}
    </button>
  );
  const isSql = !!shownFile && shownFile.path.endsWith('.sql');
  // A .graphql file runs on a GraphQL connection's counter (the GraphQL module, lot ②).
  const isGraphql = FEATURE_GRAPHQL && !!shownFile && /\.(graphql|gql)$/i.test(shownFile.path);
  const graphqlSaved = isGraphql ? saved.filter((c) => c.broker === 'graphql' && !c.unreadable) : [];
  const tool = ws.migrations?.tool === 'ef' ? 'EF Core' : ws.migrations?.tool === 'flyway' ? 'Flyway' : ws.migrations?.tool === 'liquibase' ? 'Liquibase' : ws.migrations ? 'SQL' : null;
  const others = sqlSaved.filter((c) => !conns.some((x) => x.saved?.id === c.id));

  return (
    <div className={styles.root}>
      <div className={styles.head}>
        <FolderOpen16Regular />
        <span className={styles.name}>{ws.name}</span>
        <span className={styles.muted}>
          {ws.path}
          {ws.branch ? ` · ${ws.branch}` : ''}
        </span>
        <span className={styles.spacer} />
        <span className={styles.muted}>AI assistants don’t see it</span>
        <Button size="small" appearance="subtle" icon={<ArrowClockwise16Regular />} onClick={() => setReads((r) => r + 1)}>
          Refresh
        </Button>
        <Button size="small" appearance="subtle" onClick={onCloseWorkspace}>
          Close the workspace
        </Button>
        <Tooltip content="Back to the tabs (the workspace stays open)" relationship="label">
          <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} onClick={onClose} />
        </Tooltip>
      </div>
      <div className={styles.body}>
        <nav className={styles.tree} aria-label="The workspace’s files">
          <span className={styles.group}>Queries</span>
          {queries.length === 0 && <span className={styles.conn}>No .sql file</span>}
          {queries.map((f) => node(f.path, f.path, <DocumentText16Regular />, f.secrets))}
          {ws.migrations && (
            <>
              <span className={styles.group}>
                Migrations <span className={styles.badge}>{tool}</span>
              </span>
              <button type="button" className={mergeClasses(styles.node, view.kind === 'migrations' && styles.nodeSel)} onClick={() => setView({ kind: 'migrations' })}>
                <Database16Regular />
                <span className={styles.nodeText}>State by database</span>
              </button>
              {migs.map((f) => node(f.path, f.path.split('/').pop() ?? f.path, <DocumentText16Regular />, f.secrets))}
            </>
          )}
          {docs.length > 0 && <span className={styles.group}>Other files</span>}
          {docs.map((f) => node(f.path, f.path, <DocumentText16Regular />, f.secrets))}
          <span className={styles.group}>.ridestack</span>
          {ws.files.some((f) => f.path === '.ridestack/workspace.json') ? (
            node('.ridestack/workspace.json', 'workspace.json', <Braces16Regular />, 0, ws.configError ? 'unreadable' : undefined)
          ) : (
            <button type="button" className={styles.node} onClick={() => setCreating({ name: ws.name, picked: [] })}>
              <Braces16Regular />
              <span className={styles.nodeText}>Create workspace.json…</span>
            </button>
          )}
          <span className={styles.group}>Connections of the workspace</span>
          {conns.length === 0 && <span className={styles.conn}>None named in workspace.json</span>}
          {conns.map((c) => (
            <span key={c.name} className={styles.conn} title={c.saved ? `Ridestack’s connection ${c.saved.label}` : 'Not on this computer: add a connection with this name'}>
              <Database16Regular />
              <span className={styles.nodeText}>{c.name}</span>
              {c.environment && <span className={styles.badge}>{c.environment}</span>}
              {!c.saved && <span className={mergeClasses(styles.badge, styles.attn)}>add it</span>}
            </span>
          ))}
          {ws.truncated && <span className={styles.conn}>More files than Ridestack lists (2,000).</span>}
        </nav>

        <main className={styles.main}>
          {ws.configError && (
            <div className={mergeClasses(styles.banner, styles.warn)} role="alert">
              <Warning16Regular />
              <span className={styles.bannerText}>
                <span className={styles.bannerTitle}>workspace.json can’t be read</span>
                {ws.configError}
              </span>
            </div>
          )}
          {view.kind === 'migrations' ? (
            <div className={styles.pane}>
              <div className={styles.fileBar} style={{ padding: 0, borderBottom: 'none' }}>
                <span className={styles.name}>Migrations · {tool}</span>
                <span className={styles.muted}>{ws.migrations?.path || 'the folder'}</span>
                <span className={styles.spacer} />
                <Button size="small" appearance="subtle" icon={<ArrowClockwise16Regular />} onClick={() => setMigReads((n) => n + 1)}>
                  Read again
                </Button>
              </div>
              {!migrations ? (
                <Spinner size="small" label="Reading each database’s history…" />
              ) : (
                <>
                  {migrations.connections.length === 0 && (
                    <div className={mergeClasses(styles.banner, styles.info)}>
                      <Info16Regular />
                      <span className={styles.bannerText}>workspace.json names no connection: Ridestack can’t say where each migration ran. Create it, or name them in it.</span>
                    </div>
                  )}
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th className={styles.th}>File</th>
                        {migrations.connections.map((c) => (
                          <th key={c.name} className={styles.th} title={c.error}>
                            {c.name}
                            {c.environment ? ` · ${c.environment}` : ''}
                            {c.error ? ' ⚠' : !c.history ? ' · no history' : ''}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {migrations.files.map((f) => (
                        <tr key={f.path}>
                          <td className={styles.td}>
                            <button type="button" className={styles.node} style={{ padding: 0 }} onClick={() => setView({ kind: 'file', path: f.path })}>
                              <span className={styles.nodeText}>{f.path.split('/').pop()}</span>
                            </button>
                          </td>
                          {migrations.connections.map((c) => {
                            const st = f.states[c.name]?.state ?? 'unknown';
                            const wc = conns.find((x) => x.name === c.name);
                            return (
                              <td key={c.name} className={styles.td}>
                                <span className={mergeClasses(styles.state, st === 'pending' && styles.pending, (st === 'checksum' || st === 'failed') && styles.bad, st === 'applied' && styles.ok)}>
                                  {st === 'checksum' ? 'checksum differs' : st === 'unknown' ? '—' : st}
                                  {f.states[c.name]?.at ? ` · ${f.states[c.name]!.at!.slice(0, 10)}` : ''}
                                </span>
                                {st === 'pending' && f.tool === 'flyway' && c.savedId && wc && (
                                  <div>
                                    <Button size="small" appearance="subtle" icon={<Play16Filled />} onClick={() => runMigration(c.savedId!, wc, f.path)}>
                                      Run on {c.name}
                                    </Button>
                                  </div>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {migrations.missing.length > 0 && (
                    <span className={styles.muted}>
                      In a database’s history, not in the folder: {migrations.missing.slice(0, 8).map((m) => `${m.id} (${m.connection})`).join(', ')}
                      {migrations.missing.length > 8 ? '…' : ''}
                    </span>
                  )}
                  {migrations.connections.filter((c) => c.error).map((c) => (
                    <span key={c.name} className={styles.muted}>
                      {c.name}: {c.error}
                    </span>
                  ))}
                  <span className={styles.muted}>
                    {migrations.tool === 'ef'
                      ? 'Ridestack reads __EFMigrationsHistory on each connection and matches it with the files’ names. It never runs a C# migration: dotnet ef database update, or your deployment, does.'
                      : 'Ridestack reads flyway_schema_history on each connection: versions, checksums, dates. It runs a pending version where you ask, in that connection’s console, as a migration for its rules, and writes its line in flyway_schema_history in the same transaction; on PROD, your deployment usually does.'}
                  </span>
                </>
              )}
            </div>
          ) : shownFile ? (
            <>
              <div className={styles.fileBar}>
                <span className={styles.name}>{shownFile.path}</span>
                <span className={styles.muted}>{shownFile.readOnly ? 'read only' : dirty ? 'changed, not saved' : `saved · line endings kept (${shownFile.eol === '\r\n' ? 'CRLF' : 'LF'})`}</span>
                <span className={styles.spacer} />
                {!shownFile.readOnly && (
                  <Button size="small" appearance="subtle" icon={<Save16Regular />} disabled={!dirty || saving} onClick={save} title="Ctrl S">
                    Save
                  </Button>
                )}
                {isGraphql && !shownFile.readOnly && (
                  <Menu>
                    <MenuTrigger disableButtonEnhancement>
                      <Button size="small" appearance="primary" icon={<Play16Filled />} disabled={!text.trim()}>
                        Run on… <ChevronDown12Regular />
                      </Button>
                    </MenuTrigger>
                    <MenuPopover>
                      <MenuList>
                        <MenuGroupHeader>GraphQL connections</MenuGroupHeader>
                        {graphqlSaved.map((c) => (
                          <MenuItem
                            key={c.id}
                            secondaryContent={envName(c.environment)}
                            onClick={() => {
                              runOnConnection(c.id, { kind: 'graphql', query: text });
                              onClose();
                            }}
                          >
                            {c.label}
                          </MenuItem>
                        ))}
                        {graphqlSaved.length === 0 && <MenuItem disabled>No GraphQL connection saved</MenuItem>}
                      </MenuList>
                    </MenuPopover>
                  </Menu>
                )}
                {isSql && !shownFile.readOnly && (
                  <Menu>
                    <MenuTrigger disableButtonEnhancement>
                      <Button size="small" appearance="primary" icon={<Play16Filled />} disabled={!text.trim()}>
                        Run on… <ChevronDown12Regular />
                      </Button>
                    </MenuTrigger>
                    <MenuPopover>
                      <MenuList>
                        {conns.length > 0 && <MenuGroupHeader>The workspace’s</MenuGroupHeader>}
                        {conns.map((c) => (
                          <MenuItem key={c.name} disabled={!c.saved} secondaryContent={c.environment ?? envName(c.saved?.environment)} onClick={() => c.saved && runOn(c.saved, c.database)}>
                            {c.name}
                            {!c.saved ? ' · not on this computer' : ''}
                          </MenuItem>
                        ))}
                        {others.length > 0 && conns.length > 0 && <MenuDivider />}
                        {others.length > 0 && <MenuGroupHeader>Other connections</MenuGroupHeader>}
                        {others.map((c) => (
                          <MenuItem key={c.id} secondaryContent={envName(c.environment)} onClick={() => runOn(c)}>
                            {c.label}
                          </MenuItem>
                        ))}
                        {sqlSaved.length === 0 && <MenuItem disabled>No SQL connection saved</MenuItem>}
                      </MenuList>
                    </MenuPopover>
                  </Menu>
                )}
              </div>
              {shownFile.secrets.length > 0 && (
                <div className={mergeClasses(styles.banner, styles.danger)} role="alert">
                  <LockClosed16Regular />
                  <span className={styles.bannerText}>
                    <span className={styles.bannerTitle}>
                      {shownFile.secrets.length === 1 ? 'A password' : `${shownFile.secrets.length} passwords`} in this file, masked here
                    </span>
                    Anyone who reads the repository reads {shownFile.secrets.length === 1 ? 'it' : 'them'}. The file stays read only in Ridestack until {shownFile.secrets.length === 1 ? 'it is' : 'they are'} moved out.
                    {shownFile.secrets.map((s, i) => (
                      <span key={i} className={styles.secret}>
                        Line {s.line}: {s.what}
                        {s.movable ? (
                          <Button size="small" onClick={() => setMoving({ index: i, label: '' })}>
                            Move to Ridestack…
                          </Button>
                        ) : (
                          <span className={styles.muted}>· remove it by hand</span>
                        )}
                      </span>
                    ))}
                  </span>
                </div>
              )}
              {isSql && (
                <div className={mergeClasses(styles.banner, styles.info)}>
                  <Info16Regular />
                  <span className={styles.bannerText}>
                    The file is the source: what runs is what the editor shows, in the chosen connection’s console, through its seat belt and its environment’s rules. The file doesn’t choose the connection: you do, each time, with Run on.
                    {shownFile.migration?.tool === 'flyway' ? ' As a Flyway migration, run unchanged, it counts as “from a migration” for the rules.' : ''}
                  </span>
                </div>
              )}
              <div className={styles.editor}>
                <CodeEditor
                  key={shownFile.path}
                  value={text}
                  onChange={setText}
                  json={shownFile.path.endsWith('.json')}
                  original={shownFile.text}
                  dark={dark}
                  ariaLabel={shownFile.path}
                  disabled={shownFile.readOnly}
                  {...(isSql ? { language } : {})}
                />
              </div>
            </>
          ) : (
            <div className={styles.empty}>Pick a file at the left.</div>
          )}
        </main>
      </div>

      <Dialog open={!!moving} onOpenChange={(_, d) => !d.open && setMoving(null)}>
        <DialogSurface style={{ maxWidth: '480px' }}>
          <DialogBody>
            <DialogTitle>Move the password to Ridestack</DialogTitle>
            <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <span className={styles.muted}>
                Ridestack saves the connection string around it as one of its connections, its password sealed by Windows; the file then names that connection instead. Commit the change to take the password out of the repository (its history keeps it: change the password too).
              </span>
              <Field label="Name of the connection" hint="Name it as workspace.json does, and the workspace finds it.">
                <Input autoFocus value={moving?.label ?? ''} onChange={(_, d) => setMoving((m) => (m ? { ...m, label: d.value } : m))} />
              </Field>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setMoving(null)}>Cancel</Button>
              <Button appearance="primary" onClick={moveSecret}>
                Move it
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      <Dialog open={!!creating} onOpenChange={(_, d) => !d.open && setCreating(null)}>
        <DialogSurface style={{ maxWidth: '520px' }}>
          <DialogBody>
            <DialogTitle>Create .ridestack/workspace.json</DialogTitle>
            <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <span className={styles.muted}>The connections by name and environment, never a secret: each teammate’s Ridestack keeps their own sign-in. A name not on a computer shows “add it”.</span>
              <Field label="Name">
                <Input value={creating?.name ?? ''} onChange={(_, d) => setCreating((c) => (c ? { ...c, name: d.value } : c))} />
              </Field>
              {sqlSaved.map((c) => (
                <Checkbox
                  key={c.id}
                  label={`${c.label}${envName(c.environment) ? ` · ${envName(c.environment)}` : ''}`}
                  checked={!!creating?.picked.includes(c.id)}
                  onChange={(_, d) => setCreating((x) => (x ? { ...x, picked: d.checked ? [...x.picked, c.id] : x.picked.filter((p) => p !== c.id) } : x))}
                />
              ))}
              {sqlSaved.length === 0 && <span className={styles.muted}>No SQL connection saved yet: add them later in the file.</span>}
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setCreating(null)}>Cancel</Button>
              <Button appearance="primary" onClick={createConfig}>
                Create
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
