// Connection forms per broker: the fields of the "Add / Edit connection"
// dialog, and what a pasted secret says before it is saved.
import type { JSX } from 'react';
import type { BrokerKind, ConnectionDetails, ConnectionSecret } from '../../shared/types';
import { ServiceBusDetails, ServiceBusFields, serviceBusUsable } from './servicebus/ConnectionForm';
import { RabbitMqDetails, RabbitMqFields, rabbitMqUsable } from './rabbitmq/ConnectionForm';
import { ActiveMqClassicFields, ActiveMqDetails, ArtemisFields, activeMqUsable } from './activemq/ConnectionForm';
import { QueueStorageDetails, QueueStorageFields, queueStorageUsable } from './queuestorage/ConnectionForm';
import { StorageDetails, StorageFields, storageUsable } from './storage/ConnectionForm';
import { SqlDetails, SqlFields, sqlUsable } from './sql/ConnectionForm';

/** A field value set from outside the fields (a fix from the connection checks). */
export interface FieldPatch {
  field: 'amqpUrl' | 'managementUrl' | 'jolokiaUrl';
  value: string;
  /** Each fix is applied once: a new one has a new number. */
  seq: number;
}

export interface ConnectionFieldsProps {
  /** Editing a saved connection: empty secret fields keep the saved ones. */
  editing: boolean;
  /** What can be shown of the saved secret (URLs, user name) when editing. */
  initial?: ConnectionDetails;
  disabled?: boolean;
  /** A field to set (a fix from the connection checks). */
  patch?: FieldPatch;
  /**
   * The secret the fields make up (null: incomplete, or nothing typed while
   * editing) and a label suggestion (the namespace, the host…).
   */
  onChange: (secret: ConnectionSecret | null, suggestedLabel: string | null) => void;
}

export interface BrokerForms {
  Fields: (props: ConnectionFieldsProps) => JSX.Element;
  /** What a pasted secret says (and what it lacks), before saving it. */
  Details: (props: { secret: ConnectionSecret }) => JSX.Element | null;
  /** Whether a secret holds everything needed to connect. */
  usable: (secret: ConnectionSecret) => boolean;
}

const FORMS: Record<BrokerKind, BrokerForms> = {
  servicebus: { Fields: ServiceBusFields, Details: ServiceBusDetails, usable: serviceBusUsable },
  rabbitmq: { Fields: RabbitMqFields, Details: RabbitMqDetails, usable: rabbitMqUsable },
  activemq: { Fields: ActiveMqClassicFields, Details: ActiveMqDetails, usable: activeMqUsable },
  artemis: { Fields: ArtemisFields, Details: ActiveMqDetails, usable: activeMqUsable },
  queuestorage: { Fields: QueueStorageFields, Details: QueueStorageDetails, usable: queueStorageUsable },
  storage: { Fields: StorageFields, Details: StorageDetails, usable: storageUsable },
  sqlserver: { Fields: SqlFields, Details: SqlDetails, usable: sqlUsable },
  postgres: { Fields: SqlFields, Details: SqlDetails, usable: sqlUsable },
  // The GraphQL gate is a dialog of its own (GraphqlConnectDialog): these are never shown.
  graphql: { Fields: SqlFields, Details: SqlDetails, usable: () => false },
};

export function connectionForms(kind: BrokerKind): BrokerForms {
  return FORMS[kind];
}
