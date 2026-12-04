import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  Avatar,
  Button,
  Field,
  Input,
  Link,
  MessageBar,
  MessageBarActions,
  MessageBarBody,
  MessageBarTitle,
  Spinner,
  ToggleButton,
  Tooltip,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import {
  ArrowClockwise16Regular,
  ChevronDown16Regular,
  ChevronRight16Regular,
  Delete16Regular,
  Dismiss20Regular,
  ErrorCircle20Regular,
  LockClosed20Regular,
  PersonAdd20Regular,
  Search16Regular,
} from '@fluentui/react-icons';
import type { EntraAccount } from '../../../shared/types';
import { FEATURE_QUEUE_STORAGE, FEATURE_SQL, FEATURE_STORAGE_EXPLORER } from '../../../shared/features';
import { isAzurePostgresHost, isAzureSqlHost } from '../../../shared/sqlConnection';
import { parseStorageConnection } from '../../../shared/queueStorageConnection';
import { cleanTenant, entraCause, parseNamespaceAddress } from '../../../shared/entra';
import { suggestEnvironment } from '../../../shared/connectionString';
import {
  COMPACT_ABOVE,
  discoveryCounts,
  filterGroups,
  isSqlKind,
  itemByHost,
  pickerGroups,
  pickerItems,
  type PickerFilter,
  type PickerItem,
  type PickerKind,
} from '../../../shared/azurePicker';
import type { EntraControls } from '../../hooks/useEntra';
import type { ConnectionState } from '../../hooks/useConnection';
import type { SavedConnectionsState } from '../../hooks/useSavedConnections';
import { EnvironmentBadge } from '../EnvironmentBadge';
import { FlapCount } from '../FlapCount';
import { Segmented } from '../Segmented';
import { AzureCard } from './AzureCard';
import { BoardingPass, savedFor, type Ticket } from './BoardingPass';
import { readDirectories, useAccess, useAccesses, useDiscovery, useOnSeen, wantAccess, type DirectoryRead } from './discovery';
import { RemoveAccountDialog } from './RemoveAccountDialog';
import { SignInIntro, SignInWaiting } from './SignInHandshake';

