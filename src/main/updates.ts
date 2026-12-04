// Required updates. The Ridestack service lists the releases of each distribution
// channel (app_get_releases, table app_releases in supabase/migrations, managed
// from the website's /admin, repository busrider-landing). A release can be required from a date, with a reason: older
// versions then get a banner until that date, and after it a blocking screen
// once no connection is open (renderer: UpdateBanner, UpdateGate). Ridestack never
// installs anything: the Microsoft Store does, and the app only opens its page.
//
// The call is anonymous: no installation id, nothing written, only the channel
// sent. The list holds no download address, so a tampered list could at worst
// show a false requirement. Unreachable or unreadable, it changes nothing: the
// last list received stays (none if none was ever received). The list is kept,
// not a verdict, so a newly installed version judges itself even offline.
import { app, BrowserWindow, shell } from 'electron';
import { handle } from './ipc/handle';
import Store from 'electron-store';
import path from 'node:path';
import { appFlavor } from './flavor';
import { rpc, ServiceUnreachableError } from './supabase';
import type { UpdateReason, UpdateStatus } from '../shared/types';

/**
 * Development only: simulate a requirement without any network, "soon" or
 * "required", optionally with a reason ("required:data").
 */
const TEST = app.isPackaged ? undefined : process.env.RIDESTACK_UPDATE_TEST;

/** The development build reads the Store's releases: the only channel published. */
const CHANNEL = appFlavor === 'dev' ? 'store' : appFlavor;
/** The development build checks only when asked to: a test requirement, or a local Supabase stack. */
const ENABLED = appFlavor !== 'dev' || !!TEST || !!process.env.RIDESTACK_SUPABASE_URL;

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
/** A requirement's date can pass while Ridestack stays open: look again, without the network. */
const EVALUATE_EVERY_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 15_000;
const REASONS: readonly UpdateReason[] = ['security', 'data', 'compatibility'];

/** A release older versions must update to. */
interface Requirement {
  version: string;
  /** When it applies, ms since the epoch (never before the release is published). */
  from: number;
  reason: UpdateReason;
}

interface UpdatesSchema {
  /** The required releases of this channel, as last received. */
  required?: Requirement[];
  /** When the list was last received, ms since the epoch. */
  receivedAt?: number;
}

const store = new Store<UpdatesSchema>({ name: 'updates' });

/** "1.2.3" or "1.2.3.0" (MSIX); a "-beta" or "+build" suffix is ignored. */
function parseVersion(value: unknown): [number, number, number] | null {
  if (typeof value !== 'string') return null;
  const m = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:\.\d{1,6})?(?:[-+][0-9A-Za-z.-]*)?$/.exec(value.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function isOlder(a: [number, number, number], b: [number, number, number]): boolean {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}

/**
 * A requirement from a release as app_get_releases gives it ({ version,
 * requiredFrom: ISO date, reason }) or as cached ({ version, from: ms, reason });
 * null for an optional release or anything malformed.
 */
function toRequirement(value: unknown): Requirement | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const from =
    typeof v.from === 'number' ? v.from : typeof v.requiredFrom === 'string' ? Date.parse(v.requiredFrom) : NaN;
  if (typeof v.version !== 'string' || !parseVersion(v.version) || !Number.isFinite(from)) return null;
  if (!REASONS.includes(v.reason as UpdateReason)) return null;
  return { version: v.version, from, reason: v.reason as UpdateReason };
}

function requirementsOf(list: unknown): Requirement[] {
  return Array.isArray(list) ? list.map(toRequirement).filter((r): r is Requirement => r !== null) : [];
}

type FetchResult =
  | { kind: 'read'; required: Requirement[] }
  /** The service didn't answer (offline, proxy, timeout, server error). */
  | { kind: 'unreachable' }
  /** It answered something Ridestack doesn't understand. */
  | { kind: 'ignored' };

async function fetchReleases(): Promise<FetchResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const releases = await rpc<unknown>('app_get_releases', { p_channel: CHANNEL }, controller.signal);
    return Array.isArray(releases) ? { kind: 'read', required: requirementsOf(releases) } : { kind: 'ignored' };
  } catch (e) {
    return e instanceof ServiceUnreachableError ? { kind: 'unreachable' } : { kind: 'ignored' };
  } finally {
    clearTimeout(timer);
  }
}

