import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { DEFAULT_LOOK, normalizeLook, type LookSettings } from '../theme/look';
import { FEATURE_AI, FEATURE_ENTRA, FEATURE_LOCAL_BROKERS } from '../../shared/features';
import { isAllowLevel } from '../../shared/environmentRules';
import { currentKey, isAppMarker } from '../legacyStorage';
import type { AllowLevel } from '../../shared/types';
import type { MessageTimeZone } from '../../shared/dateRange';

/** Columns the message list can show; order here is display order. */
export const MESSAGE_COLUMNS = [
  'seq',
  'messageId',
  'subject',
  'enqueued',
  'state',
  'deliveryCount',
  'deadLetterReason',
  'contentType',
  'correlationId',
  'sessionId',
  'expiresAt',
] as const;
export type MessageColumnId = (typeof MESSAGE_COLUMNS)[number];

/**
 * Everything the user can show or hide. Each flag defaults to on in the full
 * layout; the "classic" preset switches the interface back to Ridestack 1.1.
 */
export interface UiSettings {
  /** "system" follows Windows (see useResolvedTheme for the mode shown). */
  theme: 'dark' | 'light' | 'system';
  /** Where a message opens: beside the list (tabs) or under it (side by side). Not part of the presets. */
  detailDock: 'right' | 'bottom';
  /**
   * Where the connection tabs go (8A, 9A): a row under the command bar, or a rail on the left
   * (TabStrip). Like where messages open, the window remembers it and presets leave it alone.
   */
  tabOrientation: 'horizontal' | 'vertical';
  /** Buttons for features planned in a later version, with a "Soon" chip. */
  showUpcoming: boolean;
  /** `transferDeadLetter`: Service Bus's transfer dead-letter queue (messages an entity failed to forward). */
  tabs: { deadLetter: boolean; transferDeadLetter: boolean; timeline: boolean; rules: boolean; properties: boolean };
  columns: Record<MessageColumnId, boolean>;
  toolbar: {
    search: boolean;
    dateFilter: boolean;
    loadAll: boolean;
    live: boolean;
    refresh: boolean;
    purge: boolean;
    export: boolean;
    /** The quick send bar under an entity's message list. */
    quickSend: boolean;
  };
  detail: { systemProperties: boolean; applicationProperties: boolean };
  sidebar: { counts: boolean; scheduledCount: boolean };
  topBar: { newMessage: boolean; openFile: boolean; namespaceTools: boolean };
  // What Ridestack may change on a connection is no display preference: it is
  // set per environment, in main (Settings › Environments).
  features: {
    /** "Feedback & roadmap" card on the start page (rate this version, vote, send feedback). */
    feedback: boolean;
    /** That card asks, once per release, for a rating of the version (after 3 days of use). */
    askToRate: boolean;
    /**
     * "AI assistants" card on the start page. The title bar's AI button
     * shows whenever AI access is on, whatever this says.
     */
    aiAssistants: boolean;
    /** Local brokers (the Ridestack emulator): their section and New local broker on the start page. */
    localBrokers: boolean;
    /** Ridestack's icon in the Windows notification area, with its menu (local brokers, quit). */
    trayIcon: boolean;
    /**
     * A receipt at the bottom right when a purge or a bulk action on messages ends:
     * what was done, where, the count read again (components/ReceiptToast.tsx).
     */
    actionReceipts: boolean;
    /**
     * Signed in with Microsoft Entra ID: "Your Azure · not saved yet" on the start page, the
     * namespaces and storage accounts the account sees and no connection names yet.
     */
    yourAzure: boolean;
    /**
     * Not signed in, with connections that hold an Azure key: one line on the start page saying
     * Ridestack needs no key with an Azure account. Its "Not now" turns this off.
     */
    entraInvite: boolean;
    /**
     * A tab's bar starts with where it is (TabCrumbs: environment, connection ▾, entity ▾); off,
     * the connection's menu stays at the end of the bar.
     */
    whereIAm: boolean;
    /**
     * The row of tabs stacks them by their connection's environment (PROD, RECETTE, DEV…, each in
     * its colour, folded with a click; tabStacks.ts); off, they are in the order they were opened.
     */
    tabStacks: boolean;
    /** Under 1100 px wide, the vertical rail of tabs folds to its stops (tabRail.ts). */
    railNarrowFold: boolean;
    /** A command's keys shown on its button (F5, Ctrl S, Ctrl K…: components/ShortcutKey.tsx); off, in its tooltip only. */
    shortcutHints: boolean;
    /**
     * The right-click menu offers Copy as › (UPPERCASE, camelCase, a SQL literal…: shared/textCase.ts)
     * and the conversion used last; off, it keeps Copy, Cut and Paste (components/copy/CopyMenu.tsx).
     */
    copyAs: boolean;
  };
}