const useStyles = makeStyles({
  page: {
    maxWidth: '1200px',
    margin: '0 auto',
    padding: '28px clamp(16px, 4vw, 32px) 40px',
    display: 'flex',
    flexDirection: 'column',
    gap: '20px',
  },
  header: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px 16px' },
  headerText: { flexGrow: 1, flexBasis: '320px', display: 'flex', flexDirection: 'column', gap: '4px' },
  h1: { margin: 0, fontSize: tokens.fontSizeBase600, lineHeight: tokens.lineHeightBase600, fontWeight: tokens.fontWeightSemibold },
  subtle: { margin: 0, color: tokens.colorNeutralForeground3 },
  accounts: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' },
  removeAccount: { marginLeft: 'auto' },
  account: { minHeight: '36px', paddingLeft: '4px', borderRadius: tokens.borderRadiusCircular },
  accountName: { display: 'inline-flex', alignItems: 'center', gap: '6px' },
  needed: {
    width: '8px',
    height: '8px',
    borderRadius: '50%',
    backgroundColor: tokens.colorPaletteMarigoldBorderActive,
  },
  panel: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    padding: '12px 16px',
    borderRadius: tokens.borderRadiusLarge,
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    backgroundColor: tokens.colorNeutralBackground1,
  },
  counts: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 18px', color: tokens.colorNeutralForeground2 },
  count: { display: 'inline-flex', alignItems: 'center', gap: '6px' },
  radar: {
    width: '10px',
    height: '10px',
    borderRadius: '50%',
    backgroundColor: tokens.colorBrandBackground,
    animationName: {
      from: { boxShadow: `0 0 0 0 ${tokens.colorBrandStroke2}` },
      to: { boxShadow: '0 0 0 10px transparent' },
    },
    animationDuration: '1.4s',
    animationIterationCount: 'infinite',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
  radarDone: { backgroundColor: tokens.colorPaletteGreenBackground3, animationName: 'none' },
  status: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, flexGrow: 1 },
  tools: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px' },
  search: { flexGrow: 1, flexBasis: '280px', minWidth: 0 },
  chips: { display: 'flex', flexWrap: 'wrap', gap: '6px' },
  chipCount: { color: tokens.colorNeutralForeground3, fontVariantNumeric: 'tabular-nums', marginLeft: '4px' },
  group: { display: 'flex', flexDirection: 'column', gap: '10px' },
  groupHead: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '4px 10px',
    padding: 0,
    border: 'none',
    backgroundColor: 'transparent',
    color: tokens.colorNeutralForeground1,
    font: 'inherit',
    textAlign: 'left',
    cursor: 'pointer',
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '2px', borderRadius: tokens.borderRadiusSmall },
  },
  groupName: { fontSize: tokens.fontSizeBase400, lineHeight: tokens.lineHeightBase400, fontWeight: tokens.fontWeightSemibold },
  caption: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  cards: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: '10px' },
  rows: { display: 'flex', flexDirection: 'column', gap: '6px' },
  note: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  reading: { display: 'flex', alignItems: 'center', gap: '8px', color: tokens.colorNeutralForeground3 },
  locked: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '12px 14px',
    padding: '14px 16px',
    borderRadius: tokens.borderRadiusLarge,
    ...shorthands.border('1px', 'dashed', tokens.colorPaletteMarigoldBorder2),
    backgroundColor: tokens.colorPaletteMarigoldBackground1,
  },
  lockedIcon: { color: tokens.colorPaletteMarigoldForeground1, flexShrink: 0 },
  failed: {
    ...shorthands.borderColor(tokens.colorPaletteRedBorder1),
    backgroundColor: tokens.colorPaletteRedBackground1,
  },
  failedIcon: { color: tokens.colorPaletteRedForeground1 },
  lockedText: { flexGrow: 1, flexBasis: '280px', display: 'flex', flexDirection: 'column' },
  empty: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    textAlign: 'center',
    gap: '10px',
    padding: '32px 16px',
    borderRadius: tokens.borderRadiusLarge,
    ...shorthands.border('1px', 'dashed', tokens.colorNeutralStroke1),
  },
  emptyActions: { display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '8px' },
  manual: { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: '12px 16px' },
  manualField: { flexGrow: 1, flexBasis: '320px', minWidth: 0 },
  pass: {
    position: 'sticky',
    bottom: '16px',
    zIndex: 2,
    animationName: { from: { opacity: 0, transform: 'translateY(24px)' }, to: { opacity: 1, transform: 'none' } },
    animationDuration: '280ms',
    animationTimingFunction: 'cubic-bezier(.2,.8,.2,1)',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
});

interface Props {
  entra: EntraControls;
  saved: SavedConnectionsState;
  connection: ConnectionState;
  /** What was pasted on the start page (a namespace's address or portal page), searched at once. */
  initialSearch?: string;
  /** A card picked on the start page (Your Azure, a pasted key's namespace): its pass ready, under its account. */
  initialPick?: { accountId: string; item: PickerItem };
  /** Opened from a Sign in button of the start page: Microsoft's sign-in starts at once. */
  signInAtOnce?: boolean;
  onClose: () => void;
}

/** A Service Bus or storage address typed or pasted (not a bare name: that's a search). */
interface Typed {
  kind: PickerKind;
  name: string;
  host: string;
  tenant?: string;
  resourceId?: string;
}

