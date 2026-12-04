// Azure Resource Manager for Entra ID connections (feature `entra`): the directories,
// subscriptions and Service Bus namespaces an account sees (the start page's list), what its
// roles allow on a namespace, and the namespace's queues, topics and subscriptions with their
// counts, read there when Service Bus's own admin API refuses the account (Reader, data roles),
// and a storage account's key, when the account's roles give it and no data role (`storageKey`).
// Read only: Ridestack changes nothing through Resource Manager.
import type { AzureDirectory, AzureSqlServer, AzureStorageAccount, AzureSubscription, EntityCounts, RoleAccess, StorageRoleAccess } from '../../shared/types';
import {
  ARM_ORIGIN,
  ARM_SCOPE,
  ARM_VERSIONS,
  armCounts,
  armDatabaseNames,
  armNamespace,
  armSqlServer,
  armNextLink,
  armStorageAccount,
  armStorageKey,
  blobRoleAccess,
  isNamespaceResourceId,
  isSqlServerResourceId,
  isStorageAccountResourceId,
  roleAccess,
  storageKeyAccepted,
  storageKeyWanted,
  storageRoleAccess,
  type AzurePermission,
} from '../../shared/azure';
import { FEATURE_QUEUE_STORAGE, FEATURE_SQL, FEATURE_STORAGE_EXPLORER } from '../../shared/features';
import { BrokerError } from '../brokers/engine/errors';
import type { ErrorCode } from '../../shared/errors';
import { entraCredential } from './entra';
import { EntraSignInNeeded } from './errors';
import { ENTRA_TEST, simulatedAccess, simulatedDirectory, simulatedTenants } from './simulated';

const TIMEOUT_MS = 20_000;
/** Directories and subscriptions read for the start page's list, at most. */
const MAX_DIRECTORIES = 20;
const MAX_SUBSCRIPTIONS = 50;

/** A refusal or failure of Resource Manager, classified by its HTTP status. */
export class ArmError extends BrokerError {
  constructor(
    message: string,
    readonly status: number,
    code: ErrorCode,
  ) {
    super(message, code);
    this.name = 'ArmError';
  }
}

