import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import {
  ArrowRight16Regular,
  Code16Regular,
  Eye16Regular,
  Folder16Regular,
  DocumentText16Regular,
  Braces16Regular,
  Home16Regular,
  Info16Regular,
  Key16Regular,
  LockClosed16Regular,
  MathFormula16Regular,
  PersonKey16Regular,
  PlugConnected16Regular,
  Save16Regular,
  Search16Regular,
  Search20Regular,
  Key20Regular,
  Settings16Regular,
  Table16Regular,
  TabDesktop16Regular,
} from '@fluentui/react-icons';
import { tabName, type ConnectionsState } from '../hooks/useConnection';
import type { SavedConnectionsState } from '../hooks/useSavedConnections';
import { useEntra } from '../hooks/useEntra';
import { useUi } from '../hooks/useSettings';
import type { LockReason } from '../hooks/useTabEnvironment';
import { BrokerLogo } from '../brokers/BrokerIdentity';
import { brokerUi } from '../brokers';
import { EntityIcon } from './EntityIcon';
import { ENVIRONMENT_COLOR_LOOK, EnvironmentBadge } from './EnvironmentBadge';
import { findKnownItem } from './entra/discovery';
import { SETTINGS_INDEX, SETTINGS_SECTION_LABELS, SOON, sectionInBuild, type SettingsSectionId } from './settings/settingsIndex';
import { BROKER_NAMES, comingLater, summarizeSecret } from '../../shared/connections';
import { detectConnection, holdsSecret, type Detection } from '../../shared/connectionDetect';
import { suggestEnvironment } from '../../shared/connectionString';
import { FEATURE_ENTRA } from '../../shared/features';
import { ENTITY_KINDS, type BrokerKind, type ConnectionEnvironment, type ConnectionSecret, type EntityKind } from '../../shared/types';
import { track } from '../telemetry';
import {
  environmentsOf,
  flatHits,
  highlight,
  moveIndex,
  parseWhereText,
  pasteChoices,
  searchWhereTo,
  type PasteChoice,
  type PastedFacts,
  type WhereEntry,
  type WhereFilter,
  type WhereHit,
  type WhereSectionId,
} from '../whereTo';
import {
  WINDOW_COMMANDS,
  commandsOf,
  openSettingsPlace,
  pasteOnNextStartPage,
  pasteOnStartPage,
  recentPicks,
  rememberPick,
  serverSearchOf,
  targetsOf,
  type StartPagePaste,
  type WhereIcon,
} from '../whereRegistry';

