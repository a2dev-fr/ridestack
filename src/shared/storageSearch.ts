// Exhaustive Storage Search query parser and blob matcher.
// Shared between main (streaming scan) and renderer (instant cached re-filtering
// and match highlighting); kept pure with zero Node/Electron imports.
import type { StorageBlobItem, StorageSearchFilter } from './types';

export interface ParsedStorageQuery {
  mode: 'all' | 'regex' | 'glob' | 'tokens';
  regex?: RegExp;
  /** Why the /regex/ typed isn't run (regexProblem): nothing matches until it's fixed. */
  regexError?: string;
  tokens: string[];
  inlineContainers: string[];
  inlineExtensions: string[];
  minSize?: number;
  maxSize?: number;
  modifiedAfterMs?: number;
  modifiedBeforeMs?: number;
  /**
   * Where a path pattern's blobs start ("2026/02/" for "2026/02/*.json"): each container is
   * listed from there only. Azure's prefixes are case-sensitive, so a path is matched as typed.
   */
  listPrefix?: string;
}

const SIZE_UNITS: Record<string, number> = {
  b: 1,
  k: 1024,
  kb: 1024,
  kib: 1024,
  m: 1024 * 1024,
  mb: 1024 * 1024,
  mib: 1024 * 1024,
  g: 1024 * 1024 * 1024,
  gb: 1024 * 1024 * 1024,
  gib: 1024 * 1024 * 1024,
};

/** Parses human-readable byte sizes such as "500KB", "2.5mb", "1024". */
export function parseHumanSize(raw: string): number | undefined {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(b|k|kb|kib|m|mb|mib|g|gb|gib)?\s*$/i.exec(raw);
  if (!m) return undefined;
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num < 0) return undefined;
  const unit = (m[2] ?? 'b').toLowerCase();
  return Math.round(num * (SIZE_UNITS[unit] ?? 1));
}

/** Formats byte counts compactly for tables and status bars. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes / 1024;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 100 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${units[idx]}`;
}

/**
 * Converts a glob pattern (*, **, ?) into a case-insensitive RegExp matching the full path or
 * filename: `*` and `?` stay within a folder, `**` goes through them, and a folder ("2026/02/")
 * matches everything under it.
 */
export function globToRegex(pattern: string): RegExp {
  const glob = pattern.endsWith('/') ? `${pattern}**` : pattern;
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '<<GLOBSTAR>>')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/<<GLOBSTAR>>/g, '.*');
  // If the pattern contains no slash, match anywhere in the full path OR filename.
  if (!glob.includes('/')) {
    return new RegExp(`(?:^|/)${escaped}$`, 'i');
  }
  return new RegExp(`^${escaped}$`, 'i');
}

/** The folders a path pattern names before its first wildcard ("2026/02/" for "2026/02/o-*.json"). */
export function globPrefix(glob: string): string | undefined {
  if (!glob.includes('/')) return undefined;
  const wild = glob.search(/[*?]/);
  const literal = wild < 0 ? glob : glob.slice(0, wild);
  const folders = literal.slice(0, literal.lastIndexOf('/') + 1);
  return folders || undefined;
}

function parseRelativeAge(raw: string, nowMs: number): number | undefined {
  const m = /^(\d+)([hdw])$/i.exec(raw.trim());
  if (!m) {
    const ts = Date.parse(raw);
    return Number.isFinite(ts) ? ts : undefined;
  }
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  const mult = unit === 'h' ? 3600_000 : unit === 'd' ? 86400_000 : 7 * 86400_000;
  return nowMs - n * mult;
}

/**
 * Parses a Storage Search query string. Supports:
 * - `/regex/flags`
 * - `*glob*` or `*.json`
 * - Space-separated tokens with optional inline qualifiers:
 *   `ext:json`, `in:container`, `size:>1mb`, `size:<50kb`, `modified:7d`
 */