/** RabbitMQ snapshot reads (Settings › Loading messages; design D6, D24). */
export interface SnapshotSettings {
  /** Messages a snapshot read takes and hands back (at most 1,000). */
  size: number;
  /** Whether to ask before the first snapshot read, per environment id ('none': no environment). PROD always asks. */
  ask: Record<string, boolean>;
  /** Saved connections whose user chose "Don't ask again" (never PROD). */
  skip: string[];
}

export interface AppSettings {
  liveIntervalMs: number;
  /** Batch size for lazy/scroll page loads in the message list. */
  pageBatchSize: number;
  /** Batch size for "Load all" and live-tail polls. */
  bulkBatchSize: number;
  messageTimeZone: MessageTimeZone;
  /**
   * Usage statistics (see src/renderer/telemetry.ts). Sent only once `statisticsAsked`:
   * until the user answers the first-start question, both kinds stay off.
   */
  usageStatistics: boolean;
  /** Error statistics: which errors happen, by code and signature, never their text. Its own switch. */
  errorStatistics: boolean;
  /** The user answered the statistics question, or set one of the switches of Settings › Privacy. */
  statisticsAsked: boolean;
  ui: UiSettings;
  /** Colours and density (Settings › Theme & colors). */
  look: LookSettings;
  snapshot: SnapshotSettings;
}

const STORAGE_KEY = 'ridestack.settings';
/** Every key the app persists starts with this; used by settings backups. */
export const STORAGE_PREFIX = 'ridestack.';

export const FULL_UI: UiSettings = {
  theme: 'dark',
  detailDock: 'right',
  tabOrientation: 'vertical',
  showUpcoming: true,
  tabs: { deadLetter: true, transferDeadLetter: true, timeline: true, rules: true, properties: true },
  columns: {
    seq: true,
    messageId: false,
    subject: true,
    enqueued: true,
    state: true,
    deliveryCount: true,
    deadLetterReason: true,
    contentType: false,
    correlationId: false,
    sessionId: false,
    expiresAt: false,
  },
  toolbar: {
    search: true,
    dateFilter: true,
    loadAll: true,
    live: true,
    refresh: true,
    purge: true,
    export: true,
    quickSend: true,
  },
  detail: { systemProperties: true, applicationProperties: true },
  // Scheduled messages need no action: in the row's tooltip, a column only when asked for.
  sidebar: { counts: true, scheduledCount: false },
  topBar: { newMessage: true, openFile: true, namespaceTools: true },
  features: {
    feedback: true,
    askToRate: true,
    aiAssistants: true,
    localBrokers: true,
    trayIcon: true,
    actionReceipts: true,
    yourAzure: true,
    entraInvite: true,
    whereIAm: true,
    tabStacks: true,
    railNarrowFold: true,
    shortcutHints: true,
    copyAs: true,
  },
};

