// A folder opened as a workspace (lot 4, decision 15A): what Ridestack reads of it. Its
// .ridestack/workspace.json (connections by name and environment, never a secret), its files
// (queries, migrations, docs), its migrations (EF Core's Migrations/<id>_<Name>.cs, Flyway's
// V<version>__<name>.sql with the checksum Flyway computes) matched with each database's history,
// and the passwords a file holds: found, masked, offered to move into Ridestack's connections.
// Pure: no imports but types (tests/sqlWorkspace.test.mjs reads it directly).
import type {
  SqlEngine,
  SqlFoundSecret,
  SqlMigrationFileState,
  SqlMigrationHistory,
  SqlWorkspaceConfig,
  SqlWorkspaceConnection,
  SqlWorkspaceFileKind,
} from './types';

/** Ridestack reads a file of a workspace up to this size. */
export const WORKSPACE_FILE_MAX = 5 * 1024 * 1024;
/** Files listed at most, and folder depth. */
export const WORKSPACE_FILES_MAX = 2000;
export const WORKSPACE_DEPTH = 8;

export const CONFIG_PATH = '.ridestack/workspace.json';

/** Folders never listed: dependencies, builds, version control. */
export const SKIPPED_FOLDERS = new Set(['.git', 'node_modules', 'bin', 'obj', '.vs', '.idea', 'dist', 'build', 'out', 'target', '.venv', 'venv', '__pycache__', 'packages']);

/** Files Ridestack lists, reads and writes (decision 15A). */
export function workspaceFileKind(path: string): SqlWorkspaceFileKind | null {
  const p = path.replace(/\\/g, '/');
  const lower = p.toLowerCase();
  if (lower === CONFIG_PATH) return 'config';
  if (efMigration(p) || flywayMigration(p)) return 'migration';
  if (lower.endsWith('.sql')) return 'query';
  // GraphQL operations (the GraphQL module's lot ②, decision 14A): run on a GraphQL connection.
  if (lower.endsWith('.graphql') || lower.endsWith('.gql')) return 'query';
  if (lower.endsWith('.md')) return 'doc';
  if (lower.endsWith('.json') || lower.endsWith('.conf')) return 'other';
  return null;
}

