// The providers of RabbitMQ, ActiveMQ Classic and Artemis (features.config.ts `otherBrokers`).
// A build without them gets otherBrokers.off.ts in place of this module
// (build/featureModules.ts): their providers and SDKs (amqplib…) are then not bundled at all.
import type { BrokerKind } from '../../shared/types';
import type { BrokerProvider } from './provider';
import { RabbitMqProvider } from './rabbitmq/RabbitMqProvider';
import { ActiveMqClassicProvider } from './activemq/ActiveMqClassicProvider';
import { ArtemisProvider } from './activemq/ArtemisProvider';

/** The provider of one of these brokers; null for any other kind. */
export function createOtherProvider(kind: BrokerKind): BrokerProvider | null {
  switch (kind) {
    case 'rabbitmq':
      return new RabbitMqProvider();
    case 'activemq':
      return new ActiveMqClassicProvider();
    case 'artemis':
      return new ArtemisProvider();
    default:
      return null;
  }
}
