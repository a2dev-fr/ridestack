// Ridestack accounts and Pro (features.config.ts: `accounts`). An account is optional:
// everything free works without one.
//
// Ridestack never sees a password. It signs in through the browser with a device code
// (supabase/migrations/20261027120000_accounts.sql): app_device_start gives a code,
// ridestack.dev/activate shows it and the user approves it there, signed in; the poll
// (app_device_poll) then gives this computer a device token, once. The token is kept
// encrypted with safeStorage, like the connection strings, and never leaves this process.
//
// With the token, the licence Edge Function returns this computer's licence (account, plan,
// subscription), signed; licence.ts checks the signature with the public half of the key.
// It is read at start, every 6 hours and when the account is shown, and kept: Pro works
// offline until the licence's validUntil (14 days). Unreachable, nothing changes; a 401 means
// this computer was signed out from the account, and the token and licence are forgotten.
import { app, BrowserWindow, shell } from 'electron';
import { handle } from '../ipc/handle';
import Store from 'electron-store';
import os from 'node:os';
import { appFlavor } from '../flavor';
import { invokeFunction, rpc, ServiceError, ServiceUnreachableError } from '../supabase';
import { decryptText, encryptText, initSecretBox } from '../services/secretBox';
import { licenceGivesPro, readLicence, type Licence } from './licence';
import licenceKey from './licence-key.json';
import { FEATURE_ACCOUNTS } from '../../shared/features';
import type { AccountPage, AccountState, AccountTrial } from '../../shared/types';

/** The website, where people sign in. A development build can use a local one: RIDESTACK_WEBSITE_URL. */
const WEBSITE = ((!app.isPackaged && process.env.RIDESTACK_WEBSITE_URL) || 'https://ridestack.dev').replace(/\/+$/, '');

/**
 * The public half of the licence key (scripts/licence-key.mjs). A development build working
 * against a local stack gives the local one: RIDESTACK_LICENCE_KEY.
 */
const PUBLIC_KEY = (!app.isPackaged && process.env.RIDESTACK_LICENCE_KEY) || licenceKey.publicKey;

/**
 * Development only: a simulated account, without any network: signedOut, free, trial, pro or
 * ended (the free months are over). Signing in then gives Pro after 3 seconds.
 */
const TEST = app.isPackaged ? undefined : process.env.RIDESTACK_ACCOUNT_TEST;

/** As private.trial_offer(): 90 days, to start before April 2027 (Paris). */
const TRIAL_OFFER: AccountTrial = { available: true, days: 90, offerEndsAt: '2027-03-31T22:00:00.000Z' };

const REFRESH_EVERY_MS = 6 * 60 * 60 * 1000;
/** Pro can end while Ridestack stays open (end of the free months, licence too old): look again. */
const EVALUATE_EVERY_MS = 15 * 60 * 1000;
const REFRESH_AT_MOST_EVERY_MS = 60 * 1000;
const TIMEOUT_MS = 15_000;
const DAY_MS = 24 * 60 * 60 * 1000;

interface AccountSchema {
  deviceId?: string;
  /** safeStorage-encrypted device token (base64), or the plain token when the OS offers no encryption. */
  token?: string;
  encrypted?: boolean;
  /** The last signed licence received. */
  licence?: string;
}

const store = new Store<AccountSchema>({ name: 'account' });

