// Azure Resource Manager for Entra ID connections: what an account's role assignments allow on
// a namespace or a storage account, and what ARM answers about namespaces, storage accounts,
// queues, topics and subscriptions. Pure, shared by main and the renderer, tested on its own
// (tests/azure.test.mjs): imports types only.
import type { AzureNamespace, AzureSqlServer, AzureStorageAccount, EntityCounts, RoleAccess, StorageRoleAccess } from './types';

/** The token scope of Azure Resource Manager (management.azure.com). */
export const ARM_SCOPE = 'https://management.azure.com/.default';
export const ARM_ORIGIN = 'https://management.azure.com';

/** API versions Ridestack reads with. */
export const ARM_VERSIONS = {
  tenants: '2022-12-01',
  subscriptions: '2022-12-01',
  serviceBus: '2021-11-01',
  permissions: '2022-04-01',
  storage: '2023-05-01',
  sql: '2023-08-01',
  postgres: '2024-08-01',
} as const;

/** What the permissions API answers for the caller on a scope (Microsoft.Authorization/permissions). */
export interface AzurePermission {
  actions?: string[];
  notActions?: string[];
  dataActions?: string[];
  notDataActions?: string[];
}

/** The operations Ridestack needs, as Azure names them. */
export const SB_OPERATIONS = {
  receive: 'Microsoft.ServiceBus/namespaces/messages/receive/action',
  send: 'Microsoft.ServiceBus/namespaces/messages/send/action',
  /** Data Owner (Microsoft.ServiceBus/*) covers it; the data roles don't: creating and editing entities. */
  manage: 'Microsoft.ServiceBus/namespaces/queues/write',
  listQueues: 'Microsoft.ServiceBus/namespaces/queues/read',
} as const;

