import { useState } from 'react';
import {
  Button,
  Checkbox,
  Field,
  Input,
  MessageBar,
  MessageBarActions,
  MessageBarBody,
  MessageBarTitle,
  Spinner,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import { PlugConnected20Regular, Search16Regular } from '@fluentui/react-icons';
import type {
  ConnectionEnvironment,
  EntraAccount,
  PostgresSecret,
  QueueStorageEntraSecret,
  SavedConnection,
  ServiceBusEntraSecret,
  SqlServerSecret,
  StorageEntraSecret,
} from '../../../shared/types';
import { FEATURE_STORAGE_EXPLORER } from '../../../shared/features';
import { isSqlKind, type PickerKind } from '../../../shared/azurePicker';
import { suggestEnvironment } from '../../../shared/connectionString';
import { summarizeSecret } from '../../../shared/connections';
import type { ConnectionState } from '../../hooks/useConnection';
import type { SavedConnectionsState } from '../../hooks/useSavedConnections';
import { EnvironmentBadge } from '../EnvironmentBadge';
import { EnvironmentPicker } from '../EnvironmentPicker';
import { ConnectionNames } from '../ConnectionNames';
import { allNamed, nameOf, type NameEdits, type NameRow } from '../connectionNameRules';
import type { AccessRead } from './discovery';
import { RolePips, rolesSentence } from './RolePips';

/** What the boarding pass opens: a card picked, or a namespace typed. */
export interface Ticket {
  key: string;
  kind: PickerKind;
  name: string;
  /** "contoso.servicebus.windows.net", "contosofn.queue.core.windows.net". */
  host: string;
  tenantId: string;
  /** The directory's name ("Contoso"), or its ID or domain when typed. */
  directory: string;
  subscription?: string;
  resourceId?: string;
  /** Typed or pasted, not found in the list. */
  typed?: boolean;
  /** A storage account's blob and table endpoints, when the list gave them (Storage Explorer). */
  blobEndpoint?: string;
  tableEndpoint?: string;
  /** A SQL server's databases, when the list gave them. */
  databases?: string[];
}

/**
 * What a storage account opens as: one connection (decision 2A), its queues beside its blobs and
 * tables where the build has Storage Explorer, else its queues (Azure Queue Storage).
 */
const STORAGE_OPENS_AS: 'queuestorage' | 'storage' = FEATURE_STORAGE_EXPLORER ? 'storage' : 'queuestorage';

function brokerOf(t: Ticket): 'servicebus' | 'queuestorage' | 'storage' {
  return t.kind === 'queuestorage' ? STORAGE_OPENS_AS : 'servicebus';
}

/** A storage account's address on another of its services ("contosofn.queue…" → "contosofn.blob…"). */
function serviceHost(host: string, service: 'blob' | 'table'): string {
  return host.replace(/\.(queue|blob|table)\./i, `.${service}.`);
}

/**
 * The database a SQL ticket opens first: the one chosen, else none (the server's default, whose
 * list shows every database the tree can open).
 */
export function ticketDatabase(_t: Ticket, chosen?: string | null): string | undefined {
  return chosen || undefined;
}

/** Most databases a server's list shows before asking to type more of the name. */
const DATABASES_SHOWN = 50;

/**
 * A SQL server's databases as a list to check: typed text filters it (a server can hold hundreds),
 * each one checked is saved as its own connection, and none checked connects to the server's
 * default, whose tree lists them all.
 */
function DatabasePicker(props: { databases: string[]; kind: PickerKind; chosen: string[]; savedAs: (db: string) => string | undefined; onChange: (chosen: string[]) => void }) {
  const { databases, kind, chosen, savedAs, onChange } = props;
  const styles = useStyles();
  const [query, setQuery] = useState('');
  const typed = query.trim().toLowerCase();
  const matching = typed ? databases.filter((db) => db.toLowerCase().includes(typed)) : databases;
  const shown = matching.slice(0, DATABASES_SHOWN);
  const toggle = (db: string, on: boolean): void => onChange(on ? [...chosen.filter((d) => d !== db), db] : chosen.filter((d) => d !== db));
  return (
    <div className={styles.dbPicker}>
      <Input
        size="small"
        value={query}
        spellCheck={false}
        autoComplete="off"
        contentBefore={<Search16Regular />}
        placeholder={`Filter ${databases.length} database${databases.length === 1 ? '' : 's'}`}
        aria-label="Filter the databases"
        onChange={(_, d) => setQuery(d.value)}
      />
      <div className={styles.dbList} role="group" aria-label="Databases">
        {shown.map((db) => {
          const as = savedAs(db);
          return (
            <Checkbox
              key={db}
              checked={chosen.includes(db)}
              onChange={(_, d) => toggle(db, d.checked === true)}
              label={
                <>
                  {db}
                  {as && <span className={styles.note}> · saved as {as}</span>}
                </>
              }
            />
          );
        })}
        {matching.length === 0 && <span className={styles.note}>No database matches “{query.trim()}”.</span>}
        {matching.length > shown.length && <span className={styles.note}>{matching.length - shown.length} more: type more of the name.</span>}
      </div>
      <span className={styles.note}>
        {chosen.length === 0
          ? `None checked: no database (the server’s default, ${kind === 'sqlserver' ? 'master' : 'postgres'}); the tree lists them all.`
          : chosen.length === 1
            ? `${chosen[0]} opens first; the tree lists the others.`
            : `${chosen.length} connections, one per database; ${chosen[0]} opens.`}
        {chosen.length > 0 && (
          <Button appearance="transparent" size="small" onClick={() => onChange([])}>
            Uncheck all
          </Button>
        )}
      </span>
    </div>
  );
}

/** The connection a ticket makes: the account's identity on that namespace (that SQL server), no key. */
export function ticketSecret(
  t: Ticket,
  account: EntraAccount,
  database?: string | null,
): ServiceBusEntraSecret | QueueStorageEntraSecret | StorageEntraSecret | SqlServerSecret | PostgresSecret {
  const resourceId = t.resourceId ? { resourceId: t.resourceId } : {};
  const db = isSqlKind(t.kind) ? ticketDatabase(t, database) : undefined;
  if (t.kind === 'sqlserver') {
    return {
      broker: 'sqlserver',
      auth: 'entra',
      server: t.host,
      encrypt: 'mandatory',
      ...(db ? { database: db } : {}),
      tenantId: t.tenantId,
      accountId: account.id,
      username: account.username,
      ...resourceId,
    };
  }
  if (t.kind === 'postgres') {
    return {
      broker: 'postgres',
      auth: 'entra',
      host: t.host,
      // The role is the user's name in the directory (a group's can be set by editing the connection).
      user: account.username,
      sslmode: 'require',
      ...(db ? { database: db } : {}),
      tenantId: t.tenantId,
      accountId: account.id,
      username: account.username,
      ...resourceId,
    };
  }
  if (FEATURE_STORAGE_EXPLORER && brokerOf(t) === 'storage') {
    return {
      broker: 'storage',
      auth: 'entra',
      account: t.name,
      blobEndpoint: t.blobEndpoint ?? `https://${serviceHost(t.host, 'blob')}`,
      // Azure said what the account serves when it was listed: no tables address, no tables
      // (a blob-only account). A typed address says nothing: its tables are where they'd be.
      tableEndpoint: t.tableEndpoint ?? (t.blobEndpoint ? undefined : `https://${serviceHost(t.host, 'table')}`),
      tenantId: t.tenantId,
      accountId: account.id,
      username: account.username,
      ...resourceId,
    };
  }
  return t.kind === 'queuestorage'
    ? {
        broker: 'queuestorage',
        auth: 'entra',
        account: t.name,
        queueEndpoint: `https://${t.host}`,
        tenantId: t.tenantId,
        accountId: account.id,
        username: account.username,
        ...resourceId,
      }
    : {
        broker: 'servicebus',
        auth: 'entra',
        namespace: t.host,
        tenantId: t.tenantId,
        accountId: account.id,
        username: account.username,
        ...resourceId,
      };
}

/**
 * The saved connection to the same namespace or storage account, if there is one: a storage
 * account's own first, else one saved earlier for its queues alone.
 */
/**
 * The saved connection a ticket would make. A SQL server's: the one of `database` (null: none,
 * the server's default), or of any database when it is left out.
 */
export function savedFor(t: Ticket, connections: readonly SavedConnection[], database?: string | null): SavedConnection | undefined {
  const at = (broker: string, host: string) => connections.find((c) => c.broker === broker && c.endpoint?.toLowerCase() === host);
  if (isSqlKind(t.kind)) {
    if (database === undefined) return at(t.kind, t.host);
    const want = (database ?? '').toLowerCase();
    return connections.find((c) => c.broker === t.kind && c.endpoint?.toLowerCase() === t.host && (c.database ?? '').toLowerCase() === want);
  }
  if (t.kind !== 'queuestorage') return at('servicebus', t.host);
  return (FEATURE_STORAGE_EXPLORER ? at('storage', t.blobEndpoint ? hostOfUrl(t.blobEndpoint) : serviceHost(t.host, 'blob')) : undefined) ?? at('queuestorage', t.host);
}

function hostOfUrl(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

/**
 * The environment a ticket most likely belongs to, and why: a word of its own name first
 * ("contoso-prod"), else of its subscription's ("Contoso Production").
 */
export function guessEnvironment(
  t: Pick<Ticket, 'name' | 'subscription'>,
  environments: readonly ConnectionEnvironment[],
): { environment: ConnectionEnvironment; why: string } | null {
  const own = suggestEnvironment(t.name, environments);
  if (own) return { environment: own.environment, why: `Suggested from “${own.word}” in the name.` };
  const sub = t.subscription ? suggestEnvironment(t.subscription, environments) : null;
  if (sub) return { environment: sub.environment, why: `Suggested from “${sub.word}” in the subscription “${t.subscription}”.` };
  return null;
}

const useStyles = makeStyles({
  pass: {
    position: 'relative',
    display: 'flex',
    alignItems: 'stretch',
    borderRadius: '10px',
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke1),
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow28,
    '@media (max-width: 760px)': { flexDirection: 'column' },
  },
  main: { flexGrow: 1, minWidth: 0, padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: '14px' },
  stub: {
    position: 'relative',
    flexShrink: 0,
    width: '250px',
    boxSizing: 'border-box',
    padding: '16px 18px',
    borderLeft: `2px dashed ${tokens.colorNeutralStroke1}`,
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    gap: '14px',
    // The notches of a ticket, where it tears off.
    '::before': {
      content: '""',
      position: 'absolute',
      left: '-11px',
      top: '-11px',
      width: '20px',
      height: '20px',
      borderRadius: '50%',
      backgroundColor: tokens.colorNeutralBackground2,
    },
    '::after': {
      content: '""',
      position: 'absolute',
      left: '-11px',
      bottom: '-11px',
      width: '20px',
      height: '20px',
      borderRadius: '50%',
      backgroundColor: tokens.colorNeutralBackground2,
    },
    '@media (max-width: 760px)': {
      width: 'auto',
      borderLeft: 'none',
      borderTop: `2px dashed ${tokens.colorNeutralStroke1}`,
      '::before': { display: 'none' },
      '::after': { display: 'none' },
    },
  },
  kv: { display: 'flex', flexWrap: 'wrap', gap: '8px 32px' },
  kvItem: { display: 'flex', flexDirection: 'column', minWidth: 0, maxWidth: '100%' },
  k: {
    fontSize: tokens.fontSizeBase100,
    lineHeight: tokens.lineHeightBase100,
    fontWeight: tokens.fontWeightSemibold,
    textTransform: 'uppercase',
    letterSpacing: '0.08em',
    color: tokens.colorNeutralForeground3,
  },
  v: { fontWeight: tokens.fontWeightSemibold, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontWeight: tokens.fontWeightRegular },
  form: { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: '12px 20px' },
  label: { flexGrow: 1, flexBasis: '220px', minWidth: 0 },
  env: { flexGrow: 1, flexBasis: '260px', minWidth: 0 },
  pin: { alignSelf: 'center', marginTop: '22px' },
  keys: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 12px' },
  sentence: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground3 },
  note: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground3 },
  stubTop: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '6px' },
  noEnv: {
    fontSize: tokens.fontSizeBase100,
    padding: '0 6px',
    borderRadius: tokens.borderRadiusMedium,
    ...shorthands.border('1px', 'dashed', tokens.colorNeutralStroke1),
    color: tokens.colorNeutralForeground3,
  },
  actions: { display: 'flex', flexDirection: 'column', gap: '8px' },
  list: { display: 'flex', flexWrap: 'wrap', gap: '8px' },
  dbField: { flexBasis: '100%', minWidth: 0 },
  dbPicker: { display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 },
  dbList: {
    display: 'flex',
    flexDirection: 'column',
    maxHeight: '180px',
    overflowY: 'auto',
    padding: '2px 4px',
    borderRadius: tokens.borderRadiusMedium,
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
  },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    height: '32px',
    padding: '0 10px',
    borderRadius: tokens.borderRadiusCircular,
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    backgroundColor: tokens.colorNeutralBackground2,
  },
  punch: {
    width: '10px',
    height: '10px',
    borderRadius: '50%',
    backgroundColor: tokens.colorNeutralBackground4,
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke1),
  },
  stamp: {
    position: 'absolute',
    right: '24px',
    top: '14px',
    zIndex: 1,
    padding: '2px 12px',
    borderRadius: '6px',
    ...shorthands.border('3px', 'solid', tokens.colorPaletteGreenBorderActive),
    color: tokens.colorPaletteGreenForeground1,
    backgroundColor: tokens.colorPaletteGreenBackground1,
    fontWeight: tokens.fontWeightBold,
    fontSize: tokens.fontSizeBase400,
    letterSpacing: '0.12em',
    transform: 'rotate(-8deg)',
    pointerEvents: 'none',
    animationName: {
      from: { opacity: 0, transform: 'rotate(-8deg) scale(1.8)' },
      to: { opacity: 1, transform: 'rotate(-8deg) scale(1)' },
    },
    animationDuration: '320ms',
    animationTimingFunction: 'cubic-bezier(.3,1.6,.5,1)',
    animationFillMode: 'both',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
  errorText: { wordBreak: 'break-word' },
});