/** The interface as it was in Ridestack 1.1, before these additions. */
export const CLASSIC_UI: UiSettings = {
  theme: 'dark',
  detailDock: 'bottom',
  tabOrientation: 'horizontal',
  showUpcoming: false,
  tabs: { deadLetter: true, transferDeadLetter: false, timeline: true, rules: false, properties: true },
  columns: {
    seq: true,
    messageId: true,
    subject: true,
    enqueued: true,
    state: false,
    deliveryCount: false,
    deadLetterReason: false,
    contentType: false,
    correlationId: false,
    sessionId: false,
    expiresAt: false,
  },
  toolbar: {
    search: true,
    dateFilter: true,
    loadAll: true,
    live: true,
    refresh: true,
    purge: true,
    export: false,
    quickSend: false,
  },
  detail: { systemProperties: false, applicationProperties: true },
  sidebar: { counts: true, scheduledCount: true },
  topBar: { newMessage: true, openFile: true, namespaceTools: false },
  features: {
    feedback: false,
    askToRate: false,
    aiAssistants: false,
    localBrokers: false,
    trayIcon: false,
    actionReceipts: false,
    yourAzure: false,
    entraInvite: false,
    whereIAm: false,
    tabStacks: false,
    railNarrowFold: true,
    shortcutHints: true,
    copyAs: true,
  },
};

export const DEFAULT_SETTINGS: AppSettings = {
  liveIntervalMs: 2000,
  pageBatchSize: 50,
  bulkBatchSize: 250,
  messageTimeZone: 'utc',
  usageStatistics: true,
  errorStatistics: true,
  statisticsAsked: false,
  ui: FULL_UI,
  look: DEFAULT_LOOK,
  snapshot: { size: 500, ask: {}, skip: [] },
};

export const SNAPSHOT_SIZES = [50, 100, 200, 500, 1000];

export const LIVE_INTERVAL_MIN_MS = 500;
export const LIVE_INTERVAL_MAX_MS = 60_000;

export const PAGE_BATCH_MIN = 10;
export const PAGE_BATCH_MAX = 250;

export const BULK_BATCH_MIN = 10;
export const BULK_BATCH_MAX = 250;

