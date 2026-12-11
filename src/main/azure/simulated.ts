// A simulated Microsoft Entra ID for dev builds (RIDESTACK_ENTRA_TEST=signedIn|signInNeeded|
// signedOut): an account, its directories and namespaces and their roles, without Microsoft or
// Azure, so the start page's sign-in and list can be seen and tested. Never in a packaged build;
// connecting with the simulated account fails (it has no token).
import { app } from 'electron';
import type { AzureDirectory, AzureSqlServer, AzureStorageAccount, EntraAccount, RoleAccess } from '../../shared/types';
import { STORAGE_ROLES } from '../../shared/azure';

export const ENTRA_TEST = app.isPackaged ? undefined : process.env.RIDESTACK_ENTRA_TEST;

const HOME = '72f988bf-86f1-41af-91ab-2d7cd011db47';
const SUB = '0b1f6471-1bf0-4dda-aec3-111122223333';

let signedIn = ENTRA_TEST === 'signedIn' || ENTRA_TEST === 'signInNeeded';
let needed = ENTRA_TEST === 'signInNeeded';

export function simulatedAccounts(): EntraAccount[] {
  return signedIn
    ? [{ id: `simulated.${HOME}`, username: 'sam@contoso.com', name: 'Sam Taylor', homeTenantId: HOME, signInNeeded: needed }]
    : [];
}

/** Fabrikam, the guest directory, asks for MFA until signed in to it. */
let guestUnlocked = false;

export async function simulatedSignIn(tenant?: string): Promise<EntraAccount> {
  await new Promise((r) => setTimeout(r, 1500));
  signedIn = true;
  needed = false;
  if (tenant === GUEST) guestUnlocked = true;
  return simulatedAccounts()[0];
}

export function simulatedSignOut(): void {
  signedIn = false;
  guestUnlocked = false;
}

const ns = (sub: string, rg: string, name: string, location: string, sku: string) => ({
  name,
  fqdn: `${name}.servicebus.windows.net`,
  resourceId: `/subscriptions/${sub}/resourceGroups/${rg}/providers/Microsoft.ServiceBus/namespaces/${name}`,
  location,
  sku,
});

const sa = (sub: string, rg: string, name: string, location: string, blobOnly = false): AzureStorageAccount => ({
  name,
  // A blob-only account (BlockBlobStorage) gives no queue service.
  queueEndpoint: blobOnly ? '' : `https://${name}.queue.core.windows.net`,
  blobEndpoint: `https://${name}.blob.core.windows.net`,
  ...(blobOnly ? {} : { tableEndpoint: `https://${name}.table.core.windows.net` }),
  resourceId: `/subscriptions/${sub}/resourceGroups/${rg}/providers/Microsoft.Storage/storageAccounts/${name}`,
  location,
  kind: blobOnly ? 'BlockBlobStorage' : 'StorageV2',
});

const sql = (sub: string, rg: string, name: string, location: string, databases: string[], engine: AzureSqlServer['engine'] = 'sqlserver'): AzureSqlServer => ({
  engine,
  name,
  fqdn: engine === 'sqlserver' ? `${name}.database.windows.net` : `${name}.postgres.database.azure.com`,
  resourceId: `/subscriptions/${sub}/resourceGroups/${rg}/providers/${engine === 'sqlserver' ? 'Microsoft.Sql/servers' : 'Microsoft.DBforPostgreSQL/flexibleServers'}/${name}`,
  location,
  databases,
  ...(engine === 'sqlserver' ? { entraAdmin: 'SQL Admins' } : {}),
});

const GUEST = 'fabrikam.onmicrosoft.com';
const GUEST_SUB = '9a7c1e55-2b3d-4c8e-9f10-777788889999';

/** The directories, read one by one (simulatedDirectory) as the start page asks. */
export function simulatedTenants(): AzureDirectory[] {
  return simulatedDirectories().map((d) => ({ tenantId: d.tenantId, name: d.name, domain: d.domain, subscriptions: [] }));
}

