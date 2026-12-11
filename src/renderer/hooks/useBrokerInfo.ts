import { createContext, useContext } from 'react';
import type {
  BrokerCapabilities,
  BrokerInfo,
  EntityCapabilities,
  EntityKind,
  EntityRef,
} from '../../shared/types';
import { brokerUi, type BrokerUi } from '../brokers';

/**
 * The connected broker (sections and capabilities), or null when not
 * connected. Provided by App; components read it through the hooks below.
 */
export const BrokerInfoContext = createContext<BrokerInfo | null>(null);

/**
 * Where the entity a part of the screen shows differs from its broker (a
 * RabbitMQ stream reads like a log). Provided by the detail panel and the
 * dialogs opened for one entity.
 */
export const EntityCapabilitiesContext = createContext<EntityCapabilities | undefined>(undefined);

/** Capabilities with nothing allowed: what a component sees when not connected. */
const NONE: BrokerCapabilities = {
  browse: 'peek',
  paging: false,
  liveTail: false,
  positions: false,
  enqueuedTime: 'none',
  deadLetter: 'none',
  scheduledMessages: false,
  sessions: false,
  deliveryCount: false,
  actions: { delete: false, deadLetter: false, resubmit: false, cancelScheduled: false },
  purge: { full: false, byDate: false },
  manage: { create: [], edit: [], delete: [] },
  routing: null,
  configExport: false,
  sendFields: [],
  typedProperties: false,
};

/** A broker's capabilities with an entity's overrides applied. */
export function mergeCapabilities(
  caps: BrokerCapabilities,
  entity: EntityCapabilities | undefined,
): BrokerCapabilities {
  return entity ? { ...caps, ...entity } : caps;
}

export function useBrokerInfo(): BrokerInfo | null {
  return useContext(BrokerInfoContext);
}

/** The connected broker's capabilities, with those of the entity in view. */
export function useCapabilities(): BrokerCapabilities {
  const broker = useContext(BrokerInfoContext)?.capabilities ?? NONE;
  return mergeCapabilities(broker, useContext(EntityCapabilitiesContext));
}

export function useBrokerUi(): BrokerUi {
  return brokerUi(useContext(BrokerInfoContext)?.broker);
}

/** Whether the routing tab (rules) applies to an entity. */
export function routingApplies(caps: BrokerCapabilities, entity: Pick<EntityRef, 'kind'> | null): boolean {
  return !!entity && !!caps.routing && caps.routing.kinds.includes(entity.kind);
}

export function canManage(caps: BrokerCapabilities, what: 'create' | 'edit' | 'delete', kind: EntityKind): boolean {
  return caps.manage[what].includes(kind);
}