interface PendingSignIn {
  deviceCode: string;
  userCode: string;
  expiresAt: number;
  intervalMs: number;
  thenStartTrial: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

let licence: Licence | null = null;
let signIn: PendingSignIn | null = null;
let offline = false;
let notice: string | null = null;
let busy = false;
let lastRefresh = 0;
let test = TEST;

// ---------------------------------------------------------------- the token

/** Whether this computer has a device token, without decrypting it. */
function hasToken(): boolean {
  return !!store.get('deviceId') && !!store.get('token');
}

/** The device token, decrypted only when a request needs it. */
async function readToken(): Promise<{ deviceId: string; token: string } | null> {
  const deviceId = store.get('deviceId');
  const stored = store.get('token');
  if (!deviceId || !stored) return null;
  try {
    const token = store.get('encrypted') ? (await decryptText(stored)).text : stored;
    return { deviceId, token };
  } catch {
    // The OS key changed (new Windows profile…): this computer has to sign in again.
    return null;
  }
}

async function saveToken(deviceId: string, token: string): Promise<void> {
  const encrypted = await initSecretBox();
  const sealed = encrypted ? await encryptText(token) : token;
  store.set({ deviceId, token: sealed, encrypted });
  store.delete('licence');
  licence = null;
}

function forget(): void {
  store.clear();
  licence = null;
  offline = false;
}

/** The licence kept from last time, if it is still this computer's and properly signed. */
function storedLicence(): Licence | null {
  const signed = store.get('licence');
  const deviceId = store.get('deviceId');
  return signed && deviceId && hasToken() ? readLicence(signed, PUBLIC_KEY, deviceId) : null;
}

// ---------------------------------------------------------------- the state

function formatCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

function trialOffer(): AccountTrial {
  return { ...TRIAL_OFFER, available: Date.now() < Date.parse(TRIAL_OFFER.offerEndsAt) };
}

function testState(): AccountState {
  const now = Date.now();
  const signedIn = test === 'free' || test === 'trial' || test === 'pro' || test === 'ended';
  const pro = test === 'trial' || test === 'pro';
  return {
    signedIn,
    user: signedIn ? { email: 'julie.moreau@example.com', name: 'Julie Moreau' } : null,
    pro,
    plan: pro ? 'pro' : 'free',
    subscription:
      test === 'trial' || test === 'ended'
        ? {
            source: 'trial',
            status: 'active',
            startsAt: new Date(now - (test === 'trial' ? 72 : 95) * DAY_MS).toISOString(),
            endsAt: new Date(now + (test === 'trial' ? 18 : -5) * DAY_MS).toISOString(),
            active: test === 'trial',
          }
        : test === 'pro'
          ? { source: 'manual', status: 'active', startsAt: new Date(now - 30 * DAY_MS).toISOString(), endsAt: null, active: true }
          : null,
    trial: { ...trialOffer(), available: test === 'signedOut' || test === 'free' || test === 'signingIn' },
    signIn: test === 'signingIn' ? { userCode: 'K7M2-QX4P', expiresAt: now + 10 * 60 * 1000, thenStartTrial: false } : null,
    validUntil: signedIn ? now + 14 * DAY_MS : null,
    offline: false,
    notice: null,
    busy: false,
  };
}

function state(): AccountState {
  if (test) return testState();
  const now = Date.now();
  return {
    signedIn: !!store.get('deviceId') && !!store.get('token'),
    user: licence ? { email: licence.account.email, name: licence.account.name } : null,
    pro: licence ? licenceGivesPro(licence, now) : false,
    plan: licence?.plan ?? 'free',
    subscription: licence?.subscription ?? null,
    trial: licence?.trial ?? trialOffer(),
    signIn: signIn
      ? { userCode: formatCode(signIn.userCode), expiresAt: signIn.expiresAt, thenStartTrial: signIn.thenStartTrial }
      : null,
    validUntil: licence?.validUntil ?? null,
    offline,
    notice,
    busy,
  };
}

const proListeners = new Set<(pro: boolean) => void>();
let lastSent = '';
let lastPro: boolean | null = null;

/** Tells the window, and whatever follows Pro in main, when something changed. */
function publish(): AccountState {
  const current = state();
  const key = JSON.stringify(current);
  if (key !== lastSent) {
    lastSent = key;
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.webContents.isDestroyed()) window.webContents.send('account:state', current);
    }
  }
  if (current.pro !== lastPro) {
    lastPro = current.pro;
    for (const listener of proListeners) listener(current.pro);
  }
  return current;
}

/** Whether Pro features are open now. */
export function isPro(): boolean {
  return state().pro;
}