export function parseStorageSearchQuery(filter: StorageSearchFilter, nowMs = Date.now()): ParsedStorageQuery {
  const raw = filter.query.trim();
  const base: ParsedStorageQuery = {
    mode: 'all',
    tokens: [],
    inlineContainers: [],
    inlineExtensions: [],
    minSize: filter.minSize,
    maxSize: filter.maxSize,
    modifiedAfterMs: filter.modifiedAfter ? Date.parse(filter.modifiedAfter) : undefined,
    modifiedBeforeMs: filter.modifiedBefore ? Date.parse(filter.modifiedBefore) : undefined,
  };

  if (!raw) return base;

  // Regex literal: /pattern/flags, run only when it can't backtrack for ever (regexProblem).
  const literal = regexLiteral(raw);
  if (literal) {
    const problem = regexProblem(literal.pattern, literal.flags);
    base.mode = 'regex';
    if (problem) {
      base.regexError = problem;
      return base;
    }
    base.regex = new RegExp(literal.pattern, literal.flags);
    return base;
  }

  const parts = raw.split(/\s+/).filter(Boolean);
  const textParts: string[] = [];

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower.startsWith('ext:') && lower.length > 4) {
      const ext = lower.slice(4).replace(/^\./, '');
      if (ext) base.inlineExtensions.push(ext);
      continue;
    }
    if (lower.startsWith('in:') && lower.length > 3) {
      base.inlineContainers.push(lower.slice(3));
      continue;
    }
    if (lower.startsWith('size:')) {
      const expr = lower.slice(5);
      if (expr.startsWith('>') || expr.startsWith('>=')) {
        const bytes = parseHumanSize(expr.replace(/^>=?/, ''));
        if (bytes !== undefined) base.minSize = Math.max(base.minSize ?? 0, bytes);
        continue;
      }
      if (expr.startsWith('<') || expr.startsWith('<=')) {
        const bytes = parseHumanSize(expr.replace(/^<=?/, ''));
        if (bytes !== undefined) base.maxSize = base.maxSize === undefined ? bytes : Math.min(base.maxSize, bytes);
        continue;
      }
    }
    if (lower.startsWith('modified:')) {
      const age = parseRelativeAge(lower.slice(9), nowMs);
      if (age !== undefined) {
        base.modifiedAfterMs = base.modifiedAfterMs === undefined ? age : Math.max(base.modifiedAfterMs, age);
        continue;
      }
    }
    textParts.push(part);
  }

  if (textParts.length === 1 && (/[*?]/.test(textParts[0]) || textParts[0].endsWith('/'))) {
    base.mode = 'glob';
    base.regex = globToRegex(textParts[0]);
    const prefix = globPrefix(textParts[0]);
    if (prefix) base.listPrefix = prefix;
  } else if (textParts.length > 0) {
    base.mode = 'tokens';
    base.tokens = textParts.map((t) => t.toLowerCase());
  }

  return base;
}

const JSON_EXTS = new Set(['json', 'jsonl', 'ndjson', 'geojson']);
const TEXT_EXTS = new Set(['txt', 'log', 'csv', 'tsv', 'xml', 'yaml', 'yml', 'md', 'ini', 'conf', 'config', 'env', 'sql', 'js', 'ts', 'html', 'css']);
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'bmp']);

/** A PDF, by its extension or its content type: the blob panel shows its pages. */
export function isPdfBlob(name: string, contentType?: string): boolean {
  return blobExtension(name) === 'pdf' || (contentType ?? '').toLowerCase().split(';')[0].trim() === 'application/pdf';
}

export function blobExtension(name: string): string {
  const base = name.split('/').pop() ?? name;
  const dot = base.lastIndexOf('.');
  return dot > 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : '';
}

export function classifyBlobKind(name: string, contentType?: string): 'json' | 'text' | 'image' | 'binary' {
  const ext = blobExtension(name);
  const ct = (contentType ?? '').toLowerCase();
  if (JSON_EXTS.has(ext) || ct.includes('json')) return 'json';
  if (IMAGE_EXTS.has(ext) || ct.startsWith('image/')) return 'image';
  if (TEXT_EXTS.has(ext) || ct.startsWith('text/') || ct.includes('xml') || ct.includes('yaml') || ct.includes('javascript')) {
    return 'text';
  }
  return 'binary';
}