/** A path inside the folder: relative, with /, no "..", no drive or root. */
export function safeRelativePath(path: string): string | null {
  if (typeof path !== 'string' || !path || path.length > 400) return null;
  const p = path.replace(/\\/g, '/');
  if (p.startsWith('/') || /^[a-z]:/i.test(p) || p.includes('\0')) return null;
  const parts = p.split('/');
  if (parts.some((x) => x === '..' || x === '.' || x === '' || /[<>:"|?*]/.test(x) || [...x].some((ch) => ch.charCodeAt(0) < 32))) return null;
  return parts.join('/');
}

// ─── Migrations ─────────────────────────────────────────────────────────────────────────────

/** EF Core's Migrations/20261114093012_AddShipments.cs (not its .Designer.cs, not the snapshot). */
export function efMigration(path: string): { id: string; name: string } | null {
  const m = /(?:^|\/)Migrations\/(?:[^/]+\/)*(\d{14})_([A-Za-z_][\w]*)\.cs$/.exec(path.replace(/\\/g, '/'));
  if (!m || /\.Designer\.cs$/i.test(path)) return null;
  return { id: `${m[1]}_${m[2]}`, name: m[2] };
}

/** Flyway's V42__shipments.sql, V1.2__x.sql, V2_1__x.sql (a version) and R__x.sql (repeatable). */
export function flywayMigration(path: string): { version: string | null; description: string } | null {
  const file = path.replace(/\\/g, '/').split('/').pop() ?? '';
  const v = /^V(\d+(?:[._]\d+)*)__(.+)\.sql$/i.exec(file);
  if (v) return { version: v[1].replace(/_/g, '.'), description: v[2].replace(/_/g, ' ') };
  const r = /^R__(.+)\.sql$/i.exec(file);
  if (r) return { version: null, description: r[1].replace(/_/g, ' ') };
  return null;
}

/** Versions in Flyway's order: 1.10 after 1.9. */
export function compareVersions(a: string, b: string): number {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

/** UTF-8 bytes of a string, without TextEncoder (pure, runs anywhere). */
function utf8(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 63));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
  }
  return out;
}

/**
 * Flyway's checksum of a SQL migration: a CRC32 of its lines' UTF-8 bytes, line endings left out
 * and the BOM taken off, as a signed 32-bit number (what flyway_schema_history.checksum holds).
 */
export function flywayChecksum(text: string): number {
  let crc = -1;
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (const line of body.split(/\r\n|\r|\n/)) {
    for (const b of utf8(line)) crc = CRC_TABLE[(crc ^ b) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ -1) | 0;
}

/**
 * The folder's migration files and their state in each connection's history: applied, pending,
 * checksum differs (a Flyway migration edited after it ran), failed; and what a history holds
 * that the folder doesn't.
 */
export function migrationStates(
  files: { path: string; text?: string }[],
  histories: Record<string, SqlMigrationHistory | null>,
): { files: SqlMigrationFileState[]; missing: { connection: string; id: string }[] } {
  const out: SqlMigrationFileState[] = [];
  for (const f of files) {
    const ef = efMigration(f.path);
    const fw = flywayMigration(f.path);
    if (!ef && !(fw && fw.version)) continue;
    const tool = ef ? 'ef' : 'flyway';
    const id = ef ? ef.id : fw!.version!;
    const checksum = fw && f.text !== undefined ? flywayChecksum(f.text) : undefined;
    const states: SqlMigrationFileState['states'] = {};
    for (const [name, h] of Object.entries(histories)) {
      if (!h || h.tool !== tool) {
        states[name] = { state: 'unknown' };
        continue;
      }
      const e = h.entries.find((x) => (tool === 'ef' ? x.id === id : compareVersions(x.id, id) === 0));
      if (!e) states[name] = { state: 'pending' };
      else if (!e.success) states[name] = { state: 'failed', ...(e.at ? { at: e.at } : {}) };
      else if (tool === 'flyway' && checksum !== undefined && e.checksum !== null && e.checksum !== undefined && e.checksum !== checksum) states[name] = { state: 'checksum', ...(e.at ? { at: e.at } : {}) };
      else states[name] = { state: 'applied', ...(e.at ? { at: e.at } : {}) };
    }
    out.push({ path: f.path, tool, id, description: ef ? ef.name : fw!.description, ...(checksum !== undefined ? { checksum } : {}), states });
  }
  out.sort((a, b) => (a.tool === 'flyway' && b.tool === 'flyway' ? compareVersions(a.id, b.id) : a.id.localeCompare(b.id)));
  const missing: { connection: string; id: string }[] = [];
  for (const [name, h] of Object.entries(histories)) {
    if (!h) continue;
    for (const e of h.entries) {
      if (!e.id) continue;
      const here = out.some((f) => f.tool === h.tool && (h.tool === 'ef' ? f.id === e.id : compareVersions(f.id, e.id) === 0));
      if (!here) missing.push({ connection: name, id: e.id });
    }
  }
  return { files: out, missing };
}

/** The migrations tool a folder shows: workspace.json first, then its files. */
export function migrationsOf(config: SqlWorkspaceConfig | null, paths: string[]): { tool: 'ef' | 'flyway' | 'liquibase' | 'sql'; path: string } | null {
  if (config?.migrations) {
    const t = config.migrations.tool;
    return { tool: t === 'ef-core' ? 'ef' : t, path: config.migrations.path.replace(/\/+$/, '') };
  }
  const ef = paths.find((p) => efMigration(p));
  if (ef) return { tool: 'ef', path: ef.slice(0, ef.lastIndexOf('/')) };
  const fw = paths.find((p) => flywayMigration(p)?.version);
  if (fw) return { tool: 'flyway', path: fw.includes('/') ? fw.slice(0, fw.lastIndexOf('/')) : '' };
  return null;
}

/**
 * The INSERT Flyway would have written after running a version: Ridestack adds it, in the same
 * transaction, when it runs a Flyway migration on a database with flyway_schema_history.
 */
export function flywayHistoryInsert(engine: SqlEngine, table: string, file: string, version: string, description: string, checksum: number): string {
  const s = (x: string): string => `'${x.replace(/'/g, "''")}'`;
  const name = file.split('/').pop() ?? file;
  if (engine === 'sqlserver') {
    return `INSERT INTO ${table} ([installed_rank], [version], [description], [type], [script], [checksum], [installed_by], [execution_time], [success]) SELECT COALESCE(MAX([installed_rank]), 0) + 1, ${s(version)}, ${s(description)}, 'SQL', ${s(name)}, ${checksum}, SUSER_SNAME(), 0, 1 FROM ${table};`;
  }
  return `INSERT INTO ${table} (installed_rank, version, description, type, script, checksum, installed_by, execution_time, success) SELECT COALESCE(MAX(installed_rank), 0) + 1, ${s(version)}, ${s(description)}, 'SQL', ${s(name)}, ${checksum}, current_user, 0, true FROM ${table};`;
}

// ─── workspace.json ─────────────────────────────────────────────────────────────────────────

const SECRET_KEY = /pass(word)?|pwd|secret|token|key|credential|connectionstring/i;

/** workspace.json, checked: its connections by name, engine and environment; refused when it holds a secret. */
export function checkWorkspaceConfig(text: string, folderName: string): SqlWorkspaceConfig {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch (err) {
    throw new Error(`workspace.json isn’t JSON: ${(err as Error).message}`);
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('workspace.json holds one JSON object.');
  const found = findSecrets(text);
  if (found.length > 0) throw new Error(`workspace.json holds ${found[0].what} on line ${found[0].line}: no secret goes into it. Keep the sign-in in Ridestack’s connections.`);
  const bad = (o: Record<string, unknown>, where: string): void => {
    for (const [k, x] of Object.entries(o)) {
      if (SECRET_KEY.test(k) && k !== 'signIn') throw new Error(`workspace.json names “${k}”${where}: no secret goes into it.`);
      if (x && typeof x === 'object' && !Array.isArray(x)) bad(x as Record<string, unknown>, where);
    }
  };
  const o = v as Record<string, unknown>;
  bad(o, '');
  const str = (x: unknown, max = 200): string | undefined => (typeof x === 'string' && x.trim() ? x.trim().slice(0, max) : undefined);
  const connections: SqlWorkspaceConnection[] = (Array.isArray(o.connections) ? o.connections : []).slice(0, 50).flatMap((c): SqlWorkspaceConnection[] => {
    if (!c || typeof c !== 'object') return [];
    const x = c as Record<string, unknown>;
    bad(x, ` in a connection`);
    const name = str(x.name, 120);
    const engineWord = String(x.engine ?? '').toLowerCase();
    const engine: SqlEngine | null = ['sqlserver', 'mssql', 'azuresql', 'sql server'].includes(engineWord) ? 'sqlserver' : ['postgres', 'postgresql', 'pg'].includes(engineWord) ? 'postgres' : null;
    if (!name || !engine) return [];
    const environment = str(x.environment, 60);
    const database = str(x.database, 128);
    const signIn = str(x.signIn, 30);
    return [{ name, engine, ...(environment ? { environment } : {}), ...(database ? { database } : {}), ...(signIn ? { signIn } : {}) }];
  });
  const m = o.migrations && typeof o.migrations === 'object' ? (o.migrations as Record<string, unknown>) : null;
  const tool = m ? String(m.tool ?? '').toLowerCase() : '';
  const migPath = m ? str(m.path) : undefined;
  const queries = str(o.queries);
  return {
    ridestack: 1,
    name: str(o.name, 120) ?? folderName,
    connections,
    ...(queries ? { queries } : {}),
    ...(m && migPath && ['ef-core', 'flyway', 'liquibase', 'sql'].includes(tool) ? { migrations: { tool: tool as 'ef-core' | 'flyway' | 'liquibase' | 'sql', path: migPath } } : {}),
  };
}

/** A new workspace.json: the folder's name, the connections chosen, the migrations found. */
export function workspaceConfigText(config: SqlWorkspaceConfig): string {
  return `${JSON.stringify(
    {
      ridestack: 1,
      name: config.name,
      connections: config.connections.map((c) => ({ name: c.name, engine: c.engine === 'postgres' ? 'postgresql' : 'sqlserver', ...(c.environment ? { environment: c.environment } : {}), ...(c.database ? { database: c.database } : {}), ...(c.signIn ? { signIn: c.signIn } : {}) })),
      ...(config.queries ? { queries: config.queries } : {}),
      ...(config.migrations ? { migrations: config.migrations } : {}),
    },
    null,
    2,
  )}\n`;
}

// ─── Secrets ────────────────────────────────────────────────────────────────────────────────

/** Values that stand for a secret kept elsewhere: ${DB_PASSWORD}, {{pwd}}, %PWD%, $(Password), <password>, ***. */
export function isPlaceholder(value: string): boolean {
  const v = value.trim().replace(/^['"]|['"]$/g, '');
  if (!v) return true;
  return /^\$\{.*\}$|^\{\{.*\}\}$|^%[^%]+%$|^\$\(.*\)$|^<.*>$|^\*+$|^•+$|^…$|^\.\.\.$|^\$env:|^\$[A-Z_][A-Z0-9_]*$|^\{[A-Za-z_][\w]*\}$|^#\{.*\}#?$/i.test(v) || /^(your|my|the)?_?-?(password|pwd|secret|changeme|xxx+)$/i.test(v);
}

const PATTERNS: { re: RegExp; what: string; group: number; movable: boolean }[] = [
  // T-SQL: CREATE LOGIN … WITH PASSWORD = '…'; PostgreSQL: CREATE ROLE … PASSWORD '…'. First: a connection string's pattern would take it.
  { re: /\b(?:WITH\s+PASSWORD\s*=\s*|PASSWORD\s+)(N?'(?:[^']|'')+')/gi, what: 'a login’s password', group: 1, movable: false },
  // Password=…; Pwd=…; in an ADO.NET, Npgsql, ODBC or JDBC string.
  { re: /(?:^|[;\s"'{(,])(?:password|pwd)\s*=\s*('(?:[^']|'')*'|"(?:[^"]|"")*"|\{(?:[^}]|\}\})*\}|[^;'"\r\n]+)/gi, what: 'a password in a connection string', group: 1, movable: true },
  // postgres://user:secret@host, sqlserver://…, jdbc:postgresql://user:secret@…
  { re: /\b(?:jdbc:)?(?:postgres(?:ql)?|sqlserver|mssql|mysql):\/\/[^:/\s@'"]+:([^@\s/'"]+)@/gi, what: 'a password in a URL', group: 1, movable: true },
  // "password": "…" in JSON; password: … in YAML.
  { re: /["']?(?:password|pwd|passwd|db_password|client_secret)["']?\s*:\s*("(?:[^"\\]|\\.)*"|'[^']*'|[^\s,#}]+)/gi, what: 'a password', group: 1, movable: false },
  // PGPASSWORD=…, SA_PASSWORD=…, MSSQL_SA_PASSWORD=… in a script or an .env.
  { re: /\b(?:PGPASSWORD|MSSQL_SA_PASSWORD|SA_PASSWORD|DB_PASSWORD|POSTGRES_PASSWORD)\s*[=:]\s*("[^"]*"|'[^']*'|[^\s;]+)/g, what: 'a password in a variable', group: 1, movable: false },
];

/** The passwords a text holds, each once (placeholders left out), in the order of the text. */
export function findSecrets(text: string): SqlFoundSecret[] {
  const out: SqlFoundSecret[] = [];
  const lineAt = (offset: number): number => text.slice(0, offset).split('\n').length;
  for (const p of PATTERNS) {
    p.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = p.re.exec(text))) {
      const value = m[p.group];
      if (!value) continue;
      const start = m.index + m[0].lastIndexOf(value);
      const end = start + value.length;
      if (isPlaceholder(value)) continue;
      if (out.some((s) => start < s.end && end > s.start)) continue;
      out.push({ line: lineAt(start), what: p.what, start, end, movable: p.movable });
      if (out.length >= 50) break;
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** The text with each secret replaced by ••••••• (what the window gets). */
export function maskSecrets(text: string, secrets: SqlFoundSecret[]): string {
  let out = '';
  let at = 0;
  for (const s of [...secrets].sort((a, b) => a.start - b.start)) {
    out += text.slice(at, s.start) + '•••••••';
    at = s.end;
  }
  return out + text.slice(at);
}

/**
 * The connection string around a secret: the quoted string that holds it, else its line from
 * its first Key= or scheme://. What Move to Ridestack reads (shared/sqlConnection.ts detects it).
 */
export function connectionTextAround(text: string, secret: SqlFoundSecret): { text: string; start: number; end: number } {
  const lineStart = text.lastIndexOf('\n', secret.start - 1) + 1;
  const nl = text.indexOf('\n', secret.end);
  const lineEnd = nl < 0 ? text.length : nl;
  const line = text.slice(lineStart, lineEnd);
  const at = secret.start - lineStart;
  for (const q of ['"', "'", '`']) {
    const open = line.lastIndexOf(q, at - 1);
    const close = line.indexOf(q, secret.end - lineStart);
    if (open >= 0 && close > open && !line.slice(open + 1, at).includes(q)) {
      const inner = line.slice(open + 1, close);
      if (/=|:\/\//.test(inner)) return { text: inner, start: lineStart + open + 1, end: lineStart + close };
    }
  }
  const uri = /(?:jdbc:)?(?:postgres(?:ql)?|sqlserver|mssql):\/\/\S+/i.exec(line);
  if (uri && uri.index <= at) return { text: uri[0].replace(/[;,)]+$/, ''), start: lineStart + uri.index, end: lineStart + uri.index + uri[0].replace(/[;,)]+$/, '').length };
  const kv = /(?:server|data source|host|address)\s*=/i.exec(line);
  const from = kv && kv.index <= at ? kv.index : 0;
  const tail = line.slice(from).replace(/^[\s-]*|["'\s;,)]*$/g, '');
  return { text: tail, start: lineStart + from, end: lineStart + from + tail.length };
}

/** The line put in place of a connection string moved to Ridestack (the file keeps its line endings). */
export function movedNote(label: string, commentStyle: 'sql' | 'hash' | 'slash' | 'none'): string {
  const words = `connection: ${label} (its sign-in is kept by Ridestack)`;
  return commentStyle === 'sql' ? `-- ${words}` : commentStyle === 'hash' ? `# ${words}` : commentStyle === 'slash' ? `// ${words}` : words;
}

/** The file's own line ending: \r\n when most of its lines end so. */
export function eolOf(text: string): '\n' | '\r\n' {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length - crlf;
  return crlf > lf ? '\r\n' : '\n';
}

/** The text as saved: the window's \n back to the file's line ending. */
export function withEol(text: string, eol: '\n' | '\r\n'): string {
  const lf = text.replace(/\r\n/g, '\n');
  return eol === '\n' ? lf : lf.replace(/\n/g, '\r\n');
}

/** A workspace's connection matched with a saved one: by label, then by label ignoring case and spaces. */
export function matchConnection<T extends { label: string; broker: string }>(c: SqlWorkspaceConnection, saved: T[]): T | undefined {
  const fits = saved.filter((s) => s.broker === c.engine);
  const norm = (x: string): string => x.toLowerCase().replace(/[\s_-]+/g, '');
  return fits.find((s) => s.label === c.name) ?? fits.find((s) => norm(s.label) === norm(c.name));
}