/** An Azure action pattern ("Microsoft.ServiceBus/*\/receive/action") as a case-insensitive test. */
function matches(pattern: string, operation: string): boolean {
  const re = new RegExp(`^${pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i');
  return re.test(operation);
}

/** Whether one of the permission sets grants an operation (actions, or dataActions with `data`). */
export function permits(permissions: readonly AzurePermission[], operation: string, data: boolean): boolean {
  return permissions.some((p) => {
    const granted = (data ? p.dataActions : p.actions) ?? [];
    const denied = (data ? p.notDataActions : p.notActions) ?? [];
    return granted.some((g) => matches(g, operation)) && !denied.some((d) => matches(d, operation));
  });
}

/**
 * What the roles allow on a namespace. Listing: Service Bus's own API when the account can
 * manage it (Data Owner), else Resource Manager when it may read the queues there (Reader, and
 * the data roles, which grant the read of queues, topics and subscriptions), else neither.
 */
export function roleAccess(permissions: readonly AzurePermission[]): RoleAccess {
  const manage = permits(permissions, SB_OPERATIONS.manage, true);
  return {
    receive: permits(permissions, SB_OPERATIONS.receive, true),
    send: permits(permissions, SB_OPERATIONS.send, true),
    manage,
    listing: manage ? 'serviceBus' : permits(permissions, SB_OPERATIONS.listQueues, false) ? 'resourceManager' : 'none',
  };
}

/** The role an operation takes, for the reason of a greyed command. */
export const ROLE_FOR = {
  receive: 'Azure Service Bus Data Receiver',
  send: 'Azure Service Bus Data Sender',
  manage: 'Azure Service Bus Data Owner',
} as const;

/** A namespace's resource ID: "/subscriptions/…/resourceGroups/…/providers/Microsoft.ServiceBus/namespaces/<name>". */
const RESOURCE_ID = /^\/subscriptions\/[0-9a-f-]{36}\/resourceGroups\/[-\w._()]{1,90}\/providers\/Microsoft\.ServiceBus\/namespaces\/[a-z0-9-]{6,50}$/i;

export function isNamespaceResourceId(value: string): boolean {
  return RESOURCE_ID.test(value);
}

/** Counts as ARM gives them (countDetails of a queue, topic or subscription). */
export function armCounts(details: unknown): EntityCounts | undefined {
  if (!details || typeof details !== 'object') return undefined;
  const d = details as Record<string, unknown>;
  const n = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  return {
    active: n(d.activeMessageCount),
    deadLetter: n(d.deadLetterMessageCount),
    transferDeadLetter: n(d.transferDeadLetterMessageCount),
    scheduled: n(d.scheduledMessageCount),
  };
}

/** A namespace from ARM's list, or null when it isn't one of the public cloud's. */
export function armNamespace(value: unknown): AzureNamespace | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as { id?: unknown; name?: unknown; location?: unknown; sku?: { name?: unknown }; properties?: { serviceBusEndpoint?: unknown } };
  if (typeof v.id !== 'string' || typeof v.name !== 'string' || !isNamespaceResourceId(v.id)) return null;
  let fqdn = `${v.name.toLowerCase()}.servicebus.windows.net`;
  if (typeof v.properties?.serviceBusEndpoint === 'string') {
    try {
      fqdn = new URL(v.properties.serviceBusEndpoint).hostname.toLowerCase();
    } catch {
      // Keep the name's address.
    }
  }
  if (!fqdn.endsWith('.servicebus.windows.net')) return null;
  return {
    name: v.name,
    fqdn,
    resourceId: v.id,
    location: typeof v.location === 'string' ? v.location : '',
    sku: typeof v.sku?.name === 'string' ? v.sku.name : undefined,
  };
}

/** The token scope of Azure Storage's data plane (queues). */
export const STORAGE_SCOPE = 'https://storage.azure.com/.default';

/** The queue operations Ridestack needs, as Azure names them (Azure Queue Storage's data actions). */
export const QUEUE_OPERATIONS = {
  list: 'Microsoft.Storage/storageAccounts/queueServices/queues/read',
  manage: 'Microsoft.Storage/storageAccounts/queueServices/queues/write',
  peek: 'Microsoft.Storage/storageAccounts/queueServices/queues/messages/read',
  add: 'Microsoft.Storage/storageAccounts/queueServices/queues/messages/add/action',
  /** Get Messages and Delete Message. */
  process: 'Microsoft.Storage/storageAccounts/queueServices/queues/messages/process/action',
  /** Update Message: what makes a received message visible again at once. */
  write: 'Microsoft.Storage/storageAccounts/queueServices/queues/messages/write',
  /** Clear Messages. */
  clear: 'Microsoft.Storage/storageAccounts/queueServices/queues/messages/delete',
} as const;

/** The roles a Queue Storage operation takes, for the reason of a greyed command. */
export const STORAGE_ROLES = {
  receive: 'Storage Queue Data Message Processor',
  send: 'Storage Queue Data Message Sender',
  manage: 'Storage Queue Data Contributor',
  purge: 'Storage Queue Data Contributor',
  on: 'storage account',
} as const;

/**
 * What the roles allow on a storage account's queues. Listing them is an action the queue data
 * roles all grant; peeking is Data Reader; sending, Message Sender; receiving and deleting,
 * Message Processor; giving back at once (Update Message) and clearing, Data Contributor.
 */
export function storageRoleAccess(permissions: readonly AzurePermission[]): RoleAccess {
  const listed = permits(permissions, QUEUE_OPERATIONS.list, false) || permits(permissions, QUEUE_OPERATIONS.peek, true);
  return {
    receive: permits(permissions, QUEUE_OPERATIONS.process, true),
    send: permits(permissions, QUEUE_OPERATIONS.add, true),
    manage: permits(permissions, QUEUE_OPERATIONS.manage, false),
    listing: listed ? 'serviceBus' : 'none',
    purge: permits(permissions, QUEUE_OPERATIONS.clear, true),
    giveBack: permits(permissions, QUEUE_OPERATIONS.write, true),
    roles: { ...STORAGE_ROLES },
  };
}

/** Azure Blob Storage data actions for Storage Explorer RBAC checks. */
export const BLOB_OPERATIONS = {
  listContainers: 'Microsoft.Storage/storageAccounts/blobServices/containers/read',
  manageContainers: 'Microsoft.Storage/storageAccounts/blobServices/containers/write',
  readBlob: 'Microsoft.Storage/storageAccounts/blobServices/containers/blobs/read',
  writeBlob: 'Microsoft.Storage/storageAccounts/blobServices/containers/blobs/write',
  deleteBlob: 'Microsoft.Storage/storageAccounts/blobServices/containers/blobs/delete',
} as const;

export function blobRoleAccess(permissions: readonly AzurePermission[]): StorageRoleAccess {
  return {
    list: permits(permissions, BLOB_OPERATIONS.listContainers, false) || permits(permissions, BLOB_OPERATIONS.readBlob, true),
    read: permits(permissions, BLOB_OPERATIONS.readBlob, true),
    write: permits(permissions, BLOB_OPERATIONS.writeBlob, true),
    delete: permits(permissions, BLOB_OPERATIONS.deleteBlob, true),
  };
}

/** The roles Storage Explorer's actions take, for the picker's keys and a greyed command. */
export const BLOB_ROLES = {
  receive: 'Storage Blob Data Reader',
  send: 'Storage Blob Data Contributor',
  manage: 'Storage Blob Data Contributor',
  purge: 'Storage Blob Data Contributor',
  on: 'storage account',
} as const;

/**
 * A storage account's blob roles as the picker's three keys (decision 2A: a storage account opens
 * as one connection, blobs first): Read blobs, Write them, Manage (delete blobs and containers).
 */
export function blobPickerAccess(b: StorageRoleAccess): RoleAccess {
  return {
    receive: b.read,
    send: b.write,
    manage: b.delete,
    listing: b.list ? 'serviceBus' : 'none',
    roles: { ...BLOB_ROLES },
  };
}

/** Azure Table Storage data actions: reading and changing entities. */
export const TABLE_OPERATIONS = {
  read: 'Microsoft.Storage/storageAccounts/tableServices/tables/entities/read',
  write: 'Microsoft.Storage/storageAccounts/tableServices/tables/entities/write',
  delete: 'Microsoft.Storage/storageAccounts/tableServices/tables/entities/delete',
} as const;

/** Reading a storage account's keys: Owner, Contributor, Storage Account Contributor, Reader and Data Access. */
export const STORAGE_LIST_KEYS = 'Microsoft.Storage/storageAccounts/listKeys/action';

/** What Ridestack does with a storage account's data: blobs, tables and queues, read and changed. */
const STORAGE_DATA_OPERATIONS = [
  BLOB_OPERATIONS.readBlob,
  BLOB_OPERATIONS.writeBlob,
  BLOB_OPERATIONS.deleteBlob,
  TABLE_OPERATIONS.read,
  TABLE_OPERATIONS.write,
  TABLE_OPERATIONS.delete,
  QUEUE_OPERATIONS.peek,
  QUEUE_OPERATIONS.add,
  QUEUE_OPERATIONS.process,
  QUEUE_OPERATIONS.write,
  QUEUE_OPERATIONS.clear,
];

/**
 * Whether an Entra ID account opens a storage account with the account's key rather than its own
 * token, as the Azure portal and Azure Storage Explorer do: when its data roles don't cover what
 * Ridestack does there (blobs, tables and queues, read and changed) but its roles let it read the
 * keys (a Contributor without any Storage … Data role). The account may still refuse its keys:
 * `storageKeyAccepted`.
 */
export function storageKeyWanted(permissions: readonly AzurePermission[]): boolean {
  if (!permits(permissions, STORAGE_LIST_KEYS, false)) return false;
  return !STORAGE_DATA_OPERATIONS.every((operation) => permits(permissions, operation, true));
}

/** Whether a storage account, as Resource Manager describes it, accepts its keys (unset: it does). */
export function storageKeyAccepted(account: unknown): boolean {
  const properties = (account as { properties?: { allowSharedKeyAccess?: unknown } } | null)?.properties;
  return properties?.allowSharedKeyAccess !== false;
}

/** The key of a listKeys answer that Ridestack opens the account with: the first with full rights. */
export function armStorageKey(answer: unknown): string | null {
  const keys = (answer as { keys?: unknown } | null)?.keys;
  if (!Array.isArray(keys)) return null;
  for (const item of keys) {
    const k = item as { value?: unknown; permissions?: unknown } | null;
    if (typeof k?.value !== 'string' || !k.value) continue;
    if (typeof k.permissions === 'string' && k.permissions.toLowerCase() !== 'full') continue;
    return k.value;
  }
  return null;
}

/**
 * What an account opened with its key may do: everything its key allows, which is all of it (the
 * environment's rules still apply). `roles` names what would be needed without the key.
 */
export function keyRoleAccess(roles: NonNullable<RoleAccess['roles']>): RoleAccess {
  return { receive: true, send: true, manage: true, listing: 'serviceBus', purge: true, giveBack: true, roles: { ...roles }, viaKey: true };
}

/** A storage account's resource ID: "/subscriptions/…/resourceGroups/…/providers/Microsoft.Storage/storageAccounts/<name>". */
const STORAGE_RESOURCE_ID = /^\/subscriptions\/[0-9a-f-]{36}\/resourceGroups\/[-\w._()]{1,90}\/providers\/Microsoft\.Storage\/storageAccounts\/[a-z0-9]{3,24}$/i;

export function isStorageAccountResourceId(value: string): boolean {
  return STORAGE_RESOURCE_ID.test(value);
}

function httpsEndpoint(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' ? `https://${u.hostname.toLowerCase()}` : undefined;
  } catch {
    return undefined;
  }
}

