// Microsoft Entra ID accounts for Service Bus (feature `entra`): signing in through the
// default browser, the token cache encrypted with safeStorage, and the credential a
// ServiceBusProvider connects with. Tokens never leave main: the window gets user names.
//
// The sign-in is MSAL's authorization code flow with PKCE, on a loopback server Ridestack runs
// itself (127.0.0.1, a free port; the app registration's redirect is http://localhost), so
// Cancel and the 5-minute limit close it. Ridestack never opens the browser by itself: only
// signIn() does, and only the window calls it, after a click.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { BrowserWindow, shell } from 'electron';
import Store from 'electron-store';
import {
  CryptoProvider,
  InteractionRequiredAuthError,
  LogLevel,
  PublicClientApplication,
  type AccountInfo,
  type ICachePlugin,
} from '@azure/msal-node';
import type { AccessToken, TokenCredential } from '@azure/core-auth';
import { ENTRA_CLIENT_ID } from '../../shared/features';
import {
  AZURE_SQL_SCOPE,
  SERVICE_BUS_SCOPE,
  SIGN_IN_AUTHORITY,
  SIGN_IN_TIMEOUT_MS,
  entraCause,
  normalizeScope,
  tenantAuthority,
} from '../../shared/entra';
import type { EntraAccount, EntraState } from '../../shared/types';
import { decryptText, encryptText, initSecretBox } from '../services/secretBox';
import { EntraSignInNeeded } from './errors';
import { ENTRA_TEST, simulatedAccounts, simulatedSignIn, simulatedSignOut } from './simulated';

export const NOT_CONFIGURED = 'Microsoft Entra ID isn’t set up in this build of Ridestack yet.';

// The token cache (accounts, refresh tokens), serialized by MSAL and encrypted with the OS
// keystore. Without encryption it stays in memory: signing in again after a restart.
// Opened on first use: a build without the feature writes no entra.json.
let opened: Store<{ cache?: string }> | null = null;
const store = (): Store<{ cache?: string }> => (opened ??= new Store<{ cache?: string }>({ name: 'entra' }));
let cacheText: string | null = null;
let cacheRead: Promise<void> | null = null;

async function readCache(): Promise<void> {
  const sealed = store().get('cache');
  if (!sealed) return;
  try {
    await initSecretBox();
    cacheText = (await decryptText(sealed)).text;
  } catch {
    // Encrypted by another Windows account or computer: its sign-ins are of no use here.
    store().delete('cache');
  }
}

const cachePlugin: ICachePlugin = {
  async beforeCacheAccess(context) {
    cacheRead ??= readCache();
    await cacheRead;
    if (cacheText) context.tokenCache.deserialize(cacheText);
  },
  async afterCacheAccess(context) {
    if (!context.cacheHasChanged) return;
    cacheText = context.tokenCache.serialize();
    if (await initSecretBox()) store().set('cache', await encryptText(cacheText));
  },
};

let client: PublicClientApplication | null = null;

function msal(): PublicClientApplication {
  if (!ENTRA_CLIENT_ID) throw new Error(NOT_CONFIGURED);
  client ??= new PublicClientApplication({
    auth: { clientId: ENTRA_CLIENT_ID, authority: SIGN_IN_AUTHORITY },
    cache: { cachePlugin },
    // MSAL's own log carries user names: nothing of it is kept.
    system: { loggerOptions: { loggerCallback: () => undefined, piiLoggingEnabled: false, logLevel: LogLevel.Error } },
  });
  return client;
}

/** Accounts Microsoft asked to sign in again; cleared by a sign-in or a token that works. */
const signInNeeded = new Set<string>();
/**
 * What the last refused silent token asked for, by user name: the next sign-in of that account
 * asks Microsoft for it, so a permission the account never consented to (Azure SQL after Service
 * Bus) is consented in the browser, which a sign-in for Service Bus alone would never ask. A
 * missing consent (AADSTS65001) asks with prompt=consent: an account that already consented to the
 * app is never asked for a permission added since, even through its resource's /.default.
 */
const wanted = new Map<string, { scopes: string[]; tenant: string; consent: boolean }>();
/** The sign-in waiting in the browser: its page, opened again by a second click (a browser window behind the others). */
let signingIn: { cancel: (reason: Error) => void; url?: string } | null = null;
function rememberSignInPage(url: string): void {
  if (signingIn) signingIn.url = url;
}