/** Tests whether a blob satisfies both the parsed query and explicit filter controls. */
export function matchesStorageBlob(
  blob: StorageBlobItem,
  filter: StorageSearchFilter,
  parsed: ParsedStorageQuery,
): boolean {
  if (filter.containers && filter.containers.length > 0 && !filter.containers.includes(blob.container)) {
    return false;
  }
  if (
    parsed.inlineContainers.length > 0 &&
    !parsed.inlineContainers.some((c) => blob.container.toLowerCase().includes(c))
  ) {
    return false;
  }
  if (filter.prefix && !blob.name.startsWith(filter.prefix)) {
    return false;
  }

  if (parsed.minSize !== undefined && blob.size < parsed.minSize) return false;
  if (parsed.maxSize !== undefined && blob.size > parsed.maxSize) return false;

  if (parsed.modifiedAfterMs !== undefined || parsed.modifiedBeforeMs !== undefined) {
    const modMs = blob.lastModified ? Date.parse(blob.lastModified) : NaN;
    if (!Number.isFinite(modMs)) return false;
    if (parsed.modifiedAfterMs !== undefined && modMs < parsed.modifiedAfterMs) return false;
    if (parsed.modifiedBeforeMs !== undefined && modMs > parsed.modifiedBeforeMs) return false;
  }

  if (filter.contentType && filter.contentType !== 'all') {
    const kind = classifyBlobKind(blob.name, blob.contentType);
    if (filter.contentType === 'json' && kind !== 'json') return false;
    if (filter.contentType === 'text' && kind !== 'text' && kind !== 'json') return false;
    if (filter.contentType === 'image' && kind !== 'image') return false;
    if (filter.contentType === 'binary' && kind !== 'binary') return false;
  }

  if (parsed.inlineExtensions.length > 0) {
    const ext = blobExtension(blob.name);
    if (!parsed.inlineExtensions.includes(ext)) return false;
  }

  if (parsed.regexError) return false;
  if (parsed.mode === 'regex' || parsed.mode === 'glob') {
    return parsed.regex ? parsed.regex.test(blob.name) : true;
  }

  if (parsed.mode === 'tokens' && parsed.tokens.length > 0) {
    const haystack = `${blob.container}/${blob.name}`.toLowerCase();
    const metaValues =
      filter.includeMetadata && blob.metadata
        ? Object.entries(blob.metadata)
            .map(([k, v]) => `${k}=${v}`.toLowerCase())
            .join(' ')
        : '';
    for (const tok of parsed.tokens) {
      if (!haystack.includes(tok) && (!metaValues || !metaValues.includes(tok))) return false;
    }
  }

  return true;
}

// ─── A regular expression typed by the user, checked before it runs ───
// Names are matched in main and content line by line: a pattern that can backtrack for ever
// ((a+)+, (\w*)*) would freeze the whole process, so such patterns are refused with a reason.

/** Longest pattern accepted. */
export const MAX_PATTERN = 256;

/**
 * Why a pattern is refused, or null when it may run: too long, invalid, or a quantified group
 * that itself holds a quantifier (the shape of catastrophic backtracking), or a quantified group
 * of alternatives that can match the same text.
 */
export function regexProblem(pattern: string, flags = ''): string | null {
  if (pattern.length > MAX_PATTERN) return `The expression is longer than ${MAX_PATTERN} characters.`;
  try {
    new RegExp(pattern, flags);
  } catch (err) {
    return `Not a valid expression: ${(err as Error).message.replace(/^Invalid regular expression: /, '')}`;
  }
  if (/\\[1-9]/.test(pattern)) return 'Back-references (\\1…) aren’t searched: they can take too long.';
  // Walk the groups: a group quantified by + * {n,} holding a + * {n,} inside is refused.
  const stack: { quantified: boolean; alternation: boolean }[] = [];
  const quantifierAt = (i: number): boolean => {
    const c = pattern[i];
    return c === '+' || c === '*' || (c === '{' && /^\{\d+,\d*\}/.test(pattern.slice(i)));
  };
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '\\') {
      i++;
      continue;
    }
    if (c === '[') {
      // Skip a character class.
      i++;
      while (i < pattern.length && pattern[i] !== ']') {
        if (pattern[i] === '\\') i++;
        i++;
      }
      continue;
    }
    if (c === '(') {
      stack.push({ quantified: false, alternation: false });
      continue;
    }
    if (c === '|' && stack.length > 0) {
      stack[stack.length - 1].alternation = true;
      continue;
    }
    if (c === ')') {
      const group = stack.pop();
      if (!group) continue;
      let next = i + 1;
      if (pattern[next] === '?' ) next++;
      if (quantifierAt(next)) {
        if (group.quantified) return 'A repeated group holds a repetition, like (a+)+: it can take too long.';
        if (group.alternation) return 'A repeated group of alternatives, like (a|ab)*: it can take too long.';
        if (stack.length > 0) stack[stack.length - 1].quantified = true;
      } else if (group.quantified && stack.length > 0) {
        stack[stack.length - 1].quantified = true;
      }
      continue;
    }
    if (quantifierAt(i) && stack.length > 0) stack[stack.length - 1].quantified = true;
  }
  return null;
}

/** The pattern and flags of "/pattern/flags" (flags i m s u only), or null when the text isn't one. */
export function regexLiteral(text: string): { pattern: string; flags: string } | null {
  if (!text.startsWith('/') || text.length < 3) return null;
  const last = text.lastIndexOf('/');
  if (last <= 0) return null;
  const flags = text.slice(last + 1);
  if (!/^[imsu]*$/.test(flags)) return null;
  return { pattern: text.slice(1, last), flags: flags || 'i' };
}