function typedAddress(text: string, bareName = false): Typed | null {
  const ns = parseNamespaceAddress(text, { bareName });
  if (ns) return { kind: 'servicebus', name: ns.name, host: ns.fqdn.toLowerCase(), tenant: ns.tenant, resourceId: ns.resourceId };
  // A SQL server by its address (the SQL explorer).
  if (FEATURE_SQL) {
    const host = text.trim().toLowerCase().replace(/^tcp:/, '').replace(/,\d+$/, '').replace(/:\d+$/, '');
    if (isAzureSqlHost(host)) return { kind: 'sqlserver', name: host.split('.')[0], host };
    if (isAzurePostgresHost(host)) return { kind: 'postgres', name: host.split('.')[0], host };
  }
  // A storage account by its queues' or (Storage Explorer) its blobs' address.
  if ((FEATURE_QUEUE_STORAGE || FEATURE_STORAGE_EXPLORER) && /\.(queue|blob)\./i.test(text)) {
    const parsed = parseStorageConnection(text.replace(/\.blob\./gi, '.queue.'));
    if (parsed && parsed.kind === 'host' && parsed.queueEndpoint.startsWith('https://')) {
      return { kind: 'queuestorage', name: parsed.accountName, host: new URL(parsed.queueEndpoint).hostname.toLowerCase() };
    }
  }
  return null;
}

function ticketOf(item: PickerItem): Ticket {
  return {
    key: item.key,
    kind: item.kind,
    name: item.name,
    host: item.host,
    tenantId: item.tenantId,
    directory: item.directory,
    subscription: item.subscription,
    resourceId: item.resourceId,
    ...(item.storage?.blobEndpoint ? { blobEndpoint: item.storage.blobEndpoint } : {}),
    ...(item.storage?.tableEndpoint ? { tableEndpoint: item.storage.tableEndpoint } : {}),
    ...(item.sql?.databases ? { databases: item.sql.databases } : {}),
  };
}

/** The ticket of an address typed or pasted: in its portal page's directory, else the account's own. */
function typedTicket(t: Typed, a: EntraAccount, dirs: readonly DirectoryRead[]): Ticket {
  const tenantId = t.tenant ?? a.homeTenantId;
  const known = dirs.find((d) => d.tenantId.toLowerCase() === tenantId.toLowerCase());
  return {
    key: `typed:${t.host}`,
    kind: t.kind,
    name: t.name,
    host: t.host,
    tenantId,
    directory: known?.name ?? (t.tenant ? t.tenant : 'Your account’s own'),
    resourceId: t.resourceId,
    typed: true,
  };
}

/** A rolling count with its word ("4 subscriptions"). */
function Count({ value, word, done }: { value: number; word: string; done: boolean }) {
  const styles = useStyles();
  const [roll, setRoll] = useState({ from: 0, to: value });
  if (roll.to !== value) setRoll({ from: roll.to, to: value });
  return (
    <span className={styles.count}>
      <FlapCount from={roll.from} to={roll.to} expected={roll.to} done={done} />
      <span>{word}</span>
    </span>
  );
}

/** A card that reads its roles once it shows. */
function SeenCard(props: {
  item: PickerItem;
  account: EntraAccount;
  entra: EntraControls;
  savedAs?: string;
  selected: boolean;
  compact: boolean;
  onPick: () => void;
  onToggle: () => void;
}) {
  const { item, account, entra } = props;
  const read = useAccess(account.id, item.resourceId);
  const seenRef = useOnSeen(
    useMemo(() => () => wantAccess(entra, account.id, item.tenantId, item.resourceId), [entra, account.id, item.tenantId, item.resourceId]),
  );
  return (
    <AzureCard
      kind={item.kind}
      name={item.name}
      meta={item.meta}
      read={isSqlKind(item.kind) ? null : read}
      savedAs={props.savedAs}
      selected={props.selected}
      compact={props.compact}
      onPick={props.onPick}
      onToggle={props.onToggle}
      seenRef={seenRef}
    />
  );
}

/**
 * Sign in with Microsoft Entra ID, in place of the start page: the accounts, what each one sees
 * in Azure as cards grouped by subscription (found directory by directory, each card with the
 * keys its roles give), then a boarding pass to save and open one, or several at once.
 */
