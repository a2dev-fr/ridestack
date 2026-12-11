// The Entra ID picker's model (start page, Sign in with Microsoft Entra ID): the namespaces,
// storage accounts and SQL servers (with their databases) an account sees, as cards grouped by subscription, filtered, counted while
// the directories come in. Pure, tested (tests/azurePicker.test.mjs).
import type { AzureDirectory, AzureNamespace, AzureSqlServer, AzureStorageAccount, RoleAccess, SavedConnection } from './types';

export type PickerKind = 'servicebus' | 'queuestorage' | 'sqlserver' | 'postgres';

/** Whether a card is a SQL server (its access is the database's own, not Azure roles). */
export function isSqlKind(kind: PickerKind): kind is 'sqlserver' | 'postgres' {
  return kind === 'sqlserver' || kind === 'postgres';
}

/** A card: a Service Bus namespace, a storage account (its queues), or a SQL server (its databases). */
export interface PickerItem {
  /** Its resource ID in lower case: the card's key and the roles' cache key. */
  key: string;
  kind: PickerKind;
  name: string;
  /** "contoso.servicebus.windows.net", "contosofn.queue.core.windows.net". */
  host: string;
  resourceId: string;
  tenantId: string;
  directory: string;
  subscriptionId: string;
  subscription: string;
  /** "West Europe · Premium", "West Europe · storage queues". */
  meta: string;
  namespace?: AzureNamespace;
  storage?: AzureStorageAccount;
  sql?: AzureSqlServer;
}

/** One subscription's cards, under its name and its directory's. */
export interface PickerGroup {
  key: string;
  tenantId: string;
  directory: string;
  subscriptionId: string;
  subscription: string;
  items: PickerItem[];
  /** Why its namespaces couldn't be listed. */
  error?: string;
}

/** Above this many cards, they show as compact rows. */
export const COMPACT_ABOVE = 24;

const REGIONS: Record<string, string> = {
  westeurope: 'West Europe',
  northeurope: 'North Europe',
  francecentral: 'France Central',
  francesouth: 'France South',
  germanywestcentral: 'Germany West Central',
  germanynorth: 'Germany North',
  uksouth: 'UK South',
  ukwest: 'UK West',
  swedencentral: 'Sweden Central',
  switzerlandnorth: 'Switzerland North',
  switzerlandwest: 'Switzerland West',
  norwayeast: 'Norway East',
  italynorth: 'Italy North',
  polandcentral: 'Poland Central',
  spaincentral: 'Spain Central',
  eastus: 'East US',
  eastus2: 'East US 2',
  centralus: 'Central US',
  northcentralus: 'North Central US',
  southcentralus: 'South Central US',
  westcentralus: 'West Central US',
  westus: 'West US',
  westus2: 'West US 2',
  westus3: 'West US 3',
  canadacentral: 'Canada Central',
  canadaeast: 'Canada East',
  brazilsouth: 'Brazil South',
  eastasia: 'East Asia',
  southeastasia: 'Southeast Asia',
  japaneast: 'Japan East',
  japanwest: 'Japan West',
  koreacentral: 'Korea Central',
  centralindia: 'Central India',
  southindia: 'South India',
  australiaeast: 'Australia East',
  australiasoutheast: 'Australia Southeast',
  uaenorth: 'UAE North',
  southafricanorth: 'South Africa North',
  qatarcentral: 'Qatar Central',
  israelcentral: 'Israel Central',
};

/** An Azure location as the portal writes it: "westeurope" → "West Europe" (unknown ones as given). */
export function regionName(location: string): string {
  return REGIONS[location.toLowerCase().replace(/\s+/g, '')] ?? location;
}

