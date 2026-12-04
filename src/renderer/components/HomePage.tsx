import { useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { WhereTabContext, registerStartPage } from '../whereRegistry';
import {
  Avatar,
  Button,
  Input,
  MessageBar,
  MessageBarActions,
  MessageBarBody,
  MessageBarTitle,
  Spinner,
  Text,
  ToggleButton,
  Tooltip,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import {
  AddRegular,
  ClipboardPaste20Regular,
  Desktop20Regular,
  DeleteRegular,
  Dismiss16Regular,
  Info16Regular,
  Key20Regular,
  Lightbulb20Regular,
  LockClosed16Regular,
  PersonKey20Regular,
  Search20Regular,
  Sparkle20Regular,
  Warning16Regular,
  ArrowUploadRegular,
} from '@fluentui/react-icons';
import type { ConnectionState } from '../hooks/useConnection';
import type { SavedConnectionsState } from '../hooks/useSavedConnections';
import { useFeedback, useRatingAsk } from '../hooks/useFeedback';
import { describeClients, useMcpState } from '../hooks/useMcp';
import { useErrors } from '../hooks/useErrors';
import { useUi } from '../hooks/useSettings';
import type {
  BrokerKind,
  ConnectionDetails,
  ConnectionMetaPatch,
  SavedConnection,
} from '../../shared/types';
import { BROKER_KINDS, BROKER_NAMES, comingLater, summarizeSecret } from '../../shared/connections';
import { azureKeyConnections, keyInviteText, type PickerItem } from '../../shared/azurePicker';
import {
  BROKER_FAMILIES,
  filterIncludesKind,
  HOME_FILTER_STORAGE_KEY,
  isFamilySelected,
  parseHomeFilter,
  resolveHomeFilter,
  serializeHomeFilter,
  toggleFamilyFilter,
  toggleKindFilter,
  type HomeBrokerFilter,
} from '../homeFilter';
import { detectConnection, holdsSecret } from '../../shared/connectionDetect';
import type { SqlDetection } from '../../shared/sqlConnection';
import { FEATURE_AI, FEATURE_ENTRA, FEATURE_LOCAL_BROKERS, FEATURE_OTHER_BROKERS, FEATURE_QUEUE_STORAGE, FEATURE_SQL, FEATURE_STORAGE_EXPLORER } from '../../shared/features';
import { useEntra } from '../hooks/useEntra';
import { entraCause } from '../../shared/entra';
import { EntraExplorer } from './entra/EntraExplorer';
import { YourAzureStrip } from './entra/YourAzureStrip';
import { findKnownItem, useKnownItem } from './entra/discovery';
import { useNotify } from '../hooks/useNotify';
import { AddConnectionPanel } from './AddConnectionPanel';
import { ConfirmDialog } from './ConfirmDialog';
import { ConnectionDialog } from './ConnectionDialog';
import { ConnectionTile } from './ConnectionTile';
import { FeedbackDialog } from './FeedbackDialog';
import { VersionRatingCard } from './VersionRating';
import { SoonButton, SoonChip } from './SoonChip';
import { BrokerChips } from './BrokerChips';
import { DetectionCard, ServiceBusOnlyCard } from './DetectionCard';
import { BrokerLogo } from '../brokers/BrokerIdentity';
import { LocalBrokerCard } from './local/LocalBrokerCard';
import { useLocalBrokers } from '../hooks/useLocalBrokers';
import { electronAPI } from '../electronApi';

const useStyles = makeStyles({
  root: {
    // Down to the status bar, however short the page: its background never stops halfway.
    flexGrow: 1,
    minHeight: 0,
    overflow: 'auto',
    backgroundColor: tokens.colorNeutralBackground2,
  },
  page: {
    maxWidth: '1040px',
    margin: '0 auto',
    padding: '32px clamp(16px, 4vw, 32px) 40px',
    display: 'flex',
    flexDirection: 'column',
    gap: '28px',
  },
  header: { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: '12px 16px' },
  headerText: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: '320px',
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  h1: {
    margin: 0,
    fontSize: tokens.fontSizeBase500,
    lineHeight: tokens.lineHeightBase500,
    fontWeight: tokens.fontWeightSemibold,
  },
  subtle: { margin: 0, color: tokens.colorNeutralForeground3 },
  searchBlock: { display: 'flex', flexDirection: 'column', gap: '8px' },
  search: { width: '100%' },
  searchIcon: { color: tokens.colorNeutralForeground3 },
  searchAfter: { display: 'flex', alignItems: 'center', gap: '4px' },
  separator: { width: '1px', height: '20px', backgroundColor: tokens.colorNeutralStroke2 },

  path: {
    margin: 0,
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '4px 6px',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground3,
  },
  pathStep: { color: tokens.colorNeutralForeground2 },
  section: { display: 'flex', flexDirection: 'column', gap: '12px' },
  sectionHead: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', minHeight: '24px' },
  h2: {
    margin: 0,
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground2,
  },
  count: {
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    fontVariantNumeric: 'tabular-nums',
  },
  grow: { flexGrow: 1 },
  note: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  cards: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(min(300px, 100%), 1fr))',
    gap: '12px',
  },
  list: {
    display: 'flex',
    flexDirection: 'column',
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    overflow: 'hidden',
  },
  noResults: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '4px',
    padding: '40px 16px',
    textAlign: 'center',
    ...shorthands.border('1px', 'dashed', tokens.colorNeutralStroke1),
    borderRadius: tokens.borderRadiusMedium,
  },
  strong: { margin: 0, fontWeight: tokens.fontWeightSemibold },
  connectionPicker: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    padding: '16px 18px 6px',
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground1,
  },
  footer: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))',
    gap: '12px',
  },
  footerItem: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '12px',
    padding: '12px 16px',
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    borderRadius: tokens.borderRadiusMedium,
  },
  // Feedback & roadmap asking for a rating of this version (once per release).
  footerItemAsk: {
    ...shorthands.borderColor(tokens.colorCompoundBrandStroke),
    boxShadow: `0 0 0 1px ${tokens.colorCompoundBrandStroke}`,
    backgroundColor: tokens.colorBrandBackground2,
  },
  footerIcon: { flexShrink: 0, marginTop: '2px', color: tokens.colorNeutralForeground3 },
  footerIconAsk: { color: tokens.colorCompoundBrandForeground1 },
  footerText: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
  footerTitle: { display: 'flex', alignItems: 'center', gap: '8px', fontWeight: tokens.fontWeightSemibold },
  footerActions: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '6px' },
  error: { color: tokens.colorPaletteRedForeground1 },
  filtersWrap: { display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '-12px' },
  filters: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' },
  filterSep: { width: '1px', height: '18px', backgroundColor: tokens.colorNeutralStroke2, margin: '0 2px' },
  filterCount: { marginLeft: '4px', color: tokens.colorNeutralForeground3, fontWeight: tokens.fontWeightRegular },
  filterHint: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '8px',
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
  },
  errorText: { wordBreak: 'break-word' },
  newLocal: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    justifyContent: 'center',
    gap: '8px',
    minHeight: '172px',
    padding: '16px',
    border: `1px dashed ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: 'transparent',
    color: tokens.colorNeutralForeground1,
    font: 'inherit',
    textAlign: 'left',
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '2px' },
  },
  newLocalIcon: {
    display: 'grid',
    placeItems: 'center',
    width: '32px',
    height: '32px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorBrandForeground2,
  },
});

/** Most recently used first; never used ones last, by label. */
function byLastUse(a: SavedConnection, b: SavedConnection): number {
  return (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0) || a.label.localeCompare(b.label);
}

interface Props {
  connection: ConnectionState;
  saved: SavedConnectionsState;
  /** Connects, then opens the connection's last entity. */
  onReopen: (c: SavedConnection) => void;
  /** Settings › AI assistants. */
  onOpenAiSettings: () => void;
  /** Opens a saved connection in another tab. */
  onOpenInNewTab: (c: SavedConnection) => void;
  /** Saves a local broker's configuration to a file. */
  onExportLocal: (c: SavedConnection) => void;
  /** Turns off a start page element its own Hide or Not now asks to (Settings › What's shown brings it back). */
  onHideStartItem: (item: 'yourAzure' | 'entraInvite') => void;
}

/** A card picked on the start page, opened in the picker under its account. */
interface EntraPick {
  accountId: string;
  item: PickerItem;
}

/**
 * Start page: one box to search the saved connections or paste a connection
 * string, pinned connections as cards, the others by last use.
 */
export function HomePage({ connection, saved, onReopen, onOpenAiSettings, onOpenInNewTab, onExportLocal, onHideStartItem }: Props) {
  const styles = useStyles();
  const ui = useUi();
  const local = useLocalBrokers();
  const { status: ai } = useMcpState();
  const { report } = useErrors();
  const notify = useNotify();
  const feedback = useFeedback();
  const askToRate = useRatingAsk(feedback.rating);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  // Sign in with Microsoft Entra ID: the picker, in place of the page (what it searches first,
  // the card it opens on, or Microsoft's sign-in started at once).
  const entra = useEntra();
  const accounts = useMemo(() => (FEATURE_ENTRA ? (entra.state?.accounts ?? []) : []), [entra.state]);
  const entraConfigured = entra.state?.configured ?? true;
  // The account the start page speaks for: the first one Microsoft doesn't ask to sign in again.
  const azureAccount = accounts.find((a) => !a.signInNeeded) ?? accounts[0];
  const [entraOpen, setEntraOpen] = useState(false);
  const [entraSearch, setEntraSearch] = useState<string | undefined>(undefined);
  const [entraPick, setEntraPick] = useState<EntraPick | undefined>(undefined);
  const [entraSignIn, setEntraSignIn] = useState(false);
  const openEntra = (opts: { search?: string; pick?: EntraPick; signIn?: boolean } = {}): void => {
    setEntraSearch(opts.search);
    setEntraPick(opts.pick);
    setEntraSignIn(!!opts.signIn);
    setEntraOpen(true);
  };
  // The Sign in with Entra ID buttons: Microsoft's sign-in at once, or Your Azure once signed in.
  const openAzure = (): void => openEntra({ signIn: accounts.length === 0 });
  const [showPath, setShowPath] = useState(false);
  const [editing, setEditing] = useState<SavedConnection | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  // Broker of a connection added from the dialog, and its fields when an address was recognized.
  const [newBroker, setNewBroker] = useState<BrokerKind | undefined>(undefined);
  const [prefill, setPrefill] = useState<ConnectionDetails | undefined>(undefined);
  // A pasted SQL connection string, URI or portal page (feature sql): its dialog opens with it.
  const [sqlPrefill, setSqlPrefill] = useState<SqlDetection | undefined>(undefined);
  // A pasted GraphQL address or DevTools request (feature graphql): its gate reads it in main.
  const [gqlPrefill, setGqlPrefill] = useState<string | undefined>(undefined);
  const addFromDialog = (broker: BrokerKind, details?: ConnectionDetails, sql?: SqlDetection, gql?: string): void => {
    setEditing(null);
    setNewBroker(broker);
    setPrefill(details);
    setSqlPrefill(sql);
    setGqlPrefill(gql);
    setEditOpen(true);
  };
  // Saved connections keep the type picker collapsed until asked for.
  const [adding, setAdding] = useState(false);
  // Saved connections filter (Microsoft, Other brokers, or specific kinds), persisted across launches and tabs.
  const [storedFilter, setStoredFilter] = useState<HomeBrokerFilter>(() => {
    try {
      return parseHomeFilter(localStorage.getItem(HOME_FILTER_STORAGE_KEY));
    } catch {
      return 'all';
    }
  });
  const updateBrokerFilter = (next: HomeBrokerFilter): void => {
    setStoredFilter(next);
    try {
      localStorage.setItem(HOME_FILTER_STORAGE_KEY, serializeHomeFilter(next));
      window.dispatchEvent(new Event('ridestack:homeFilter'));
    } catch {
      // Ignore storage failures (private mode / quota).
    }
  };
  useEffect(() => {
    const sync = (): void => {
      try {
        setStoredFilter(parseHomeFilter(localStorage.getItem(HOME_FILTER_STORAGE_KEY)));
      } catch {
        // Ignore storage failures.
      }
    };
    window.addEventListener('ridestack:homeFilter', sync);
    return () => window.removeEventListener('ridestack:homeFilter', sync);
  }, []);
  const [deleting, setDeleting] = useState<SavedConnection | null>(null);
  // Separate from `deleting`, so the dialog keeps its text while it fades out.
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [encrypted, setEncrypted] = useState<boolean | null>(null);

  useEffect(() => {
    void electronAPI.isConnectionStorageEncrypted().then(setEncrypted, () => setEncrypted(null));
  }, []);

  // The command bar's box (6A) hands on what it can't finish itself: a paste to save, a namespace
  // or a SQL string for their dialogs (read here, by this page's own detection), or a namespace to
  // open with an Entra ID account.
  const whereTab = useContext(WhereTabContext);
  const accountsRef = useRef(accounts);
  const openEntraRef = useRef(openEntra);
  useEffect(() => {
    accountsRef.current = accounts;
    openEntraRef.current = openEntra;
  });
  useEffect(
    () =>
      whereTab
        ? registerStartPage(whereTab, (paste) => {
            if ('entra' in paste) {
              const account = accountsRef.current.filter((a) => a.id === paste.entra.accountId);
              const known = findKnownItem(account, paste.entra.host);
              if (known) {
                setQuery('');
                openEntraRef.current({ pick: { accountId: known.account.id, item: known.item } });
                return;
              }
              openEntraRef.current({ search: paste.entra.host });
              return;
            }
            setQuery(paste.text);
            requestAnimationFrame(() => inputRef.current?.focus());
          })
        : undefined,
    [whereTab],
  );

  // A pasted connection (connection string, address…) rather than a search.
  const detection = useMemo(() => detectConnection(query), [query]);
  const pasted =
    detection?.kind === 'servicebus' || detection?.kind === 'queuestorage' || detection?.kind === 'storage' ? detection.secret : null;
  // A storage account's connection string opens as its queues or (Storage Explorer) its blobs and tables.
  // A detection the start page shows itself (an add panel, the Entra ID panel, a storage account without its key).
  const ownDetection =
    detection?.kind === 'servicebus' ||
    detection?.kind === 'namespace' ||
    detection?.kind === 'queuestorage' ||
    detection?.kind === 'storage' ||
    detection?.kind === 'storageNoKey' ||
    detection?.kind === 'sql' ||
    detection?.kind === 'graphql';
  const pasting = detection !== null || entraOpen;
  // A pasted namespace (its address or portal page) opens the Entra ID picker on it.
  const explorerOpen = FEATURE_ENTRA && (entraOpen || detection?.kind === 'namespace');
  const closeEntra = (): void => {
    setEntraOpen(false);
    setEntraSearch(undefined);
    setEntraPick(undefined);
    setEntraSignIn(false);
  };
  // A pasted key for a namespace the account already found this session: open it with the account instead (6A).
  const pastedHost = pasted ? summarizeSecret(pasted)?.endpoint : undefined;
  const known = useKnownItem(accounts, pastedHost);
  const [keyChosen, setKeyChosen] = useState<string | null>(null);
  const keyHint = known && keyChosen !== query ? known : undefined;
  const needle = pasting ? '' : query.trim().toLowerCase();
  const all = saved.connections;
  // The filter by broker (All, Microsoft, Other brokers, or individual kinds) shows once connections of several brokers are saved.
  const brokerCounts = BROKER_KINDS.map((b) => ({ broker: b, count: all.filter((c) => c.broker === b).length })).filter(
    (x) => x.count > 0,
  );
  const presentKinds = brokerCounts.map((x) => x.broker);
  const familyCounts = BROKER_FAMILIES.map((family) => ({
    family,
    count: all.filter((c) => family.kinds.includes(c.broker)).length,
  }));
  const showFamilyPresets = familyCounts.every((f) => f.count > 0);
  const filter = resolveHomeFilter(storedFilter, presentKinds);
  const matchesSearch = (c: SavedConnection): boolean =>
    !needle || c.label.toLowerCase().includes(needle) || (c.endpoint ?? '').toLowerCase().includes(needle);
  const matches = (c: SavedConnection): boolean => filterIncludesKind(filter, c.broker) && matchesSearch(c);
  const hiddenByFilter = filter === 'all' ? 0 : all.filter((c) => !filterIncludesKind(filter, c.broker) && matchesSearch(c)).length;
  const shownCount = filter === 'all' ? all.length : all.filter((c) => filterIncludesKind(filter, c.broker)).length;
  // Local brokers have their own section; the others are pinned or listed by last use.
  const showLocal = ui.features.localBrokers;
  const localAllowed = filterIncludesKind(filter, 'servicebus');
  const localBrokers = showLocal ? all.filter((c) => c.local && matches(c)).sort(byLastUse) : [];
  const remote = all.filter((c) => !c.local || !showLocal);
  const hasPinned = remote.some((c) => c.pinned);
  const pinned = remote
    .filter((c) => c.pinned && matches(c))
    .sort((a, b) => a.label.localeCompare(b.label));
  const others = remote.filter((c) => !c.pinned && matches(c)).sort(byLastUse);
  const top = needle ? [...pinned, ...others].find((c) => !c.unreadable && !comingLater(c)) : undefined;

  const busyId = connection.connecting ? connection.attemptId : null;
  const failedId = !connection.connecting && connection.error ? connection.attemptId : null;
  const failedShown = failedId !== null && all.some((c) => c.id === failedId);
  // An error the page can't show on a connection: one-off strings (outside
  // the paste panel) or a connection deleted since.
  // A local broker's setup cancelled from its tab isn't an error to show.
  const pageError =
    !connection.connecting && connection.error && !failedShown && !pasting && connection.error !== 'Cancelled'
      ? connection.error
      : null;

  const focusBox = (): void => {
    setShowPath(true);
    inputRef.current?.focus();
  };

  // A broker tile: Service Bus is added by pasting its connection string, the others in the form.
  const pickBroker = (broker: BrokerKind): void => {
    if (broker === 'servicebus') focusBox();
    else addFromDialog(broker);
  };

  const paste = async (): Promise<void> => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) {
        setQuery(text);
        inputRef.current?.focus();
        return;
      }
    } catch {
      // No clipboard access: Ctrl+V in the box still works.
    }
    focusBox();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter' && top && !connection.connecting) {
      e.preventDefault();
      void connection.connect(top);
    } else if (e.key === 'Escape' && query) {
      e.preventDefault();
      setQuery('');
    }
  };

  const updateMeta = (c: SavedConnection, patch: ConnectionMetaPatch): void => {
    saved.updateMeta(c.id, patch).catch((e: unknown) =>
      report(e, { source: 'app', message: 'Could not update the saved connection', toast: { title: 'Couldn’t update the connection' } }),
    );
  };

  // An Entra ID connection whose account Microsoft asks to sign in again, or that was signed out.
  const entraSignInNeeded = (c: SavedConnection): boolean => {
    if (!FEATURE_ENTRA || !c.account || !entra.state) return false;
    const account = entra.state.accounts.find((a) => a.id === c.account?.id);
    return !account || account.signInNeeded;
  };
  const signInThenConnect = async (c: SavedConnection): Promise<void> => {
    if (await entra.signIn(c.account?.username)) await connection.connect(c);
  };

  const tile = (c: SavedConnection, variant: 'card' | 'row') => (
    <ConnectionTile
      key={c.id}
      connection={c}
      environment={saved.environments.find((e) => e.id === c.environment)}
      variant={variant}
      top={c.id === top?.id}
      busy={c.id === busyId}
      locked={connection.connecting}
      error={c.id === failedId ? connection.error : null}
      onConnect={() => void connection.connect(c)}
      onReopen={() => onReopen(c)}
      onTogglePin={() => updateMeta(c, { pinned: !c.pinned })}
      onEdit={() => {
        setEditing(c);
        setEditOpen(true);
      }}
      onDelete={() => {
        setDeleting(c);
        setDeleteOpen(true);
      }}
      onSignIn={entraSignInNeeded(c) ? () => void signInThenConnect(c) : undefined}
      signingIn={entra.state?.signingIn === true}
    />
  );

  const box = (placeholder: string) => (
    <Input
      ref={inputRef}
      className={styles.search}
      size="large"
      // A pasted connection string, or an address with a password: masked like a password.
      type={holdsSecret(query) ? 'password' : 'text'}
      autoComplete="off"
      spellCheck={false}
      aria-label="Search connections, or paste a connection string or an address"
      placeholder={placeholder}
      value={query}
      onChange={(_, d) => {
        setQuery(d.value);
        setShowPath(false);
        setKeyChosen(null);
      }}
      onKeyDown={onKeyDown}
      contentBefore={
        detection !== null ? (
          <Key20Regular className={styles.searchIcon} />
        ) : (
          <Search20Regular className={styles.searchIcon} />
        )
      }
      contentAfter={
        <span className={styles.searchAfter}>
          {query ? (
            <Tooltip
              content={
                holdsSecret(query) || detection?.kind === 'servicebus' || detection?.kind === 'queuestorage' || detection?.kind === 'storage'
                  ? 'Remove the connection string'
                  : 'Clear'
              }
              relationship="label"
            >
              <Button
                appearance="subtle"
                size="small"
                icon={<Dismiss16Regular />}
                onClick={() => {
                  setQuery('');
                  setKeyChosen(null);
                  inputRef.current?.focus();
                }}
              />
            </Tooltip>
          ) : null}
          <span aria-hidden="true" className={styles.separator} />
          <Button
            appearance="subtle"
            icon={<ClipboardPaste20Regular />}
            onClick={() => void paste()}
          >
            Paste
          </Button>
        </span>
      }
    />
  );

  const portalPath = (
    <p className={styles.path}>
      <Info16Regular />
      <span>Copy it from the Azure portal:</span>
      <span className={styles.pathStep}>your Service Bus namespace</span>
      <span aria-hidden="true">›</span>
      <span className={styles.pathStep}>Settings</span>
      <span aria-hidden="true">›</span>
      <span className={styles.pathStep}>Shared access policies</span>
      <span aria-hidden="true">›</span>
      <span className={styles.pathStep}>Primary connection string</span>
    </p>
  );

  const loading = saved.loading && all.length === 0;
  const empty = !loading && !saved.error && all.length === 0;
  const typesOpen = !pasting && (empty || adding);
  const showTypes = typesOpen || (FEATURE_OTHER_BROKERS && detection?.kind === 'unknown');
  const allowAddress = FEATURE_OTHER_BROKERS || FEATURE_QUEUE_STORAGE || FEATURE_STORAGE_EXPLORER || FEATURE_SQL;
  const keyConnections = azureKeyConnections(all);
  const showInvite =
    FEATURE_ENTRA && entraConfigured && ui.features.entraInvite && accounts.length === 0 && keyConnections.length > 0 && !pasting && !empty && !adding;
  const showStrip = FEATURE_ENTRA && ui.features.yourAzure && !!azureAccount && !azureAccount.signInNeeded && !pasting;
  const hide = (item: 'yourAzure' | 'entraInvite'): void => {
    onHideStartItem(item);
    notify.done('Hidden from the start page', 'Settings › What’s shown brings it back.');
  };
  // AI assistants come in a later version in a build without them: their card is marked Soon.
  const aiSoon = !FEATURE_AI && ui.showUpcoming;

  return (
    <div className={styles.root}>
      {explorerOpen ? (
        <EntraExplorer
          entra={entra}
          saved={saved}
          connection={connection}
          initialSearch={detection?.kind === 'namespace' ? query.trim() : entraSearch}
          initialPick={entraPick}
          signInAtOnce={entraSignIn}
          onClose={() => {
            closeEntra();
            setQuery('');
            inputRef.current?.focus();
          }}
        />
      ) : (
      <div className={styles.page}>
        <div className={styles.header}>
          <div className={styles.headerText}>
            <h1 className={styles.h1}>Connections</h1>
            <p className={styles.subtle}>
              {empty ? 'Paste connection details or choose a connection type.' : 'Open a saved connection or add a new one.'}
            </p>
          </div>
          {!pasting && (
            <Button
              appearance="primary"
              icon={<AddRegular />}
              aria-expanded={empty ? undefined : typesOpen}
              onClick={() => {
                if (!empty && adding) {
                  setAdding(false);
                  return;
                }
                setAdding(true);
                inputRef.current?.focus();
              }}
            >
              New connection
            </Button>
          )}
          {showLocal && !pasting && (
            <Button icon={<Desktop20Regular />} onClick={local.openCreate}>
              New local broker
            </Button>
          )}
          {!FEATURE_LOCAL_BROKERS && !pasting && (
            <SoonButton
              size="medium"
              appearance="secondary"
              icon={<Desktop20Regular />}
              description="An Azure Service Bus namespace on this computer, started and stopped by Ridestack: empty, or copied from a saved connection."
            >
              New local broker
            </SoonButton>
          )}
          {FEATURE_ENTRA && !pasting && (
            <Button
              appearance="subtle"
              disabled={!azureAccount && !entraConfigured}
              icon={
                azureAccount ? (
                  <Avatar aria-hidden size={20} name={azureAccount.name ?? azureAccount.username} />
                ) : (
                  <PersonKey20Regular />
                )
              }
              onClick={openAzure}
            >
              {azureAccount ? 'Your Azure' : 'Sign in with Entra ID'}
            </Button>
          )}
        </div>

        {pageError && (
          <MessageBar intent="error" layout="multiline">
            <MessageBarBody className={styles.errorText}>
              <MessageBarTitle>Couldn&apos;t connect.</MessageBarTitle>
              {pageError}
            </MessageBarBody>
          </MessageBar>
        )}

        {FEATURE_ENTRA && entra.error && !explorerOpen && (
          <MessageBar intent="error" layout="multiline">
            <MessageBarBody className={styles.errorText}>
              <MessageBarTitle>Couldn’t sign in.</MessageBarTitle>
              {entraCause(entra.error.message)?.lead ?? entra.error.message}
            </MessageBarBody>
            <MessageBarActions>
              <Button size="small" onClick={entra.clearError}>
                Dismiss
              </Button>
            </MessageBarActions>
          </MessageBar>
        )}

        <div className={styles.searchBlock}>
          {box(`${empty || adding ? 'Paste' : 'Search connections, or paste'} a connection string${allowAddress ? ' or an address' : ''}`)}
          {showPath && !pasting && portalPath}
        </div>

        {detection?.kind === 'graphql' && (
          <MessageBar intent="info" layout="multiline">
            <MessageBarBody>
              <MessageBarTitle>{detection.request ? 'A request to a GraphQL API' : 'A GraphQL API'}</MessageBarTitle>
              {detection.request
                ? 'Continue: Ridestack keeps its address, headers and operation, and puts the token in the Windows keystore.'
                : 'Continue: Ridestack asks it who it is, with and without a token, then reads its schema.'}
            </MessageBarBody>
            <MessageBarActions>
              <Button
                size="small"
                appearance="primary"
                onClick={() => {
                  addFromDialog('graphql', undefined, undefined, detection.text);
                  // The paste goes to main; the box doesn't keep a token.
                  setQuery('');
                }}
              >
                Continue
              </Button>
            </MessageBarActions>
          </MessageBar>
        )}

        {detection?.kind === 'sql' && (
          <MessageBar intent="info" layout="multiline">
            <MessageBarBody>
              <MessageBarTitle>
                {detection.sql.engine === 'sqlserver' ? 'SQL Server' : 'PostgreSQL'}
                {' · '}
                {String(detection.sql.engine === 'sqlserver' ? (detection.sql.fields.server ?? '') : (detection.sql.fields.host ?? ''))}
                {detection.sql.fields.database ? ` · ${detection.sql.fields.database}` : ''}
              </MessageBarTitle>
              Continue to sign in, check the connection and save it.
            </MessageBarBody>
            <MessageBarActions>
              <Button size="small" appearance="primary" onClick={() => addFromDialog(detection.sql.engine, undefined, detection.sql)}>
                Continue
              </Button>
            </MessageBarActions>
          </MessageBar>
        )}

        {detection?.kind === 'storageNoKey' && (
          <MessageBar intent="info" layout="multiline">
            <MessageBarBody>
              <MessageBarTitle>
                {detection.noQueue ? `${detection.accountName} has no queues here` : `The storage account ${detection.accountName}, without its key`}
              </MessageBarTitle>
              {detection.noQueue
                ? 'This connection string names no queue endpoint: the account may hold blobs only.'
                : 'Paste its connection string (the account’s Access keys) or a SAS URL of its queues.'}
              {FEATURE_ENTRA && !detection.noQueue && ' Or open it with your Azure account: no key is stored.'}
            </MessageBarBody>
            {FEATURE_ENTRA && !detection.noQueue && (
              <MessageBarActions>
                <Button size="small" onClick={() => openEntra({ search: detection.accountName })}>
                  Sign in with Microsoft Entra ID
                </Button>
              </MessageBarActions>
            )}
          </MessageBar>
        )}

        {detection && !ownDetection && !FEATURE_OTHER_BROKERS && (
          <ServiceBusOnlyCard
            detection={detection}
            onVote={ui.features.feedback ? () => feedback.show('vote') : undefined}
          />
        )}

        {detection && !ownDetection && FEATURE_OTHER_BROKERS && (
          <DetectionCard
            key={query.trim()}
            detection={detection}
            onContinue={(broker, details) => addFromDialog(broker, details)}
            onReplace={(text) => {
              setQuery(text);
              inputRef.current?.focus();
            }}
          />
        )}

        {showTypes && (
          <section aria-labelledby="connection-types" className={styles.connectionPicker}>
            <h2 id="connection-types" className={styles.h2}>Connection types</h2>
            <BrokerChips onPick={pickBroker} />
          </section>
        )}

        {showInvite && (
          <MessageBar intent="info" icon={<PersonKey20Regular />} layout="multiline">
            <MessageBarBody>{keyInviteText(keyConnections.length, all.length)}</MessageBarBody>
            <MessageBarActions>
              <Button size="small" appearance="primary" onClick={openAzure}>
                Sign in with Entra ID
              </Button>
              <Button size="small" appearance="subtle" onClick={() => hide('entraInvite')}>
                Not now
              </Button>
            </MessageBarActions>
          </MessageBar>
        )}

        {showStrip && azureAccount && (
          <YourAzureStrip
            entra={entra}
            account={azureAccount}
            connections={all}
            onOpen={(item) => openEntra(item ? { pick: { accountId: azureAccount.id, item } } : {})}
            onHide={() => hide('yourAzure')}
          />
        )}

        {!pasting && brokerCounts.length > 1 && (
          <div className={styles.filtersWrap}>
            <div className={styles.filters} role="group" aria-label="Show the connections of">
              <ToggleButton
                size="small"
                shape="circular"
                checked={filter === 'all'}
                onClick={() => updateBrokerFilter('all')}
              >
                All <span className={styles.filterCount}>{all.length}</span>
              </ToggleButton>
              {showFamilyPresets && (
                <>
                  <span className={styles.filterSep} aria-hidden="true" />
                  {familyCounts.map(({ family, count }) => (
                    <ToggleButton
                      key={family.id}
                      size="small"
                      shape="circular"
                      title={`Show ${family.label} connections (Ctrl+click to combine)`}
                      checked={isFamilySelected(family, filter, presentKinds)}
                      onClick={(e) =>
                        updateBrokerFilter(
                          toggleFamilyFilter(storedFilter, family, presentKinds, e.ctrlKey || e.metaKey || e.shiftKey),
                        )
                      }
                    >
                      {family.label} <span className={styles.filterCount}>{count}</span>
                    </ToggleButton>
                  ))}
                </>
              )}
              <span className={styles.filterSep} aria-hidden="true" />
              {brokerCounts.map(({ broker, count }) => (
                <ToggleButton
                  key={broker}
                  size="small"
                  shape="circular"
                  icon={<BrokerLogo broker={broker} />}
                  title={`Show ${BROKER_NAMES[broker]} (Ctrl+click to combine)`}
                  checked={filter !== 'all' && filterIncludesKind(filter, broker)}
                  onClick={(e) =>
                    updateBrokerFilter(
                      toggleKindFilter(storedFilter, broker, presentKinds, e.ctrlKey || e.metaKey || e.shiftKey),
                    )
                  }
                >
                  {BROKER_NAMES[broker]} <span className={styles.filterCount}>{count}</span>
                </ToggleButton>
              ))}
            </div>
            {filter !== 'all' && (
              <div className={styles.filterHint}>
                <span>
                  Showing {shownCount} of {all.length} saved connections (saved filter active)
                </span>
                <Button size="small" appearance="subtle" onClick={() => updateBrokerFilter('all')}>
                  Show all
                </Button>
              </div>
            )}
          </div>
        )}

        {pasted && keyHint && (
          <MessageBar intent="success" icon={<PersonKey20Regular />} layout="multiline">
            <MessageBarBody>
              <MessageBarTitle>{keyHint.item.name} is in your Azure.</MessageBarTitle>
              Open it as {keyHint.account.username} instead: no key stored, your roles apply.
            </MessageBarBody>
            <MessageBarActions>
              <Button
                size="small"
                appearance="primary"
                onClick={() => {
                  setQuery('');
                  openEntra({ pick: { accountId: keyHint.account.id, item: keyHint.item } });
                }}
              >
                Open with my account
              </Button>
              <Button size="small" appearance="subtle" onClick={() => setKeyChosen(query)}>
                Use the key
              </Button>
            </MessageBarActions>
          </MessageBar>
        )}

        {pasted && !keyHint && (
          <AddConnectionPanel
            key={query.trim() || pasted.broker}
            secret={pasted}
            connection={connection}
            saved={saved}
            encrypted={encrypted}
            onClose={() => {
              closeEntra();
              setQuery('');
            }}
          />
        )}

        {!pasting && loading && <Spinner size="small" label="Loading the saved connections…" />}
        {!pasting && saved.error && (
          <Text className={styles.error}>Could not read the saved connections: {saved.error}</Text>
        )}

        {!pasting && !empty && needle && localBrokers.length + pinned.length + others.length === 0 && (
          <div className={styles.noResults}>
            <p className={styles.strong}>
              {hiddenByFilter > 0
                ? `No connection matches “${query.trim()}” in the active filter`
                : `No connection matches “${query.trim()}”`}
            </p>
            <p className={styles.subtle}>
              {hiddenByFilter > 0
                ? `${hiddenByFilter} ${hiddenByFilter === 1 ? 'connection matches' : 'connections match'} outside the current broker filter.`
                : 'Search looks at labels and endpoints. To add a connection, paste a connection string or an address in the box, or use Add connection.'}
            </p>
            {hiddenByFilter > 0 && (
              <div>
                <Button size="small" appearance="outline" onClick={() => updateBrokerFilter('all')}>
                  Show all connections
                </Button>
              </div>
            )}
          </div>
        )}

        {!pasting && showLocal && (localBrokers.length > 0 || (!needle && localAllowed)) && !(empty && localBrokers.length === 0) && (
          <section aria-labelledby="local-brokers" className={styles.section}>
            <div className={styles.sectionHead}>
              <h2 id="local-brokers" className={styles.h2}>
                Local brokers
              </h2>
              {localBrokers.length > 0 && <span className={styles.count}>{localBrokers.length}</span>}
              <span className={styles.grow} />
              <span className={styles.note}>Started and stopped by Ridestack, on this computer</span>
            </div>
            {local.emulator && !local.emulator.available ? (
              <div className={styles.noResults}>
                <p className={styles.strong}>Local brokers aren’t available here</p>
                <p className={styles.subtle}>
                  This build of Ridestack has no Service Bus emulator for this system. Saved connections work as usual.
                </p>
              </div>
            ) : (
              <div className={styles.cards}>
                {localBrokers.map((c) => (
                  <LocalBrokerCard
                    key={c.id}
                    connection={c}
                    environment={saved.environments.find((e) => e.id === c.environment)}
                    busy={c.id === busyId}
                    locked={connection.connecting}
                    error={c.id === failedId && connection.error !== 'Cancelled' ? connection.error : null}
                    onConnect={() => void connection.connect(c)}
                    onConnectInNewTab={() => onOpenInNewTab(c)}
                    onExport={() => onExportLocal(c)}
                    onDelete={() => {
                      setDeleting(c);
                      setDeleteOpen(true);
                    }}
                  />
                ))}
                {!needle && (
                  <button type="button" className={styles.newLocal} onClick={local.openCreate}>
                    <span className={styles.newLocalIcon}>
                      <AddRegular />
                    </span>
                    <span className={styles.strong}>New local broker</span>
                    <span className={styles.note}>
                      An Azure Service Bus namespace on this computer: empty, copied from a saved connection, or from a
                      definition file.
                    </span>
                  </button>
                )}
              </div>
            )}
          </section>
        )}

        {!pasting && pinned.length > 0 && (
          <section aria-labelledby="pinned-connections" className={styles.section}>
            <div className={styles.sectionHead}>
              <h2 id="pinned-connections" className={styles.h2}>
                Pinned
              </h2>
              <span className={styles.count}>{pinned.length}</span>
            </div>
            <div className={styles.cards}>{pinned.map((c) => tile(c, 'card'))}</div>
          </section>
        )}

        {!pasting && others.length > 0 && (
          <section aria-labelledby="other-connections" className={styles.section}>
            <div className={styles.sectionHead}>
              <h2 id="other-connections" className={styles.h2}>
                {hasPinned ? 'Other connections' : 'All connections'}
              </h2>
              <span className={styles.count}>{others.length}</span>
              <span className={styles.grow} />
              <span className={styles.note}>Most recently used first</span>
            </div>
            <div role="list" className={styles.list}>
              {others.map((c) => tile(c, 'row'))}
            </div>
          </section>
        )}

        {!pasting && !loading && (!empty || ui.features.feedback || ui.features.aiAssistants || aiSoon) && (
          <div className={styles.footer}>
            {!empty && (
              <div className={styles.footerItem}>
                {encrypted === false ? (
                  <Warning16Regular className={styles.footerIcon} />
                ) : (
                  <LockClosed16Regular className={styles.footerIcon} />
                )}
                <div className={styles.footerText}>
                  <span className={styles.footerTitle}>Keys stay on this computer</span>
                  <span className={styles.note}>
                    {encrypted === false
                      ? 'This system offers no secure storage: connection secrets are stored unencrypted.'
                      : 'Connection strings and passwords are encrypted with your Windows account. Ridestack shows the endpoint, never the key.'}
                  </span>
                </div>
              </div>
            )}
            {ui.features.feedback && (
              <div className={mergeClasses(styles.footerItem, askToRate && styles.footerItemAsk)}>
                <Lightbulb20Regular className={mergeClasses(styles.footerIcon, askToRate && styles.footerIconAsk)} />
                <div className={styles.footerText}>
                  {askToRate && feedback.rating.state ? (
                    <>
                      <span className={styles.footerTitle}>How is Ridestack {feedback.rating.state.release} so far?</span>
                      <span className={styles.note}>
                        You’ve used this version for a few days. One click, and you can change it any time.
                      </span>
                    </>
                  ) : (
                    <>
                      <span className={styles.footerTitle}>Feedback &amp; roadmap</span>
                      <span className={styles.note}>
                        Rate this version, vote for the next feature, report a bug or suggest an idea.
                      </span>
                    </>
                  )}
                  <VersionRatingCard rating={feedback.rating} asking={askToRate} />
                  <div className={styles.footerActions}>
                    {askToRate && (
                      <Button size="small" appearance="subtle" onClick={feedback.rating.dismissAsk}>
                        Not now
                      </Button>
                    )}
                    <Button size="small" onClick={() => feedback.show('vote')}>
                      Vote
                    </Button>
                    <Button size="small" appearance="subtle" onClick={() => feedback.show('feedback')}>
                      Send feedback
                    </Button>
                  </div>
                </div>
              </div>
            )}
            {ui.features.aiAssistants && ai && (
              <div className={styles.footerItem}>
                <Sparkle20Regular className={styles.footerIcon} />
                <div className={styles.footerText}>
                  <span className={styles.footerTitle}>
                    {ai.enabled ? 'AI assistants: on' : 'Use Ridestack from your AI assistant'}
                  </span>
                  <span className={styles.note}>
                    {ai.enabled
                      ? `${ai.error ? 'They can’t reach Ridestack: see Settings.' : describeClients(ai)} · you approve every change, PROD stays read-only.`
                      : 'Claude, Codex or Antigravity can list your queues, read messages and ask for changes you approve one by one. PROD stays locked and keys never leave Ridestack.'}
                  </span>
                  <div className={styles.footerActions}>
                    <Button size="small" onClick={onOpenAiSettings}>
                      {ai.enabled ? 'Activity and settings' : 'Set up'}
                    </Button>
                  </div>
                </div>
              </div>
            )}
            {aiSoon && (
              <div className={styles.footerItem}>
                <Sparkle20Regular className={styles.footerIcon} />
                <div className={styles.footerText}>
                  <span className={styles.footerTitle}>
                    AI assistants
                    <SoonChip pro />
                  </span>
                  <span className={styles.note}>
                    Claude, Codex or Antigravity will list your queues, read messages and ask for changes you approve
                    one by one. PROD stays locked and keys never leave Ridestack.
                  </span>
                </div>
              </div>
            )}
            {!FEATURE_ENTRA && ui.showUpcoming && (
              <div className={styles.footerItem}>
                <PersonKey20Regular className={styles.footerIcon} />
                <div className={styles.footerText}>
                  <span className={styles.footerTitle}>
                    Sign in with Microsoft Entra ID
                    <SoonChip />
                  </span>
                  <span className={styles.note}>Connect with your Azure roles, without storing any key.</span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      )}

      <ConnectionDialog
        open={editOpen}
        editing={editing}
        initialBroker={newBroker}
        initialDetails={prefill}
        initialSql={sqlPrefill}
        initialGraphql={gqlPrefill}
        onOpenSaved={(c) => void connection.connect(c)}
        onOpenDraft={(draftId, name) => void connection.connectDraft(draftId, name)}
        connections={saved.connections}
        loadDetails={saved.details}
        environments={saved.environments}
        onCreateEnvironment={saved.saveEnvironment}
        onClose={() => setEditOpen(false)}
        onSave={(input) => saved.save(input)}
      />
      <ConfirmDialog
        open={deleteOpen && !!deleting?.local}
        title={`Delete ${deleting?.label ?? 'this local broker'}?`}
        confirmLabel="Delete"
        confirmIcon={<DeleteRegular />}
        onCancel={() => setDeleteOpen(false)}
        secondaryAction={
          <Button appearance="subtle" icon={<ArrowUploadRegular />} onClick={() => deleting && onExportLocal(deleting)}>
            Export configuration…
          </Button>
        }
        onConfirm={async () => {
          if (!deleting) return;
          await saved.remove(deleting.id);
          setDeleteOpen(false);
        }}
      >
        The emulator stops and its folder is deleted from this computer, messages included.
        {deleting?.local?.source.kind === 'copy' ? ` ${deleting.local.source.label} is not touched.` : ''} To keep the
        structure, export the configuration first.
      </ConfirmDialog>
      <ConfirmDialog
        open={deleteOpen && !deleting?.local}
        title="Delete this connection?"
        confirmLabel="Delete"
        confirmIcon={<DeleteRegular />}
        onCancel={() => setDeleteOpen(false)}
        onConfirm={async () => {
          if (!deleting) return;
          await saved.remove(deleting.id);
          setDeleteOpen(false);
        }}
      >
        <strong>{deleting?.label}</strong>
        {deleting?.endpoint ? ` (${deleting.endpoint})` : ''} and its secret are removed from
        this computer. The broker itself is not affected.
      </ConfirmDialog>
      <FeedbackDialog feedback={feedback} />
    </div>
  );
}
