// Persistent broker filters on the start page (Microsoft, Other brokers, or individual kinds).
// Pure helpers kept free of React/DOM/Vite-define imports so node:test runs them directly.
import type { BrokerKind } from '../shared/types';

export type BrokerFamilyId = 'microsoft' | 'other';

export interface BrokerFamily {
  id: BrokerFamilyId;
  label: string;
  kinds: readonly BrokerKind[];
}

export const BROKER_FAMILIES: readonly BrokerFamily[] = [
  { id: 'microsoft', label: 'Microsoft', kinds: ['servicebus', 'queuestorage', 'storage'] },
  { id: 'other', label: 'Other brokers', kinds: ['rabbitmq', 'activemq', 'artemis'] },
];

// All BrokerKind values explicitly enumerated so TypeScript flags missing kinds when new brokers are added.
const KIND_RECORD: Record<BrokerKind, true> = {
  servicebus: true,
  queuestorage: true,
  storage: true,
  rabbitmq: true,
  activemq: true,
  artemis: true,
  sqlserver: true,
  postgres: true,
  graphql: true,
};

const ALL_KINDS = Object.keys(KIND_RECORD) as readonly BrokerKind[];

export type HomeBrokerFilter = 'all' | readonly BrokerKind[];

export const HOME_FILTER_STORAGE_KEY = 'ridestack.homeBrokerFilter';

function isBrokerKind(value: unknown): value is BrokerKind {
  return typeof value === 'string' && Object.hasOwn(KIND_RECORD, value);
}

/** Canonicalize a set of kinds in BROKER_KINDS order; empty or full becomes 'all'. */
export function normalizeHomeFilter(kinds: HomeBrokerFilter): HomeBrokerFilter {
  if (kinds === 'all') return 'all';
  const picked = new Set(kinds.filter(isBrokerKind));
  if (picked.size === 0 || picked.size === ALL_KINDS.length) return 'all';
  return ALL_KINDS.filter((k) => picked.has(k));
}

export function parseHomeFilter(raw: string | null): HomeBrokerFilter {
  if (!raw || raw === 'all') return 'all';
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return 'all';
    return normalizeHomeFilter(parsed.filter(isBrokerKind));
  } catch {
    return 'all';
  }
}

export function serializeHomeFilter(filter: HomeBrokerFilter): string {
  const norm = normalizeHomeFilter(filter);
  return norm === 'all' ? 'all' : JSON.stringify(norm);
}

/**
 * Effective kinds shown given what is currently saved. When the saved filter matches
 * nothing (e.g. its last connection was deleted) or matches everything present, returns 'all'
 * so the user is never stranded with all connections hidden.
 */
export function resolveHomeFilter(stored: HomeBrokerFilter, presentKinds: readonly BrokerKind[]): HomeBrokerFilter {
  if (presentKinds.length <= 1 || stored === 'all') return 'all';
  const selected = new Set(stored);
  const matching = presentKinds.filter((k) => selected.has(k));
  if (matching.length === 0 || matching.length === presentKinds.length) return 'all';
  return matching;
}

export function filterIncludesKind(effective: HomeBrokerFilter, kind: BrokerKind): boolean {
  return effective === 'all' || effective.includes(kind);
}

export function sameKindSet(a: readonly BrokerKind[], b: readonly BrokerKind[]): boolean {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  return a.every((k) => setB.has(k));
}

export function isFamilySelected(
  family: BrokerFamily,
  effective: HomeBrokerFilter,
  presentKinds: readonly BrokerKind[],
): boolean {
  if (effective === 'all') return false;
  const presentInFamily = presentKinds.filter((k) => family.kinds.includes(k));
  return presentInFamily.length > 0 && sameKindSet(effective, presentInFamily);
}

export function toggleFamilyFilter(
  stored: HomeBrokerFilter,
  family: BrokerFamily,
  presentKinds: readonly BrokerKind[],
  multi: boolean,
): HomeBrokerFilter {
  const effective = resolveHomeFilter(stored, presentKinds);
  const presentInFamily = presentKinds.filter((k) => family.kinds.includes(k));
  if (!multi) {
    if (isFamilySelected(family, effective, presentKinds)) return 'all';
    // Keep every kind of the family so newly added connections of that family stay visible.
    return normalizeHomeFilter(family.kinds);
  }
  const base = effective === 'all' ? new Set(presentKinds) : new Set(effective);
  const allPresentIncluded = presentInFamily.length > 0 && presentInFamily.every((k) => base.has(k));
  for (const k of family.kinds) {
    if (allPresentIncluded) base.delete(k);
    else base.add(k);
  }
  const matching = presentKinds.filter((k) => base.has(k));
  if (matching.length === 0 || matching.length === presentKinds.length) return 'all';
  return normalizeHomeFilter([...base]);
}

export function toggleKindFilter(
  stored: HomeBrokerFilter,
  kind: BrokerKind,
  presentKinds: readonly BrokerKind[],
  multi: boolean,
): HomeBrokerFilter {
  const effective = resolveHomeFilter(stored, presentKinds);
  if (!multi) {
    if (effective !== 'all' && effective.length === 1 && effective[0] === kind) return 'all';
    return [kind];
  }
  const base = effective === 'all' ? new Set(presentKinds) : new Set(effective);
  if (base.has(kind)) base.delete(kind);
  else base.add(kind);
  const matching = presentKinds.filter((k) => base.has(k));
  if (matching.length === 0 || matching.length === presentKinds.length) return 'all';
  return normalizeHomeFilter([...base]);
}
