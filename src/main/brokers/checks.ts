// The checks of a connection being added or edited, run step by step while
// the user types (design D4, D21). Each says what worked, or what failed and
// what to try. Nothing is saved, read or sent: logins and listings only.
import type { ConnectionCheck, ConnectionCheckStep, ConnectionSecret, EntityKind, RoleAccess, ServiceBusEntraSecret } from '../../shared/types';
import { SIGN_IN_NEEDED, entraCause } from '../../shared/entra';
import { EntraSignInNeeded } from '../azure/errors';
import { checkActiveMq, checkRabbitMq } from './otherChecks';
import { createProvider } from './registry';
import { StorageService } from '../storage/StorageService';
import { FEATURE_STORAGE_EXPLORER } from '../../shared/features';
import { errorMessage } from './engine/util';
import { BrokerError } from './engine/errors';
import { codeOf, inventory, plural } from './checkHelpers';

function rolesSentence(access: RoleAccess): string {
  const can: string[] = [];
  const cannot: string[] = [];
  (access.receive ? can : cannot).push('read, purge and move to dead-letter');
  (access.send ? can : cannot).push('send');
  (access.manage ? can : cannot).push('create entities');
  if (cannot.length === 0) return 'Your roles allow everything Ridestack does.';
  if (can.length === 0) return `Your roles let you see the namespace, not ${cannot.join(', ')}.`;
  return `You can ${can.join(', ')}; not ${cannot.join(', nor ')}.`;
}

/** A Service Bus namespace with an Entra ID account: signed in, then what the account's roles list. */
async function serviceBusEntra(step: ConnectionCheckStep, secret: ServiceBusEntraSecret): Promise<ConnectionCheck> {
  const namespace = secret.namespace;
  const provider = createProvider('servicebus');
  try {
    await provider.connect(secret);
    const out: { kind: EntityKind; count: number }[] = [];
    for (const section of provider.info().sections) {
      let count = 0;
      for await (const batch of provider.streamEntities(section.kind)) count += batch.length;
      out.push({ kind: section.kind, count });
    }
    const access = provider.info().capabilities.access;
    if (step === 'login') {
      return {
        step,
        state: 'ok',
        title: `Signed in as ${secret.username}`,
        detail: access ? rolesSentence(access) : `${namespace} answered · directory ${secret.tenantId}`,
      };
    }
    return {
      step,
      state: 'ok',
      title: `Found ${out.map((f) => plural(f.count, f.kind)).join(' and ')}`,
      detail: access?.listing === 'resourceManager' ? 'Through Azure Resource Manager: your roles don’t let Service Bus list them.' : undefined,
    };
  } catch (err) {
    const text = errorMessage(err);
    if (err instanceof EntraSignInNeeded || (err as Error)?.name === SIGN_IN_NEEDED) {
      return { step, state: 'fail', title: `Sign in again as ${secret.username}`, detail: text };
    }
    const cause = entraCause(text);
    if (cause) return { step, state: 'fail', title: cause.lead, detail: text };
    if (codeOf(err) === 'ENOTFOUND') return { step, state: 'fail', title: `${namespace} can’t be found`, detail: 'Check the namespace’s name.' };
    // Ridestack's own words (no resource ID to list through Resource Manager) say what to do.
    if (err instanceof BrokerError && err.code === 'auth') {
      return { step, state: 'fail', title: step === 'login' ? `Signed in as ${secret.username}, but the list was refused` : 'Your roles can’t list the entities', detail: text };
    }
    if (/401|403|unauthori[sz]ed|claim|not authorized/i.test(text)) {
      return {
        step,
        state: 'fail',
        title: step === 'login' ? `${secret.username} has no role on this namespace` : 'Your roles can’t list the entities',
        detail:
          'Ask an Azure admin for a role on the namespace: Azure Service Bus Data Receiver to read, Data Sender to send, Reader to see its list.',
      };
    }
    if (step === 'inventory') return { step, state: 'fail', title: 'Couldn’t list the entities', detail: text };
    return { step, state: 'fail', title: 'The namespace didn’t answer', detail: text };
  } finally {
    await provider.dispose().catch(() => undefined);
  }
}

