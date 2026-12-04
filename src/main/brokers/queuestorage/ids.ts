// Entity ids of Azure Queue Storage: "q:<queue name>". Only the provider builds and reads them.
import type { EntityId } from '../../../shared/types';

export function queueIdOf(name: string): EntityId {
  return `q:${name}`;
}

export function queueNameOfId(id: EntityId): string {
  if (!id.startsWith('q:') || id.length < 3) throw new Error(`Not an Azure Queue Storage queue: ${id}`);
  return id.slice(2);
}
