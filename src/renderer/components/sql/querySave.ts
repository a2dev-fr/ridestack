// Pure helpers for saving SQL query tabs to an open workspace or a chosen file.
// Kept free of React/DOM/Node imports so `node --test` can import it directly.
import type { SqlWorkspaceFile } from '../../../shared/types';

/** Replaces characters forbidden in filenames and ensures a trailing `.sql`. */
export function ensureSqlExtension(rawName: string, fallback = 'query.sql'): string {
  const cleaned = Array.from(rawName.trim(), (ch) => (ch.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(ch) ? '_' : ch))
    .join('')
    .trim();
  if (!cleaned) return fallback;
  return /\.sql$/i.test(cleaned) ? cleaned : `${cleaned}.sql`;
}

/** Extracts the file name from a workspace relative path or OS file path. */
export function fileBaseName(filePath: string): string {
  return filePath.split(/[\\/]/).pop() || filePath;
}

/** Suggests a default `.sql` file name from an existing title, the query's main table, or the database. */
export function suggestQueryFileName(opts: { currentTitle?: string; database?: string; text?: string }): string {
  const { currentTitle, database, text } = opts;
  if (currentTitle && /\.sql$/i.test(currentTitle.trim())) {
    return ensureSqlExtension(currentTitle);
  }
  const fromMatch = /\bFROM\s+(?:\[?[\w]+\]?\.)?\[?([A-Za-z_][\w]*)\]?/i.exec(text ?? '');
  if (fromMatch?.[1]) {
    return ensureSqlExtension(fromMatch[1].toLowerCase());
  }
  if (database?.trim()) {
    return ensureSqlExtension(`${database.trim()}-query`);
  }
  if (currentTitle?.trim()) {
    return ensureSqlExtension(currentTitle.trim().toLowerCase().replace(/\s+/g, '-'));
  }
  return 'query.sql';
}

/** Picks the folder inside an open workspace where queries live (existing query folder, else `queries`). */
export function defaultQueryFolder(files: readonly Pick<SqlWorkspaceFile, 'path' | 'kind'>[]): string {
  const existing = files.find((f) => f.kind === 'query');
  if (existing) {
    const idx = existing.path.lastIndexOf('/');
    return idx >= 0 ? existing.path.slice(0, idx) : '';
  }
  return 'queries';
}

/** Builds a clean relative workspace path (`queries/orders.sql` or `orders.sql`). */
export function workspaceQueryPath(folder: string, fileName: string): string {
  const f = folder
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  const name = ensureSqlExtension(fileName);
  return f ? `${f}/${name}` : name;
}
