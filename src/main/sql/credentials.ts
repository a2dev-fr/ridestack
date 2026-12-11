// Entra ID tokens for SQL Server's other authentications (SSMS's list): a service principal,
// the managed identity of the Azure machine Ridestack runs on, the default chain (environment,
// Azure CLI, Azure Developer CLI, Azure PowerShell, then managed identity), an Entra user's
// password, and Entra Integrated (the account Windows is signed in with, `integrated.ts`).
// Each gives a TokenSource the drivers send as the login's access token, kept until five
// minutes before it ends (the CLIs would otherwise run once per connection).
import {
  AzureCliCredential,
  AzureDeveloperCliCredential,
  AzurePowerShellCredential,
  ClientCertificateCredential,
  ClientSecretCredential,
  EnvironmentCredential,
  ManagedIdentityCredential,
  UsernamePasswordCredential,
  type AccessToken,
  type TokenCredential,
} from '@azure/identity';
import { ENTRA_CLIENT_ID } from '../../shared/features';
import type { SqlSecret } from '../../shared/types';
import { BrokerError } from '../brokers/engine/errors';
import type { TokenSource } from './driver';
import { integratedToken } from './winauth';

/** The scope of Azure SQL's tokens. */
const SQLSERVER_SCOPE = 'https://database.windows.net/.default';

/** Who a token signs in as, read from its claims (never checked: the server checks it). */
export interface TokenIdentity {
  /** A user's name (upn), or an app's (its client ID). */
  name: string;
  /** The object ID of the user or the service principal. */
  objectId?: string;
  app: boolean;
  /** For the default chain: which credential answered. */
  source?: string;
}

/** The claims of a JWT, without checking its signature. */
export function tokenIdentity(token: string, source?: string): TokenIdentity | null {
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const claims = JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')) as Record<string, unknown>;
    const s = (k: string): string | undefined => (typeof claims[k] === 'string' ? (claims[k] as string) : undefined);
    const user = s('upn') ?? s('unique_name') ?? s('preferred_username') ?? s('email');
    const app = !user && s('idtyp') !== 'user';
    const name = user ?? s('app_displayname') ?? s('appid') ?? s('azp') ?? s('oid');
    if (!name) return null;
    return { name, objectId: s('oid'), app, ...(source ? { source } : {}) };
  } catch {
    return null;
  }
}

/** A credential that says its name when it answers (the default chain's). */
class Named implements TokenCredential {
  constructor(
    readonly name: string,
    private readonly inner: TokenCredential,
  ) {}
  getToken(scopes: string | string[]): Promise<AccessToken | null> {
    return this.inner.getToken(scopes);
  }
}

/** The default chain, each tried in turn; managed identity last, so a desktop doesn't wait for Azure's metadata endpoint first. */
async function defaultChain(tenantId: string | undefined): Promise<{ token: AccessToken; source: string }> {
  const t = tenantId ? { tenantId } : {};
  const chain = [
    new Named('environment variables', new EnvironmentCredential()),
    new Named('Azure CLI', new AzureCliCredential(t)),
    new Named('Azure Developer CLI', new AzureDeveloperCliCredential(t)),
    new Named('Azure PowerShell', new AzurePowerShellCredential(t)),
    new Named('managed identity', new ManagedIdentityCredential()),
  ];
  const tried: string[] = [];
  for (const c of chain) {
    try {
      const token = await c.getToken(SQLSERVER_SCOPE);
      if (token) return { token, source: c.name };
    } catch (e) {
      tried.push(`${c.name}: ${firstLine((e as Error)?.message)}`);
    }
  }
  throw new BrokerError(`No credential of the default chain answered.\n${tried.join('\n')}\nSign in with “az login”, “azd auth login” or Connect-AzAccount, or set AZURE_CLIENT_ID, AZURE_TENANT_ID and AZURE_CLIENT_SECRET.`, 'auth');
}

const firstLine = (text: string | undefined): string => (text ?? 'refused').split(/\r?\n/)[0].slice(0, 300);

/** How a SQL Server secret gets its token, or nothing for the authentications that send no token. */
function credentialOf(secret: SqlSecret): (() => Promise<{ token: AccessToken; source?: string }>) | null {
  if (secret.broker !== 'sqlserver') return null;
  const once = (c: TokenCredential) => async () => {
    const token = await c.getToken(SQLSERVER_SCOPE);
    if (!token) throw new BrokerError('Microsoft Entra ID gave no token for the database.', 'auth');
    return { token };
  };
  switch (secret.auth) {
    case 'entra-sp': {
      if (!secret.tenantId || !secret.clientId) return null;
      return secret.clientCertificate
        ? once(new ClientCertificateCredential(secret.tenantId, secret.clientId, { certificate: secret.clientCertificate }))
        : once(new ClientSecretCredential(secret.tenantId, secret.clientId, secret.clientSecret ?? ''));
    }
    case 'entra-mi': {
      const mi = secret.clientId ? new ManagedIdentityCredential({ clientId: secret.clientId }) : new ManagedIdentityCredential();
      const get = once(mi);
      return async () => {
        try {
          return await get();
        } catch (e) {
          throw new BrokerError(
            `No managed identity answered: one exists only on an Azure machine (a VM, a Dev Box, a container) with an identity given to it. ${firstLine((e as Error)?.message)}`,
            'auth',
            { cause: e },
          );
        }
      };
    }
    case 'entra-default':
      return () => defaultChain(secret.tenantId);
    case 'entra-password': {
      if (!ENTRA_CLIENT_ID) throw new BrokerError('Microsoft Entra ID isn’t set up in this build of Ridestack.', 'auth');
      return once(new UsernamePasswordCredential(secret.tenantId || 'organizations', ENTRA_CLIENT_ID, secret.user ?? '', secret.password ?? ''));
    }
    case 'entra-integrated':
      return async () => {
        const t = await integratedToken(SQLSERVER_SCOPE, { tenantId: secret.tenantId, username: secret.username });
        return { token: { token: t.token, expiresOnTimestamp: t.expiresOnTimestamp }, source: 'Windows' };
      };
    default:
      return null;
  }
}

/** The tokens of a secret's authentication, kept until five minutes before they end; undefined when it sends none. */
export function sqlTokenSource(secret: SqlSecret): (TokenSource & { identity: () => TokenIdentity | null }) | undefined {
  const get = credentialOf(secret);
  if (!get) return undefined;
  let kept: { token: AccessToken; source?: string } | null = null;
  let pending: Promise<{ token: AccessToken; source?: string }> | null = null;
  const source = async (): Promise<string> => {
    if (kept && kept.token.expiresOnTimestamp - Date.now() > 5 * 60_000) return kept.token.token;
    pending ??= get().finally(() => {
      pending = null;
    });
    kept = await pending;
    return kept.token.token;
  };
  return Object.assign(source, { identity: () => (kept ? tokenIdentity(kept.token.token, kept.source) : null) });
}
