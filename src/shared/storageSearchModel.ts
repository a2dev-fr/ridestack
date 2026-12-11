// Storage Explorer's search box (decision 4A): one list of tokens, typed or set by the filter
// chips (both ways). Name parts are matched while main lists the blobs; the chips (container,
// type, date, size) filter what was listed at once, without listing again; a "text" token
// searches inside the blobs that the rest keeps. Pure: tests/storageSearchModel.test.mjs.
import type { StorageBlobItem, StorageSearchFilter } from './types';

export type TokenKind = 'name' | 'in' | 'type' | 'modified' | 'size' | 'meta' | 'text';

export interface SearchToken {
  kind: TokenKind;
  /** What follows the prefix: "orders-archive", "json", "24h", ">10kb", "env=prod", FAILED, *.json. */
  value: string;
}

export type BlobType = 'json' | 'text' | 'image' | 'binary';
export const TYPES: { id: BlobType; label: string }[] = [
  { id: 'json', label: 'JSON' },
  { id: 'text', label: 'Text' },
  { id: 'image', label: 'Images' },
  { id: 'binary', label: 'Binary' },
];
export const AGES: { id: string; label: string; hours: number }[] = [
  { id: '1h', label: 'Last hour', hours: 1 },
  { id: '24h', label: 'Last 24 hours', hours: 24 },
  { id: '7d', label: 'Last 7 days', hours: 168 },
  { id: '30d', label: 'Last 30 days', hours: 720 },
];
export const SIZES: { id: string; label: string; bytes: number }[] = [
  { id: '>1kb', label: 'Over 1 KB', bytes: 1024 },
  { id: '>100kb', label: 'Over 100 KB', bytes: 100 * 1024 },
  { id: '>1mb', label: 'Over 1 MB', bytes: 1024 * 1024 },
  { id: '>100mb', label: 'Over 100 MB', bytes: 100 * 1024 * 1024 },
];

/** A token as the box shows it. */
export function tokenLabel(t: SearchToken): string {
  switch (t.kind) {
    case 'name':
      return t.value;
    case 'text':
      return `"${t.value}"`;
    case 'size':
      return `size:${t.value}`;
    default:
      return `${t.kind}:${t.value}`;
  }
}

/** What was typed, as tokens: "quoted text" searches inside, prefix:value sets a filter, the rest is a name. */
export function parseSearchInput(input: string): SearchToken[] {
  const out: SearchToken[] = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input))) {
    if (m[1] !== undefined) {
      if (m[1].trim()) out.push({ kind: 'text', value: m[1].trim() });
      continue;
    }
    const part = m[2];
    const p = /^(in|type|modified|size|meta):(.+)$/i.exec(part);
    if (p) {
      const kind = p[1].toLowerCase() as TokenKind;
      const value = kind === 'type' ? p[2].toLowerCase() : p[2];
      if (kind === 'type' && !TYPES.some((x) => x.id === value)) out.push({ kind: 'name', value: part });
      else out.push({ kind, value });
      continue;
    }
    out.push({ kind: 'name', value: part });
  }
  return out;
}

/** Adds tokens: a filter of a kind replaces the one before (one container, one type…); names and metadata add up. */
export function addTokens(tokens: readonly SearchToken[], added: readonly SearchToken[]): SearchToken[] {
  let out = [...tokens];
  for (const t of added) {
    if (t.kind === 'name' || t.kind === 'meta') {
      if (!out.some((x) => x.kind === t.kind && x.value === t.value)) out.push(t);
    } else {
      out = [...out.filter((x) => x.kind !== t.kind), t];
    }
  }
  return out;
}

/** A chip: on, the token goes; off, it is set (replacing another of its kind). */
export function toggleToken(tokens: readonly SearchToken[], t: SearchToken): SearchToken[] {
  return tokens.some((x) => x.kind === t.kind && x.value === t.value) ? tokens.filter((x) => !(x.kind === t.kind && x.value === t.value)) : addTokens(tokens, [t]);
}

export function hasToken(tokens: readonly SearchToken[], kind: TokenKind, value: string): boolean {
  return tokens.some((t) => t.kind === kind && t.value === value);
}

/** What main lists with: the names and metadata only (the chips filter what comes back). */
export function listingFilter(tokens: readonly SearchToken[], budget: number): StorageSearchFilter {
  const names = tokens.filter((t) => t.kind === 'name').map((t) => t.value);
  const metas = tokens.filter((t) => t.kind === 'meta').map((t) => t.value);
  return { query: [...names, ...metas].join(' '), includeMetadata: metas.length > 0 || undefined, budget };
}

/** Whether two token lists list the same blobs (only the chips or the text changed: no new listing). */
export function sameListing(a: readonly SearchToken[], b: readonly SearchToken[]): boolean {
  const key = (ts: readonly SearchToken[]): string =>
    ts
      .filter((t) => t.kind === 'name' || t.kind === 'meta')
      .map(tokenLabel)
      .sort()
      .join('\n');
  return key(a) === key(b);
}

