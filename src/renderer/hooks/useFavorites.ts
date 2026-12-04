import { useCallback, useEffect, useState } from 'react';
import type { EntityId, EntityKind, EntityParentRef, EntityRef } from '../../shared/types';

/**
 * A favorite entity, as remembered: enough to show it before the sidebar
 * lists it, and to list its parent's children to find it.
 */
export interface FavoriteEntity {
  id: EntityId;
  kind: EntityKind;
  name: string;
  parent?: EntityParentRef;
}

const PREFIX = 'ridestack.favorites.';

/**
 * Favorites saved before other brokers came were Service Bus keys:
 * `q:<queue>` or `s:<topic>/<subscription>`, the same as that provider's
 * entity ids (its topic ids are `t:<topic>`).
 */
function fromLegacyKey(key: string): FavoriteEntity | null {
  if (key.startsWith('q:')) return { id: key, kind: 'queue', name: key.slice(2) };
  if (key.startsWith('s:')) {
    const rest = key.slice(2);
    const slash = rest.indexOf('/');
    if (slash > 0) {
      const topic = rest.slice(0, slash);
      return { id: key, kind: 'subscription', name: rest.slice(slash + 1), parent: { id: `t:${topic}`, kind: 'topic', name: topic } };
    }
  }
  return null;
}

function isFavoriteEntity(value: unknown): value is FavoriteEntity {
  const v = value as FavoriteEntity;
  return !!v && typeof v === 'object' && typeof v.id === 'string' && typeof v.kind === 'string' && typeof v.name === 'string';
}

function load(namespace: string | null): FavoriteEntity[] {
  if (!namespace) return [];
  try {
    const raw = JSON.parse(localStorage.getItem(PREFIX + namespace) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .map((item) => (typeof item === 'string' ? fromLegacyKey(item) : isFavoriteEntity(item) ? item : null))
      .filter((f): f is FavoriteEntity => f !== null);
  } catch {
    return [];
  }
}

/**
 * Entities pinned at the top of the sidebar, per connection (namespace,
 * broker host…). Kept in localStorage (`ridestack.favorites.<namespace>`), so
 * settings backups carry them.
 */
export function useFavorites(namespace: string | null): {
  favorites: FavoriteEntity[];
  isFavorite: (id: EntityId) => boolean;
  toggle: (entity: Pick<EntityRef, 'id' | 'kind' | 'name' | 'parent'>) => void;
} {
  const [favorites, setFavorites] = useState<FavoriteEntity[]>(() => load(namespace));

  useEffect(() => {
    setFavorites(load(namespace));
  }, [namespace]);

  const toggle = useCallback(
    (entity: Pick<EntityRef, 'id' | 'kind' | 'name' | 'parent'>) => {
      if (!namespace) return;
      setFavorites((prev) => {
        const next = prev.some((f) => f.id === entity.id)
          ? prev.filter((f) => f.id !== entity.id)
          : [...prev, { id: entity.id, kind: entity.kind, name: entity.name, parent: entity.parent }];
        try {
          if (next.length > 0) localStorage.setItem(PREFIX + namespace, JSON.stringify(next));
          else localStorage.removeItem(PREFIX + namespace);
        } catch {
          // Storage full: the favorite stays for this session only.
        }
        return next;
      });
    },
    [namespace],
  );

  const isFavorite = useCallback((id: EntityId) => favorites.some((f) => f.id === id), [favorites]);

  return { favorites, isFavorite, toggle };
}