function clamp(n: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** Booleans from `input` where present, defaults elsewhere (unknown keys dropped). */
function mergeFlags<T extends Record<string, boolean>>(defaults: T, input: unknown): T {
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const out = { ...defaults };
  for (const key of Object.keys(defaults) as (keyof T)[]) {
    if (typeof src[key as string] === 'boolean') out[key] = src[key as string] as T[keyof T];
  }
  return out;
}

export function normalizeUi(input: unknown): UiSettings {
  const src = (input && typeof input === 'object' ? input : {}) as Partial<Record<keyof UiSettings, unknown>>;
  return {
    theme: src.theme === 'light' || src.theme === 'system' ? src.theme : 'dark',
    detailDock: src.detailDock === 'bottom' ? 'bottom' : 'right',
    tabOrientation: src.tabOrientation === 'horizontal' ? 'horizontal' : 'vertical',
    showUpcoming: typeof src.showUpcoming === 'boolean' ? src.showUpcoming : FULL_UI.showUpcoming,
    tabs: mergeFlags(FULL_UI.tabs, src.tabs),
    columns: mergeFlags(FULL_UI.columns, src.columns),
    toolbar: mergeFlags(FULL_UI.toolbar, src.toolbar),
    detail: mergeFlags(FULL_UI.detail, src.detail),
    sidebar: mergeFlags(FULL_UI.sidebar, src.sidebar),
    topBar: mergeFlags(FULL_UI.topBar, src.topBar),
    features: mergeFlags(FULL_UI.features, src.features),
  };
}

export function normalize(input: Partial<AppSettings>): AppSettings {
  return {
    liveIntervalMs: clamp(
      Number(input.liveIntervalMs ?? DEFAULT_SETTINGS.liveIntervalMs),
      LIVE_INTERVAL_MIN_MS,
      LIVE_INTERVAL_MAX_MS,
      DEFAULT_SETTINGS.liveIntervalMs,
    ),
    pageBatchSize: clamp(
      Number(input.pageBatchSize ?? DEFAULT_SETTINGS.pageBatchSize),
      PAGE_BATCH_MIN,
      PAGE_BATCH_MAX,
      DEFAULT_SETTINGS.pageBatchSize,
    ),
    bulkBatchSize: clamp(
      Number(input.bulkBatchSize ?? DEFAULT_SETTINGS.bulkBatchSize),
      BULK_BATCH_MIN,
      BULK_BATCH_MAX,
      DEFAULT_SETTINGS.bulkBatchSize,
    ),
    messageTimeZone: input.messageTimeZone === 'local' ? 'local' : 'utc',
    usageStatistics:
      typeof input.usageStatistics === 'boolean'
        ? input.usageStatistics
        : DEFAULT_SETTINGS.usageStatistics,
    errorStatistics:
      typeof input.errorStatistics === 'boolean' ? input.errorStatistics : DEFAULT_SETTINGS.errorStatistics,
    // Saved before the question existed: a switch turned off was an answer; on by default was not.
    statisticsAsked:
      typeof input.statisticsAsked === 'boolean'
        ? input.statisticsAsked
        : input.usageStatistics === false || input.errorStatistics === false,
    ui: normalizeUi(input.ui),
    look: normalizeLook(input.look),
    snapshot: normalizeSnapshot(input.snapshot),
  };
}

function normalizeSnapshot(input: unknown): SnapshotSettings {
  const src = (input && typeof input === 'object' ? input : {}) as Partial<Record<keyof SnapshotSettings, unknown>>;
  const ask: Record<string, boolean> = {};
  if (src.ask && typeof src.ask === 'object') {
    for (const [k, v] of Object.entries(src.ask as Record<string, unknown>)) if (typeof v === 'boolean') ask[k] = v;
  }
  return {
    size: clamp(Number(src.size ?? DEFAULT_SETTINGS.snapshot.size), 1, 1000, DEFAULT_SETTINGS.snapshot.size),
    ask,
    skip: Array.isArray(src.skip) ? [...new Set(src.skip.filter((x): x is string => typeof x === 'string'))] : [],
  };
}

/**
 * Whether to ask before a connection's first snapshot read: always on PROD,
 * else unless the connection chose "Don't ask again" or its environment
 * turned asking off.
 */
export function asksBeforeSnapshot(s: SnapshotSettings, opts: { prod: boolean; environmentId?: string; connectionId?: string | null }): boolean {
  if (opts.prod) return true;
  if (opts.connectionId && s.skip.includes(opts.connectionId)) return false;
  return s.ask[opts.environmentId ?? 'none'] !== false;
}

/** Which preset the interface currently matches, ignoring the theme, where messages open and where the tabs go. */
export function layoutPreset(ui: UiSettings): 'full' | 'classic' | 'custom' {
  const same = (preset: UiSettings): boolean =>
    JSON.stringify({ ...preset, theme: ui.theme, detailDock: ui.detailDock, tabOrientation: ui.tabOrientation }) ===
    JSON.stringify(ui);
  return same(FULL_UI) ? 'full' : same(CLASSIC_UI) ? 'classic' : 'custom';
}

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    noteLegacySafety(parsed);
    return normalize(parsed);
  } catch {
    return DEFAULT_SETTINGS;
  }
}

// --- The switches Settings › Safety had --------------------------------------

/** The level they come to, kept until main has applied it (App calls migrateLegacySafety). */
const LEGACY_SAFETY_KEY = 'ridestack.legacySafety';

/**
 * "Message actions" and "Entity management" were display flags that hid
 * commands everywhere. Saved settings that turned one off become the closest
 * level, in every environment: Message actions off → Read only; Entity
 * management alone off → Messages. Normalizing drops them, so this runs once
 * (or again after restoring an older backup).
 */
function noteLegacySafety(parsed: Partial<AppSettings>): void {
  const features = (parsed.ui as { features?: Record<string, unknown> } | undefined)?.features;
  if (!features) return;
  const level: AllowLevel | null =
    features.messageActions === false ? 'read' : features.entityManagement === false ? 'messages' : null;
  if (level) localStorage.setItem(LEGACY_SAFETY_KEY, level);
}

