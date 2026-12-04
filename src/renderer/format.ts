import type { EntityKind } from '../shared/types';

/** "999", "1.2k", "12.3k", "1.5M": message counts on badges and tabs. */
export function compactCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(Math.round(n / 100) / 10).toFixed(1).replace(/\.0$/, '')}k`;
  return `${(Math.round(n / 100_000) / 10).toFixed(1).replace(/\.0$/, '')}M`;
}

/**
 * Four characters at most, so a column of counts keeps its width: "999",
 * "1.2k", "12k", "169k", "1.4M", "12M". The sidebar's indicators.
 */
export function shortCount(n: number): string {
  const oneDecimal = (x: number): string => x.toFixed(1).replace(/\.0$/, '');
  if (n < 1000) return String(n);
  if (n < 9_950) return `${oneDecimal(n / 1000)}k`;
  if (n < 999_500) return `${Math.round(n / 1000)}k`;
  if (n < 9_950_000) return `${oneDecimal(n / 1_000_000)}M`;
  return `${Math.round(n / 1_000_000)}M`;
}

/** "12 s ago", "3 min ago", "2 h ago". */
export function timeAgo(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.round(m / 60)} h ago`;
}

/** "12,345": full counts, always with the same separators. */
export function fullCount(n: number): string {
  return n.toLocaleString('en-US');
}

/** "queues", "addresses": an entity kind in the plural. */
export function kindPlural(kind: EntityKind | string): string {
  if (/[^aeiou]y$/.test(kind)) return `${kind.slice(0, -1)}ies`;
  return /(s|x|ch|sh)$/.test(kind) ? `${kind}es` : `${kind}s`;
}

/** "1 queue", "12 addresses". */
export function countOf(n: number, kind: EntityKind | string): string {
  return `${fullCount(n)} ${n === 1 ? kind : kindPlural(kind)}`;
}