const useStyles = makeStyles({
  // In the field's place, centred on the window: the field, then the results under it. The field
  // keeps the size, padding, text and hint of the field at rest (CommandStrip's `field`, as on
  // hover), so opening the box changes only its border, its caret and its key hint.
  box: {
    position: 'relative',
    width: '100%',
    minWidth: 0,
    height: '26px',
    WebkitAppRegion: 'no-drag',
  },
  field: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    height: '26px',
    padding: '0 4px 0 9px',
    boxSizing: 'border-box',
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderBottomColor: tokens.colorCompoundBrandStroke,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground1,
    '& > svg': { flexShrink: 0, color: tokens.colorNeutralForeground3 },
  },
  input: {
    flex: '1 1 0',
    minWidth: 0,
    height: '22px',
    padding: 0,
    border: 0,
    background: 'transparent',
    color: tokens.colorNeutralForeground1,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase300,
    outline: 'none',
    '::placeholder': { color: tokens.colorNeutralForeground3 },
  },
  kbd: {
    flexShrink: 0,
    padding: '0 6px',
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
    lineHeight: '18px',
    whiteSpace: 'nowrap',
  },
  results: {
    position: 'absolute',
    zIndex: 1000,
    top: 'calc(100% + 5px)',
    // Wider than the field, centred under it, never past the window's edges.
    left: '50%',
    translate: '-50% 0',
    width: 'max(calc(100% + 2px), min(560px, calc(100vw - 24px)))',
    maxHeight: 'min(560px, calc(100vh - 72px))',
    display: 'flex',
    flexDirection: 'column',
    border: `1px solid ${tokens.colorTransparentStroke}`,
    borderRadius: tokens.borderRadiusXLarge,
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow28,
    overflow: 'hidden',
    animationName: { from: { opacity: 0, transform: 'translateY(-6px)' }, to: { opacity: 1, transform: 'none' } },
    animationDuration: '140ms',
    animationTimingFunction: 'ease-out',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
  chips: {
    flexShrink: 0,
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '4px',
    padding: '10px 10px 8px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
  },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    height: '24px',
    padding: '0 8px',
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusCircular,
    background: 'transparent',
    color: tokens.colorNeutralForeground2,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase200,
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover, color: tokens.colorNeutralForeground1 },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: '1px' },
  },
  chipOn: {
    border: `1px solid ${tokens.colorCompoundBrandStroke}`,
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorBrandForeground2,
    fontWeight: tokens.fontWeightSemibold,
    ':hover': { backgroundColor: tokens.colorBrandBackground2, color: tokens.colorBrandForeground2 },
  },
  chipSep: { width: '1px', height: '16px', backgroundColor: tokens.colorNeutralStroke2, margin: '0 2px' },
  list: { position: 'relative', flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '4px 6px 6px' },
  group: { display: 'flex', alignItems: 'center', gap: '6px', height: '28px', padding: '8px 8px 0 12px', boxSizing: 'border-box', fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground3 },
  more: { padding: '2px 8px 4px 12px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground4 },
  row: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    width: '100%',
    height: '36px',
    padding: '0 8px 0 12px',
    boxSizing: 'border-box',
    borderRadius: tokens.borderRadiusMedium,
    color: tokens.colorNeutralForeground1,
    fontSize: tokens.fontSizeBase300,
    cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
    '& > svg': { flexShrink: 0, color: tokens.colorNeutralForeground3 },
  },
  rowOn: {
    backgroundColor: tokens.colorSubtleBackgroundSelected,
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundSelected },
    '::before': {
      content: '""',
      position: 'absolute',
      left: 0,
      top: '10px',
      bottom: '10px',
      width: '3px',
      borderRadius: tokens.borderRadiusCircular,
      backgroundColor: tokens.colorCompoundBrandStroke,
    },
  },
  rowDisabled: {
    cursor: 'not-allowed',
    color: tokens.colorNeutralForegroundDisabled,
    '& > svg': { color: tokens.colorNeutralForegroundDisabled },
    // The match stays readable on a greyed line: underlined, not filled.
    '& mark': { backgroundColor: 'transparent', textDecorationLine: 'underline', textUnderlineOffset: '3px' },
  },
  rowDanger: { color: tokens.colorPaletteRedForeground1, '& > svg': { color: tokens.colorPaletteRedForeground1 } },
  // A command's icon at the box's size.
  cmdIcon: { flexShrink: 0, display: 'inline-flex', color: tokens.colorNeutralForeground3, '& svg': { width: '16px', height: '16px' } },
  lockWhy: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    minWidth: 0,
    maxWidth: '280px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    color: tokens.colorNeutralForeground3,
    '& svg': { flexShrink: 0 },
  },
  // What was pasted, recognized: the broker, its name, what it is (6A).
  pasteCard: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '10px',
    margin: '2px 0 4px',
    padding: '10px 12px 10px 12px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground2,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground2,
    '& b': { color: tokens.colorNeutralForeground1, fontSize: tokens.fontSizeBase300 },
    '& > svg': { flexShrink: 0, marginTop: '2px' },
  },
  pasteText: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
  armed: { backgroundColor: tokens.colorPaletteDarkOrangeBackground1, ':hover': { backgroundColor: tokens.colorPaletteDarkOrangeBackground1 } },
  title: { flex: '0 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  where: { flex: '1 1 0', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  end: { flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  mark: { padding: '0 1px', borderRadius: '2px', backgroundColor: 'var(--br-hit)', color: 'inherit' },
  empty: { padding: '18px 12px 18px 12px', fontSize: tokens.fontSizeBase300, color: tokens.colorNeutralForeground3, '& b': { color: tokens.colorNeutralForeground1 } },
  foot: {
    flexShrink: 0,
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '4px 14px',
    padding: '8px 12px',
    borderTop: `1px solid ${tokens.colorNeutralStroke3}`,
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground3,
    '& > span': { display: 'inline-flex', alignItems: 'center', gap: '4px' },
  },
  hidden: { position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' },
});

/** A line of the box: what the search module ranks, and what the window does with it. */
interface Line extends WhereEntry {
  icon: { broker: BrokerKind } | { kind: WhereIcon } | { node: ReactNode } | 'home';
  /** Its kind as said ("Queue", "Table · sales.dbo"). */
  detail: string;
  /** The tab it acts in, as named in the title bar (entities of other tabs). */
  tabLabel?: string;
  environment?: ConnectionEnvironment;
  /** Saved by a build with a feature this one lacks, a command not possible now: shown, not run. */
  disabled?: boolean;
  /** A command the environment or the account's roles lock: greyed with its reason, never run. */
  locked?: LockReason;
  /** A command this broker or entity lacks: greyed with this sentence. */
  why?: string;
  shortcut?: string;
  danger?: boolean;
  go: (newTab: boolean) => void;
}

