import { handle } from './handle';
import { cancelSignIn, entraState, signIn, signOut } from '../azure/entra';
import { listTenants, namespaceAccess, readDirectory, storageRoles } from '../azure/arm';
import { BLOB_ROLES, STORAGE_ROLES, blobPickerAccess, isStorageAccountResourceId, keyRoleAccess } from '../../shared/azure';
import { FEATURE_STORAGE_EXPLORER } from '../../shared/features';
import { cleanTenant } from '../../shared/entra';

const text = (value: unknown, max = 400): string => (typeof value === 'string' && value.length <= max ? value : '');

async function signedInAccount(accountId: unknown) {
  const id = text(accountId);
  const account = (await entraState()).accounts.find((a) => a.id === id);
  if (!account) throw new Error('This account is no longer signed in.');
  return account;
}

/** Settings › Azure accounts and the sign-ins of the start page and the connection form. */
export function registerEntraIpc(): void {
  // The start page's list: the account's directories, then each one's subscriptions and namespaces.
  handle('entra:directories', async (_e, accountId: unknown) => {
    const account = await signedInAccount(accountId);
    return listTenants(account.id, account.homeTenantId);
  });
  handle('entra:directory', async (_e, accountId: unknown, tenantId: unknown) => {
    const account = await signedInAccount(accountId);
    const tenant = cleanTenant(text(tenantId));
    if (!tenant) throw new Error('No directory given.');
    // The window keeps the directory's name from entra:directories; Microsoft refuses a directory the account isn't in.
    return readDirectory(account.id, account.homeTenantId, { tenantId: tenant, name: tenant });
  });
  handle('entra:access', (_e, accountId: unknown, tenantId: unknown, resourceId: unknown) => {
    const tenant = cleanTenant(text(tenantId));
    if (!tenant) throw new Error('No directory given.');
    const id = text(resourceId);
    // A storage account (its blobs with Storage Explorer, else its queues) or a Service Bus namespace.
    if (!isStorageAccountResourceId(id)) return namespaceAccess(text(accountId), tenant, id);
    // Opened with its key, a storage account allows everything (its roles let Ridestack read it).
    return storageRoles(text(accountId), tenant, id).then((r) => {
      if (FEATURE_STORAGE_EXPLORER) return r.viaKey ? keyRoleAccess(BLOB_ROLES) : blobPickerAccess(r.blobs);
      return r.viaKey ? keyRoleAccess(STORAGE_ROLES) : r.queues;
    });
  });
  handle('entra:state', () => entraState());
  handle('entra:signIn', (_e, loginHint: unknown, tenantId: unknown, resource: unknown) =>
    signIn(
      typeof loginHint === 'string' && loginHint.length <= 320 ? loginHint : undefined,
      cleanTenant(text(tenantId)) ?? undefined,
      resource === 'sqlserver' ? resource : undefined,
    ),
  );
  handle('entra:cancelSignIn', () => cancelSignIn());
  handle('entra:signOut', async (_e, accountId: unknown) => {
    if (typeof accountId === 'string') await signOut(accountId);
  });
}