/**
 * Refuses a Pro feature without Pro (builds with accounts only). `feature` starts the
 * message: "Copies to another connection are part of Ridestack Pro."
 */
export function requirePro(feature: string): void {
  if (FEATURE_ACCOUNTS && !isPro()) throw new Error(`${feature} are part of Ridestack Pro.`);
}

/** Called when Pro starts or ends (the first call comes once the account is read). */
export function onProChange(listener: (pro: boolean) => void): () => void {
  proListeners.add(listener);
  return () => proListeners.delete(listener);
}

// ---------------------------------------------------------------- the licence

/**
 * Reads this computer's licence; with `startTrial`, starts the free months first. Returns
 * whether a licence was read. Failures become the notice (or `offline`).
 */
async function fetchLicence(startTrial: boolean): Promise<boolean> {
  const identity = await readToken();
  if (!identity) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const answer = await invokeFunction<{ licence?: unknown }>(
      'licence',
      { deviceToken: identity.token, appVersion: app.getVersion(), channel: appFlavor, startTrial },
      controller.signal,
    );
    const signed = typeof answer?.licence === 'string' ? answer.licence : '';
    const next = readLicence(signed, PUBLIC_KEY, identity.deviceId);
    offline = false;
    if (!next) {
      notice = 'Ridestack couldn’t check your plan. Pro works as before until it can.';
      return false;
    }
    licence = next;
    store.set('licence', signed);
    return true;
  } catch (e) {
    if (e instanceof ServiceUnreachableError) {
      offline = true;
    } else if (e instanceof ServiceError && e.status === 401) {
      forget();
      notice = 'This computer was signed out from your account.';
    } else {
      notice = e instanceof Error ? e.message : String(e);
    }
    return false;
  } finally {
    clearTimeout(timer);
  }
}

let refreshing: Promise<AccountState> | null = null;