/** The development build's simulated requirement: the next minor version, 3 days ahead or since yesterday. */
function testRequirements(): Requirement[] {
  if (!TEST) return [];
  const [state, reason] = TEST.split(':');
  const [major, minor] = parseVersion(app.getVersion()) ?? [1, 0, 0];
  return [
    {
      version: `${major}.${minor + 1}.0`,
      from: state === 'soon' ? Date.now() + 3 * DAY_MS : Date.now() - DAY_MS,
      reason: REASONS.includes(reason as UpdateReason) ? (reason as UpdateReason) : 'security',
    },
  ];
}

/** The last check didn't reach the service. */
let offline = false;

function evaluate(): UpdateStatus {
  const version = app.getVersion();
  const base = {
    version,
    install: appFlavor === 'store' || TEST ? ('store' as const) : ('none' as const),
    receivedAt: TEST ? Date.now() : store.get('receivedAt') ?? null,
    offline: TEST ? false : offline,
  };
  const mine = parseVersion(version);
  if (!ENABLED || !mine) return { ...base, state: 'ok' };
  const required = TEST ? testRequirements() : requirementsOf(store.get('required'));
  // Every required release newer than this one; the first date to come (or passed) decides.
  const due = required
    .filter((r) => {
      const v = parseVersion(r.version);
      return v !== null && isOlder(mine, v);
    })
    .sort((a, b) => a.from - b.from);
  const first = due[0];
  if (!first) return { ...base, state: 'ok' };
  return {
    ...base,
    state: Date.now() >= first.from ? 'required' : 'soon',
    minimum: first.version,
    from: first.from,
    reason: first.reason,
  };
}

let lastSent = '';

/** Tells the window when the status changed. */
function publish(): UpdateStatus {
  const status = evaluate();
  const key = JSON.stringify({ ...status, receivedAt: null });
  if (key !== lastSent) {
    lastSent = key;
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.webContents.isDestroyed()) window.webContents.send('app:update:status', status);
    }
  }
  return status;
}

let checking: Promise<UpdateStatus> | null = null;

/** Asks the service again (one request at a time). */
function check(): Promise<UpdateStatus> {
  if (!ENABLED || TEST) return Promise.resolve(publish());
  checking ??= fetchReleases()
    .then((result) => {
      if (result.kind === 'read') store.set({ required: result.required, receivedAt: Date.now() });
      offline = result.kind === 'unreachable';
      return publish();
    })
    .finally(() => {
      checking = null;
    });
  return checking;
}

/**
 * Ridestack's page in the Store. An MSIX app runs from
 * "WindowsApps\<Name>_<Version>_<Arch>_<ResourceId>_<PublisherId>", which gives
 * its package family name ("<Name>_<PublisherId>"); otherwise the Store's
 * Downloads page, where "Get updates" does the same.
 */
function storeUri(): string {
  const parts = process.execPath.split(path.sep);
  const at = parts.findIndex((p) => p.toLowerCase() === 'windowsapps');
  const fullName = at >= 0 ? parts[at + 1] ?? '' : '';
  const m = /^([A-Za-z0-9.-]{3,50})_\d+\.\d+\.\d+\.\d+_[A-Za-z0-9]*_[A-Za-z0-9.-]*_([a-z0-9]{13})$/.exec(fullName);
  return m
    ? `ms-windows-store://pdp/?PFN=${encodeURIComponent(`${m[1]}_${m[2]}`)}`
    : 'ms-windows-store://downloadsandupdates';
}

export function registerUpdatesIpc(): void {
  handle('app:update:get', () => evaluate());
  handle('app:update:check', () => check());
  handle('app:update:openStore', async () => {
    if (appFlavor !== 'store' && !TEST) throw new Error('Not installed from the Microsoft Store.');
    await shell.openExternal(storeUri());
  });
}

/** At start, then every 6 hours; the date is looked at again every 15 minutes. */
export function startUpdateChecks(): void {
  void check();
  setInterval(() => void check(), CHECK_EVERY_MS);
  setInterval(() => void publish(), EVALUATE_EVERY_MS);
}