async function serviceBus(step: ConnectionCheckStep, secret: Extract<ConnectionSecret, { broker: 'servicebus' }>): Promise<ConnectionCheck> {
  if (secret.auth === 'entra') return serviceBusEntra(step, secret);
  const namespace = /Endpoint=sb:\/\/([^/;]+)/i.exec(secret.connectionString)?.[1] ?? 'the namespace';
  const keyName = /SharedAccessKeyName\s*=\s*([^;]+)/i.exec(secret.connectionString)?.[1]?.trim();
  try {
    const found = await inventory(secret);
    if (step === 'login') {
      return { step, state: 'ok', title: 'Namespace answered', detail: `${namespace}${keyName ? ` · key ${keyName}` : ''}` };
    }
    return { step, state: 'ok', title: `Found ${found.map((f) => plural(f.count, f.kind)).join(' and ')}` };
  } catch (err) {
    const text = errorMessage(err);
    if (step === 'inventory') return { step, state: 'fail', title: 'Couldn’t list the entities', detail: text };
    if (codeOf(err) === 'ENOTFOUND') return { step, state: 'fail', title: `${namespace} can’t be found`, detail: 'Check the namespace name in the connection string.' };
    if (/401|unauthori[sz]ed|claim|sharedaccess/i.test(text)) {
      return {
        step,
        state: 'fail',
        title: 'The key was refused',
        detail: 'Ridestack lists queues and topics, which needs a policy with the Manage right. Check the key, or copy the connection string of such a policy.',
      };
    }
    return { step, state: 'fail', title: 'The namespace didn’t answer', detail: text };
  }
}

function storageRefusal(err: unknown, who: string): { title: string; detail: string } | null {
  const code = (err as { code?: unknown })?.code;
  const text = errorMessage(err);
  if (code === 'KeyBasedAuthenticationNotPermitted') {
    return { title: 'Key access is turned off on this account', detail: 'Its admins allow Microsoft Entra ID only: open it with an Azure account.' };
  }
  if (code === 'AuthenticationFailed') return { title: `The ${who} was refused`, detail: 'Check it, or copy the connection string again from the account’s Access keys.' };
  if (code === 'AuthorizationPermissionMismatch' || code === 'AuthorizationFailure' || code === 'AuthorizationResourceTypeMismatch') {
    return {
      title: `The ${who} can’t list the queues`,
      detail: 'Ridestack lists the account’s queues: a SAS needs the queue service, the service resource type and the list right; an Azure account, a Storage Queue Data role.',
    };
  }
  if (/ENOTFOUND|getaddrinfo/i.test(text)) return { title: 'This storage account can’t be found', detail: 'Check the account’s name in the connection string.' };
  if (/ECONNREFUSED/i.test(text)) return { title: 'Nothing answers at this address', detail: 'Azurite: start it (dev/brokers, profile queuestorage), on port 10001.' };
  return null;
}

/** Azure Queue Storage: the account answers, then its queues are listed. */
async function queueStorage(step: ConnectionCheckStep, secret: Extract<ConnectionSecret, { broker: 'queuestorage' }>): Promise<ConnectionCheck> {
  const provider = createProvider('queuestorage');
  const who = secret.auth === 'entra' ? 'Azure account' : /SharedAccessSignature|[?&]sig=/i.test(secret.connectionString) ? 'SAS' : 'key';
  try {
    await provider.connect(secret);
    const access = provider.info().capabilities.access;
    if (step === 'login') {
      const name = provider.displayName() ?? 'The account';
      const user = secret.auth === 'entra' ? `Signed in as ${secret.username}` : `${name} answered`;
      return { step, state: 'ok', title: user, detail: access ? storageRolesSentence(access) : provider.info().about?.endpoints[0]?.value };
    }
    let count = 0;
    let deadLetters = 0;
    for await (const batch of provider.streamEntities('queue')) {
      count += batch.length;
      deadLetters += batch.filter((n) => (n.counts?.deadLetter ?? 0) > 0).length;
    }
    return {
      step,
      state: 'ok',
      title: `Found ${plural(count, 'queue')}`,
      detail: deadLetters > 0 ? `${plural(deadLetters, 'queue')} with dead letters from Azure Functions` : undefined,
    };
  } catch (err) {
    const text = errorMessage(err);
    if (err instanceof EntraSignInNeeded || (err as Error)?.name === SIGN_IN_NEEDED) {
      return { step, state: 'fail', title: secret.auth === 'entra' ? `Sign in again as ${secret.username}` : 'Sign in again', detail: text };
    }
    const refusal = storageRefusal(err, who);
    if (refusal) return { step, state: 'fail', ...refusal };
    if (step === 'inventory') return { step, state: 'fail', title: 'Couldn’t list the queues', detail: text };
    return { step, state: 'fail', title: 'The storage account didn’t answer', detail: text };
  } finally {
    await provider.dispose().catch(() => undefined);
  }
}

