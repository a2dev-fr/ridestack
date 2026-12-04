import type { EntityKind, EntityParentRef, EntityRef } from '../../shared/types';

/** What the entity dialog of a tab is opened for. */
export type EntityEditorMode =
  | {
      mode: 'create';
      kind: EntityKind;
      parent?: EntityParentRef;
      /** Duplicate…: the new entity starts from this one's settings (Service Bus, RabbitMQ, Artemis). */
      from?: EntityRef;
    }
  | { mode: 'edit'; ref: EntityRef };