/** A storage account from ARM's list, or null when it has neither queue nor blob endpoint. */
export function armStorageAccount(value: unknown): AzureStorageAccount | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as {
    id?: unknown;
    name?: unknown;
    location?: unknown;
    kind?: unknown;
    properties?: { primaryEndpoints?: { queue?: unknown; blob?: unknown; table?: unknown } };
  };
  if (typeof v.id !== 'string' || typeof v.name !== 'string' || !isStorageAccountResourceId(v.id)) return null;
  const endpoints = v.properties?.primaryEndpoints;
  const queueEndpoint = httpsEndpoint(endpoints?.queue);
  const blobEndpoint = httpsEndpoint(endpoints?.blob);
  const tableEndpoint = httpsEndpoint(endpoints?.table);
  if (!queueEndpoint && !blobEndpoint) return null;
  return {
    name: v.name.toLowerCase(),
    queueEndpoint: queueEndpoint ?? '',
    ...(blobEndpoint ? { blobEndpoint } : {}),
    ...(tableEndpoint ? { tableEndpoint } : {}),
    resourceId: v.id,
    location: typeof v.location === 'string' ? v.location : '',
    kind: typeof v.kind === 'string' ? v.kind : undefined,
  };
}

/** The resource ID of an Azure SQL logical server or a PostgreSQL flexible server. */
export function isSqlServerResourceId(id: string): boolean {
  return /^\/subscriptions\/[^/]+\/resourceGroups\/[^/]+\/providers\/Microsoft\.(Sql\/servers|DBforPostgreSQL\/flexibleServers)\/[^/]+$/i.test(id);
}