/** What a storage account serves, for its card: "queues, blobs and tables". */
export function storageServices(a: Pick<AzureStorageAccount, 'queueEndpoint' | 'blobEndpoint' | 'tableEndpoint'>): string {
  const names = [a.queueEndpoint && 'queues', a.blobEndpoint && 'blobs', a.tableEndpoint && 'tables'].filter((n): n is string => !!n);
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

/** What a SQL server's card says: "West Europe · 3 databases · Entra ID only". */
export function sqlServerMeta(s: AzureSqlServer): string {
  const dbs = s.databases === undefined ? undefined : s.databases.length === 1 ? '1 database' : `${s.databases.length} databases`;
  const entra = s.entra === false ? 'no Entra ID sign-in' : s.entraOnly ? 'Entra ID only' : undefined;
  return [regionName(s.location), s.engine === 'postgres' ? 'PostgreSQL' : undefined, dbs, entra].filter(Boolean).join(' · ');
}

/** The directories read so far, as groups of cards: one per subscription that has some, or an error. */
export function pickerGroups(directories: readonly AzureDirectory[]): PickerGroup[] {
  const groups: PickerGroup[] = [];
  for (const d of directories) {
    for (const s of d.subscriptions) {
      const base = { tenantId: d.tenantId, directory: d.name, subscriptionId: s.id, subscription: s.name };
      const items: PickerItem[] = [
        ...s.namespaces.map(
          (n): PickerItem => ({
            ...base,
            key: n.resourceId.toLowerCase(),
            kind: 'servicebus',
            name: n.name,
            host: n.fqdn.toLowerCase(),
            resourceId: n.resourceId,
            meta: [regionName(n.location), n.sku].filter(Boolean).join(' · '),
            namespace: n,
          }),
        ),
        ...(s.storageAccounts ?? []).map(
          (a): PickerItem => ({
            ...base,
            key: a.resourceId.toLowerCase(),
            kind: 'queuestorage',
            name: a.name,
            // A blob-only account (no queue service) is named by its blobs' address.
            host: hostOf(a.queueEndpoint || a.blobEndpoint || ''),
            resourceId: a.resourceId,
            meta: [regionName(a.location), storageServices(a)].filter(Boolean).join(' · '),
            storage: a,
          }),
        ),
        ...(s.sqlServers ?? []).map(
          (q): PickerItem => ({
            ...base,
            key: q.resourceId.toLowerCase(),
            kind: q.engine,
            name: q.name,
            host: q.fqdn,
            resourceId: q.resourceId,
            meta: sqlServerMeta(q),
            sql: q,
          }),
        ),
      ];
      if (items.length > 0 || s.error) groups.push({ ...base, key: `${d.tenantId}/${s.id}`, items, ...(s.error ? { error: s.error } : {}) });
    }
  }
  return groups;
}

/** What the filter chips show: everything, one kind, or where the account may send. */
export type PickerFilter = 'all' | 'servicebus' | 'queuestorage' | 'sql' | 'send';

/**
 * The groups with only the cards the search (a part of the name or the address) and the chip
 * keep. `canSend` answers from the roles read so far (undefined: not read yet, left out).
 * A group left empty goes, and so does a group's error while searching.
 */
export function filterGroups(
  groups: readonly PickerGroup[],
  search: string,
  filter: PickerFilter,
  canSend: (item: PickerItem) => boolean | undefined = () => undefined,
): PickerGroup[] {
  const needle = search.trim().toLowerCase();
  const keep = (item: PickerItem): boolean => {
    if (needle && !item.name.toLowerCase().includes(needle) && !item.host.includes(needle)) return false;
    if (filter === 'servicebus' || filter === 'queuestorage') return item.kind === filter;
    if (filter === 'sql') return isSqlKind(item.kind);
    if (filter === 'send') return canSend(item) === true;
    return true;
  };
  return groups
    .map((g) => ({ ...g, items: g.items.filter(keep) }))
    .filter((g) => g.items.length > 0 || (!needle && filter === 'all' && !!g.error));
}

/** The cards of all the groups. */
export function pickerItems(groups: readonly PickerGroup[]): PickerItem[] {
  return groups.flatMap((g) => g.items);
}

/** What the discovery found so far: directories read, subscriptions, namespaces, storage accounts, SQL servers. */
export interface DiscoveryCounts {
  directories: number;
  subscriptions: number;
  namespaces: number;
  storageAccounts: number;
  sqlServers: number;
}

export function discoveryCounts(read: readonly AzureDirectory[]): DiscoveryCounts {
  const ok = read.filter((d) => !d.error);
  const subs = ok.flatMap((d) => d.subscriptions);
  return {
    directories: ok.length,
    subscriptions: subs.length,
    namespaces: subs.reduce((n, s) => n + s.namespaces.length, 0),
    storageAccounts: subs.reduce((n, s) => n + (s.storageAccounts?.length ?? 0), 0),
    sqlServers: subs.reduce((n, s) => n + (s.sqlServers?.length ?? 0), 0),
  };
}

/** The three keys a card shows: read (and change messages), send, manage. */
export type RoleKey = 'read' | 'send' | 'manage';

export function roleKeys(access: RoleAccess): Record<RoleKey, boolean> {
  return { read: access.receive, send: access.send, manage: access.manage };
}

/** The card a pasted or typed address names, if the account sees it. */
export function itemByHost(groups: readonly PickerGroup[], host: string): PickerItem | undefined {
  const h = host.trim().toLowerCase();
  return h ? pickerItems(groups).find((i) => i.host === h) : undefined;
}

// ─── The start page (Entra ID ahead of connection strings) ─────────────────

/** A saved connection to Azure itself (Service Bus or Queue Storage in Azure's cloud), not an emulator. */
export function isAzureConnection(c: Pick<SavedConnection, 'broker' | 'endpoint' | 'local'>): boolean {
  if (c.local) return false;
  const host = (c.endpoint ?? '').toLowerCase();
  if (c.broker === 'servicebus') return host.endsWith('.servicebus.windows.net');
  if (c.broker === 'queuestorage') return host.endsWith('.queue.core.windows.net');
  return false;
}

/** The saved connections to Azure that hold a key (a connection string, a SAS): not an Entra ID account's. */
export function azureKeyConnections<C extends Pick<SavedConnection, 'broker' | 'endpoint' | 'local' | 'account'>>(
  connections: readonly C[],
): C[] {
  return connections.filter((c) => !c.account && isAzureConnection(c));
}

/** The cards no saved connection opens yet (same kind, same address; SQL servers stay visible if any listed database is not saved yet). */
export function unsavedItems(
  items: readonly PickerItem[],
  connections: readonly Pick<SavedConnection, 'broker' | 'endpoint' | 'database'>[],
): PickerItem[] {
  const savedNonSql = new Set<string>();
  const sqlByHost = new Map<string, Set<string>>();
  for (const c of connections) {
    const host = (c.endpoint ?? '').toLowerCase();
    if (c.broker === 'sqlserver' || c.broker === 'postgres') {
      const key = `${c.broker}|${host}`;
      let dbs = sqlByHost.get(key);
      if (!dbs) {
        dbs = new Set<string>();
        sqlByHost.set(key, dbs);
      }
      dbs.add((c.database ?? '').toLowerCase());
    } else {
      savedNonSql.add(`${c.broker}|${host}`);
    }
  }
  return items.filter((i) => {
    const key = `${i.kind}|${i.host}`;
    if (!isSqlKind(i.kind)) return !savedNonSql.has(key);
    const savedDbs = sqlByHost.get(key);
    if (!savedDbs) return true;
    // A server-default connection (empty database) opens the whole server.
    if (savedDbs.has('')) return false;
    const listed = i.sql?.databases;
    if (!listed || listed.length === 0) return false;
    return listed.some((db) => !savedDbs.has(db.toLowerCase()));
  });
}

/** The start page's invitation: how many of the saved connections hold an Azure key. */
export function keyInviteText(keys: number, total: number): string {
  const lead =
    keys === 1
      ? total === 1
        ? 'Your connection holds an Azure key.'
        : 'One of your connections holds an Azure key.'
      : keys === total
        ? `Your ${keys} connections hold Azure keys.`
        : `${keys} of your connections hold Azure keys.`;
  return `${lead} With your Azure account, Ridestack needs none.`;
}