function codeOfStatus(status: number): ErrorCode {
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'notFound';
  if (status === 429 || status === 503) return 'busy';
  if (status === 408 || status === 504) return 'timeout';
  return 'refused';
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * One GET on Resource Manager as the account, in a directory; tried again once when throttled.
 * `flagAccount: false`: a token Microsoft refuses there doesn't mark the account "sign in needed".
 * `post`: an action that reads (listKeys), never one that changes anything.
 */
async function armGet<T>(accountId: string, tenant: string, path: string, flagAccount = true, post = false): Promise<T> {
  const access = await entraCredential(accountId, tenant, { flagAccount }).getToken(ARM_SCOPE);
  if (!access) throw new ArmError('No token for Azure Resource Manager.', 401, 'auth');
  const token = access.token;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${ARM_ORIGIN}${path}`, {
      method: post ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) return (await res.json()) as T;
    if (res.status === 429 && attempt === 0) {
      const wait = Math.min(Number(res.headers.get('retry-after')) || 2, 10);
      await sleep(wait * 1000);
      continue;
    }
    let message = `Azure Resource Manager answered ${res.status}.`;
    try {
      const body = (await res.json()) as { error?: { code?: string; message?: string } };
      if (body.error?.message) message = `${body.error.code ? `${body.error.code}: ` : ''}${body.error.message}`;
    } catch {
      // No JSON body: the status says it.
    }
    throw new ArmError(message, res.status, codeOfStatus(res.status));
  }
}

/** The items of a list, page by page (nextLink, on Resource Manager only). */
async function* armPages<T>(accountId: string, tenant: string, path: string, flagAccount = true): AsyncGenerator<T[]> {
  let next: string | null = path;
  while (next) {
    const page: { value?: T[] } = await armGet(accountId, tenant, next, flagAccount);
    yield page.value ?? [];
    next = armNextLink(page);
  }
}

async function armList<T>(accountId: string, tenant: string, path: string, max = Infinity, flagAccount = true): Promise<T[]> {
  const all: T[] = [];
  for await (const page of armPages<T>(accountId, tenant, path, flagAccount)) {
    all.push(...page);
    if (all.length >= max) return all.slice(0, max);
  }
  return all;
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Runs at most `limit` of the tasks at once. */
async function inTurns<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const worker = async (): Promise<void> => {
    while (i < items.length) {
      const at = i++;
      out[at] = await run(items[at]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

interface ArmTenant {
  tenantId: string;
  displayName?: string;
  defaultDomain?: string;
}

interface ArmSubscriptionItem {
  subscriptionId: string;
  displayName?: string;
  state?: string;
  tenantId?: string;
}

/**
 * The directories an account belongs to, without their subscriptions yet: the start page reads
 * each one with readDirectory, and shows it as soon as it comes.
 */
export async function listTenants(accountId: string, homeTenantId: string): Promise<AzureDirectory[]> {
  if (ENTRA_TEST) return new Promise((r) => setTimeout(() => r(simulatedTenants()), 300));
  const tenants = await armList<ArmTenant>(accountId, homeTenantId, `/tenants?api-version=${ARM_VERSIONS.tenants}`, MAX_DIRECTORIES);
  return tenants
    .map((t) => ({ tenantId: t.tenantId, name: t.displayName || t.defaultDomain || t.tenantId, domain: t.defaultDomain, subscriptions: [] }))
    .sort((a, b) => (a.tenantId === homeTenantId ? -1 : b.tenantId === homeTenantId ? 1 : a.name.localeCompare(b.name)));
}

/**
 * A directory's subscriptions and the Service Bus namespaces (and, with Azure Queue Storage, the
 * storage accounts) the account may read there. A subscription that can't be read says why,
 * without failing the rest; a directory that can't be read says why, and whether signing in to
 * it again would help (`signInNeeded`: a guest directory asking for MFA). A guest directory
 * never marks the account "sign in needed".
 */
export async function readDirectory(
  accountId: string,
  homeTenantId: string,
  tenant: Pick<AzureDirectory, 'tenantId' | 'name' | 'domain'>,
): Promise<AzureDirectory> {
  if (ENTRA_TEST) return simulatedDirectory(tenant.tenantId);
  const own = tenant.tenantId === homeTenantId;
  const directory: AzureDirectory = { tenantId: tenant.tenantId, name: tenant.name, domain: tenant.domain, subscriptions: [] };
  try {
    const subs = await armList<ArmSubscriptionItem>(
      accountId,
      tenant.tenantId,
      `/subscriptions?api-version=${ARM_VERSIONS.subscriptions}`,
      MAX_SUBSCRIPTIONS,
      own,
    );
    directory.subscriptions = await inTurns(
      subs.filter((s) => s.state !== 'Disabled' && (!s.tenantId || s.tenantId === tenant.tenantId)),
      4,
      async (s): Promise<AzureSubscription> => {
        const subscription: AzureSubscription = { id: s.subscriptionId, name: s.displayName || s.subscriptionId, namespaces: [] };
        try {
          const items = await armList<unknown>(
            accountId,
            tenant.tenantId,
            `/subscriptions/${encodeURIComponent(s.subscriptionId)}/providers/Microsoft.ServiceBus/namespaces?api-version=${ARM_VERSIONS.serviceBus}`,
            Infinity,
            own,
          );
          subscription.namespaces = items
            .map(armNamespace)
            .filter((n) => n !== null)
            .sort((a, b) => a.name.localeCompare(b.name));
        } catch (err) {
          subscription.error = errorText(err);
        }
        // Azure Queue Storage / Storage Explorer: the storage accounts beside the namespaces.
        if (FEATURE_QUEUE_STORAGE || FEATURE_STORAGE_EXPLORER) {
          try {
            const accounts = await armList<unknown>(
              accountId,
              tenant.tenantId,
              `/subscriptions/${encodeURIComponent(s.subscriptionId)}/providers/Microsoft.Storage/storageAccounts?api-version=${ARM_VERSIONS.storage}`,
              Infinity,
              own,
            );
            subscription.storageAccounts = accounts
              .map(armStorageAccount)
              // Without Storage Explorer, an account is opened for its queues: one without them isn't shown.
              .filter((a): a is AzureStorageAccount => a !== null && (FEATURE_STORAGE_EXPLORER || !!a.queueEndpoint))
              .sort((a, b) => a.name.localeCompare(b.name));
          } catch {
            // Not readable here: the namespaces still show.
            subscription.storageAccounts = [];
          }
        }
        // The SQL explorer: Azure SQL servers and PostgreSQL flexible servers, with their databases.
        if (FEATURE_SQL) subscription.sqlServers = await readSqlServers(accountId, tenant.tenantId, s.subscriptionId, own);
        return subscription;
      },
    );
  } catch (err) {
    directory.error = errorText(err);
    if (err instanceof EntraSignInNeeded) directory.signInNeeded = true;
  }
  return directory;
}

/**
 * A subscription's SQL servers and their databases (each server's list read four at a time; one
 * that can't be read keeps its card, without databases). Not readable at all: none.
 */
async function readSqlServers(accountId: string, tenant: string, subscriptionId: string, flagAccount: boolean): Promise<AzureSqlServer[]> {
  const sub = `/subscriptions/${encodeURIComponent(subscriptionId)}/providers`;
  const kinds: { engine: AzureSqlServer['engine']; path: string; version: string }[] = [
    { engine: 'sqlserver', path: `${sub}/Microsoft.Sql/servers`, version: ARM_VERSIONS.sql },
    { engine: 'postgres', path: `${sub}/Microsoft.DBforPostgreSQL/flexibleServers`, version: ARM_VERSIONS.postgres },
  ];
  const servers: AzureSqlServer[] = [];
  for (const k of kinds) {
    try {
      const items = await armList<unknown>(accountId, tenant, `${k.path}?api-version=${k.version}`, Infinity, flagAccount);
      for (const item of items) {
        const server = armSqlServer(item, k.engine);
        if (server) servers.push(server);
      }
    } catch {
      // Not readable here (no provider registered, no right): the rest still shows.
    }
  }
  await inTurns(servers, 4, async (server) => {
    const version = server.engine === 'sqlserver' ? ARM_VERSIONS.sql : ARM_VERSIONS.postgres;
    try {
      server.databases = armDatabaseNames(await armList<unknown>(accountId, tenant, `${server.resourceId}/databases?api-version=${version}`, 500, flagAccount));
    } catch {
      // The server shows; its tree lists the databases once connected.
    }
  });
  return servers.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Lists an Azure SQL or PostgreSQL server's databases through Resource Manager for the connection
 * wizard when Entra ID sign-in can't enter `master` / `postgres` directly.
 */
export async function armDatabasesForServer(
  accountId: string,
  tenantId: string,
  engine: 'sqlserver' | 'postgres',
  host: string,
  resourceId?: string,
): Promise<string[] | undefined> {
  const fqdn = host.trim().toLowerCase();
  if (!fqdn && !resourceId) return undefined;
  if (ENTRA_TEST) {
    let dir: AzureDirectory | undefined;
    try {
      dir = await simulatedDirectory(tenantId);
    } catch {
      const first = simulatedTenants()[0];
      if (first) dir = await simulatedDirectory(first.tenantId).catch(() => undefined);
    }
    if (!dir) return undefined;
    for (const sub of dir.subscriptions) {
      const match = (sub.sqlServers ?? []).find(
        (s) =>
          s.engine === engine &&
          (s.fqdn.toLowerCase() === fqdn || (resourceId && s.resourceId.toLowerCase() === resourceId.toLowerCase())),
      );
      if (match?.databases) return [...match.databases].sort((a, b) => a.localeCompare(b));
    }
    return undefined;
  }
  const version = engine === 'sqlserver' ? ARM_VERSIONS.sql : ARM_VERSIONS.postgres;
  try {
    if (resourceId && isSqlServerResourceId(resourceId)) {
      const items = await armList<unknown>(accountId, tenantId, `${resourceId}/databases?api-version=${version}`, 500, false);
      return armDatabaseNames(items);
    }
    const subs = await armList<ArmSubscriptionItem>(
      accountId,
      tenantId,
      `/subscriptions?api-version=${ARM_VERSIONS.subscriptions}`,
      MAX_SUBSCRIPTIONS,
      false,
    );
    const active = subs.filter((s) => s.state !== 'Disabled' && (!s.tenantId || s.tenantId === tenantId));
    let foundId: string | undefined;
    await inTurns(active, 4, async (s) => {
      if (foundId) return;
      const path = `/subscriptions/${encodeURIComponent(s.subscriptionId)}/providers/${
        engine === 'sqlserver' ? 'Microsoft.Sql/servers' : 'Microsoft.DBforPostgreSQL/flexibleServers'
      }?api-version=${version}`;
      try {
        const items = await armList<unknown>(accountId, tenantId, path, Infinity, false);
        for (const item of items) {
          const server = armSqlServer(item, engine);
          if (server && server.fqdn.toLowerCase() === fqdn) {
            foundId = server.resourceId;
            return;
          }
        }
      } catch {
        // Subscription unreadable: continue checking the others.
      }
    });
    if (!foundId) return undefined;
    const items = await armList<unknown>(accountId, tenantId, `${foundId}/databases?api-version=${version}`, 500, false);
    return armDatabaseNames(items);
  } catch {
    return undefined;
  }
}

/** What the account's roles allow on a storage account. */
export interface StorageRoles {
  /** On its queues (Azure Queue Storage). */
  queues: RoleAccess;
  /** On its blobs (Azure Storage Explorer). */
  blobs: StorageRoleAccess;
  /**
   * Ridestack opens it with its key (`storageKey`): no data role covers what it does there, the
   * roles let it read the keys, and the account accepts them.
   */
  viaKey: boolean;
}

/** What the account's roles allow on a storage account, and whether it opens with its key. */
export async function storageRoles(accountId: string, tenant: string, resourceId: string): Promise<StorageRoles> {
  if (!isStorageAccountResourceId(resourceId)) throw new Error('This is not the resource ID of a storage account.');
  if (ENTRA_TEST) return { queues: simulatedAccess(resourceId), blobs: { read: true, write: true, delete: true, list: true }, viaKey: false };
  const permissions = await armList<AzurePermission>(
    accountId,
    tenant,
    `${resourceId}/providers/Microsoft.Authorization/permissions?api-version=${ARM_VERSIONS.permissions}`,
  );
  let viaKey = storageKeyWanted(permissions);
  if (viaKey) {
    // An account whose admins turned keys off (Entra ID only) would refuse it: its token then.
    viaKey = await armGet<unknown>(accountId, tenant, `${resourceId}?api-version=${ARM_VERSIONS.storage}`).then(storageKeyAccepted, () => true);
  }
  return { queues: storageRoleAccess(permissions), blobs: blobRoleAccess(permissions), viaKey };
}

/**
 * The storage account's key, read through Resource Manager as the account (listKeys: Owner,
 * Contributor, Storage Account Contributor). Kept in memory by the connection that asked, never
 * saved, logged or sent to the window; an error never holds the answer.
 */
export async function storageKey(accountId: string, tenant: string, resourceId: string): Promise<string> {
  if (!isStorageAccountResourceId(resourceId)) throw new Error('This is not the resource ID of a storage account.');
  const answer = await armGet<unknown>(accountId, tenant, `${resourceId}/listKeys?api-version=${ARM_VERSIONS.storage}`, true, true);
  const key = armStorageKey(answer);
  if (!key) throw new ArmError('Azure Resource Manager gave no key with full rights for this storage account.', 404, 'notFound');
  return key;
}

/** What the account's roles allow on a namespace (Microsoft.Authorization/permissions of the caller). */
export async function namespaceAccess(accountId: string, tenant: string, resourceId: string): Promise<RoleAccess> {
  if (!isNamespaceResourceId(resourceId)) throw new Error('This is not the resource ID of a Service Bus namespace.');
  if (ENTRA_TEST) return simulatedAccess(resourceId);
  const permissions = await armList<AzurePermission>(
    accountId,
    tenant,
    `${resourceId}/providers/Microsoft.Authorization/permissions?api-version=${ARM_VERSIONS.permissions}`,
  );
  return roleAccess(permissions);
}

/** A queue, topic or subscription as Resource Manager lists it. */
export interface ArmEntity {
  name: string;
  counts?: EntityCounts;
  properties: Record<string, unknown>;
}

function toEntity(value: unknown): ArmEntity | null {
  const v = value as { name?: unknown; properties?: Record<string, unknown> } | null;
  if (!v || typeof v.name !== 'string') return null;
  const properties = v.properties ?? {};
  return { name: v.name, counts: armCounts(properties.countDetails), properties };
}

/**
 * One namespace read through Resource Manager, as the account: the sidebar's lists, counts and
 * properties. Reader grants it, and so do the data roles (they include the read of queues,
 * topics and subscriptions).
 */
export class ArmNamespaceReader {
  constructor(
    private readonly accountId: string,
    private readonly tenant: string,
    private readonly resourceId: string,
  ) {
    if (!isNamespaceResourceId(resourceId)) throw new Error('This is not the resource ID of a Service Bus namespace.');
  }

  private path(rest: string): string {
    const sep = rest.includes('?') ? '&' : '?';
    return `${this.resourceId}${rest}${sep}api-version=${ARM_VERSIONS.serviceBus}`;
  }

  private async *entities(rest: string): AsyncGenerator<ArmEntity[]> {
    for await (const page of armPages<unknown>(this.accountId, this.tenant, this.path(rest))) {
      yield page.map(toEntity).filter((e) => e !== null);
    }
  }

  queues(): AsyncGenerator<ArmEntity[]> {
    return this.entities('/queues');
  }

  topics(): AsyncGenerator<ArmEntity[]> {
    return this.entities('/topics');
  }

  async subscriptions(topic: string): Promise<ArmEntity[]> {
    const all: ArmEntity[] = [];
    for await (const page of this.entities(`/topics/${encodeURIComponent(topic)}/subscriptions`)) all.push(...page);
    return all;
  }

  private async one(rest: string): Promise<ArmEntity> {
    const entity = toEntity(await armGet(this.accountId, this.tenant, this.path(rest)));
    if (!entity) throw new ArmError('Azure Resource Manager gave no entity.', 404, 'notFound');
    return entity;
  }

  queue(name: string): Promise<ArmEntity> {
    return this.one(`/queues/${encodeURIComponent(name)}`);
  }

  topic(name: string): Promise<ArmEntity> {
    return this.one(`/topics/${encodeURIComponent(name)}`);
  }

  subscription(topic: string, name: string): Promise<ArmEntity> {
    return this.one(`/topics/${encodeURIComponent(topic)}/subscriptions/${encodeURIComponent(name)}`);
  }

  /** The namespace's tier (its SKU), when Reader lets it be read. */
  async tier(): Promise<'Basic' | 'Standard' | 'Premium' | undefined> {
    try {
      const ns = await armGet<{ sku?: { name?: string } }>(this.accountId, this.tenant, this.path(''));
      const sku = ns.sku?.name;
      return sku === 'Basic' || sku === 'Standard' || sku === 'Premium' ? sku : undefined;
    } catch {
      return undefined;
    }
  }
}