/** Databases nobody opens: SQL Server's master, PostgreSQL's maintenance ones. */
const SYSTEM_DATABASES = new Set(['master', 'azure_maintenance', 'azure_sys']);

/**
 * An Azure SQL server (Microsoft.Sql/servers) or a PostgreSQL flexible server
 * (Microsoft.DBforPostgreSQL/flexibleServers) as Resource Manager lists it; null when it isn't one.
 */
export function armSqlServer(value: unknown, engine: AzureSqlServer['engine']): AzureSqlServer | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as {
    id?: unknown;
    name?: unknown;
    location?: unknown;
    properties?: {
      fullyQualifiedDomainName?: unknown;
      version?: unknown;
      administrators?: { login?: unknown; azureADOnlyAuthentication?: unknown };
      authConfig?: { activeDirectoryAuth?: unknown; passwordAuth?: unknown };
    };
  };
  if (typeof v.id !== 'string' || typeof v.name !== 'string' || !isSqlServerResourceId(v.id)) return null;
  const p = v.properties ?? {};
  const fqdn = typeof p.fullyQualifiedDomainName === 'string' ? p.fullyQualifiedDomainName.toLowerCase() : '';
  if (!fqdn) return null;
  const server: AzureSqlServer = { engine, name: v.name.toLowerCase(), fqdn, resourceId: v.id, location: typeof v.location === 'string' ? v.location : '' };
  if (typeof p.version === 'string' && p.version) server.version = p.version;
  if (engine === 'sqlserver') {
    if (typeof p.administrators?.login === 'string') server.entraAdmin = p.administrators.login;
    if (p.administrators?.azureADOnlyAuthentication === true) server.entraOnly = true;
  } else {
    const ad = p.authConfig?.activeDirectoryAuth;
    if (ad === 'Disabled') server.entra = false;
    if (ad === 'Enabled' && p.authConfig?.passwordAuth === 'Disabled') server.entraOnly = true;
  }
  return server;
}

/** A server's database names from Resource Manager's list, without the system ones, sorted. */
export function armDatabaseNames(values: readonly unknown[]): string[] {
  return values
    .map((d) => (d && typeof d === 'object' ? (d as { name?: unknown }).name : undefined))
    .filter((n): n is string => typeof n === 'string' && !SYSTEM_DATABASES.has(n.toLowerCase()))
    .sort((a, b) => a.localeCompare(b));
}

/** The next page of an ARM list, only when it stays on Resource Manager. */
export function armNextLink(page: unknown): string | null {
  const next = (page as { nextLink?: unknown } | null)?.nextLink;
  if (typeof next !== 'string') return null;
  try {
    const u = new URL(next);
    return u.origin === ARM_ORIGIN ? u.pathname + u.search : null;
  } catch {
    return null;
  }
}