/** One of the extra lines around the sections (a paste's choices, the tab's own search). */
interface Extra {
  key: string;
  icon: ReactNode;
  title: string;
  where: string;
  /** Asks a second Enter (a paste that looks like production). */
  confirm?: boolean;
  go: () => void;
}

const SECTION_LABELS: Record<WhereSectionId, string> = {
  recent: 'Recent',
  here: 'In this tab',
  others: 'Other tabs',
  tabs: 'Open tabs',
  saved: 'Saved connections',
  commands: 'Commands',
  settings: 'Settings',
};

const FILTERS: { id: WhereFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'entities', label: 'Entities' },
  { id: 'tabs', label: 'Tabs' },
  { id: 'connections', label: 'Connections' },
  { id: 'commands', label: 'Commands' },
  { id: 'settings', label: 'Settings' },
];

/** What the usage statistics say of a pick: its kind only, never a name (lot 4). */
type PickKind = 'entity' | 'tab' | 'connection' | 'command' | 'setting' | 'paste' | 'server_search';

interface Pasted {
  kind: PastedFacts['kind'];
  /** What it is, in a sentence. */
  what: string;
  name: string;
  /** Usable once as is (a connection string with its key). */
  secret?: ConnectionSecret;
  /** Its endpoint, to find it among saved connections and in the Entra ID account's discovery. */
  host?: string;
  broker?: BrokerKind;
}

/** A detection the box can offer something for, and what it says of it. */
function pastedOf(d: Detection): Pasted | null {
  switch (d.kind) {
    case 'servicebus':
    case 'queuestorage':
    case 'storage': {
      const summary = summarizeSecret(d.secret);
      const container = brokerUi(d.secret.broker).container.toLowerCase();
      return {
        kind: 'secret',
        what: `A ${container}’s connection string. Its key stays masked, and is never kept in Recent.`,
        secret: d.secret,
        host: summary?.endpoint,
        name: summary?.name ?? BROKER_NAMES[d.secret.broker],
        broker: d.secret.broker,
      };
    }
    case 'namespace':
      return { kind: 'namespace', what: 'A Service Bus namespace’s address, without a key: Entra ID opens it.', host: d.address.fqdn, name: d.address.name, broker: 'servicebus' };
    case 'sql':
      return { kind: 'sql', what: 'A database’s connection: its dialog checks it, step by step.', name: 'A SQL database' };
    case 'storageNoKey':
      return { kind: 'address', what: 'A storage account named without its key.', name: d.accountName, broker: 'storage' };
    case 'found':
      return { kind: 'address', what: 'A broker’s console or management address.', name: BROKER_NAMES[d.details.broker], broker: d.details.broker };
    case 'amqp':
      return { kind: 'address', what: 'An AMQP address: the server says which broker it is.', name: d.host };
    case 'wrongPort':
      return { kind: 'address', what: `A ${d.protocol} address: Ridestack reads over AMQP.`, name: d.suggestion };
    default:
      return null;
  }
}

const PASTE_ICONS: Record<PasteChoice['action'], ReactNode> = {
  switch: <TabDesktop16Regular />,
  openSaved: <PlugConnected16Regular />,
  once: <PlugConnected16Regular />,
  save: <Save16Regular />,
  entra: <PersonKey16Regular />,
  startPage: <ArrowRight16Regular />,
};

const isEntityKind = (k: WhereIcon): k is EntityKind => (ENTITY_KINDS as readonly string[]).includes(k);

function LineIcon({ icon }: { icon: Line['icon'] }) {
  const styles = useStyles();
  if (icon === 'home') return <Home16Regular />;
  if ('node' in icon) return <span className={styles.cmdIcon}>{icon.node}</span>;
  if ('broker' in icon) return <BrokerLogo broker={icon.broker} />;
  const k = icon.kind;
  if (isEntityKind(k)) return <EntityIcon kind={k} />;
  switch (k) {
    case 'table':
    case 'storage-table':
      return <Table16Regular />;
    case 'view':
      return <Eye16Regular />;
    case 'procedure':
      return <Code16Regular />;
    case 'function':
      return <MathFormula16Regular />;
    case 'container':
      return <Folder16Regular />;
    case 'graphql-type':
      return <Braces16Regular />;
    case 'graphql-operation':
      return <DocumentText16Regular />;
    default:
      return <EntityIcon kind="queue" />;
  }
}