/** How long the stamp shows before the tab opens the connection. */
const STAMP_MS = 380;
const pause = (): Promise<void> => {
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
  return new Promise((r) => setTimeout(r, reduce ? 0 : STAMP_MS));
};

interface Props {
  tickets: Ticket[];
  account: EntraAccount;
  saved: SavedConnectionsState;
  connection: ConnectionState;
  readFor: (t: Ticket) => AccessRead | undefined;
  /** Empties the selection. */
  onClear: () => void;
  /** Leaves the picker: the tab opens the connection. */
  onDone: () => void;
}

/**
 * The bar the picker shows once something is picked, like a ticket: what will open, as whom,
 * where, with the keys the roles give; its label, environment and pin; then Save and open.
 * Several picked: each is saved with its guessed environment, and the first one opens.
 */
export function BoardingPass({ tickets, account, saved, connection, readFor, onClear, onDone }: Props) {
  const styles = useStyles();
  const [label, setLabel] = useState<string | null>(null);
  /** Environment id or "none"; null: the guess. */
  const [environment, setEnvironment] = useState<string | null>(null);
  const [pinned, setPinned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stamp, setStamp] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** A SQL server's databases checked (each saved as a connection); none: the server's default. */
  const [chosen, setChosen] = useState<string[]>([]);
  /** A SQL server's database typed, where Azure gave no list. */
  const [typedDb, setTypedDb] = useState('');
  /** The names typed for SQL connections saved together: `db:<database>` of one server's, `ticket:<key>` of the servers picked. */
  const [names, setNames] = useState<NameEdits>({});
  const setName = (key: string, name: string): void => setNames((all) => ({ ...all, [key]: name }));

  const environments = saved.environments;
  const envBadge = (id: string | null | undefined) => {
    const env = id ? environments.find((e) => e.id === id) : undefined;
    return env ? <EnvironmentBadge environment={env} /> : <span className={styles.noEnv}>No environment</span>;
  };

  const run = async (word: string, work: () => Promise<SavedConnection | null>, open: (c: SavedConnection | null) => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const target = await work();
      setStamp(word);
      await pause();
      onDone();
      await open(target);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStamp(null);
    } finally {
      setBusy(false);
    }
  };

  if (tickets.length > 1) {
    const rows = tickets.map((t) => ({
      t,
      existing: savedFor(t, saved.connections, isSqlKind(t.kind) ? null : undefined),
      guess: guessEnvironment(t, environments),
    }));
    const toSave = rows.filter((r) => !r.existing);
    const first = rows[0];
    // The SQL servers to add: each is named here (the others keep the name of their card).
    const sqlRows: NameRow[] = toSave
      .filter((r) => isSqlKind(r.t.kind))
      .map((r) => ({ key: `ticket:${r.t.key}`, caption: r.t.host, suggestion: r.t.name }));
    const labelOf = (r: (typeof rows)[number]): string => {
      const row = sqlRows.find((x) => x.key === `ticket:${r.t.key}`);
      return row ? nameOf(row, names).trim() : r.t.name;
    };
    const saveAll = (): void =>
      void run(
        'SAVED',
        async () => {
          let opened: SavedConnection | null = first.existing ?? null;
          for (const r of toSave) {
            const created = await saved.save({
              label: labelOf(r),
              secret: ticketSecret(r.t, account),
              environment: r.guess?.environment.id ?? null,
              pinned: false,
            });
            if (r === first) opened = created;
          }
          return opened;
        },
        async (c) => {
          if (c) await connection.connect(c);
        },
      );
    return (
      <section className={styles.pass} aria-label={`Add ${tickets.length} connections`}>
        {stamp && <span className={styles.stamp}>{stamp}</span>}
        <div className={styles.main}>
          <strong>
            {toSave.length === tickets.length
              ? `${tickets.length} connections to add, each with its own environment`
              : `${toSave.length} of ${tickets.length} to add: the others are saved already`}
          </strong>
          <div className={styles.list}>
            {rows.map(({ t, existing, guess }) => (
              <span key={t.key} className={styles.chip}>
                <span className={styles.punch} aria-hidden />
                {t.name}
                {existing ? <span className={styles.note}>saved</span> : envBadge(guess?.environment.id)}
              </span>
            ))}
          </div>
          {sqlRows.length > 0 && (
            <Field label={sqlRows.length > 1 ? 'Names of the SQL connections' : 'Name of the SQL connection'}>
              <ConnectionNames rows={sqlRows} edits={names} onChange={setName} saved={saved.connections.map((c) => c.label)} label="Name of each SQL connection" />
            </Field>
          )}
          <span className={styles.note}>The environments come from the names; change one later from its card on the start page.</span>
          {error && (
            <MessageBar intent="error" layout="multiline">
              <MessageBarBody className={styles.errorText}>
                <MessageBarTitle>Couldn’t save.</MessageBarTitle>
                {error}
              </MessageBarBody>
            </MessageBar>
          )}
        </div>
        <div className={styles.stub}>
          <div className={styles.stubTop}>
            <span className={styles.note}>No key stored: Ridestack signs in as {account.username}, with your roles.</span>
          </div>
          <div className={styles.actions}>
            <Button
              appearance="primary"
              icon={busy ? <Spinner size="extra-tiny" /> : <PlugConnected20Regular />}
              disabled={busy || !allNamed(sqlRows, names)}
              onClick={saveAll}
            >
              {toSave.length > 0 ? `Save ${toSave.length} and open ${first.t.name}` : `Open ${first.t.name}`}
            </Button>
            <Button appearance="subtle" disabled={busy} onClick={onClear}>
              Clear the selection
            </Button>
          </div>
        </div>
      </section>
    );
  }

  const t = tickets[0];
  const sqlTicket = isSqlKind(t.kind);
  const listed = !!t.databases && t.databases.length > 0;
  const dbs = sqlTicket ? (listed && chosen.length > 0 ? chosen : typedDb.trim() ? [typedDb.trim()] : []) : [];
  const several = dbs.length > 1;
  const database = dbs[0] ?? null;
  const existing = several ? undefined : sqlTicket ? savedFor(t, saved.connections, database) : savedFor(t, saved.connections);
  // Keep saving enabled for SQL tickets even when a connection with the same server/database exists.
  const lockedToExisting = !sqlTicket && !!existing;
  const guess = guessEnvironment(t, environments);
  const secret = ticketSecret(t, account, database);
  /** The databases checked, each with its saved connection or the one it will make. */
  const plan = several ? dbs.map((db) => ({ db, saved: savedFor(t, saved.connections, db), secret: ticketSecret(t, account, db) })) : [];
  const toSave = plan.filter((p) => !p.saved);
  // Each database to add is a connection with its own name: the suggestion until one is typed.
  const dbRows: NameRow[] = toSave.map((p) => ({ key: `db:${p.db}`, caption: p.db, suggestion: summarizeSecret(p.secret)?.name ?? `${t.name} · ${p.db}` }));
  const summary = summarizeSecret(secret);
  const formLabel = label ?? (sqlTicket ? (summary?.name ?? t.name) : t.name);
  const formEnvironment = environment ?? guess?.environment.id ?? 'none';
  const read = readFor(t);
  const container = t.kind === 'queuestorage' ? 'Storage account' : t.kind === 'sqlserver' ? 'SQL server' : t.kind === 'postgres' ? 'PostgreSQL server' : 'Namespace';
  const existingEnv = existing?.environment ? environments.find((e) => e.id === existing.environment) : undefined;

  const saveSeveral = (): void =>
    void run(
      'SAVED',
      async () => {
        let first: SavedConnection | null = plan[0]?.saved ?? null;
        for (const p of plan) {
          if (p.saved) continue;
          const row = dbRows.find((r) => r.key === `db:${p.db}`);
          const created = await saved.save({
            label: row ? nameOf(row, names).trim() : (summarizeSecret(p.secret)?.name ?? `${t.name} · ${p.db}`),
            secret: p.secret,
            environment: formEnvironment === 'none' ? null : formEnvironment,
            pinned,
          });
          if (p === plan[0]) first = created;
        }
        return first;
      },
      async (c) => {
        if (c) await connection.connect(c);
      },
    );
  const saveAndOpen = (): void => {
    if (several) {
      saveSeveral();
      return;
    }
    if (!formLabel.trim()) return;
    void run(
      'SAVED',
      () =>
        saved.save({
          label: formLabel.trim(),
          secret,
          environment: formEnvironment === 'none' ? null : formEnvironment,
          pinned,
        }),
      async (c) => {
        if (c) await connection.connect(c);
      },
    );
  };
  const openOnce = (): void =>
    void run(
      'OPENING',
      async () => null,
      () => connection.connectOnce(secret),
    );
  const openExisting = (): void => {
    if (!existing) return;
    void run(
      'OPENING',
      async () => existing,
      async (c) => {
        if (c) await connection.connect(c);
      },
    );
  };

  return (
    <section className={styles.pass} aria-label={`Open ${t.name}`}>
      {stamp && <span className={styles.stamp}>{stamp}</span>}
      <div className={styles.main}>
        <div className={styles.kv}>
          <span className={styles.kvItem}>
            <span className={styles.k}>{container}</span>
            <span className={mergeClasses(styles.v, styles.mono)}>{summary?.endpoint ?? t.host}</span>
          </span>
          <span className={styles.kvItem}>
            <span className={styles.k}>Signed in as</span>
            <span className={styles.v}>{account.username}</span>
          </span>
          <span className={styles.kvItem}>
            <span className={styles.k}>Directory</span>
            <span className={styles.v}>{t.directory}</span>
          </span>
          {t.subscription && (
            <span className={styles.kvItem}>
              <span className={styles.k}>Subscription</span>
              <span className={styles.v}>{t.subscription}</span>
            </span>
          )}
        </div>

        {sqlTicket && (
          <Field className={styles.dbField} label={listed ? 'Databases' : 'Database'}>
            {listed ? (
              <>
                <DatabasePicker
                  databases={t.databases!}
                  kind={t.kind}
                  chosen={chosen}
                  savedAs={(db) => savedFor(t, saved.connections, db)?.label}
                  onChange={(next) => {
                    setChosen(next);
                    if (next.length > 0 && typedDb) setTypedDb('');
                  }}
                />
                {chosen.length === 0 && (
                  <Input
                    style={{ marginTop: '6px' }}
                    value={typedDb}
                    spellCheck={false}
                    placeholder="Or type another database name (optional)"
                    aria-label="Other database name"
                    onChange={(_, d) => setTypedDb(d.value)}
                  />
                )}
              </>
            ) : (
              <Input value={typedDb} spellCheck={false} placeholder={`None: the server’s default (${t.kind === 'sqlserver' ? 'master' : 'postgres'})`} onChange={(_, d) => setTypedDb(d.value)} />
            )}
          </Field>
        )}

        {existing && (
          sqlTicket ? (
            <MessageBar intent="info">
              <MessageBarBody>
                Already saved as <strong>{existing.label}</strong>
                {existingEnv ? `, in ${existingEnv.name}.` : '.'} Pick or type another database above, or save a new connection below.
              </MessageBarBody>
              <MessageBarActions>
                <Button size="small" disabled={busy || existing.unreadable} onClick={openExisting}>
                  Open {existing.label}
                </Button>
              </MessageBarActions>
            </MessageBar>
          ) : (
            <span>
              Already saved as <strong>{existing.label}</strong>
              {existingEnv ? `, in ${existingEnv.name}.` : '.'} Opening it uses that connection.
            </span>
          )
        )}

        {!lockedToExisting && (
          <div className={styles.form}>
            {several ? (
              <Field className={styles.dbField} label="Labels">
                {plan.some((p) => p.saved) && (
                  <span className={styles.note}>Saved already: {plan.filter((p) => p.saved).map((p) => p.saved?.label).join(', ')}.</span>
                )}
                {dbRows.length > 0 && (
                  <ConnectionNames rows={dbRows} edits={names} onChange={setName} saved={saved.connections.map((c) => c.label)} label="Label of each connection" />
                )}
              </Field>
            ) : (
              <Field className={styles.label} label="Label">
                <Input
                  value={formLabel}
                  autoComplete="off"
                  onChange={(_, d) => setLabel(d.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') saveAndOpen();
                  }}
                />
              </Field>
            )}
            <div className={styles.env}>
              <EnvironmentPicker
                environments={environments}
                value={formEnvironment}
                onChange={setEnvironment}
                onCreate={saved.saveEnvironment}
                hint={environment === null && guess ? guess.why : 'Its colour marks the connection on the start page and the top bar.'}
              />
            </div>
            <Checkbox className={styles.pin} label="Pin to the start page" checked={pinned} onChange={(_, d) => setPinned(d.checked === true)} />
          </div>
        )}

        {sqlTicket ? (
          <span className={styles.sentence}>
            The database decides what you may do: its users and roles, not Azure’s. Ridestack checks when it connects, and gives the script for its admin when you aren’t a user yet.
          </span>
        ) : (
          <div className={styles.keys}>
            <span className={styles.k}>Your keys</span>
            {t.resourceId && <RolePips kind={t.kind} read={read} />}
            <span className={styles.sentence}>
              {!read
                ? 'Read when Ridestack connects.'
                : read.state === 'reading'
                  ? 'Reading your roles…'
                  : read.state === 'failed'
                    ? 'Ridestack couldn’t read your roles here: it will try what works.'
                    : rolesSentence(t.kind, read.access)}
            </span>
          </div>
        )}

        {error && (
          <MessageBar intent="error" layout="multiline">
            <MessageBarBody className={styles.errorText}>
              <MessageBarTitle>Couldn’t save.</MessageBarTitle>
              {error}
            </MessageBarBody>
          </MessageBar>
        )}
      </div>

      <div className={styles.stub}>
        <div className={styles.stubTop}>
          {envBadge(lockedToExisting && existing ? existing.environment : formEnvironment === 'none' ? null : formEnvironment)}
          <span className={styles.note}>
            {sqlTicket
              ? 'No password stored: Ridestack signs in as you, with MFA.'
              : read?.state === 'read' && read.access.viaKey
                ? 'No key stored: Ridestack signs in as you, then reads the account’s key at each connection.'
                : 'No key stored: Ridestack signs in as you, with your roles.'}
          </span>
        </div>
        <div className={styles.actions}>
          {lockedToExisting && existing ? (
            <Button appearance="primary" icon={busy ? <Spinner size="extra-tiny" /> : <PlugConnected20Regular />} disabled={busy || existing.unreadable} onClick={openExisting}>
              Open {existing.label}
            </Button>
          ) : (
            <>
              <Button
                appearance="primary"
                icon={busy ? <Spinner size="extra-tiny" /> : <PlugConnected20Regular />}
                disabled={busy || (several ? !allNamed(dbRows, names) : !formLabel.trim())}
                onClick={saveAndOpen}
              >
                {several ? (toSave.length > 0 ? `Save ${toSave.length} and open ${plan[0].db}` : `Open ${plan[0].db}`) : 'Save and open'}
              </Button>
              <Button disabled={busy} onClick={openOnce}>
                Open without saving
              </Button>
            </>
          )}
          <Button appearance="subtle" disabled={busy} onClick={onClear}>
            Cancel
          </Button>
        </div>
      </div>
    </section>
  );
}