/** One directory, after a while (Contoso quickly, Fabrikam slower). */
export async function simulatedDirectory(tenantId: string): Promise<AzureDirectory> {
  await new Promise((r) => setTimeout(r, tenantId === HOME ? 700 : 1400));
  const directory = simulatedDirectories().find((d) => d.tenantId === tenantId);
  if (!directory) throw new Error('No such directory.');
  return directory;
}

function simulatedDirectories(): AzureDirectory[] {
  return [
    {
      tenantId: HOME,
      name: 'Contoso',
      domain: 'contoso.onmicrosoft.com',
      subscriptions: [
        {
          id: SUB,
          name: 'Contoso Production',
          namespaces: [
            ns(SUB, 'rg-messaging-prod', 'contoso-prod', 'westeurope', 'Premium'),
            ns(SUB, 'rg-payments', 'contoso-payments-prod', 'northeurope', 'Standard'),
          ],
          storageAccounts: [sa(SUB, 'rg-functions-prod', 'contosofnprod', 'westeurope'), sa(SUB, 'rg-data', 'contosoarchive', 'westeurope', true)],
          sqlServers: [sql(SUB, 'rg-data', 'contoso-sql-prod', 'westeurope', ['Orders', 'Billing', 'Inventory'])],
        },
        {
          id: '5d2e8c11-7f3a-4b9e-a0c4-444455556666',
          name: 'Contoso Dev & Test',
          namespaces: [
            ns('5d2e8c11-7f3a-4b9e-a0c4-444455556666', 'rg-dev', 'contoso-dev', 'westeurope', 'Standard'),
            ns('5d2e8c11-7f3a-4b9e-a0c4-444455556666', 'rg-dev', 'contoso-test', 'westeurope', 'Basic'),
          ],
          storageAccounts: [sa('5d2e8c11-7f3a-4b9e-a0c4-444455556666', 'rg-dev', 'contosofndev', 'westeurope')],
          sqlServers: [
            sql('5d2e8c11-7f3a-4b9e-a0c4-444455556666', 'rg-dev', 'contoso-sql-dev', 'westeurope', ['Orders']),
            sql('5d2e8c11-7f3a-4b9e-a0c4-444455556666', 'rg-dev', 'contoso-pg-dev', 'westeurope', ['analytics', 'postgres'], 'postgres'),
          ],
        },
      ],
    },
    {
      tenantId: GUEST,
      name: 'Fabrikam',
      domain: GUEST,
      ...(guestUnlocked
        ? {
            subscriptions: [
              {
                id: GUEST_SUB,
                name: 'Fabrikam Partners',
                namespaces: [ns(GUEST_SUB, 'rg-partners', 'fabrikam-orders', 'francecentral', 'Standard')],
                storageAccounts: [],
              },
            ],
          }
        : {
            subscriptions: [],
            error: 'Fabrikam asks you to confirm with MFA again. Sign in again as sam@contoso.com.',
            signInNeeded: true,
          }),
    },
  ];
}

/** Roles by name: -prod Reader + Data Receiver, payments Reader + Data Sender, -dev Data Owner, -test Reader. */
export function simulatedAccess(resourceId: string): RoleAccess {
  // Storage accounts: ...prod Data Reader + Message Sender, ...dev Data Contributor.
  if (/\/storageAccounts\//i.test(resourceId)) {
    const contributor = /dev$/.test(resourceId);
    return {
      receive: contributor,
      send: true,
      manage: contributor,
      listing: 'serviceBus',
      purge: contributor,
      giveBack: contributor,
      roles: { ...STORAGE_ROLES },
    };
  }
  if (/fabrikam-orders$/.test(resourceId)) return { receive: true, send: true, manage: false, listing: 'resourceManager' };
  if (/payments/.test(resourceId)) return { receive: false, send: true, manage: false, listing: 'resourceManager' };
  if (/-prod$/.test(resourceId)) return { receive: true, send: false, manage: false, listing: 'resourceManager' };
  if (/-dev$/.test(resourceId)) return { receive: true, send: true, manage: true, listing: 'serviceBus' };
  return { receive: false, send: false, manage: false, listing: 'resourceManager' };
}