interface Props {
  connections: ConnectionsState;
  saved: SavedConnectionsState;
  /** The filter chip it opens on (All tabs…: Tabs). */
  initialFilter: WhereFilter;
  /** Leaves Settings or a workspace's page for the tab picked. */
  onNavigate: () => void;
  /** Closed: after a pick, Escape, a click outside. `restore`: the focus goes back where it was. */
  onClose: (restore: boolean) => void;
}

/**
 * The search box ("Search or paste") (4A, 5A, 6A): a combobox whose listbox finds, by sections, the entities the
 * tabs have listed, the open tabs, the saved connections, the commands of the tab shown and of the
 * window (the very ones its command bar shows, with their locks) and the settings, from what the
 * window already knows (nothing is read for it). "> " keeps the commands only. A connection string
 * or an address pasted in it is recognized by the start page's own detection. Arrows move the
 * choice, Enter goes, Shift Enter opens in a new tab, Escape closes.
 */
export function WhereToBox({ connections, saved, initialFilter, onNavigate, onClose }: Props) {
  const styles = useStyles();
  const ui = useUi();
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [raw, setRaw] = useState('');
  const [chip, setChip] = useState<WhereFilter>(initialFilter);
  const [environment, setEnvironment] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  // A choice that asks Enter again (a paste that looks like production), and what was said aloud.
  const [armed, setArmed] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  const activeId = connections.activeId;
  const active = connections.active;
  const activeIdle = !active.connected && !active.connecting;
  const { text, filter, commandsOnly } = parseWhereText(raw, chip);

  // What the box can find, gathered once as it opens: the tabs' listed names, the tabs, the saved
  // connections, the commands, the settings.
  const lines = useMemo<Line[]>(() => {
    const envOf = (envId: string | undefined): ConnectionEnvironment | undefined => saved.environments.find((e) => e.id === envId);
    const savedOf = (savedId: string | null) => (savedId ? saved.connections.find((c) => c.id === savedId) : undefined);
    const out: Line[] = [];
    let activeLabel = '';
    for (const tab of connections.tabs) {
      const open = tab.connected || tab.connecting;
      const s = savedOf(tab.attemptId);
      const env = open ? envOf(s?.environment) : undefined;
      const label = tabName(tab, s);
      if (tab.id === activeId) activeLabel = label;
      out.push({
        key: `tab:${tab.id}`,
        kind: 'tab',
        title: label,
        tabId: tab.id,
        environmentId: env?.id ?? null,
        environment: env,
        icon: open && tab.broker ? { broker: tab.broker } : 'home',
        detail: tab.id === activeId ? 'The tab shown' : tab.connecting ? 'Connecting…' : open ? 'Switch to this tab' : 'Start page',
        go: () => {
          onNavigate();
          connections.activate(tab.id);
        },
      });
      for (const t of targetsOf(tab.id)) {
        out.push({
          key: `entity:${tab.id}:${t.key}`,
          kind: 'entity',
          title: t.title,
          words: t.words,
          tabId: tab.id,
          tabLabel: label,
          environmentId: env?.id ?? null,
          environment: env,
          icon: { kind: t.icon },
          detail: t.detail,
          // One tab per connection: an entity opens in its own tab, Shift or not.
          go: () => {
            onNavigate();
            connections.activate(tab.id);
            t.open();
          },
        });
      }
    }
    const openIds = new Set(connections.tabs.filter((t) => t.connected || t.connecting).map((t) => t.attemptId));
    for (const c of saved.connections) {
      if (openIds.has(c.id)) continue;
      const env = envOf(c.environment);
      const later = !!comingLater(c);
      out.push({
        key: `saved:${c.id}`,
        kind: 'connection',
        title: c.label,
        environmentId: env?.id ?? null,
        environment: env,
        icon: { broker: c.broker },
        detail: activeIdle ? 'Open here' : 'Open in a new tab',
        disabled: later,
        go: (newTab) => {
          if (later) return;
          onNavigate();
          if (newTab) connections.openInNewTab(c);
          else connections.open(c);
        },
      });
    }
    // The tab's commands (what its command bar shows: a start page has none), then the window's.
    // The page shown in place of the tabs (Settings) leaves first: a command acts on the tab.
    const activeEnv = active.connected || active.connecting ? envOf(savedOf(active.attemptId)?.environment) : undefined;
    const commands = [
      ...commandsOf(activeId).map((c) => ({ c, tab: true })),
      ...commandsOf(WINDOW_COMMANDS).map((c) => ({ c, tab: false })),
    ];
    for (const { c, tab } of commands) {
      out.push({
        key: `command:${tab ? 'tab' : 'window'}:${c.key}`,
        kind: 'command',
        title: c.label,
        words: c.words,
        tabId: tab ? activeId : undefined,
        tabLabel: tab ? activeLabel : undefined,
        // Kept by the environment chips with the tab's lines; drawn without its badge (the section says it).
        environmentId: tab ? (activeEnv?.id ?? null) : null,
        icon: { node: c.icon ?? <ArrowRight16Regular /> },
        detail: c.detail ?? '',
        locked: c.locked,
        why: c.why,
        disabled: c.disabled,
        shortcut: c.shortcut,
        danger: c.danger,
        go: () => {
          if (c.locked || c.why !== undefined || c.disabled) return;
          if (tab) onNavigate();
          c.run();
        },
      });
    }
    // The settings, as "Find a setting" knows them: their sections, then each setting.
    const shown = (section: SettingsSectionId): boolean => sectionInBuild(section) && (ui.showUpcoming || !SOON.has(section));
    for (const section of Object.keys(SETTINGS_SECTION_LABELS) as SettingsSectionId[]) {
      if (!shown(section)) continue;
      out.push({
        key: `setting:${section}`,
        kind: 'setting',
        title: SETTINGS_SECTION_LABELS[section],
        words: 'settings',
        icon: { node: <Settings16Regular /> },
        detail: 'Settings',
        go: () => openSettingsPlace({ section }),
      });
    }
    for (const e of SETTINGS_INDEX) {
      if (!shown(e.section)) continue;
      out.push({
        key: `setting:${e.section}:${e.zone ?? ''}:${e.title}`,
        kind: 'setting',
        title: e.title,
        words: `${e.desc} ${e.words}`,
        icon: { node: <Settings16Regular /> },
        detail: `Settings › ${SETTINGS_SECTION_LABELS[e.section]}`,
        go: () => openSettingsPlace({ section: e.section, zone: e.zone, themeTab: e.themeTab, title: e.title }),
      });
    }
    return out;
    // Gathered when the box opens; it closes on any pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Picked lately, this session: shown while nothing is typed (never a paste).
  const recent = useMemo(() => {
    const byKey = new Map(lines.map((l) => [l.key, l]));
    return recentPicks()
      .map((k) => byKey.get(k))
      .filter((l): l is Line => !!l && l.tabId !== activeId && !(l.kind === 'tab' && l.tabId === activeId));
  }, [lines, activeId]);

  // A connection string, an address, a portal page pasted (6A): the start page's detection reads it.
  const entra = useEntra();
  const detection = useMemo(() => (text.length >= 8 && !commandsOnly ? detectConnection(text) : null), [text, commandsOnly]);
  const pasted = detection ? pastedOf(detection) : null;
  const secretShown = holdsSecret(raw);
  const facts = useMemo<PastedFacts | null>(() => {
    if (!pasted) return null;
    const host = pasted.host?.toLowerCase();
    const same = host ? saved.connections.find((c) => (!pasted.broker || c.broker === pasted.broker) && c.endpoint?.toLowerCase() === host) : undefined;
    const tab = same ? connections.tabs.find((t) => t.attemptId === same.id && (t.connected || t.connecting)) : undefined;
    const env = suggestEnvironment(pasted.name, saved.environments)?.environment ?? saved.environments.find((e) => e.id === same?.environment);
    const accounts = FEATURE_ENTRA ? (entra.state?.accounts ?? []) : [];
    const known = pasted.kind === 'secret' ? findKnownItem(accounts, pasted.host) : undefined;
    return {
      kind: pasted.kind,
      name: pasted.name,
      production: env?.id === 'prod' || /(^|[^a-z])(prod|prd|production)([^a-z]|$)/i.test(pasted.name),
      ...(same ? { saved: { id: same.id, label: same.label } } : {}),
      ...(tab && same ? { openTab: { id: tab.id, label: same.label } } : {}),
      ...(known ? { azure: { account: known.account.username } } : {}),
    };
  }, [pasted, saved.connections, saved.environments, connections.tabs, entra.state]);

  // Hands the paste to a start page: this tab's when it shows one, else a new tab's.
  const toStartPage = (paste: StartPagePaste): void => {
    onNavigate();
    if (!(activeIdle && pasteOnStartPage(activeId, paste))) {
      pasteOnNextStartPage(paste);
      connections.newTab();
    }
  };
  const runPaste = (choice: PasteChoice): void => {
    if (!pasted || !facts) return;
    switch (choice.action) {
      case 'switch':
        onNavigate();
        if (facts.openTab) connections.activate(facts.openTab.id);
        return;
      case 'openSaved': {
        const c = saved.connections.find((x) => x.id === facts.saved?.id);
        onNavigate();
        if (c) connections.open(c);
        return;
      }
      case 'once':
        onNavigate();
        if (pasted.secret) connections.openOnce(pasted.secret);
        return;
      case 'entra': {
        const accounts = FEATURE_ENTRA ? (entra.state?.accounts ?? []) : [];
        const known = findKnownItem(accounts, pasted.host);
        if (known && pasted.host) toStartPage({ entra: { accountId: known.account.id, host: pasted.host } });
        return;
      }
      default:
        toStartPage({ text: raw.trim() });
    }
  };

  const sections = useMemo(
    () =>
      pasted
        ? []
        : searchWhereTo({ text, filter, environment, activeTabId: activeId, entries: lines, recent: commandsOnly ? [] : recent }),
    [pasted, text, filter, environment, activeId, lines, recent, commandsOnly],
  );
  const envChips = useMemo(
    () =>
      environmentsOf(lines.filter((l) => l.kind !== 'command' && l.kind !== 'setting'))
        .map((envId) => saved.environments.find((e) => e.id === envId))
        .filter((e): e is ConnectionEnvironment => !!e),
    [lines, saved.environments],
  );

  const serverSearch = serverSearchOf(activeId);
  const before: Extra[] =
    pasted && facts
      ? pasteChoices(facts).map((choice) => ({
          key: `paste:${choice.action}`,
          icon: PASTE_ICONS[choice.action],
          title: choice.title,
          where: choice.detail,
          confirm: choice.confirm,
          go: () => runPaste(choice),
        }))
      : [];
  const after: Extra[] =
    serverSearch && !pasted && !commandsOnly && (filter === 'all' || filter === 'entities')
      ? [
          {
            key: 'server',
            icon: <Search16Regular />,
            title: text ? `${serverSearch.label} for “${text}”…` : `${serverSearch.label}…`,
            where: 'In this tab',
            go: () => {
              onNavigate();
              serverSearch.run(text);
            },
          },
        ]
      : [];
  const hits = flatHits(sections);
  const count = before.length + hits.length + after.length;
  const selected = Math.min(index, count - 1);

  // The line chosen (marked by its own bar, rowOn) scrolls into view.
  const optionId = (i: number): string => `${id}-o${i}`;
  useLayoutEffect(() => {
    const list = listRef.current;
    const row = selected >= 0 ? document.getElementById(optionId(selected)) : null;
    if (!list || !row) return;
    row.scrollIntoView({ block: 'nearest' });
    // optionId depends on id only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, sections, count]);

  // A click or the focus anywhere else closes it.
  useEffect(() => {
    const onDown = (e: PointerEvent): void => {
      if (!rootRef.current?.contains(e.target as Node)) closeRef.current(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, []);

  const picked = (kind: PickKind): void => track('where_to_used', { kind });

  const goAt = (i: number, newTab: boolean): void => {
    if (i < 0) return;
    if (i < before.length) {
      const x = before[i];
      // Looks like production: the first Enter says so, the second connects.
      if (x.confirm && armed !== x.key) {
        setArmed(x.key);
        setSaid(`${x.where}.`);
        return;
      }
      picked('paste');
      x.go();
    } else if (i < before.length + hits.length) {
      const line = hits[i - before.length].entry;
      // Locked, not here, not now: it says why, and stays open.
      if (line.locked) {
        setSaid(`${line.title} is locked. ${line.locked.title}. ${line.locked.detail}`);
        return;
      }
      if (line.why !== undefined) {
        setSaid(`No ${line.title} here. ${line.why}`);
        return;
      }
      if (line.disabled) return;
      rememberPick(line.key);
      picked(line.kind);
      line.go(newTab);
    } else {
      const x = after[i - before.length - hits.length];
      if (!x) return;
      picked('server_search');
      x.go();
    }
    onClose(false);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setArmed(null);
      setIndex(moveIndex(selected, count, e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Home' && e.ctrlKey) {
      e.preventDefault();
      setIndex(0);
    } else if (e.key === 'End' && e.ctrlKey) {
      e.preventDefault();
      setIndex(count - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      goAt(selected, e.shiftKey);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (armed) {
        setArmed(null);
        return;
      }
      onClose(true);
    } else if (e.key === 'Tab') {
      // The chips are reached with the pointer; Tab leaves the box, as it leaves a field.
      onClose(false);
    }
  };

  // Chips and lines keep the focus in the field.
  const keepFocus = (e: React.MouseEvent): void => e.preventDefault();

  const row = (i: number, content: ReactNode, opts: { disabled?: boolean; danger?: boolean; armed?: boolean; key: string }) => (
    <div
      key={opts.key}
      id={optionId(i)}
      role="option"
      aria-selected={i === selected}
      aria-disabled={opts.disabled || undefined}
      className={mergeClasses(
        styles.row,
        i === selected && styles.rowOn,
        opts.danger && !opts.disabled && styles.rowDanger,
        opts.disabled && styles.rowDisabled,
        opts.armed && styles.armed,
      )}
      onMouseDown={keepFocus}
      onMouseMove={() => i !== selected && setIndex(i)}
      onClick={(e) => goAt(i, e.shiftKey)}
    >
      {content}
    </div>
  );

  const lineContent = (hit: WhereHit<Line>, section: WhereSectionId) => {
    const line = hit.entry;
    const where =
      line.kind === 'entity' ? (section === 'here' ? `${line.detail} · in this tab` : `${line.detail} · in ${line.tabLabel}`) : line.detail;
    return (
      <>
        <LineIcon icon={line.icon} />
        <span className={styles.title}>
          {highlight(line.title, hit.ranges).map((part, k) =>
            part.hit ? (
              <mark key={k} className={styles.mark}>
                {part.text}
              </mark>
            ) : (
              part.text
            ),
          )}
        </span>
        <span className={styles.where}>{where}</span>
        <span className={styles.end}>
          {line.locked && (
            <span className={styles.lockWhy} title={`${line.locked.title}. ${line.locked.detail}`}>
              <LockClosed16Regular aria-hidden="true" />
              {line.locked.title}
            </span>
          )}
          {!line.locked && line.why !== undefined && (
            <span className={styles.lockWhy} title={line.why}>
              <Info16Regular aria-hidden="true" />
              Not here
            </span>
          )}
          {line.disabled && line.kind !== 'command' && 'Not in this version'}
          {line.shortcut && !line.locked && line.why === undefined && <span className={styles.kbd}>{line.shortcut}</span>}
          {line.kind !== 'command' && line.environment && <EnvironmentBadge environment={line.environment} />}
        </span>
      </>
    );
  };

  let at = 0;
  const activeLabel = tabName(active, active.attemptId ? saved.connections.find((c) => c.id === active.attemptId) : undefined);
  const nothing = count === 0 && !pasted;
  const sectionLabel = (s: WhereSectionId): string =>
    s === 'here' ? `In this tab · ${activeLabel}` : s === 'commands' && (text || filter === 'commands') && !activeIdle ? `Commands · ${activeLabel}` : SECTION_LABELS[s];
  const selectedLine = selected >= before.length && selected < before.length + hits.length ? hits[selected - before.length]?.entry : undefined;

  return (
    <div ref={rootRef} className={styles.box}>
      <div className={styles.field}>
        {pasted ? <Key20Regular /> : <Search20Regular />}
        <input
          ref={inputRef}
          className={styles.input}
          autoFocus
          // A connection string, an address with a password: masked at once, like the start page's box.
          type={secretShown ? 'password' : 'text'}
          value={raw}
          onChange={(e) => {
            setRaw(e.target.value);
            setIndex(0);
            setArmed(null);
            setSaid('');
          }}
          onKeyDown={onKeyDown}
          placeholder="Search or paste"
          aria-label="Search or paste"
          role="combobox"
          aria-expanded
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={selected >= 0 ? optionId(selected) : undefined}
          aria-describedby={selectedLine?.locked || selectedLine?.why !== undefined ? `${id}-why` : undefined}
          autoComplete="off"
          spellCheck={false}
        />
        <span className={styles.kbd} aria-hidden="true">
          Esc
        </span>
      </div>
      <div className={styles.results}>
        <div className={styles.chips} role="toolbar" aria-label="Filters">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={mergeClasses(styles.chip, filter === f.id && styles.chipOn)}
              aria-pressed={filter === f.id}
              tabIndex={-1}
              onMouseDown={keepFocus}
              onClick={() => {
                setChip(f.id);
                // "> " asks for the commands: another chip takes it away.
                if (commandsOnly && f.id !== 'commands') setRaw(text);
                setIndex(0);
              }}
            >
              {f.label}
            </button>
          ))}
          {envChips.length > 0 && <span className={styles.chipSep} aria-hidden="true" />}
          {envChips.map((env) => {
            const look = ENVIRONMENT_COLOR_LOOK[env.color];
            const on = environment === env.id;
            return (
              <button
                key={env.id}
                type="button"
                className={styles.chip}
                style={{
                  borderColor: look.border,
                  color: look.foreground,
                  backgroundColor: on ? look.background : undefined,
                  fontWeight: on ? 600 : undefined,
                }}
                aria-pressed={on}
                tabIndex={-1}
                onMouseDown={keepFocus}
                onClick={() => {
                  setEnvironment(on ? null : env.id);
                  setIndex(0);
                }}
              >
                {env.name}
              </button>
            );
          })}
        </div>
        <div ref={listRef} className={styles.list} id={`${id}-list`} role="listbox" aria-label="Search or paste">
          {pasted && (
            <div role="group" aria-label="Pasted, recognized">
              <div className={styles.group} role="presentation">
                Pasted · recognized
              </div>
              <div className={styles.pasteCard} role="presentation">
                {pasted.broker ? <BrokerLogo broker={pasted.broker} /> : <Key16Regular />}
                <span className={styles.pasteText}>
                  <b>
                    {pasted.broker ? `${BROKER_NAMES[pasted.broker]} · ` : ''}
                    {pasted.name}
                  </b>
                  <span>{pasted.what}</span>
                </span>
              </div>
              {before.map((x) =>
                row(
                  at++,
                  <>
                    {x.icon}
                    <span className={styles.title}>{armed === x.key ? `Enter again: ${x.title.toLowerCase()}` : x.title}</span>
                    <span className={styles.where}>{x.where}</span>
                  </>,
                  { key: x.key, armed: armed === x.key },
                ),
              )}
            </div>
          )}
          {sections.map((s) => (
            <div key={s.id} role="group" aria-label={sectionLabel(s.id)}>
              <div className={styles.group} role="presentation">
                {sectionLabel(s.id)}
              </div>
              {s.hits.map((hit) =>
                row(at++, lineContent(hit, s.id), {
                  key: hit.entry.key,
                  disabled: hit.entry.disabled || !!hit.entry.locked || hit.entry.why !== undefined,
                  danger: hit.entry.danger,
                }),
              )}
              {s.more > 0 && (
                <div className={styles.more} role="presentation">
                  {s.more === 1 ? '1 more: type more of its name' : `${s.more} more: type more of their names`}
                </div>
              )}
            </div>
          ))}
          {after.map((x) =>
            row(
              at++,
              <>
                {x.icon}
                <span className={styles.title}>{x.title}</span>
                <span className={styles.where}>{x.where}</span>
              </>,
              { key: x.key },
            ),
          )}
          {nothing && (
            <div className={styles.empty}>
              {text ? (
                <>
                  Nothing called <b>“{text}”</b> in your tabs, saved connections, commands or settings. To connect to something new, paste
                  its connection string or its address here.
                </>
              ) : (
                'Nothing to go to yet: open a connection, and what it lists is found here.'
              )}
            </div>
          )}
        </div>
        <div id={`${id}-why`} className={styles.hidden}>
          {selectedLine?.locked
            ? `Locked. ${selectedLine.locked.title}. ${selectedLine.locked.detail}`
            : selectedLine?.why !== undefined
              ? `Not here. ${selectedLine.why}`
              : ''}
        </div>
        <div className={styles.hidden} role="status" aria-live="polite">
          {said || (nothing ? 'No results' : count === 1 ? '1 result' : `${count} results`)}
        </div>
        <div className={styles.foot} aria-hidden="true">
          <span>
            <span className={styles.kbd}>↑</span>
            <span className={styles.kbd}>↓</span>
            choose
          </span>
          <span>
            <span className={styles.kbd}>Enter</span>
            open
          </span>
          <span>
            <span className={styles.kbd}>Shift Enter</span>
            in a new tab
          </span>
          <span>
            <span className={styles.kbd}>&gt;</span>
            commands only
          </span>
          <span>
            <span className={styles.kbd}>Esc</span>
            close
          </span>
        </div>
      </div>
    </div>
  );
}
