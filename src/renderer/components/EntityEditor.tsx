import { useMemo } from 'react';
import type { BrokerState } from '../hooks/useBroker';
import { useBrokerInfo } from '../hooks/useBrokerInfo';
import type { EntityEditorMode } from './entityEditorMode';
import { RabbitMqEntityEditor } from '../brokers/rabbitmq/EntityEditor';
import { ActiveMqEntityEditor } from '../brokers/activemq/EntityEditor';
import { QueueStorageEntityEditor } from '../brokers/queuestorage/EntityEditor';
import { EntityDialog, type EntityDialogRequest } from '../brokers/servicebus/EntityDialog';
import type { EntityNode } from '../../shared/types';

interface Props {
  editor: EntityEditorMode | null;
  broker: BrokerState;
  onClose: () => void;
  /** A new entity was created (Service Bus): the tab opens it; `summary` says what it is in a line. */
  onCreated?: (node: EntityNode, summary: string) => void;
  /** "Open it" on a name already taken (Service Bus). */
  onOpenExisting?: (node: EntityNode) => void;
}

/** The create / edit dialog of the connected broker's entities. */
export function EntityEditor({ onCreated, onOpenExisting, ...props }: Props) {
  const kind = useBrokerInfo()?.broker;
  const { editor } = props;
  // The Service Bus dialog starts afresh when its request changes: one per opening.
  const request = useMemo<EntityDialogRequest | null>(() => {
    if (!editor) return null;
    if (editor.mode === 'edit') return { mode: 'edit', ref: editor.ref };
    const k = editor.kind;
    return k === 'queue' || k === 'topic' || k === 'subscription'
      ? { mode: 'create', kind: k, parent: editor.parent, from: editor.from }
      : null;
  }, [editor]);
  if (kind === 'rabbitmq') return <RabbitMqEntityEditor {...props} />;
  if (kind === 'activemq' || kind === 'artemis') return <ActiveMqEntityEditor flavor={kind} {...props} />;
  // A storage account's queues are Queue Storage's.
  if (kind === 'queuestorage' || kind === 'storage') return <QueueStorageEntityEditor {...props} />;
  // Service Bus's dialog, and only Service Bus's: another broker without its own editor shows none.
  if (kind !== 'servicebus') return null;
  return (
    <EntityDialog
      request={request}
      broker={props.broker}
      onClose={props.onClose}
      onCreated={onCreated}
      onOpenExisting={onOpenExisting}
    />
  );
}