/** A level still to apply from the old switches, if any. */
export function pendingLegacySafety(): AllowLevel | null {
  try {
    const value = localStorage.getItem(LEGACY_SAFETY_KEY);
    return isAllowLevel(value) ? value : null;
  } catch {
    return null;
  }
}

export function clearLegacySafety(): void {
  try {
    localStorage.removeItem(LEGACY_SAFETY_KEY);
  } catch {
    // Applied again at next start: lowering is the same the second time.
  }
}

// --- Backup: every persisted preference in one file -------------------------

export interface SettingsBackup {
  app: 'ridestack';
  kind: 'settings';
  version: 1;
  exportedAt: string;
  /** All `ridestack.*` localStorage entries: settings, layout sizes, column widths. */
  storage: Record<string, string>;
}

export function createSettingsBackup(): SettingsBackup {
  const storage: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith(STORAGE_PREFIX)) storage[key] = localStorage.getItem(key) ?? '';
  }
  return { app: 'ridestack', kind: 'settings', version: 1, exportedAt: new Date().toISOString(), storage };
}

/** Writes a backup back; the caller reloads the window so every view picks it up. */
export function restoreSettingsBackup(raw: string): void {
  const data = JSON.parse(raw) as Partial<SettingsBackup>;
  // A backup saved under the app's former name (Busrider) says so, and its keys start busrider.
  if (!isAppMarker(data.app) || data.kind !== 'settings' || !data.storage) {
    throw new Error('This file is not a Ridestack settings backup.');
  }
  for (const [former, value] of Object.entries(data.storage)) {
    const key = currentKey(former);
    if (key.startsWith(STORAGE_PREFIX) && typeof value === 'string') localStorage.setItem(key, value);
  }
}

/** Clears every persisted preference (settings and layout sizes). */
export function clearAllPreferences(): void {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith(STORAGE_PREFIX)) keys.push(key);
  }
  for (const key of keys) localStorage.removeItem(key);
}

// --- State + context --------------------------------------------------------

export interface SettingsState {
  settings: AppSettings;
  setSettings: (next: AppSettings) => void;
}

export function useSettings(): SettingsState {
  const [settings, setSettingsState] = useState<AppSettings>(() => loadSettings());

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore quota errors
    }
  }, [settings]);

  const setSettings = useCallback((next: AppSettings) => {
    setSettingsState(normalize(next));
  }, []);

  return { settings, setSettings };
}

/**
 * The settings as this build shows them: a feature it leaves out (src/shared/features.ts)
 * is off whatever its switch says. The switch itself is kept, for a build that has it.
 * App provides this to the components; Settings edits the saved settings.
 */
export function withBuildFeatures(settings: AppSettings): AppSettings {
  if (FEATURE_AI && FEATURE_LOCAL_BROKERS && FEATURE_ENTRA) return settings;
  const features = settings.ui.features;
  return {
    ...settings,
    ui: {
      ...settings.ui,
      features: {
        ...features,
        aiAssistants: features.aiAssistants && FEATURE_AI,
        localBrokers: features.localBrokers && FEATURE_LOCAL_BROKERS,
        trayIcon: features.trayIcon && FEATURE_LOCAL_BROKERS,
        yourAzure: features.yourAzure && FEATURE_ENTRA,
        entraInvite: features.entraInvite && FEATURE_ENTRA,
      },
    },
  };
}

export const SettingsContext = createContext<AppSettings>(DEFAULT_SETTINGS);

export function useMessageTimeZone(): MessageTimeZone {
  return useContext(SettingsContext).messageTimeZone;
}

/** Interface preferences for components below the provider in App. */
export function useUi(): UiSettings {
  return useContext(SettingsContext).ui;
}

/** Colours and density, for components below the provider in App. */
export function useLook(): LookSettings {
  return useContext(SettingsContext).look;
}