/** What a storage account's roles (or a SAS's rights) allow, in a sentence. */
function storageRolesSentence(access: RoleAccess): string {
  const can: string[] = ['read the first messages'];
  const cannot: string[] = [];
  (access.send ? can : cannot).push('send');
  (access.receive ? can : cannot).push('read the rest, delete and resubmit');
  (access.purge ? can : cannot).push('purge');
  if (cannot.length === 0) return 'Everything Ridestack does is allowed.';
  return `You can ${can.join(', ')}; not ${cannot.join(', nor ')}.`;
}

/** Azure Storage (Blobs & Tables): the account answers, then its containers and tables are listed. */
async function blobStorage(step: ConnectionCheckStep, secret: Extract<ConnectionSecret, { broker: 'storage' }>): Promise<ConnectionCheck> {
  const storage = new StorageService();
  try {
    await storage.connect(secret);
    const info = storage.getAccountInfo();
    if (step === 'login') {
      const user = secret.auth === 'entra' ? `Signed in as ${secret.username}` : `${info.accountName} answered`;
      return { step, state: 'ok', title: user, detail: info.blobEndpoint };
    }
    const containers = await storage.listContainers();
    const { tables } = await storage.listTables();
    const parts = [plural(containers.length, 'container')];
    if (tables.length > 0) parts.push(plural(tables.length, 'table'));
    return { step, state: 'ok', title: `Found ${parts.join(' and ')}` };
  } catch (err) {
    const text = errorMessage(err);
    if (err instanceof EntraSignInNeeded || (err as Error)?.name === SIGN_IN_NEEDED) {
      return { step, state: 'fail', title: secret.auth === 'entra' ? `Sign in again as ${secret.username}` : 'Sign in again', detail: text };
    }
    const who = secret.auth === 'entra' ? 'Azure account' : /SharedAccessSignature|[?&]sig=/i.test(secret.connectionString) ? 'SAS' : 'key';
    const refusal = storageRefusal(err, who);
    if (refusal) return { step, state: 'fail', ...refusal };
    if (step === 'inventory') return { step, state: 'fail', title: 'Couldn’t list containers', detail: text };
    return { step, state: 'fail', title: 'The storage account didn’t answer', detail: text };
  } finally {
    await storage.dispose().catch(() => undefined);
  }
}

export async function runCheck(step: ConnectionCheckStep, secret: ConnectionSecret): Promise<ConnectionCheck> {
  switch (secret.broker) {
    case 'servicebus':
      return serviceBus(step, secret);
    case 'queuestorage':
      return queueStorage(step, secret);
    case 'storage':
      if (!FEATURE_STORAGE_EXPLORER) return { step, state: 'fail', title: 'Azure Storage Explorer comes in a later version of Ridestack' };
      return blobStorage(step, secret);
    case 'rabbitmq':
      return checkRabbitMq(step, secret);
    case 'activemq':
    case 'artemis':
      return checkActiveMq(step, secret);
    default:
      return { step, state: 'fail', title: 'Unknown kind of connection' };
  }
}
