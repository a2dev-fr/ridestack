// Broker kind → provider. The one place that knows every provider.
import type { BrokerKind } from '../../shared/types';
import { BROKER_NAMES, requireBrokerAvailable } from '../../shared/connections';
import { FEATURE_OTHER_BROKERS, FEATURE_QUEUE_STORAGE } from '../../shared/features';
import type { BrokerProvider } from './provider';
import { ServiceBusProvider } from './servicebus/ServiceBusProvider';
import { createOtherProvider } from './otherBrokers';
import { QueueStorageProvider } from './queuestorage/QueueStorageProvider';

export function createProvider(kind: BrokerKind): BrokerProvider {
  if (kind === 'servicebus') return new ServiceBusProvider();
  // Azure Queue Storage has its own feature (features.config.ts `queueStorage`).
  if (kind === 'queuestorage') {
    if (FEATURE_QUEUE_STORAGE) return new QueueStorageProvider();
    requireBrokerAvailable(kind);
  }
  // The other brokers come in a later version (features.config.ts `otherBrokers`):
  // without them, their providers aren't even bundled (otherBrokers.ts has a stand-in).
  if (FEATURE_OTHER_BROKERS) {
    const provider = createOtherProvider(kind);
    if (provider) return provider;
  } else if (Object.hasOwn(BROKER_NAMES, kind)) {
    requireBrokerAvailable(kind);
  }
  throw new Error(`Unknown broker type "${String(kind)}"`);
}