/** One entry per account (MSAL may list a guest directory's profile on its own). */
async function cachedAccounts(): Promise<AccountInfo[]> {
  if (!ENTRA_CLIENT_ID) return [];
  const all = await msal().getTokenCache().getAllAccounts();
  const byId = new Map<string, AccountInfo>();
  for (const a of all) {
    const home = a.homeAccountId.split('.')[1];
    const kept = byId.get(a.homeAccountId);
    if (!kept || a.tenantId === home) byId.set(a.homeAccountId, a);
  }
  return [...byId.values()];
}

function toAccount(a: AccountInfo): EntraAccount {
  return {
    id: a.homeAccountId,
    username: a.username,
    name: a.name || undefined,
    homeTenantId: a.homeAccountId.split('.')[1] || a.tenantId,
    signInNeeded: signInNeeded.has(a.homeAccountId),
  };
}

export async function entraState(): Promise<EntraState> {
  if (ENTRA_TEST) return { configured: true, accounts: simulatedAccounts(), signingIn: signingIn !== null };
  const accounts = await cachedAccounts().catch(() => []);
  return {
    configured: !!ENTRA_CLIENT_ID,
    accounts: accounts.map(toAccount).sort((a, b) => a.username.localeCompare(b.username)),
    signingIn: signingIn !== null,
  };
}

let lastSent = '';

/** Tells the window when the accounts or their states changed. */
async function publish(): Promise<void> {
  const current = await entraState();
  const key = JSON.stringify(current);
  if (key === lastSent) return;
  lastSent = key;
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.webContents.isDestroyed()) window.webContents.send('entra:state', current);
  }
}

function markSignInNeeded(accountId: string, needed: boolean): void {
  const changed = needed ? !signInNeeded.has(accountId) : signInNeeded.has(accountId);
  if (!changed) return;
  if (needed) signInNeeded.add(accountId);
  else signInNeeded.delete(accountId);
  void publish();
}

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

/** The page the browser shows once Microsoft sent it back: plain text, nothing loaded. */
function landingPage(ok: boolean, detail?: string): string {
  const title = ok ? 'You’re signed in to Ridestack' : 'Ridestack couldn’t sign you in';
  const body = ok ? 'You can close this tab and go back to Ridestack.' : `Microsoft said: ${escapeHtml(detail ?? 'unknown error')}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${title}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:15vh auto;padding:0 24px;color:#242424}h1{font-size:24px;font-weight:600}@media (prefers-color-scheme:dark){body{background:#1f1f1f;color:#fff}}</style></head><body><h1>${title}</h1><p>${body}</p></body></html>`;
}

/**
 * Signs an account in through the default browser and returns it. `loginHint`: the account
 * to sign in again (its user name). `tenant`: a directory to sign in to (a guest directory that
 * asks for MFA), else the account's own. Rejects "Cancelled" after cancelSignIn(), and after
 * SIGN_IN_TIMEOUT_MS.
 */