export function EntraExplorer({ entra, saved, connection, initialSearch, initialPick, signInAtOnce, onClose }: Props) {
  const styles = useStyles();
  const accounts = entra.state?.accounts ?? [];
  const configured = entra.state?.configured ?? true;
  const signingIn = entra.state?.signingIn ?? false;

  const [accountId, setAccountId] = useState<string | null>(initialPick?.accountId ?? null);
  const account = accounts.find((a) => a.id === accountId) ?? accounts[0];
  const [search, setSearch] = useState(initialSearch ?? '');
  const [filter, setFilter] = useState<PickerFilter>('all');
  const [density, setDensity] = useState<'auto' | 'cards' | 'compact'>('auto');
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [selection, setSelection] = useState<Ticket[]>(() => {
    if (initialPick) return [ticketOf(initialPick.item)];
    // A pasted address opens its pass at once (the card replaces it when the list finds it).
    const typed = initialSearch ? typedAddress(initialSearch) : null;
    const own = accounts[0];
    return typed && own ? [typedTicket(typed, own, [])] : [];
  });
  const [manualOpen, setManualOpen] = useState(false);
  const [manualText, setManualText] = useState('');
  const [manualDirOpen, setManualDirOpen] = useState(false);
  const [manualDir, setManualDir] = useState('');
  const [unlocking, setUnlocking] = useState<string | null>(null);
  const [removing, setRemoving] = useState<EntraAccount | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const discovery = useDiscovery(entra, account?.id);
  const directories = useMemo(() => readDirectories(discovery.directories), [discovery.directories]);
  const groups = useMemo(() => pickerGroups(directories), [directories]);
  const counts = discoveryCounts(directories);
  const accessOf = useAccesses(account?.id);
  const canSend = (item: PickerItem): boolean | undefined => {
    const r = accessOf(item.resourceId);
    return r?.state === 'read' ? r.access.send : undefined;
  };

  const typed = typedAddress(search);
  const matched = typed ? itemByHost(groups, typed.host) : undefined;
  const shown = filterGroups(groups, typed ? typed.host : search, filter, canSend);
  const all = useMemo(() => pickerItems(groups), [groups]);
  const total = all.length;
  const compact = density === 'compact' || (density === 'auto' && total > COMPACT_ABOVE);

  // "Where I can send" needs every card's roles.
  useEffect(() => {
    if (filter !== 'send' || !account) return;
    for (const item of all) wantAccess(entra, account.id, item.tenantId, item.resourceId);
  }, [filter, account, all, entra]);

  // A typed ticket becomes its card once the list finds it.
  const tickets = selection.map((t) => {
    if (!t.typed) return t;
    const item = itemByHost(groups, t.host);
    return item ? ticketOf(item) : t;
  });
  const selectedKeys = new Set(tickets.map((t) => t.key));

  // The pass's roles, read at once.
  const passKey = tickets.map((t) => t.key).join('|');
  useEffect(() => {
    if (!account) return;
    for (const t of tickets) if (t.resourceId) wantAccess(entra, account.id, t.tenantId, t.resourceId);
    // tickets is rebuilt each render; passKey names them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [passKey, account, entra]);

  const pick = (t: Ticket): void => setSelection(tickets.length === 1 && tickets[0].key === t.key ? [] : [t]);
  const toggle = (t: Ticket): void =>
    setSelection(selectedKeys.has(t.key) ? tickets.filter((x) => x.key !== t.key) : [...tickets, t]);

  // Opened by a Sign in button: Microsoft's page opens at once, and the wait shows from the first frame.
  const [starting, setStarting] = useState(!!signInAtOnce && accounts.length === 0 && configured);
  const signIn = async (): Promise<void> => {
    try {
      const signed = await entra.signIn();
      if (signed) {
        setAccountId(signed.id);
        setSelection([]);
      }
    } finally {
      setStarting(false);
    }
  };
  const started = useRef(false);
  useEffect(() => {
    if (!starting || started.current) return;
    started.current = true;
    void signIn();
    // Once, when opened: signIn is rebuilt each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [starting]);
  const unlock = async (d: DirectoryRead): Promise<void> => {
    if (!account) return;
    setUnlocking(d.name);
    const signed = await entra.signIn(account.username, d.tenantId);
    setUnlocking(null);
    if (signed) discovery.retry(d.tenantId);
  };

  // Escape: clears the search, then the selection, then leaves (not from a menu, a list or another field).
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    const target = e.target as HTMLElement;
    if (target.closest('[role=listbox], [role=menu], [role=dialog]')) return;
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') {
      if (target !== searchRef.current) return;
      if (search) {
        setSearch('');
        e.preventDefault();
        return;
      }
    }
    if (selection.length > 0) setSelection([]);
    else onClose();
    e.preventDefault();
  };

  const failedDirs = discovery.directories.filter((d) => d.state === 'failed');
  const readingDirs = discovery.directories.filter((d) => d.state === 'reading');
  const lockedCount = failedDirs.filter((d) => d.signInNeeded).length;
  const manual = typedAddress(manualText, true);
  const manualTenant = manualDirOpen && manualDir.trim() ? cleanTenant(manualDir) : null;
  const failure = entra.error ? (entraCause(entra.error.message)?.lead ?? entra.error.message) : null;

  const statusText = discovery.listing
    ? 'Reading your directories…'
    : discovery.error
      ? 'Your directories couldn’t be listed.'
      : !discovery.done
        ? `Reading ${readingDirs.map((d) => d.name).join(', ')}…`
        : lockedCount > 0
          ? `All read · ${lockedCount === 1 ? '1 directory asks' : `${lockedCount} directories ask`} you to sign in again.`
          : 'All read.';

  const filters: { id: PickerFilter; label: string; count: number; show: boolean }[] = [
    { id: 'all', label: 'All', count: total, show: true },
    { id: 'servicebus', label: 'Service Bus', count: all.filter((i) => i.kind === 'servicebus').length, show: FEATURE_QUEUE_STORAGE },
    {
      id: 'queuestorage',
      label: FEATURE_STORAGE_EXPLORER ? 'Storage' : 'Queue Storage',
      count: all.filter((i) => i.kind === 'queuestorage').length,
      show: FEATURE_QUEUE_STORAGE || FEATURE_STORAGE_EXPLORER,
    },
    { id: 'sql', label: 'SQL', count: all.filter((i) => isSqlKind(i.kind)).length, show: FEATURE_SQL },
    { id: 'send', label: 'Where I can send', count: all.filter((i) => canSend(i) === true).length, show: true },
  ];

  return (
    <section className={styles.page} aria-labelledby="entra-explorer-title" onKeyDown={onKeyDown}>
      <div className={styles.header}>
        <div className={styles.headerText}>
          <h1 id="entra-explorer-title" className={styles.h1}>
            Your Azure
          </h1>
          <p className={styles.subtle}>
            {account
              ? 'Pick what to open. Each card shows what your Azure roles let you do there.'
              : 'Open Service Bus namespaces and storage accounts with your Microsoft Entra ID account.'}
          </p>
        </div>
        <Button appearance="subtle" icon={<Dismiss20Regular />} onClick={onClose}>
          Close
        </Button>
      </div>

      {!configured && (
        <MessageBar intent="warning">
          <MessageBarBody>Microsoft Entra ID isn’t set up in this build of Ridestack yet.</MessageBarBody>
        </MessageBar>
      )}
      {failure && (
        <MessageBar intent="error" layout="multiline">
          <MessageBarBody>
            <MessageBarTitle>Couldn’t sign in.</MessageBarTitle>
            {failure}
          </MessageBarBody>
          <MessageBarActions>
            <Button size="small" onClick={entra.clearError}>
              Dismiss
            </Button>
          </MessageBarActions>
        </MessageBar>
      )}

      {(signingIn || starting) && <SignInWaiting onCancel={entra.cancel} directory={unlocking ?? undefined} />}
      {!signingIn && !starting && !account && <SignInIntro disabled={!configured} onSignIn={() => void signIn()} />}

      {account && (
        <>
          <div className={styles.accounts} role="group" aria-label="Accounts">
            {accounts.map((a) => (
              <ToggleButton
                key={a.id}
                className={styles.account}
                shape="circular"
                checked={a.id === account.id}
                icon={<Avatar size={24} name={a.name ?? a.username} />}
                onClick={() => {
                  setAccountId(a.id);
                  setSelection([]);
                }}
              >
                <span className={styles.accountName}>
                  {a.username}
                  {a.signInNeeded && <span className={styles.needed} title="Microsoft asks this account to sign in again" />}
                </span>
              </ToggleButton>
            ))}
            <Button appearance="subtle" icon={<PersonAdd20Regular />} disabled={signingIn || !configured} onClick={() => void signIn()}>
              Add an account
            </Button>
            <Tooltip content={`Remove ${account.username} from this computer`} relationship="description">
              <Button
                className={styles.removeAccount}
                appearance="subtle"
                icon={<Delete16Regular />}
                disabled={signingIn}
                onClick={() => setRemoving(account)}
              >
                Remove account
              </Button>
            </Tooltip>
          </div>

          {account.signInNeeded && (
            <MessageBar intent="warning">
              <MessageBarBody>Microsoft asks {account.username} to sign in again. The cards stay; their roles come back after.</MessageBarBody>
              <MessageBarActions>
                <Button size="small" disabled={signingIn} onClick={() => void entra.signIn(account.username)}>
                  Sign in
                </Button>
              </MessageBarActions>
            </MessageBar>
          )}

          <div className={styles.panel}>
            <div className={styles.counts} aria-live="polite">
              <span className={mergeClasses(styles.radar, discovery.done && styles.radarDone)} aria-hidden />
              <Count value={counts.directories} word={counts.directories === 1 ? 'directory' : 'directories'} done={discovery.done} />
              <Count value={counts.subscriptions} word={counts.subscriptions === 1 ? 'subscription' : 'subscriptions'} done={discovery.done} />
              <Count value={counts.namespaces} word={counts.namespaces === 1 ? 'namespace' : 'namespaces'} done={discovery.done} />
              {FEATURE_QUEUE_STORAGE && (
                <Count
                  value={counts.storageAccounts}
                  word={counts.storageAccounts === 1 ? 'storage account' : 'storage accounts'}
                  done={discovery.done}
                />
              )}
              {FEATURE_SQL && (
                <Count value={counts.sqlServers} word={counts.sqlServers === 1 ? 'SQL server' : 'SQL servers'} done={discovery.done} />
              )}
              <span className={styles.status}>{statusText}</span>
              <Button size="small" appearance="subtle" icon={<ArrowClockwise16Regular />} disabled={!discovery.done} onClick={discovery.reload}>
                Read again
              </Button>
            </div>
            <div className={styles.tools}>
              <Input
                ref={searchRef}
                className={styles.search}
                value={search}
                autoFocus={!!initialSearch}
                autoComplete="off"
                spellCheck={false}
                contentBefore={<Search16Regular />}
                placeholder="Find, or paste an address or a portal page"
                aria-label="Find a namespace, or paste its address or its Azure portal page"
                onChange={(_, d) => setSearch(d.value)}
              />
              <div className={styles.chips} role="group" aria-label="Show">
                {filters
                  .filter((f) => f.show)
                  .map((f) => (
                    <ToggleButton key={f.id} size="small" shape="circular" checked={filter === f.id} onClick={() => setFilter(f.id)}>
                      {f.label}
                      <span className={styles.chipCount}>{f.count}</span>
                    </ToggleButton>
                  ))}
              </div>
              {total > 8 && (
                <Segmented
                  label="Show as"
                  value={compact ? 'compact' : 'cards'}
                  options={[
                    { value: 'cards', label: 'Cards' },
                    { value: 'compact', label: 'Compact' },
                  ]}
                  onChange={(v) => setDensity(v)}
                />
              )}
            </div>
          </div>

          {discovery.error && (
            <MessageBar intent="warning" layout="multiline">
              <MessageBarBody>
                <MessageBarTitle>Couldn’t list your directories.</MessageBarTitle>
                {entraCause(discovery.error)?.lead ?? discovery.error} You can still open a namespace by name, below.
              </MessageBarBody>
              <MessageBarActions>
                <Button size="small" onClick={discovery.reload}>
                  Retry
                </Button>
              </MessageBarActions>
            </MessageBar>
          )}

          {typed && !matched && (
            <div className={styles.cards}>
              <AzureCard
                kind={typed.kind}
                name={typed.host}
                meta={typed.tenant ? `Typed · directory ${typed.tenant}` : 'Typed · not in your list'}
                read={null}
                typed
                selected={selectedKeys.has(`typed:${typed.host}`)}
                compact={false}
                onPick={() => pick(typedTicket(typed, account, discovery.directories))}
              />
            </div>
          )}

          {shown.map((g) => {
            const open = !collapsed.has(g.key);
            const env = suggestEnvironment(g.subscription, saved.environments);
            return (
              <section key={g.key} className={styles.group} aria-label={`${g.subscription}, ${g.directory}`}>
                <button
                  type="button"
                  className={styles.groupHead}
                  aria-expanded={open}
                  onClick={() =>
                    setCollapsed((c) => {
                      const next = new Set(c);
                      if (next.has(g.key)) next.delete(g.key);
                      else next.add(g.key);
                      return next;
                    })
                  }
                >
                  {open ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                  <span className={styles.groupName}>{g.subscription}</span>
                  <span className={styles.caption}>{g.directory}</span>
                  {env && <EnvironmentBadge environment={env.environment} />}
                  <span className={styles.caption}>{g.items.length}</span>
                </button>
                {open && g.error && (
                  <p className={styles.note}>Couldn’t list its namespaces: {entraCause(g.error)?.lead ?? g.error}</p>
                )}
                {open && g.items.length > 0 && (
                  <div className={compact ? styles.rows : styles.cards}>
                    {g.items.map((item) => {
                      const t = ticketOf(item);
                      return (
                        <SeenCard
                          key={item.key}
                          item={item}
                          account={account}
                          entra={entra}
                          savedAs={savedFor(t, saved.connections)?.label}
                          selected={selectedKeys.has(item.key)}
                          compact={compact}
                          onPick={() => pick(t)}
                          onToggle={() => toggle(t)}
                        />
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}

          {readingDirs.map((d) => (
            <div key={d.tenantId} className={styles.reading}>
              <Spinner size="tiny" />
              Reading {d.name}…
            </div>
          ))}

          {failedDirs.map((d) =>
            d.signInNeeded ? (
              <div key={d.tenantId} className={styles.locked}>
                <LockClosed20Regular className={styles.lockedIcon} />
                <div className={styles.lockedText}>
                  <strong>{d.name}</strong>
                  <span className={styles.caption}>
                    {entraCause(d.error ?? '', d.name)?.lead ?? 'Microsoft wants you to sign in again'} before Ridestack can look inside this
                    directory.
                  </span>
                </div>
                <Button disabled={signingIn} onClick={() => void unlock(d)}>
                  Sign in to {d.name}
                </Button>
              </div>
            ) : (
              <div key={d.tenantId} className={mergeClasses(styles.locked, styles.failed)}>
                <ErrorCircle20Regular className={mergeClasses(styles.lockedIcon, styles.failedIcon)} />
                <div className={styles.lockedText}>
                  <strong>Couldn’t read {d.name}</strong>
                  <span className={styles.caption}>{entraCause(d.error ?? '', d.name)?.lead ?? d.error}</span>
                </div>
                <Button onClick={() => discovery.retry(d.tenantId)}>Retry</Button>
              </div>
            ),
          )}

          {discovery.done && !discovery.error && total === 0 && failedDirs.length === 0 && !search && (
            <div className={styles.empty}>
              <strong>Your account sees no namespace</strong>
              <p className={styles.note}>
                Ridestack lists what Azure shows you. With only data roles (Data Receiver, Data Sender), a namespace isn’t listed, but it
                opens by name.
              </p>
              <div className={styles.emptyActions}>
                <Button appearance="primary" onClick={() => setManualOpen(true)}>
                  Open one by name…
                </Button>
                <Button appearance="subtle" icon={<PersonAdd20Regular />} onClick={() => void signIn()}>
                  Add an account
                </Button>
              </div>
            </div>
          )}

          {discovery.done && search.trim() && !typed && shown.length === 0 && (
            <p className={styles.note}>
              Nothing matches “{search.trim()}”. Paste its address or its Azure portal page in the search, or open it by name below.
            </p>
          )}

          {manualOpen ? (
            <div className={styles.panel}>
              <div className={styles.manual}>
                <Field
                  className={styles.manualField}
                  label="Namespace"
                  validationState={manualText.trim() && !manual ? 'error' : 'none'}
                  validationMessage={manualText.trim() && !manual ? 'A namespace name: 6 to 50 letters, digits and hyphens.' : undefined}
                  hint={
                    FEATURE_QUEUE_STORAGE
                      ? 'Its name, its address (contoso.servicebus.windows.net) or its Azure portal page; a storage account: its queues’ address.'
                      : 'Its name, its address (contoso.servicebus.windows.net) or its Azure portal page.'
                  }
                >
                  <Input
                    value={manualText}
                    autoFocus
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="contoso"
                    onChange={(_, d) => setManualText(d.value)}
                  />
                </Field>
                {manualDirOpen && (
                  <Field
                    className={styles.manualField}
                    label="Directory"
                    validationState={manualDir.trim() && !cleanTenant(manualDir) ? 'error' : 'none'}
                    validationMessage={
                      manualDir.trim() && !cleanTenant(manualDir) ? 'A directory’s ID, or one of its domains (fabrikam.onmicrosoft.com).' : undefined
                    }
                  >
                    <Input value={manualDir} autoComplete="off" spellCheck={false} placeholder="fabrikam.onmicrosoft.com" onChange={(_, d) => setManualDir(d.value)} />
                  </Field>
                )}
                <Button
                  appearance="primary"
                  disabled={!manual || (manualDirOpen && !!manualDir.trim() && !manualTenant)}
                  onClick={() => {
                    if (!manual) return;
                    setSelection([typedTicket({ ...manual, tenant: manual.tenant ?? manualTenant ?? undefined }, account, discovery.directories)]);
                    setManualOpen(false);
                    setManualText('');
                  }}
                >
                  Use it
                </Button>
                <Button appearance="subtle" onClick={() => setManualOpen(false)}>
                  Cancel
                </Button>
              </div>
              {!manualDirOpen && (
                <p className={styles.note}>
                  Its directory comes from a portal page, else it is your account’s own.{' '}
                  <Link as="button" onClick={() => setManualDirOpen(true)}>
                    In another directory?
                  </Link>
                </p>
              )}
            </div>
          ) : (
            <p className={styles.note}>
              Not in the list? A namespace where you only have data roles doesn’t show here.{' '}
              <Link as="button" onClick={() => setManualOpen(true)}>
                Open one by name…
              </Link>
            </p>
          )}

          {tickets.length > 0 && (
            <div className={styles.pass}>
              <BoardingPass
                key={passKey}
                tickets={tickets}
                account={account}
                saved={saved}
                connection={connection}
                readFor={(t) => (t.resourceId ? accessOf(t.resourceId) : undefined)}
                onClear={() => setSelection([])}
                onDone={onClose}
              />
            </div>
          )}
        </>
      )}
      <RemoveAccountDialog
        account={removing}
        connections={saved.connections}
        onCancel={() => setRemoving(null)}
        onConfirm={async (target) => {
          await entra.signOut(target.id);
          if (accountId === target.id) setAccountId(null);
          if (account?.id === target.id) setSelection([]);
          setRemoving(null);
        }}
      />
    </section>
  );
}
