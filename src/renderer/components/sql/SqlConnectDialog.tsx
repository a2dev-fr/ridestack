// Connecting to SQL Server or PostgreSQL: Where (a connection string,
// a URI or a portal page pasted and recognized, or the fields; the encryption), Sign in (SQL
// Server: SSMS's list, Entra ID with MFA, a SQL login, NTLM, an app's service principal, a managed
// identity, the default chain, an Entra password, Windows Authentication and Entra Integrated;
// PostgreSQL: Entra ID, a password, a client certificate), Database (for SQL Server with Entra MFA),
// Checks (the server reached, TLS, the firewall, the user in the database, the
// rights as pips) and Save (the environment guessed, chosen or created on the spot). Options »
// holds the rest, as SSMS's and pgAdmin's connection screens do. Nothing typed is kept once the
// dialog closes; the secret goes to main, never back.
import { Fragment, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Dropdown,
  Field,
  Input,
  Label,
  MessageBar,
  MessageBarBody,
  Option,
  Radio,
  RadioGroup,
  Spinner,
  Tab,
  TabList,
  Text,
  Textarea,
  Tooltip,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import {
  CheckmarkCircle16Filled,
  ChevronLeft16Regular,
  ChevronRight16Regular,
  Circle16Regular,
  Copy16Regular,
  DismissCircle16Filled,
  Laptop16Regular,
  PersonKey16Regular,
  Search16Regular,
  Warning16Filled,
} from '@fluentui/react-icons';
import {
  type SqlServerAuth,
  DEV_ENVIRONMENT_ID,
  PROD_ENVIRONMENT_ID,
  type ConnectionEnvironment,
  type ConnectionEnvironmentInput,
  type PostgresSslMode,
  type SavedConnection,
  type SavedConnectionInput,
  type SqlCheckReport,
  type SqlEngine,
  type SqlSecret,
  type SqlServerSecret,
} from '../../../shared/types';
import {
  checkAdditionalParams,
  checkPostgresSecret,
  checkSqlServerSecret,
  detectSqlConnection,
  isAzureSqlHost,
  isLocalHost,
  parseServerAddress,
  summarizeSql,
  type SqlDetection,
} from '../../../shared/sqlConnection';
import { cleanTenant } from '../../../shared/entra';
import { FEATURE_ENTRA } from '../../../shared/features';
import { useEntra } from '../../hooks/useEntra';
import { electronAPI } from '../../electronApi';
import { BrokerLogo } from '../../brokers/BrokerIdentity';
import { EnvironmentPicker } from '../EnvironmentPicker';
import { ConnectionNames } from '../ConnectionNames';
import { allNamed, nameOf, type NameEdits, type NameRow } from '../connectionNameRules';
import { RightsPips } from './SqlParts';
import { SqlDatabasePicker } from './SqlDatabasePicker';

const useStyles = makeStyles({
  surface: { maxWidth: '1080px', width: 'calc(100vw - 48px)' },
  title: { display: 'flex', alignItems: 'center', gap: '10px' },
  steps: { display: 'flex', gap: '4px', marginBottom: '14px', flexWrap: 'wrap' },
  step: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    height: '28px',
    padding: '0 12px',
    borderRadius: tokens.borderRadiusCircular,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: 'transparent',
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
    cursor: 'pointer',
  },
  stepOn: { ...shorthands.borderColor(tokens.colorBrandStroke1), color: tokens.colorBrandForeground1, backgroundColor: tokens.colorBrandBackground2, fontWeight: tokens.fontWeightSemibold },
  stepDone: { color: tokens.colorNeutralForeground1 },
  stepNum: { fontVariantNumeric: 'tabular-nums' },
  columns: { display: 'grid', gridTemplateColumns: 'minmax(0, 1.2fr) minmax(300px, 1fr)', gap: '22px', alignItems: 'start', '@media (max-width: 820px)': { gridTemplateColumns: 'minmax(0, 1fr)' } },
  form: { display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 },
  row: { display: 'flex', gap: '10px', '& > *': { flexGrow: 1, flexBasis: 0, minWidth: 0 } },
  narrow: { flexGrow: 0, flexShrink: 0, flexBasis: '110px', width: '110px' },
  recognized: { fontSize: tokens.fontSizeBase200, color: tokens.colorPaletteGreenForeground1 },
  dim: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  options: { border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusLarge, padding: '10px 12px 12px', display: 'flex', flexDirection: 'column', gap: '10px', backgroundColor: tokens.colorNeutralBackground2 },
  dbField: { display: 'flex', flexDirection: 'column', gap: '4px' },
  dbList: { maxHeight: '160px', overflowY: 'auto', overflowX: 'hidden', display: 'flex', flexDirection: 'column', gap: '2px', padding: '2px 4px 4px 0' },
  dbPickerFoot: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  authList: { display: 'flex', flexDirection: 'column', gap: '2px' },
  greyed: { color: tokens.colorNeutralForegroundDisabled, fontSize: tokens.fontSizeBase200, paddingLeft: '30px', marginTop: '-4px' },
  checks: { display: 'flex', flexDirection: 'column', gap: '8px' },
  check: { display: 'grid', gridTemplateColumns: '20px 1fr', gap: '4px 8px', alignItems: 'start' },
  checkTitle: { fontWeight: tokens.fontWeightSemibold },
  ok: { color: tokens.colorPaletteGreenForeground1 },
  warn: { color: tokens.colorPaletteMarigoldForeground1 },
  fail: { color: tokens.colorPaletteRedForeground1 },
  skip: { color: tokens.colorNeutralForeground4 },
  script: { fontFamily: tokens.fontFamilyMonospace, fontSize: '11.5px', whiteSpace: 'pre-wrap', padding: '8px', borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground3, border: `1px solid ${tokens.colorNeutralStroke2}` },
  pass: {
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusLarge,
    padding: '14px 16px',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    backgroundColor: tokens.colorNeutralBackground2,
  },
  passHead: { display: 'flex', alignItems: 'center', gap: '10px' },
  passName: { fontSize: tokens.fontSizeBase400, fontWeight: tokens.fontWeightSemibold, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  passFacts: { display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '4px 14px', margin: 0, fontSize: tokens.fontSizeBase200 },
  dt: { color: tokens.colorNeutralForeground3 },
  dd: { margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: tokens.fontFamilyMonospace },
  error: { color: tokens.colorPaletteRedForeground1 },
  saveHint: { marginRight: 'auto', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  pem: { fontFamily: tokens.fontFamilyMonospace, fontSize: '11px' },
});

/** Everything the steps fill, both engines' fields side by side. */
interface Draft {
  engine: SqlEngine;
  server: string;
  port: string;
  instance: string;
  database: string;
  encrypt: 'mandatory' | 'strict' | 'optional';
  sslmode: PostgresSslMode;
  auth: string;
  user: string;
  password: string;
  domain: string;
  accountId: string | null;
  directory: string;
  sslRootCert: string;
  sslCert: string;
  sslKey: string;
  sslKeyPassword: string;
  resourceId: string;
  /** Entra Service Principal and Managed Identity. */
  clientId: string;
  clientSecret: string;
  clientCertificate: string;
  spCredential: 'secret' | 'certificate';
  /** Windows Authentication: the server's principal name, when not the usual one. */
  spn: string;
  /** Entra Integrated: the Windows work account to use, when several are signed in. */
  username: string;
  options: Record<string, string | number | boolean | undefined>;
}

const blank = (engine: SqlEngine): Draft => ({
  engine,
  server: '',
  port: '',
  instance: '',
  database: '',
  encrypt: 'mandatory',
  sslmode: 'prefer',
  auth: engine === 'sqlserver' ? 'sql' : 'password',
  user: '',
  password: '',
  domain: '',
  accountId: null,
  directory: '',
  sslRootCert: '',
  sslCert: '',
  sslKey: '',
  sslKeyPassword: '',
  resourceId: '',
  clientId: '',
  clientSecret: '',
  clientCertificate: '',
  spCredential: 'secret',
  spn: '',
  username: '',
  options: {},
});

/** A draft from what a pasted text or a saved connection says. */
function draftFrom(engine: SqlEngine, fields: Record<string, unknown>, base = blank(engine)): Draft {
  const s = (k: string): string => (typeof fields[k] === 'string' ? (fields[k] as string) : '');
  return {
    ...base,
    server: s(engine === 'sqlserver' ? 'server' : 'host') || base.server,
    port: typeof fields.port === 'number' ? String(fields.port) : base.port,
    instance: s('instance') || base.instance,
    database: s('database') || base.database,
    encrypt: (fields.encrypt as Draft['encrypt']) ?? base.encrypt,
    sslmode: (fields.sslmode as PostgresSslMode) ?? base.sslmode,
    auth: s('auth') || base.auth,
    user: s('user') || base.user,
    password: s('password') || base.password,
    domain: s('domain') || base.domain,
    accountId: s('accountId') || base.accountId,
    directory: s('tenantId') || base.directory,
    sslRootCert: s('sslRootCert') || base.sslRootCert,
    sslCert: s('sslCert') || base.sslCert,
    resourceId: s('resourceId') || base.resourceId,
    clientId: s('clientId') || base.clientId,
    clientSecret: s('clientSecret') || base.clientSecret,
    spn: s('spn') || base.spn,
    username: fields.auth === 'entra-integrated' ? s('username') || base.username : base.username,
    options: { ...base.options, ...((fields.options as Draft['options']) ?? {}) },
  };
}

type Step = 'where' | 'signin' | 'database' | 'checks' | 'save';
const STEPS: { id: Step; label: string }[] = [
  { id: 'where', label: 'Server' },
  { id: 'signin', label: 'Sign in' },
  { id: 'database', label: 'Database' },
  { id: 'checks', label: 'Checks' },
  { id: 'save', label: 'Save' },
];

/** Whether Ridestack runs on Windows: Windows Authentication and Entra Integrated go through it. */
const ON_WINDOWS = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent);

/** SSMS's authentications, in its order, and why one is greyed here. */
const SQLSERVER_AUTHS: { id: SqlServerAuth; label: string; why?: string }[] = [
  { id: 'entra', label: 'Microsoft Entra MFA', ...(FEATURE_ENTRA ? {} : { why: 'Comes in a later version.' }) },
  { id: 'sql', label: 'SQL Server Authentication' },
  { id: 'windows', label: 'Windows Authentication', ...(ON_WINDOWS ? {} : { why: 'Needs Windows.' }) },
  { id: 'ntlm', label: 'Windows account by NTLM (user, domain, password)' },
  { id: 'entra-sp', label: 'Microsoft Entra Service Principal' },
  { id: 'entra-mi', label: 'Microsoft Entra Managed Identity' },
  { id: 'entra-default', label: 'Microsoft Entra Default' },
  { id: 'entra-password', label: 'Microsoft Entra Password', ...(FEATURE_ENTRA ? {} : { why: 'Comes in a later version.' }) },
  { id: 'entra-integrated', label: 'Microsoft Entra Integrated', ...(!ON_WINDOWS ? { why: 'Needs Windows.' } : FEATURE_ENTRA ? {} : { why: 'Comes in a later version.' }) },
];

/** What each authentication does, in a sentence (the dropdown's hint). */
const AUTH_HINTS: Partial<Record<SqlServerAuth, string>> = {
  entra: 'Your account, signed in through your browser with MFA. Ridestack never sees your password.',
  sql: 'A login and its password, kept encrypted on this computer.',
  windows: 'This Windows session’s account, through Windows itself: Kerberos, or NTLM when Kerberos can’t. No password to type.',
  ntlm: 'Another Windows account, by its user name, domain and password (NTLM).',
  'entra-sp': 'An app registered in Entra ID signs in, not you: its client ID and a secret or a certificate.',
  'entra-mi': 'The identity Azure gives the machine Ridestack runs on (a VM, a Dev Box). Elsewhere there is none.',
  'entra-default': 'The first that answers: AZURE_* environment variables, Azure CLI (az login), Azure Developer CLI, Azure PowerShell, then a managed identity.',
  'entra-password': 'An Entra ID user’s password, without MFA. Microsoft advises MFA: a directory that asks for it refuses this.',
  'entra-integrated': 'The work account Windows is signed in with (Settings › Accounts › Access work or school), silently.',
};

interface Props {
  open: boolean;
  editing: SavedConnection | null;
  engine: SqlEngine;
  /** What can be shown of the edited connection (no password). */
  details?: Record<string, unknown> | null;
  /** A pasted connection string, URI or portal page, recognized on the start page. */
  pasted?: SqlDetection;
  connections: SavedConnection[];
  environments: ConnectionEnvironment[];
  onCreateEnvironment: (input: ConnectionEnvironmentInput) => Promise<ConnectionEnvironment>;
  onEngineChange?: (engine: SqlEngine) => void;
  onClose: () => void;
  onSave: (input: SavedConnectionInput) => Promise<void>;
}

export function SqlConnectDialog({ open, editing, engine, details, pasted, connections, environments, onCreateEnvironment, onEngineChange, onClose, onSave }: Props) {
  const styles = useStyles();
  const entra = useEntra();
  const accounts = entra.state?.accounts ?? [];
  const [draft, setDraft] = useState<Draft>(() => blank(engine));
  const [authTouched, setAuthTouched] = useState(false);
  const [discoveryLogin, setDiscoveryLogin] = useState<SqlServerSecret | null>(null);
  const [databaseScope, setDatabaseScope] = useState<SqlServerSecret['databaseScope']>();
  const [selectionBeforeServer, setSelectionBeforeServer] = useState<string[]>([]);
  const [step, setStep] = useState<Step>('where');
  const [paste, setPaste] = useState('');
  const [recognized, setRecognized] = useState<SqlDetection | null>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [optionsTab, setOptionsTab] = useState('login');
  const [reports, setReports] = useState<{ database?: string; report: SqlCheckReport }[]>([]);
  const [discoveredDbs, setDiscoveredDbs] = useState<string[]>([]);
  const [dbSource, setDbSource] = useState<SqlCheckReport['databaseSource']>();
  const [needsSpecificDb, setNeedsSpecificDb] = useState(false);
  const [checkedDbs, setCheckedDbs] = useState<string[]>([]);
  const [dbFilter, setDbFilter] = useState('');
  const [checking, setChecking] = useState(false);
  const checksRequest = useRef(0);
  const [label, setLabel] = useState('');
  const [labelTouched, setLabelTouched] = useState(false);
  /** The names typed for the databases saved together, by database. */
  const [dbNames, setDbNames] = useState<NameEdits>({});
  const [environment, setEnvironment] = useState('none');
  const [envTouched, setEnvTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** The work accounts Windows knows, read once Entra Integrated is chosen. */
  const [winAccounts, setWinAccounts] = useState<string[] | null>(null);
  const chooseAuth = (auth: string): void => {
    setAuthTouched(true);
    set({ auth });
    if (auth === 'entra-integrated' && winAccounts === null) {
      void electronAPI.sqlWindowsAccounts().then(setWinAccounts, () => setWinAccounts([]));
    }
  };

  // Each opening starts again: from the edited connection, the pasted text, or nothing.
  const openedFor = open ? `${editing?.id ?? ''}:${engine}:${details ? 'd' : ''}:${pasted ? 'p' : ''}` : null;
  const [lastOpened, setLastOpened] = useState<string | null>(null);
  if (openedFor !== lastOpened) {
    setLastOpened(openedFor);
    if (open) {
      const start = pasted ? draftFrom(pasted.engine, pasted.fields) : details ? draftFrom(engine, details) : blank(engine);
      setDraft(start);
      setAuthTouched(!!editing || !!pasted?.fields.auth);
      setDiscoveryLogin(null);
      const persisted = details?.databaseScope as SqlServerSecret['databaseScope'];
      setDatabaseScope(persisted ?? (pasted && start.database ? [start.database] : editing && !start.database ? 'server' : undefined));
      setSelectionBeforeServer([]);
      setRecognized(pasted ?? null);
      setPaste('');
      setStep('where');
      setOptionsOpen(false);
      setOptionsTab('login');
      setReports([]);
      setDiscoveredDbs([]);
      setDbSource(undefined);
      setNeedsSpecificDb(false);
      setCheckedDbs(start.database ? [start.database] : []);
      setDbFilter('');
      setSaveError(null);
      setLabel(editing?.label ?? '');
      setLabelTouched(!!editing);
      setDbNames({});
      setEnvironment(editing?.environment ?? 'none');
      setEnvTouched(!!editing);
    }
  }

  const clearChecks = (): void => {
    checksRequest.current++;
    setReports([]);
    setChecking(false);
  };

  const set = (patch: Partial<Draft>): void => {
    setDraft((d) => ({ ...d, ...patch }));
    clearChecks();
    if ('server' in patch || 'auth' in patch || 'accountId' in patch || 'directory' in patch) {
      setDiscoveredDbs([]);
      setDbSource(undefined);
      setNeedsSpecificDb(false);
      if ('server' in patch) setCheckedDbs([]);
    }
  };
  const setOption = (key: string, value: string | number | boolean | undefined): void => {
    setDraft((d) => ({ ...d, options: { ...d.options, [key]: value } }));
    clearChecks();
  };

  const account = accounts.find((a) => a.id === draft.accountId) ?? (draft.accountId ? undefined : accounts[0]);
  const sqlMfa = FEATURE_ENTRA && draft.engine === 'sqlserver' && draft.auth === 'entra';
  const isEntraAuth = draft.auth === 'entra' || draft.auth.startsWith('entra-');
  const multiSave = !sqlMfa && !editing && isEntraAuth && checkedDbs.length > 1;
  const wholeServer = databaseScope === 'server';
  const selectedDatabases = wholeServer ? selectionBeforeServer : databaseScope ?? (draft.database ? [draft.database] : []);
  const severalDatabases = sqlMfa && !wholeServer && selectedDatabases.length > 1;
  const steps = sqlMfa ? STEPS : STEPS.filter((s) => s.id !== 'database').map((s) => s.id === 'checks' ? { ...s, label: 'Database & Checks' } : s);
  const editingSecret = editing !== null;

  // The secret the steps make up, checked as main will check it.
  const built = useMemo((): { secret: SqlSecret | null; problem: string | null } => {
    const tenant = draft.directory.trim() ? cleanTenant(draft.directory) : (account?.homeTenantId ?? null);
    const common = {
      auth: draft.auth,
      database: sqlMfa && Array.isArray(databaseScope) ? databaseScope[0] : draft.database,
      port: draft.port,
      resourceId: draft.resourceId,
      ...(draft.auth === 'entra' ? { accountId: account?.id ?? draft.accountId ?? '', tenantId: tenant ?? '', username: account?.username ?? (details?.username as string | undefined) ?? '' } : {}),
      ...(draft.auth.startsWith('entra-') && draft.directory.trim() ? { tenantId: cleanTenant(draft.directory) ?? draft.directory.trim() } : {}),
      ...(draft.auth === 'entra-sp' || draft.auth === 'entra-mi' ? { clientId: draft.clientId } : {}),
      ...(draft.auth === 'entra-sp'
        ? draft.spCredential === 'certificate'
          ? { clientCertificate: draft.clientCertificate }
          : { clientSecret: draft.clientSecret }
        : {}),
      ...(draft.auth === 'entra-integrated' && draft.username.trim() ? { username: draft.username } : {}),
      ...(draft.auth === 'windows' ? { spn: draft.spn } : {}),
    };
    try {
      if (draft.engine === 'sqlserver') {
        const secret = checkSqlServerSecret({
          ...common,
          broker: 'sqlserver',
          server: draft.server,
          instance: draft.instance,
          encrypt: draft.encrypt,
          user: draft.user,
          password: draft.password,
          domain: draft.domain,
          options: draft.options,
          ...(sqlMfa && (!Array.isArray(databaseScope) || databaseScope.length > 0) ? { databaseScope } : {}),
        });
        return { secret, problem: null };
      }
      const secret = checkPostgresSecret({
        ...common,
        broker: 'postgres',
        host: draft.server,
        sslmode: draft.sslmode,
        user: draft.user,
        password: draft.password,
        sslRootCert: draft.sslRootCert,
        sslCert: draft.sslCert,
        sslKey: draft.sslKey,
        sslKeyPassword: draft.sslKeyPassword,
        options: draft.options,
      });
      return { secret, problem: null };
    } catch (e) {
      return { secret: null, problem: (e as Error).message };
    }
  }, [draft, account, details, sqlMfa, databaseScope]);

  // Several databases saved at once: one connection, so one name, each.
  const multiRows = useMemo((): NameRow[] => {
    const secret = built.secret;
    if (!multiSave || !secret) return [];
    return checkedDbs.map((db) => ({ key: db, caption: db, suggestion: summarizeSql({ ...secret, database: db }).name }));
  }, [multiSave, built.secret, checkedDbs]);

  // The environment, guessed from the server until one is picked (14A).
  const guessed = useMemo(() => {
    const host = draft.server.toLowerCase();
    const text = `${host} ${draft.database} ${label}`.toLowerCase();
    if (/\b(prod|prd|production)\b|[-_.](prod|prd)\b/.test(text)) return PROD_ENVIRONMENT_ID;
    if (isLocalHost(host) || /\b(dev|test|local|staging|qa)\b/.test(text)) return DEV_ENVIRONMENT_ID;
    return 'none';
  }, [draft.server, draft.database, label]);
  const shownEnvironment = envTouched ? environment : environments.some((e) => e.id === guessed) ? guessed : 'none';
  const suggested = built.secret ? summarizeSql(built.secret).name : draft.server;
  const shownLabel = labelTouched ? label : suggested;
  const namesMissing = multiSave ? !allNamed(multiRows, dbNames) : !shownLabel.trim();
  const canDiscover = !!account && !account.signInNeeded && !entra.state?.signingIn && built.secret?.broker === 'sqlserver';
  const hasDatabaseChoice = wholeServer || selectedDatabases.length > 0;
  const canVisit = (next: Step): boolean => {
    if (!sqlMfa) return next !== 'save' || !isEntraAuth || !needsSpecificDb || !!draft.database.trim();
    if (next === 'where' || next === 'signin') return true;
    if (next === 'database') return canDiscover;
    if (next === 'save' && editing) return hasDatabaseChoice;
    return canDiscover && hasDatabaseChoice;
  };

  const runChecks = async (targetDatabase = draft.database): Promise<void> => {
    if (!built.secret) return;
    const secret = sqlMfa ? built.secret : { ...built.secret, database: targetDatabase.trim() || undefined };
    const request = ++checksRequest.current;
    setChecking(true);
    setReports([]);
    const scope = secret.broker === 'sqlserver' ? secret.databaseScope : undefined;
    const targets = Array.isArray(scope) ? scope : [undefined];
    for (const database of targets) {
      let report: SqlCheckReport;
      try {
        report = await electronAPI.sqlCheck(database === undefined ? secret : { ...secret, database }, editing?.id);
      } catch (e) {
        report = { steps: [{ id: 'reach', status: 'fail', title: 'Not checked', detail: e instanceof Error ? e.message : String(e) }] };
      }
      if (request !== checksRequest.current) return;
      setReports((all) => [...all, { database, report }]);
      if (!sqlMfa) {
        if (report.databases?.length) {
          setDiscoveredDbs(report.databases);
          setDbSource(report.databaseSource);
        }
        setNeedsSpecificDb(!!report.needsDatabase);
      }
    }
    setChecking(false);
  };

  /** Goes to a step; reaching Checks runs them (again when something changed since). */
  const goTo = (next: Step): void => {
    if (!canVisit(next)) return;
    if (next === 'signin' && step === 'where' && !authTouched && draft.engine === 'sqlserver' && FEATURE_ENTRA) {
      const server = parseServerAddress(draft.server)?.server ?? '';
      set({ auth: isAzureSqlHost(server) ? 'entra' : 'sql' });
    }
    if (next === 'database' && built.secret?.broker === 'sqlserver') {
      setDiscoveryLogin(built.secret);
      if (databaseScope === undefined && draft.database) {
        setDatabaseScope([draft.database]);
        clearChecks();
      }
    }
    setStep(next);
    if (next === 'signin' && draft.auth === 'entra-integrated' && winAccounts === null) chooseAuth(draft.auth);
    if (next === 'checks' && reports.length === 0 && !checking) void runChecks();
  };

  const onPaste = (text: string): void => {
    setPaste(text);
    const d = detectSqlConnection(text);
    setRecognized(d);
    if (d) {
      if (d.engine !== draft.engine) onEngineChange?.(d.engine);
      setDraft(draftFrom(d.engine, d.fields));
      setAuthTouched(!!d.fields.auth);
      setDatabaseScope(d.fields.database ? [d.fields.database] : undefined);
      setSelectionBeforeServer([]);
      setDiscoveredDbs([]);
      setDbSource(undefined);
      setNeedsSpecificDb(false);
      setCheckedDbs(d.fields.database ? [d.fields.database] : []);
      setDbFilter('');
      clearChecks();
    }
  };

  const local = (): void => {
    setRecognized(null);
    setAuthTouched(true);
    set(
      draft.engine === 'sqlserver'
        ? { server: 'localhost', port: '', instance: '', encrypt: 'mandatory', auth: 'sql', user: draft.user || 'sa', options: { ...draft.options, trustServerCertificate: true } }
        : { server: 'localhost', port: '', sslmode: 'disable', auth: 'password', user: draft.user || 'postgres' },
    );
  };

  const save = async (): Promise<void> => {
    if (namesMissing) return;
    if (!built.secret && !editingSecret) return;
    setSaving(true);
    setSaveError(null);
    try {
      if (multiSave && built.secret) {
        for (const row of multiRows) {
          await onSave({
            label: nameOf(row, dbNames).trim(),
            secret: { ...built.secret, database: row.key },
            environment: shownEnvironment === 'none' ? null : shownEnvironment,
          });
        }
        clearChecks();
        onClose();
        return;
      }
      await onSave({
        id: editing?.id,
        label: shownLabel.trim(),
        secret: built.secret ?? undefined,
        environment: shownEnvironment === 'none' ? null : shownEnvironment,
      });
      clearChecks();
      onClose();
    } catch (e) {
      setSaveError((e as Error)?.message ?? String(e));
    } finally {
      setSaving(false);
    }
  };

  const index = steps.findIndex((s) => s.id === step);
  const failed = reports.reduce((n, { report }) => n + report.steps.filter((s) => s.status === 'fail').length, 0);
  const firstReport = reports[0]?.report;
  const sameLabel = shownLabel.trim()
    ? connections.find((c) => c.id !== editing?.id && c.label.trim().toLowerCase() === shownLabel.trim().toLowerCase())
    : undefined;
  const product = draft.engine === 'sqlserver' ? 'SQL Server' : 'PostgreSQL';
  const passwordHint = editingSecret ? 'Leave empty to keep the saved one (same server and user).' : undefined;

  // ── Step 1: where ──
  const where = (
    <div className={styles.form}>
      {!editing && (
        <Field label="Server">
          <RadioGroup layout="horizontal" value={draft.engine} onChange={(_, d) => onEngineChange?.(d.value as SqlEngine)}>
            <Radio value="sqlserver" label="SQL Server or Azure SQL" />
            <Radio value="postgres" label="PostgreSQL" />
          </RadioGroup>
        </Field>
      )}
      <Field
        label="Paste a connection string, a URI or an Azure portal page"
        hint={
          recognized ? (
            <span className={styles.recognized}>
              Recognized: {recognized.from === 'portal' ? 'an Azure portal page' : recognized.from === 'jdbc' ? 'a JDBC URL' : recognized.from === 'uri' ? 'a URI' : recognized.from === 'keywords' ? 'libpq keywords' : recognized.from === 'host' ? 'a server’s address' : 'a connection string'}
              {recognized.ignored.length ? ` · left out: ${recognized.ignored.join(', ')}` : ''}
            </span>
          ) : paste.trim() ? (
            'Ridestack doesn’t recognize this: fill the fields below.'
          ) : (
            'Server=…;Database=… · postgresql://user@host/db · host=… dbname=… · portal.azure.com/…'
          )
        }
      >
        <Input type="password" autoComplete="off" value={paste} onChange={(_, d) => onPaste(d.value)} placeholder="Or fill the fields below" />
      </Field>
      <div className={styles.row}>
        <Field label="Server" required>
          <Input value={draft.server} spellCheck={false} autoComplete="off" onChange={(_, d) => set({ server: d.value })} placeholder={draft.engine === 'sqlserver' ? 'contoso.database.windows.net' : 'contoso.postgres.database.azure.com'} />
        </Field>
        <Field label="Port" className={styles.narrow}>
          <Input style={{ minWidth: 0, width: '100%' }} value={draft.port} inputMode="numeric" onChange={(_, d) => set({ port: d.value })} placeholder={draft.engine === 'sqlserver' ? '1433' : '5432'} />
        </Field>
        {draft.engine === 'sqlserver' && (
          <Field label="Instance" className={styles.narrow}>
            <Input style={{ minWidth: 0, width: '100%' }} value={draft.instance} spellCheck={false} onChange={(_, d) => set({ instance: d.value })} placeholder="optional" />
          </Field>
        )}
      </div>
      {draft.engine === 'sqlserver' ? (
        <Field label="Encryption" hint={draft.encrypt === 'optional' ? 'Only for a server on this computer or a trusted network.' : 'Strict is TDS 8: TLS before anything else (SQL Server 2022, Azure SQL).'}>
          <RadioGroup layout="horizontal" value={draft.encrypt} onChange={(_, d) => set({ encrypt: d.value as Draft['encrypt'] })}>
            <Radio value="mandatory" label="Mandatory" />
            <Radio value="strict" label="Strict" />
            <Radio value="optional" label="Optional" />
          </RadioGroup>
        </Field>
      ) : (
        <Field label="Encryption (sslmode)" hint={draft.sslmode === 'verify-full' ? 'TLS, the certificate and the server’s name checked.' : draft.sslmode === 'disable' ? 'No TLS: only for a server on this computer.' : undefined}>
          <Dropdown value={draft.sslmode} selectedOptions={[draft.sslmode]} onOptionSelect={(_, d) => set({ sslmode: d.optionValue as PostgresSslMode })}>
            {(['disable', 'prefer', 'require', 'verify-ca', 'verify-full'] as const).map((m) => (
              <Option key={m} value={m}>
                {m}
              </Option>
            ))}
          </Dropdown>
        </Field>
      )}
      <div>
        <Button size="small" icon={<Laptop16Regular />} onClick={local}>
          A database on this computer
        </Button>
      </div>
    </div>
  );

  // ── Step 2: sign in ──
  const directory = cleanTenant(draft.directory) ?? undefined;
  const canStartEntra = !entra.state?.signingIn && entra.state?.configured !== false && (!sqlMfa || !draft.directory.trim() || !!directory);
  const signInWithEntra = (loginHint?: string): void => {
    void entra.signIn(loginHint, sqlMfa ? directory : undefined, sqlMfa ? 'sqlserver' : undefined).then((a) => {
      if (a) set({ accountId: a.id });
    });
  };
  const entraFields = (
    <>
      <Field label="Account" hint={`Signed in through your browser, MFA included; Ridestack never sees your password. Its token is for ${draft.engine === 'sqlserver' ? 'Azure SQL' : 'Azure Database for PostgreSQL'}.`}>
        {accounts.length === 0 ? (
          <Button
            icon={<PersonKey16Regular />}
            appearance={sqlMfa ? 'primary' : 'secondary'}
            disabled={!canStartEntra}
            onClick={() => signInWithEntra()}
          >
            {entra.state?.signingIn ? 'Continue in your browser…' : 'Sign in with Microsoft Entra ID'}
          </Button>
        ) : (
          <Dropdown
            value={account?.username ?? (details?.username as string | undefined) ?? ''}
            selectedOptions={account ? [account.id] : []}
            onOptionSelect={(_, d) => {
              if (d.optionValue === '__another__') {
                if (canStartEntra) signInWithEntra();
              } else if (d.optionValue) set({ accountId: d.optionValue });
            }}
          >
            {accounts.map((a) => (
              <Option key={a.id} value={a.id} text={a.username}>
                {a.username}
              </Option>
            ))}
            <Option value="__another__" text="Use another account…" disabled={!canStartEntra}>
              Use another account…
            </Option>
          </Dropdown>
        )}
      </Field>
      {sqlMfa && (
        <div>
          {account && (
            <Button size="small" icon={<PersonKey16Regular />} disabled={!canStartEntra} onClick={() => signInWithEntra(account.username)}>
              {entra.state?.signingIn ? 'Continue in your browser…' : 'Sign in again'}
            </Button>
          )}
          <Text block className={styles.dim}>After sign-in, Ridestack lists the databases your account can see on this server.</Text>
        </div>
      )}
      <Field label="Directory" hint="Leave empty for your account’s own; for a guest directory, its domain or ID.">
        <Input value={draft.directory} spellCheck={false} placeholder="Your account’s own" onChange={(_, d) => set({ directory: d.value })} />
      </Field>
      {draft.engine === 'postgres' && (
        <Field label="Role" hint="Empty: your user name. A group’s name when you sign in through an Entra ID group.">
          <Input value={draft.user} spellCheck={false} onChange={(_, d) => set({ user: d.value })} />
        </Field>
      )}
      {entra.error && (
        <MessageBar intent="error">
          <MessageBarBody>{entra.error.message}</MessageBarBody>
        </MessageBar>
      )}
    </>
  );
  const loadPem = (key: 'sslRootCert' | 'sslCert' | 'sslKey' | 'clientCertificate'): void => {
    void electronAPI.showOpenDialog().then((r) => {
      if (!r.canceled && r.content) set({ [key]: r.content.trim() } as Partial<Draft>);
    });
  };
  const authShown = SQLSERVER_AUTHS.find((a) => a.id === draft.auth);
  const directoryField = (required: boolean, hint: string) => (
    <Field label="Directory" required={required} hint={hint}>
      <Input value={draft.directory} spellCheck={false} placeholder={required ? 'contoso.onmicrosoft.com or its ID' : 'Optional'} onChange={(_, d) => set({ directory: d.value })} />
    </Field>
  );
  const otherSqlServerFields = (() => {
    switch (draft.auth) {
      case 'entra-sp':
        return (
          <>
            {directoryField(true, 'The directory the app is registered in: its domain or ID.')}
            <Field label="Application (client) ID" required>
              <Input value={draft.clientId} spellCheck={false} autoComplete="off" placeholder="00000000-0000-0000-0000-000000000000" onChange={(_, d) => set({ clientId: d.value })} />
            </Field>
            <Field label="Its credential">
              <RadioGroup layout="horizontal" value={draft.spCredential} onChange={(_, d) => set({ spCredential: d.value as Draft['spCredential'] })}>
                <Radio value="secret" label="Client secret" />
                <Radio value="certificate" label="Certificate" />
              </RadioGroup>
            </Field>
            {draft.spCredential === 'secret' ? (
              <Field label="Client secret" hint={editingSecret ? 'Leave empty to keep the saved one (same app, same directory).' : 'Its value, not its ID.'}>
                <Input type="password" autoComplete="off" value={draft.clientSecret} onChange={(_, d) => set({ clientSecret: d.value })} />
              </Field>
            ) : (
              <>
                <Field label="Certificate and its private key (PEM)" hint={editingSecret ? 'Leave empty to keep the saved one.' : undefined}>
                  <Textarea className={styles.pem} resize="vertical" value={draft.clientCertificate} onChange={(_, d) => set({ clientCertificate: d.value })} placeholder="-----BEGIN CERTIFICATE-----" />
                </Field>
                <div>
                  <Button size="small" onClick={() => loadPem('clientCertificate')}>
                    From a file…
                  </Button>
                </div>
              </>
            )}
          </>
        );
      case 'entra-mi':
        return (
          <Field label="User-assigned identity’s client ID" hint="Empty: the identity Azure assigned to this machine itself.">
            <Input value={draft.clientId} spellCheck={false} autoComplete="off" placeholder="Optional" onChange={(_, d) => set({ clientId: d.value })} />
          </Field>
        );
      case 'entra-default':
        return directoryField(false, 'Empty: the directory each tool is signed in to.');
      case 'entra-password':
        return (
          <>
            <Field label="User name" required>
              <Input value={draft.user} spellCheck={false} autoComplete="off" placeholder="user@contoso.com" onChange={(_, d) => set({ user: d.value })} />
            </Field>
            <Field label="Password" hint={passwordHint}>
              <Input type="password" autoComplete="off" value={draft.password} onChange={(_, d) => set({ password: d.value })} />
            </Field>
            {directoryField(false, 'Empty: the user’s own, from the name.')}
            <MessageBar intent="warning">
              <MessageBarBody>A password alone, without MFA: Microsoft advises Microsoft Entra MFA, and refuses this where the directory asks for MFA.</MessageBarBody>
            </MessageBar>
          </>
        );
      case 'windows':
        return (
          <>
            <Text className={styles.dim}>Ridestack signs in as the Windows account you are signed in with: nothing to type, nothing saved.</Text>
            <Field label="Server principal name (SPN)" hint="Empty: MSSQLSvc/<server>:<port>. Another when your admin registered one (an alias, a listener).">
              <Input value={draft.spn} spellCheck={false} placeholder="Optional" onChange={(_, d) => set({ spn: d.value })} />
            </Field>
          </>
        );
      case 'entra-integrated':
        return (
          <>
            <Field
              label="Work account"
              hint={
                winAccounts && winAccounts.length > 0
                  ? `Windows knows ${winAccounts.join(', ')}. Empty: the first.`
                  : winAccounts
                    ? 'Windows knows no work account: add one in Settings › Accounts › Access work or school.'
                    : 'Empty: Windows’ first work account.'
              }
            >
              {winAccounts && winAccounts.length > 1 ? (
                <Dropdown value={draft.username || winAccounts[0]} selectedOptions={[draft.username || winAccounts[0]]} onOptionSelect={(_, d) => set({ username: d.optionValue ?? '' })}>
                  {winAccounts.map((a) => (
                    <Option key={a} value={a}>
                      {a}
                    </Option>
                  ))}
                </Dropdown>
              ) : (
                <Input value={draft.username} spellCheck={false} placeholder="Optional: user@contoso.com" onChange={(_, d) => set({ username: d.value })} />
              )}
            </Field>
            {directoryField(false, 'Empty: the account’s own. A guest directory’s domain or ID.')}
          </>
        );
      default:
        return null;
    }
  })();
  const signin = (
    <div className={styles.form}>
      {draft.engine === 'sqlserver' ? (
        <Field label="Authentication" hint={authShown?.why ?? AUTH_HINTS[draft.auth as SqlServerAuth]}>
          <Dropdown value={authShown?.label ?? ''} selectedOptions={[draft.auth]} onOptionSelect={(_, d) => d.optionValue && chooseAuth(d.optionValue)}>
            {SQLSERVER_AUTHS.map((a) => (
              <Option key={a.id} value={a.id} text={a.label} disabled={!!a.why}>
                {a.label}
              </Option>
            ))}
          </Dropdown>
        </Field>
      ) : (
        <Field label="Sign in with">
          <RadioGroup layout="horizontal" value={draft.auth} onChange={(_, d) => set({ auth: d.value })}>
            {FEATURE_ENTRA && <Radio value="entra" label="Microsoft Entra ID" />}
            <Radio value="password" label="Password" />
            <Radio value="cert" label="Client certificate" />
          </RadioGroup>
        </Field>
      )}
      {draft.auth === 'entra' ? (
        entraFields
      ) : otherSqlServerFields && draft.engine === 'sqlserver' ? (
        otherSqlServerFields
      ) : (
        <>
          <div className={styles.row}>
            {draft.auth === 'ntlm' && (
              <Field label="Domain" required className={styles.narrow}>
                <Input value={draft.domain} spellCheck={false} onChange={(_, d) => set({ domain: d.value })} placeholder="CONTOSO" />
              </Field>
            )}
            <Field label={draft.engine === 'sqlserver' ? (draft.auth === 'ntlm' ? 'Windows user' : 'Login') : 'Role'} required>
              <Input value={draft.user} spellCheck={false} autoComplete="off" onChange={(_, d) => set({ user: d.value })} />
            </Field>
          </div>
          {draft.auth !== 'cert' && (
            <Field label="Password" hint={passwordHint ?? (draft.engine === 'postgres' ? 'Sent with SCRAM when the server asks for it, never in clear.' : undefined)}>
              <Input type="password" autoComplete="off" value={draft.password} onChange={(_, d) => set({ password: d.value })} />
            </Field>
          )}
          {draft.auth === 'cert' && (
            <>
              <Field label="Client certificate (PEM)" required>
                <Textarea className={styles.pem} resize="vertical" value={draft.sslCert} onChange={(_, d) => set({ sslCert: d.value })} placeholder="-----BEGIN CERTIFICATE-----" />
              </Field>
              <Button size="small" onClick={() => loadPem('sslCert')}>
                From a file…
              </Button>
              <Field label="Its private key (PEM)" hint={passwordHint}>
                <Textarea className={styles.pem} resize="vertical" value={draft.sslKey} onChange={(_, d) => set({ sslKey: d.value })} placeholder="-----BEGIN PRIVATE KEY-----" />
              </Field>
              <Field label="The key’s password">
                <Input type="password" autoComplete="off" value={draft.sslKeyPassword} onChange={(_, d) => set({ sslKeyPassword: d.value })} />
              </Field>
            </>
          )}
        </>
      )}
      {draft.engine === 'sqlserver' && (draft.auth === 'sql' || draft.auth === 'ntlm' || draft.auth === 'windows') && (
        <Text className={styles.dim}>For PROD, prefer a login that may only read: SQL Server has no read-only session, and Ridestack says so.</Text>
      )}
    </div>
  );

  // ── Step 3: checks ──
  const defaultDbName = draft.engine === 'sqlserver' ? 'master' : 'postgres';
  const filteredDiscovered = dbFilter.trim()
    ? discoveredDbs.filter((db) => db.toLowerCase().includes(dbFilter.trim().toLowerCase()))
    : discoveredDbs;
  const databaseSection = !sqlMfa && built.secret ? (
    !isEntraAuth ? (
      <Field
        label="Database"
        hint={
          discoveredDbs.length > 0
            ? `Empty connects to ${defaultDbName}: the sidebar tree lists all ${discoveredDbs.length} databases.`
            : `Leave empty for ${defaultDbName} (the tree lists all databases), or enter a database name.`
        }
      >
        {discoveredDbs.length > 0 ? (
          <Dropdown
            value={draft.database || `All databases (default: ${defaultDbName} — ${discoveredDbs.length} found)`}
            selectedOptions={[draft.database || '__all__']}
            onOptionSelect={(_, d) => {
              const nextDb = d.optionValue === '__all__' ? '' : (d.optionValue ?? '');
              set({ database: nextDb });
              runChecks(nextDb);
            }}
          >
            <Option value="__all__" text={`All databases (default: ${defaultDbName} — ${discoveredDbs.length} found)`}>
              All databases ({defaultDbName} — tree lists all {discoveredDbs.length})
            </Option>
            {discoveredDbs.map((db) => (
              <Option key={db} value={db}>
                {db}
              </Option>
            ))}
          </Dropdown>
        ) : (
          <div className={styles.row}>
            <Input
              value={draft.database}
              spellCheck={false}
              placeholder={`Optional (default: ${defaultDbName})`}
              onChange={(_, d) => set({ database: d.value })}
              onKeyDown={(e) => e.key === 'Enter' && runChecks(draft.database)}
            />
            <Button className={styles.narrow} disabled={checking} onClick={() => runChecks(draft.database)}>
              Check
            </Button>
          </div>
        )}
      </Field>
    ) : (
      <div className={styles.form}>
        {needsSpecificDb && (
          <MessageBar intent="info">
            <MessageBarBody>
              Your Entra ID principal is a contained database user (no access to {defaultDbName}). Pick {editing ? 'the database' : 'one or more databases'} below to verify your access.
            </MessageBarBody>
          </MessageBar>
        )}
        {discoveredDbs.length > 0 ? (
          <div className={styles.dbField}>
            <Label htmlFor="sql-db-filter">
              {`Databases on ${draft.server || 'server'} (${discoveredDbs.length}${dbSource === 'arm' ? ' · listed from Azure' : ''})`}
            </Label>
            <div className={styles.options}>
              <Input
                id="sql-db-filter"
                size="small"
                spellCheck={false}
                autoComplete="off"
                contentBefore={<Search16Regular />}
                placeholder={`Filter ${discoveredDbs.length} database${discoveredDbs.length === 1 ? '' : 's'}…`}
                aria-label="Filter databases"
                value={dbFilter}
                onChange={(_, d) => setDbFilter(d.value)}
              />
              <div className={styles.dbList} role="group" aria-label="Databases">
                {filteredDiscovered.map((db) => {
                  const isChecked = editing ? draft.database === db : checkedDbs.includes(db);
                  return (
                    <Checkbox
                      key={db}
                      label={db}
                      checked={isChecked}
                      onChange={(_, d) => {
                        if (editing) {
                          const nextDb = d.checked ? db : '';
                          set({ database: nextDb });
                          setCheckedDbs(nextDb ? [nextDb] : []);
                          if (nextDb || !needsSpecificDb) runChecks(nextDb);
                          return;
                        }
                        const next = d.checked ? [...checkedDbs.filter((x) => x !== db), db] : checkedDbs.filter((x) => x !== db);
                        setCheckedDbs(next);
                        const primary = next[0] ?? '';
                        if (primary !== draft.database) {
                          set({ database: primary });
                          if (primary || !needsSpecificDb) runChecks(primary);
                        }
                      }}
                    />
                  );
                })}
                {filteredDiscovered.length === 0 && <Text className={styles.dim}>No database matches “{dbFilter.trim()}”.</Text>}
              </div>
              <div className={styles.dbPickerFoot}>
                <span>
                  {checkedDbs.length === 0
                    ? needsSpecificDb
                      ? 'Check at least one database to connect.'
                      : `None checked: opens via ${defaultDbName} (tree lists all ${discoveredDbs.length}).`
                    : checkedDbs.length === 1
                      ? `${checkedDbs[0]} checked and verified below.`
                      : `${checkedDbs.length} databases checked → ${checkedDbs.length} connections saved (${checkedDbs[0]} verified below).`}
                </span>
                {!editing && checkedDbs.length > 0 && (
                  <Button
                    appearance="transparent"
                    size="small"
                    onClick={() => {
                      setCheckedDbs([]);
                      set({ database: '' });
                      if (!needsSpecificDb) runChecks('');
                    }}
                  >
                    Uncheck all
                  </Button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <Field
            label="Database"
            required={needsSpecificDb}
            hint={
              needsSpecificDb
                ? 'Enter the exact database name where your Entra ID user was created (e.g. Orders).'
                : `Leave empty for ${defaultDbName}, or enter a specific database name.`
            }
          >
            <div className={styles.row}>
              <Input
                value={draft.database}
                spellCheck={false}
                placeholder="e.g. Orders"
                onChange={(_, d) => {
                  set({ database: d.value });
                  setCheckedDbs(d.value.trim() ? [d.value.trim()] : []);
                }}
                onKeyDown={(e) => e.key === 'Enter' && runChecks(draft.database)}
              />
              <Button className={styles.narrow} disabled={checking || (needsSpecificDb && !draft.database.trim())} onClick={() => runChecks(draft.database)}>
                Verify
              </Button>
            </div>
          </Field>
        )}
      </div>
    )
  ) : null;

  const icon = (status: string): ReactNode =>
    status === 'ok' ? <CheckmarkCircle16Filled className={styles.ok} /> : status === 'warn' ? <Warning16Filled className={styles.warn} /> : status === 'fail' ? <DismissCircle16Filled className={styles.fail} /> : <Circle16Regular className={styles.skip} />;
  const checkSteps = (report: SqlCheckReport) => report.steps.map((s) => (
    <div key={s.id} className={styles.check}>
      {icon(s.status)}
      <span className={mergeClasses(styles.checkTitle, s.status === 'skip' && styles.skip)}>{s.title}</span>
      <span />
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 }}>
        {s.id === 'rights' && report.info ? <RightsPips rights={report.info.rights} /> : null}
        {s.detail && <span className={styles.dim}>{s.detail}</span>}
        {s.fix?.kind === 'script' && (
          <>
            <span className={styles.dim}>{s.fix.label}:</span>
            <div className={styles.script}>{s.fix.text}</div>
            <div>
              <Button size="small" icon={<Copy16Regular />} onClick={() => void electronAPI.copyText(s.fix?.kind === 'script' ? s.fix.text : '')}>
                Copy the script
              </Button>
            </div>
          </>
        )}
        {s.fix?.kind === 'link' && (
          <div>
            <Button size="small" icon={<Copy16Regular />} onClick={() => void electronAPI.copyText(s.fix?.kind === 'link' ? s.fix.url : '')}>
              Copy the address of {s.fix.label.replace(/^Open /, '')}
            </Button>
          </div>
        )}
      </div>
    </div>
  ));
  const checks = (
    <div className={styles.checks} aria-live="polite">
      {databaseSection}
      {!built.secret && <Text className={styles.error}>{built.problem}</Text>}
      {checking && <Spinner size="tiny" label={`Checking ${severalDatabases ? `${reports.length + 1} of ${selectedDatabases.length} databases` : draft.server}…`} labelPosition="after" />}
      {reports.map(({ database, report }) => (
        <Fragment key={database ?? 'server'}>
          {database && <Text weight="semibold" size={300}>{database}</Text>}
          {checkSteps(report)}
        </Fragment>
      ))}
      {reports.length > 0 && !checking && (
        <div>
          <Button size="small" onClick={() => void runChecks()}>
            Check again
          </Button>
        </div>
      )}
    </div>
  );

  // ── Step 4: save ──
  const saveStep = (
    <div className={styles.form}>
      {multiSave ? (
        <>
          <MessageBar intent="info"><MessageBarBody>Saving {checkedDbs.length} connections. Each one names its tab and its start page tile: keep the suggestion or type your own.</MessageBarBody></MessageBar>
          <ConnectionNames
            rows={multiRows}
            edits={dbNames}
            onChange={(key, name) => setDbNames((names) => ({ ...names, [key]: name }))}
            saved={connections.map((c) => c.label)}
            label="Label of each connection"
          />
        </>
      ) : (
        <Field
          label="Label"
          required
          validationState={sameLabel ? 'warning' : 'none'}
          validationMessage={sameLabel ? `Another connection is already called “${sameLabel.label}”: their tabs would look the same.` : undefined}
          hint={sameLabel ? undefined : 'Names the tab and the start page tile.'}
        >
          <Input
            value={shownLabel}
            onChange={(_, d) => {
              setLabel(d.value);
              setLabelTouched(true);
            }}
          />
        </Field>
      )}
      <EnvironmentPicker
        environments={environments}
        value={shownEnvironment}
        onChange={(v) => {
          setEnvironment(v);
          setEnvTouched(true);
        }}
        onCreate={onCreateEnvironment}
        hint={!envTouched && guessed !== 'none' ? 'Guessed from the server’s name: change it if it’s wrong.' : 'Its rules apply to this tab; its colour marks it.'}
      />
      <Text className={styles.dim}>The environment decides what the tab may change: rows, or the schema too. Assistants don’t reach SQL connections yet.</Text>
      {saveError && <Text className={styles.error}>{saveError}</Text>}
    </div>
  );

  // ── Options » (SSMS's and pgAdmin's tabs) ──
  const additional = checkAdditionalParams(typeof draft.options.additional === 'string' ? draft.options.additional : '');
  const num = (key: string, label: string, hint?: string) => (
    <Field label={label} hint={hint}>
      <Input
        size="small"
        inputMode="numeric"
        value={draft.options[key] === undefined ? '' : String(draft.options[key])}
        onChange={(_, d) => setOption(key, d.value.trim() === '' ? undefined : Number(d.value))}
      />
    </Field>
  );
  const text = (key: string, label: string, hint?: string, placeholder?: string) => (
    <Field label={label} hint={hint}>
      <Input size="small" value={typeof draft.options[key] === 'string' ? (draft.options[key] as string) : ''} placeholder={placeholder} onChange={(_, d) => setOption(key, d.value || undefined)} />
    </Field>
  );
  const flag = (key: string, label: string) => <Checkbox label={label} checked={draft.options[key] === true} onChange={(_, d) => setOption(key, d.checked === true ? true : undefined)} />;
  const optionTabs =
    draft.engine === 'sqlserver'
      ? [
          { id: 'login', label: 'Login' },
          { id: 'props', label: 'Connection properties' },
          { id: 'ae', label: 'Always Encrypted' },
          { id: 'extra', label: 'Additional parameters' },
        ]
      : [
          { id: 'login', label: 'Connection' },
          { id: 'ssl', label: 'SSL' },
          { id: 'params', label: 'Parameters' },
          { id: 'ssh', label: 'SSH tunnel' },
          { id: 'adv', label: 'Advanced' },
        ];
  const tabId = optionTabs.some((t) => t.id === optionsTab) ? optionsTab : 'login';
  const optionsBody = (() => {
    if (draft.engine === 'sqlserver') {
      if (tabId === 'login') {
        return (
          <div className={styles.authList} role="radiogroup" aria-label="Authentication">
            {SQLSERVER_AUTHS.map((a) => (
              <div key={a.id}>
                <Radio
                  value={a.id}
                  label={a.label}
                  checked={draft.auth === a.id}
                  disabled={!!a.why}
                  onChange={() => chooseAuth(a.id)}
                />
                {a.why && <div className={styles.greyed}>{a.why}</div>}
              </div>
            ))}
          </div>
        );
      }
      if (tabId === 'props') {
        return (
          <>
            {text('applicationName', 'Application name', undefined, 'Ridestack')}
            <div className={styles.row}>
              {num('connectTimeout', 'Connection timeout (s)')}
              {num('commandTimeout', 'Execution timeout (s)', '0: none')}
            </div>
            {num('packetSize', 'Network packet size (bytes)')}
            {flag('readOnlyIntent', 'Application intent: read only (an availability group’s secondary)')}
            {flag('multiSubnetFailover', 'Multi-subnet failover')}
            {flag('trustServerCertificate', 'Trust the server certificate')}
            {text('hostNameInCertificate', 'Host name in the certificate', 'When the certificate names another host than the server’s address.')}
          </>
        );
      }
      if (tabId === 'ae') {
        return (
          <>
            <Checkbox label="Enable Always Encrypted (column encryption)" disabled />
            <Text className={styles.dim}>Comes in a later version: encrypted columns show as binary.</Text>
          </>
        );
      }
      return (
        <>
          <Field
            label="Additional connection parameters"
            hint="One Key=Value per line, each one checked."
            validationState={additional.problems.length ? 'error' : 'none'}
            validationMessage={additional.problems.map((p) => `Line ${p.line}: ${p.reason}`).join(' ') || undefined}
          >
            <Textarea
              className={styles.pem}
              resize="vertical"
              value={typeof draft.options.additional === 'string' ? draft.options.additional : ''}
              placeholder={'Workstation ID=PC1\nCurrent Language=us_english'}
              onChange={(_, d) => setOption('additional', d.value || undefined)}
            />
          </Field>
          <Text className={styles.dim}>Known: Workstation ID, Current Language, Date Format, Text Size, Connect Retry Count, Connect Retry Interval, ArithAbort.</Text>
        </>
      );
    }
    if (tabId === 'login') {
      return (
        <>
          {text('role', 'Role', 'SET ROLE after signing in.')}
          {text('applicationName', 'Application name', undefined, 'Ridestack')}
          <div className={styles.row}>
            {num('connectTimeout', 'Connection timeout (s)')}
            {num('statementTimeout', 'Statement timeout (s)', '0: none')}
          </div>
        </>
      );
    }
    if (tabId === 'ssl') {
      return (
        <>
          <Field label="Root certificate (PEM)" hint="The authority that signs the server’s certificate (verify-ca, verify-full).">
            <Textarea className={styles.pem} resize="vertical" value={draft.sslRootCert} onChange={(_, d) => set({ sslRootCert: d.value })} placeholder="-----BEGIN CERTIFICATE-----" />
          </Field>
          <div>
            <Button size="small" onClick={() => loadPem('sslRootCert')}>
              From a file…
            </Button>
          </div>
          <Text className={styles.dim}>The client certificate and its key: Sign in › Client certificate.</Text>
        </>
      );
    }
    if (tabId === 'params') {
      return (
        <>
          {text('searchPath', 'search_path', 'Schemas separated by commas.', 'public')}
          <Field label="target_session_attrs">
            <Dropdown
              size="small"
              value={typeof draft.options.targetSessionAttrs === 'string' ? draft.options.targetSessionAttrs : 'any'}
              selectedOptions={[typeof draft.options.targetSessionAttrs === 'string' ? draft.options.targetSessionAttrs : 'any']}
              onOptionSelect={(_, d) => setOption('targetSessionAttrs', d.optionValue === 'any' ? undefined : d.optionValue)}
            >
              {['any', 'read-write', 'read-only', 'primary', 'standby', 'prefer-standby'].map((v) => (
                <Option key={v} value={v}>
                  {v}
                </Option>
              ))}
            </Dropdown>
          </Field>
        </>
      );
    }
    if (tabId === 'ssh') {
      return (
        <>
          <Checkbox label="Use an SSH tunnel" disabled />
          <Text className={styles.dim}>Comes in a later version.</Text>
        </>
      );
    }
    return text('dbRestriction', 'DB restriction', 'The databases the tree shows, separated by commas (empty: all).');
  })();
  const options = (
    <div className={styles.options}>
      <TabList size="small" selectedValue={tabId} onTabSelect={(_, d) => setOptionsTab(String(d.value))} style={{ flexWrap: 'wrap' }}>
        {optionTabs.map((t) => (
          <Tab key={t.id} value={t.id}>
            {t.label}
          </Tab>
        ))}
      </TabList>
      {optionsBody}
    </div>
  );

  const databaseSummary = sqlMfa
    ? wholeServer ? 'Entire server' : selectedDatabases.join(', ') || (step === 'database' ? 'Select databases' : 'Choose after sign-in')
    : firstReport?.info?.database ?? (draft.database || (FEATURE_ENTRA && draft.engine === 'sqlserver' && step === 'where' ? 'Choose after sign-in' : '(default)'));
  const boardingPass = (
    <div className={styles.pass}>
      <div className={styles.passHead}>
        <BrokerLogo broker={draft.engine} size={24} labelled />
        <span className={styles.passName}>{shownLabel || draft.server || product}</span>
      </div>
      <dl className={styles.passFacts}>
        <dt className={styles.dt}>Server</dt>
        <dd className={styles.dd}>{built.secret ? summarizeSql(built.secret).endpoint : draft.server || '—'}</dd>
        <dt className={styles.dt}>{sqlMfa ? 'Scope' : 'Database'}</dt>
        <dd className={styles.dd} title={databaseSummary}>{databaseSummary}</dd>
        <dt className={styles.dt}>As</dt>
        <dd className={styles.dd}>{firstReport?.info?.user ?? (draft.auth === 'entra' ? (account?.username ?? '—') : draft.user || '—')}</dd>
        <dt className={styles.dt}>Encryption</dt>
        <dd className={styles.dd}>{draft.engine === 'sqlserver' ? draft.encrypt : draft.sslmode}</dd>
      </dl>
      {firstReport?.info && !severalDatabases && <RightsPips rights={firstReport.info.rights} />}
    </div>
  );

  const database = discoveryLogin && (
    <SqlDatabasePicker
      login={discoveryLogin}
      selected={selectedDatabases}
      wholeServer={wholeServer}
      onChange={(scope) => {
        if (scope === 'server') setSelectionBeforeServer(selectedDatabases);
        setDatabaseScope(scope);
        clearChecks();
      }}
    />
  );
  const body = step === 'where' ? where : step === 'signin' ? signin : step === 'database' ? database : step === 'checks' ? checks : saveStep;
  const next = steps[index + 1];
  const canNext = !!next && canVisit(next.id) && (step === 'where' ? !!draft.server.trim() : step !== 'signin' || !!built.secret || editingSecret);
  const close = (): void => {
    clearChecks();
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && close()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle>
            <span className={styles.title}>
              <BrokerLogo broker={draft.engine} size={24} />
              {editing ? `Edit the ${product} connection` : `Connect to ${product}`}
            </span>
          </DialogTitle>
          <DialogContent>
            <nav className={styles.steps} aria-label="Steps">
              {steps.map((s, i) => (
                <button
                  key={s.id}
                  type="button"
                  className={mergeClasses(styles.step, s.id === step && styles.stepOn, i < index && styles.stepDone)}
                  aria-current={s.id === step ? 'step' : undefined}
                  disabled={!canVisit(s.id)}
                  onClick={() => goTo(s.id)}
                >
                  <span className={styles.stepNum}>{i + 1}</span> {s.label}
                </button>
              ))}
              <span style={{ flex: 1 }} />
              {step !== 'save' && (
                <Button size="small" appearance="subtle" aria-expanded={optionsOpen} onClick={() => setOptionsOpen((open) => !open)}>
                  Advanced options
                </Button>
              )}
            </nav>
            <div className={styles.columns}>
              <div className={styles.form}>{body}</div>
              <div className={styles.form}>
                {optionsOpen && step !== 'save' ? options : boardingPass}
                {optionsOpen && step !== 'save' && boardingPass}
              </div>
            </div>
          </DialogContent>
          <DialogActions>
            {step === 'save' && failed > 0 && (
              <span className={styles.saveHint}>{failed === 1 ? 'A check failed: ' : `${failed} checks failed: `}it can be saved anyway and fixed later.</span>
            )}
            {step === 'signin' && built.problem && draft.server.trim() && !editingSecret && <span className={styles.saveHint}>{built.problem}</span>}
            <Button appearance="secondary" onClick={close}>
              Cancel
            </Button>
            {index > 0 && (
              <Button icon={<ChevronLeft16Regular />} onClick={() => goTo(steps[index - 1].id)}>
                Back
              </Button>
            )}
            {next ? (
              <Tooltip relationship="description" content={canNext ? `Next: ${next.label}` : 'Fill what this step asks first.'}>
                <Button appearance="primary" icon={<ChevronRight16Regular />} iconPosition="after" disabled={!canNext} onClick={() => goTo(next.id)}>
                  {next.label}
                </Button>
              </Tooltip>
            ) : (
              <Button appearance="primary" disabled={saving || !canVisit('save') || namesMissing || (!built.secret && !editingSecret)} onClick={() => void save()}>
                {failed ? (editing ? 'Update anyway' : 'Save anyway') : editing ? 'Update' : multiSave ? `Save ${checkedDbs.length}` : 'Save'}
              </Button>
            )}
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