/**
 * What each blob listed is, worked out once: a search redraws every 150 ms while hundreds of
 * thousands of blobs come, and the chips read their type and age at each draw. Keyed by the
 * listed item itself (listings never change one); `classify` is the same function every time.
 */
const facts = new WeakMap<StorageBlobItem, { kind: BlobType; modified: number }>();

function factsOf(b: StorageBlobItem, classify: (name: string, contentType?: string) => BlobType): { kind: BlobType; modified: number } {
  let f = facts.get(b);
  if (!f) {
    f = { kind: classify(b.name, b.contentType), modified: b.lastModified !== undefined ? Date.parse(b.lastModified) : NaN };
    facts.set(b, f);
  }
  return f;
}

function kindOf(b: StorageBlobItem, classify: (name: string, contentType?: string) => BlobType): BlobType {
  return factsOf(b, classify).kind;
}

/** Hours since it was last modified (NaN when the listing doesn't say). */
function hoursOld(b: StorageBlobItem, classify: (name: string, contentType?: string) => BlobType, nowMs: number): number {
  return (nowMs - factsOf(b, classify).modified) / 3600_000;
}

/**
 * The blobs listed that the chips keep. `skip` leaves one kind out (a chip's count is what its
 * kind would show with the other chips as they are).
 */
export function applyChips(
  blobs: readonly StorageBlobItem[],
  tokens: readonly SearchToken[],
  classify: (name: string, contentType?: string) => BlobType,
  nowMs: number,
  skip?: TokenKind,
): StorageBlobItem[] {
  const get = (kind: TokenKind): string | undefined => (kind === skip ? undefined : tokens.find((t) => t.kind === kind)?.value);
  const inC = get('in');
  const type = get('type');
  const age = AGES.find((a) => a.id === get('modified'));
  const size = SIZES.find((s) => s.id === get('size'));
  return blobs.filter(
    (b) =>
      (!inC || b.container === inC) &&
      (!type || kindOf(b, classify) === type) &&
      (!age || hoursOld(b, classify, nowMs) <= age.hours) &&
      (!size || b.size > size.bytes),
  );
}

/** Counts for the chips of one kind. */
export function chipCounts(
  blobs: readonly StorageBlobItem[],
  tokens: readonly SearchToken[],
  kind: 'in' | 'type' | 'modified' | 'size',
  values: readonly string[],
  classify: (name: string, contentType?: string) => BlobType,
  nowMs: number,
): Record<string, number> {
  const base = applyChips(blobs, tokens, classify, nowMs, kind);
  const counts: Record<string, number> = {};
  for (const v of values) counts[v] = 0;
  for (const b of base) {
    if (kind === 'in') counts[b.container] = (counts[b.container] ?? 0) + 1;
    else if (kind === 'type') {
      const k = kindOf(b, classify);
      counts[k] = (counts[k] ?? 0) + 1;
    } else if (kind === 'modified') {
      const old = hoursOld(b, classify, nowMs);
      for (const a of AGES) if (old <= a.hours) counts[a.id]++;
    } else {
      for (const s of SIZES) if (b.size > s.bytes) counts[s.id]++;
    }
  }
  return counts;
}

export type ChipKind = 'in' | 'type' | 'modified' | 'size';

/**
 * Every chip's count in one pass (what chipCounts gives kind by kind): a blob counts for a kind's
 * chips when the other kinds' chips keep it.
 */
export function allChipCounts(
  blobs: readonly StorageBlobItem[],
  tokens: readonly SearchToken[],
  values: Record<ChipKind, readonly string[]>,
  classify: (name: string, contentType?: string) => BlobType,
  nowMs: number,
): Record<ChipKind, Record<string, number>> {
  const get = (kind: TokenKind): string | undefined => tokens.find((t) => t.kind === kind)?.value;
  const inC = get('in');
  const type = get('type');
  const age = AGES.find((a) => a.id === get('modified'));
  const size = SIZES.find((s) => s.id === get('size'));
  const out = {} as Record<ChipKind, Record<string, number>>;
  for (const k of ['in', 'type', 'modified', 'size'] as const) {
    out[k] = {};
    for (const v of values[k]) out[k][v] = 0;
  }
  for (const b of blobs) {
    const f = factsOf(b, classify);
    const old = (nowMs - f.modified) / 3600_000;
    const pIn = !inC || b.container === inC;
    const pType = !type || f.kind === type;
    const pAge = !age || old <= age.hours;
    const pSize = !size || b.size > size.bytes;
    if (pType && pAge && pSize) out.in[b.container] = (out.in[b.container] ?? 0) + 1;
    if (pIn && pAge && pSize) out.type[f.kind] = (out.type[f.kind] ?? 0) + 1;
    if (pIn && pType && pSize) for (const a of AGES) if (old <= a.hours) out.modified[a.id]++;
    if (pIn && pType && pAge) for (const s of SIZES) if (b.size > s.bytes) out.size[s.id]++;
  }
  return out;
}

/** The text to look for inside the blobs, if any. */
export function contentText(tokens: readonly SearchToken[]): string | null {
  return tokens.find((t) => t.kind === 'text')?.value ?? null;
}