/** Reads the plan again (one request at a time). */
function refresh(): Promise<AccountState> {
  if (test || !hasToken()) return Promise.resolve(publish());
  lastRefresh = Date.now();
  refreshing ??= fetchLicence(false)
    .then(() => publish())
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

// ---------------------------------------------------------------- signing in

function platform(): 'windows' | 'macos' | 'linux' {
  return process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux';
}

/** The page that shows the code, to approve it. */
function activateUrl(code: string): string {
  return `${WEBSITE}/activate?code=${encodeURIComponent(formatCode(code))}`;
}

function stopSignIn(): void {
  if (signIn?.timer) clearTimeout(signIn.timer);
  signIn = null;
}

function schedulePoll(pending: PendingSignIn): void {
  pending.timer = setTimeout(() => void poll(pending), pending.intervalMs);
}

async function poll(pending: PendingSignIn): Promise<void> {
  let answer: { status?: unknown; deviceId?: unknown; deviceToken?: unknown };
  try {
    answer = await rpc('app_device_poll', { p_device_code: pending.deviceCode });
  } catch {
    // Offline for a moment: try again, until the code expires.
    if (signIn === pending) {
      if (Date.now() < pending.expiresAt) schedulePoll(pending);
      else {
        stopSignIn();
        notice = 'Ridestack couldn’t reach ridestack.dev to finish signing in. Try again.';
        publish();
      }
    }
    return;
  }
  // Cancelled, or started again, meanwhile.
  if (signIn !== pending) return;
  if (answer?.status === 'pending') {
    schedulePoll(pending);
    return;
  }
  stopSignIn();
  if (answer?.status === 'approved' && typeof answer.deviceId === 'string' && typeof answer.deviceToken === 'string') {
    await saveToken(answer.deviceId, answer.deviceToken);
    busy = true;
    publish();
    if (pending.thenStartTrial) {
      // Already Pro, or the free months already used: say so, and read the plan as it is.
      const started = await fetchLicence(true);
      if (!started && hasToken()) await fetchLicence(false);
    } else {
      await fetchLicence(false);
    }
    busy = false;
    lastRefresh = Date.now();
  } else if (answer?.status === 'denied') {
    notice = 'The sign-in was refused in the browser.';
  } else {
    notice = 'The code expired before it was confirmed. Sign in again.';
  }
  publish();
}

async function startSignIn(thenStartTrial: boolean): Promise<AccountState> {
  if (test) {
    test = 'signingIn';
    setTimeout(() => {
      test = thenStartTrial ? 'trial' : 'pro';
      publish();
    }, 3000);
    return publish();
  }
  stopSignIn();
  notice = null;
  const answer = await rpc<{ deviceCode?: unknown; userCode?: unknown; expiresAt?: unknown; interval?: unknown }>(
    'app_device_start',
    {
      p_name: os.hostname().slice(0, 64),
      p_platform: platform(),
      p_app_version: app.getVersion(),
      p_channel: appFlavor,
    },
  );
  const expiresAt = typeof answer?.expiresAt === 'string' ? Date.parse(answer.expiresAt) : NaN;
  if (typeof answer?.deviceCode !== 'string' || typeof answer.userCode !== 'string' || !Number.isFinite(expiresAt)) {
    throw new Error('The Ridestack service gave an answer Ridestack doesn’t understand. Try again later.');
  }
  const interval = typeof answer.interval === 'number' && answer.interval >= 1 ? answer.interval : 5;
  const pending: PendingSignIn = {
    deviceCode: answer.deviceCode,
    userCode: answer.userCode,
    expiresAt,
    intervalMs: Math.min(interval, 60) * 1000,
    thenStartTrial,
  };
  signIn = pending;
  schedulePoll(pending);
  await shell.openExternal(activateUrl(pending.userCode));
  return publish();
}

async function startTrial(): Promise<AccountState> {
  if (test) {
    test = 'trial';
    return publish();
  }
  if (!hasToken()) throw new Error('Sign in first.');
  notice = null;
  busy = true;
  publish();
  try {
    await fetchLicence(true);
  } finally {
    busy = false;
  }
  return publish();
}

async function signOut(): Promise<AccountState> {
  if (test) {
    test = 'signedOut';
    return publish();
  }
  stopSignIn();
  const identity = await readToken();
  forget();
  notice = null;
  // The account forgets this computer too; offline, it stays listed on ridestack.dev/account until removed there.
  if (identity) void rpc('app_device_sign_out', { p_device_token: identity.token }).catch(() => undefined);
  return publish();
}

function openPage(page: unknown): Promise<void> {
  if (page === 'account') return shell.openExternal(`${WEBSITE}/account`);
  if (page === 'pricing') return shell.openExternal(`${WEBSITE}/pricing`);
  if (page === 'activate' && signIn) return shell.openExternal(activateUrl(signIn.userCode));
  if (page === 'activate' && test === 'signingIn') return shell.openExternal(activateUrl('K7M2QX4P'));
  throw new Error('Not a page Ridestack opens.');
}

// ---------------------------------------------------------------- IPC and schedule

export function registerAccountIpc(): void {
  licence = test ? null : storedLicence();
  handle('account:get', () => state());
  handle('account:signIn', (_e, thenStartTrial: unknown) => startSignIn(thenStartTrial === true));
  handle('account:cancelSignIn', () => {
    if (test === 'signingIn') test = 'signedOut';
    stopSignIn();
    return publish();
  });
  handle('account:signOut', () => signOut());
  handle('account:refresh', () =>
    Date.now() - lastRefresh < REFRESH_AT_MOST_EVERY_MS ? Promise.resolve(publish()) : refresh(),
  );
  handle('account:startTrial', () => startTrial());
  handle('account:open', (_e, page: unknown) => openPage(page as AccountPage));
}

/** At start, then every 6 hours; whether Pro still applies is looked at every 15 minutes. */
export function startAccountChecks(): void {
  publish();
  void refresh();
  setInterval(() => void refresh(), REFRESH_EVERY_MS);
  setInterval(() => void publish(), EVALUATE_EVERY_MS);
}