export async function signIn(loginHint?: string, tenant?: string, resource?: 'sqlserver'): Promise<EntraAccount> {
  if (ENTRA_TEST) {
    signingIn = { cancel: () => undefined };
    void publish();
    try {
      return await simulatedSignIn(tenant);
    } finally {
      signingIn = null;
      void publish();
    }
  }
  const pca = msal();
  if (signingIn) {
    // Its page may be in a browser window behind the others: show it again. This call ends quietly
    // ("Cancelled"); the first one goes on and gives the account.
    if (signingIn.url) await shell.openExternal(signingIn.url);
    else throw new Error('A sign-in is already waiting in your browser: finish it, or cancel it.');
    throw new Error('Cancelled');
  }
  const crypto = new CryptoProvider();
  const { verifier, challenge } = await crypto.generatePkceCodes();
  const state = crypto.createNewGuid();

  const server = http.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const redirectUri = `http://localhost:${(server.address() as AddressInfo).port}`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const code = new Promise<string>((resolve, reject) => {
      signingIn = { cancel: reject };
      timer = setTimeout(() => reject(new Error('The sign-in took too long: start it again.')), SIGN_IN_TIMEOUT_MS);
      server.on('request', (req, res) => {
        const url = new URL(req.url ?? '/', redirectUri);
        // Only Microsoft's answer to this sign-in (its state) is read; anything else gets nothing.
        if (url.pathname !== '/' || url.searchParams.get('state') !== state) {
          res.writeHead(404).end();
          return;
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        const error = url.searchParams.get('error');
        const got = url.searchParams.get('code');
        if (error || !got) {
          const detail = url.searchParams.get('error_description') ?? error ?? 'no answer';
          res.end(landingPage(false, detail));
          reject(new Error(`${error ?? 'sign_in_failed'}: ${detail}`));
          return;
        }
        res.end(landingPage(true));
        resolve(got);
      });
    });
    // Unhandled until awaited below: a cancel before the browser opens must not crash.
    code.catch(() => undefined);
    void publish();
    const pending = loginHint ? wanted.get(loginHint.toLowerCase()) : undefined;
    const scope = resource === 'sqlserver' ? AZURE_SQL_SCOPE : undefined;
    const want = pending && (!scope || pending.scopes.includes(scope)) ? pending : undefined;
    const scopes = scope ? [scope] : want?.scopes ?? [SERVICE_BUS_SCOPE];
    const authority = tenant ? tenantAuthority(tenant) : want ? tenantAuthority(want.tenant) : undefined;
    const url = await pca.getAuthCodeUrl({
      authority,
      scopes,
      redirectUri,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      state,
      prompt: want?.consent ? 'consent' : loginHint ? undefined : 'select_account',
      loginHint,
    });
    rememberSignInPage(url);
    await shell.openExternal(url);
    const result = await pca.acquireTokenByCode({
      authority,
      code: await code,
      redirectUri,
      scopes,
      codeVerifier: verifier,
    });
    if (!result.account) throw new Error('Microsoft didn’t say which account signed in.');
    signInNeeded.delete(result.account.homeAccountId);
    wanted.delete(result.account.username.toLowerCase());
    return toAccount(result.account);
  } finally {
    clearTimeout(timer);
    signingIn = null;
    server.closeAllConnections();
    server.close();
    void publish();
  }
}

export function cancelSignIn(): void {
  signingIn?.cancel(new Error('Cancelled'));
}

/** Forgets an account on this computer (its tokens); its connections stay and ask to sign in again. */
export async function signOut(accountId: string): Promise<void> {
  if (ENTRA_TEST) {
    simulatedSignOut();
    await publish();
    return;
  }
  if (ENTRA_CLIENT_ID) {
    const cache = msal().getTokenCache();
    const accounts = await cache.getAllAccounts();
    for (const account of accounts) {
      if (account.homeAccountId === accountId) await cache.removeAccount(account);
    }
    if ((await cache.getAllAccounts()).length === 0) {
      cacheText = null;
      store().delete('cache');
    }
  }
  signInNeeded.delete(accountId);
  await publish();
}

/**
 * The credential a Service Bus client connects with: the account's token for the namespace's
 * directory, renewed silently. When Microsoft wants the user, it throws EntraSignInNeeded and
 * the account shows "Sign in needed": it never opens the browser itself. `flagAccount: false`
 * (a guest directory read for the start page's list) throws without marking the account: the
 * list shows that directory locked, the account's own still works.
 */
export function entraCredential(accountId: string, tenant: string, options: { flagAccount?: boolean } = {}): TokenCredential {
  const flag = options.flagAccount !== false;
  return {
    async getToken(scopes: string | string[]): Promise<AccessToken> {
      const pca = msal();
      const account = (await cachedAccounts()).find((a) => a.homeAccountId === accountId);
      if (!account) {
        if (flag) markSignInNeeded(accountId, true);
        throw new EntraSignInNeeded('Ridestack holds no sign-in for this account any more: sign in again.', accountId);
      }
      try {
        const result = await pca.acquireTokenSilent({
          account,
          scopes: (Array.isArray(scopes) ? scopes : [scopes]).map(normalizeScope),
          authority: tenantAuthority(tenant),
        });
        if (flag) markSignInNeeded(accountId, false);
        return { token: result.accessToken, expiresOnTimestamp: result.expiresOn?.getTime() ?? Date.now() + 5 * 60_000 };
      } catch (err) {
        if (err instanceof InteractionRequiredAuthError) {
          if (flag) markSignInNeeded(accountId, true);
          wanted.set(account.username.toLowerCase(), {
            scopes: (Array.isArray(scopes) ? scopes : [scopes]).map(normalizeScope),
            tenant,
            consent: /AADSTS65001\b/.test(`${err.errorMessage} ${err.message}`),
          });
          const lead = entraCause(`${err.errorMessage} ${err.message}`)?.lead ?? 'Your sign-in has expired.';
          throw new EntraSignInNeeded(`${lead} Sign in again as ${account.username}.`, accountId, { cause: err });
        }
        throw err;
      }
    },
  };
}
