// Folders opened as workspaces (lot 4, decision 15A): the SQL explorer reads and writes only
// inside them, only .sql, .json, .md (and Flyway's .conf), 5 MB at most each; nothing in them
// runs by itself. The open ones and the recent ones (pinned or not, the file last shown) are kept
// on this computer, encrypted like the other SQL stores; a folder's workspace.json holds no
// secret. A password found in a file reaches the window masked, and Move to Ridestack saves the
// connection around it in Ridestack's connections, then takes it out of the file. AI assistants
// have no tool on workspaces.
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type {
  SavedConnection,
  SqlMigrationHistory,
  SqlRecentWorkspace,
  SqlSaveMigration,
  SqlWorkspaceConfig,
  SqlWorkspaceFile,
  SqlWorkspaceFileText,
  SqlWorkspaceMigrations,
  SqlWorkspacesState,
  SqlWorkspaceView,
} from '../../shared/types';
import {
  checkWorkspaceConfig,
  CONFIG_PATH,
  connectionTextAround,
  efMigration,
  eolOf,
  findSecrets,
  flywayMigration,
  maskSecrets,
  matchConnection,
  migrationsOf,
  migrationStates,
  movedNote,
  safeRelativePath,
  SKIPPED_FOLDERS,
  withEol,
  WORKSPACE_DEPTH,
  WORKSPACE_FILE_MAX,
  WORKSPACE_FILES_MAX,
  workspaceConfigText,
  workspaceFileKind,
} from '../../shared/sqlWorkspace';
import { detectSqlConnection } from '../../shared/sqlConnection';
import { checkSecret } from '../../shared/connections';
import { BrokerError } from '../brokers/engine/errors';
import { connectionsStore } from '../services/ConnectionsStore';
import { connectionsChanged } from '../ipc/local';
import { sealedStore } from './sealedStore';
import { createSqlPool } from './pool';

const RECENTS_MAX = 20;
/** What Ridestack writes: never an EF Core migration's C#. */
const WRITABLE = /\.(sql|json|md|conf|graphql|gql)$/i;

interface Kept {
  /** Folders open, by path, in the order they were opened. */
  open: string[];
  recents: SqlRecentWorkspace[];
  /** The file shown last, by folder. */
  lastFile: Record<string, string>;
}

const store = sealedStore<Kept>('sql-workspaces', () => ({ open: [], recents: [], lastFile: {} }));

/** A workspace's id: its folder's, stable from one run to the next. */
export const workspaceId = (folder: string): string => createHash('sha256').update(folder.toLowerCase()).digest('hex').slice(0, 16);

/** Reads of the connections a workspace names (their histories), apart from the tabs. */
export const workspacePool = createSqlPool();

function cleanKept(k: Kept): Kept {
  return { open: Array.isArray(k.open) ? k.open : [], recents: Array.isArray(k.recents) ? k.recents : [], lastFile: k.lastFile && typeof k.lastFile === 'object' ? k.lastFile : {} };
}

export async function workspacesState(): Promise<SqlWorkspacesState> {
  const k = cleanKept(await store.read());
  return {
    open: k.open.map((p) => ({ id: workspaceId(p), name: k.recents.find((r) => r.path === p)?.name ?? path.basename(p), path: p })),
    recents: [...k.recents].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at - a.at),
  };
}

/** The folder of an open workspace; refused when it isn't open. */
async function folderOf(id: string): Promise<string> {
  const k = cleanKept(await store.read());
  const folder = k.open.find((p) => workspaceId(p) === id);
  if (!folder) throw new BrokerError('This workspace isn’t open any more.', 'notFound');
  return folder;
}

/** A path inside the folder, checked: relative, and still inside once links are followed. */
async function inside(folder: string, rel: string, exists = true): Promise<{ rel: string; full: string }> {
  const safe = safeRelativePath(rel);
  if (!safe) throw new BrokerError('That path isn’t inside the workspace.', 'refused');
  const root = await fs.realpath(folder);
  const full = path.join(root, ...safe.split('/'));
  const real = exists ? await fs.realpath(full) : path.join(await fs.realpath(path.dirname(full)).catch(() => path.dirname(full)), path.basename(full));
  const back = path.relative(root, real);
  if (!back || back.startsWith('..') || path.isAbsolute(back)) throw new BrokerError('That path leads outside the workspace.', 'refused');
  if (!workspaceFileKind(safe)) throw new BrokerError('Ridestack reads and writes only .sql, .graphql, .json, .md and .conf files.', 'refused');
  return { rel: safe, full: real };
}

async function gitBranch(folder: string): Promise<string | undefined> {
  // The folder or one of its parents holds .git (a folder of a repository).
  let dir = folder;
  for (let i = 0; i < 6; i++) {
    const head = await fs.readFile(path.join(dir, '.git', 'HEAD'), 'utf8').catch(() => null);
    if (head !== null) return /^ref: refs\/heads\/(.+)$/m.exec(head)?.[1]?.trim() ?? head.trim().slice(0, 8);
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return undefined;
}

/** The folder's files Ridestack lists (decision 15A), its workspace.json, its migrations' tool. */
async function scan(folder: string): Promise<SqlWorkspaceView> {
  const files: SqlWorkspaceFile[] = [];
  let truncated = false;
  const walk = async (dir: string, rel: string, depth: number): Promise<void> => {
    if (depth > WORKSPACE_DEPTH || truncated) return;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (files.length >= WORKSPACE_FILES_MAX) {
        truncated = true;
        return;
      }
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (SKIPPED_FOLDERS.has(e.name.toLowerCase()) || (e.name.startsWith('.') && e.name !== '.ridestack')) continue;
        await walk(path.join(dir, e.name), r, depth + 1);
      } else if (e.isFile()) {
        const kind = workspaceFileKind(r);
        if (!kind) continue;
        const st = await fs.stat(path.join(dir, e.name)).catch(() => null);
        if (!st) continue;
        let secrets = 0;
        if (st.size <= WORKSPACE_FILE_MAX && !r.endsWith('.cs')) {
          const text = await fs.readFile(path.join(dir, e.name), 'utf8').catch(() => '');
          secrets = findSecrets(text).length;
        }
        files.push({ path: r, kind, size: st.size, secrets });
      }
    }
  };
  await walk(folder, '', 0);
  let config: SqlWorkspaceConfig | null = null;
  let configError: string | undefined;
  const configText = await fs.readFile(path.join(folder, ...CONFIG_PATH.split('/')), 'utf8').catch(() => null);
  if (configText !== null) {
    try {
      config = checkWorkspaceConfig(configText, path.basename(folder));
    } catch (err) {
      configError = (err as Error).message;
    }
  }
  const k = cleanKept(await store.read());
  const lastFile = k.lastFile[folder];
  const branch = await gitBranch(folder);
  return {
    id: workspaceId(folder),
    name: config?.name ?? path.basename(folder),
    path: folder,
    ...(branch ? { branch } : {}),
    files,
    config,
    ...(configError ? { configError } : {}),
    migrations: migrationsOf(config, files.map((f) => f.path)),
    ...(truncated ? { truncated } : {}),
    ...(lastFile ? { lastFile } : {}),
  };
}

/** Opens a folder as a workspace (several may be open): it goes first in the recents. */
export async function openWorkspace(folderIn: string): Promise<SqlWorkspaceView> {
  if (typeof folderIn !== 'string' || !folderIn || folderIn.length > 1000) throw new BrokerError('The folder is missing.', 'bug');
  const folder = path.resolve(folderIn);
  const st = await fs.stat(folder).catch(() => null);
  if (!st?.isDirectory()) throw new BrokerError(`${folder} isn’t a folder Ridestack can open.`, 'notFound');
  const view = await scan(folder);
  await store.change((k) => {
    const c = cleanKept(k);
    if (!c.open.includes(folder)) c.open.push(folder);
    const old = c.recents.find((r) => r.path === folder);
    c.recents = [{ path: folder, name: view.name, ...(view.branch ? { branch: view.branch } : {}), at: Date.now(), pinned: old?.pinned ?? false }, ...c.recents.filter((r) => r.path !== folder)];
    // The recents unpinned beyond the limit go.
    const pinned = c.recents.filter((r) => r.pinned);
    c.recents = [...pinned, ...c.recents.filter((r) => !r.pinned).slice(0, Math.max(0, RECENTS_MAX - pinned.length))].sort((a, b) => b.at - a.at);
    Object.assign(k, c);
  });
  return view;
}

export async function closeWorkspace(id: string): Promise<SqlWorkspacesState> {
  await store.change((k) => {
    const c = cleanKept(k);
    c.open = c.open.filter((p) => workspaceId(p) !== id);
    Object.assign(k, c);
  });
  return workspacesState();
}

export async function pinWorkspace(folder: string, pinned: boolean): Promise<SqlWorkspacesState> {
  await store.change((k) => {
    const c = cleanKept(k);
    c.recents = c.recents.map((r) => (r.path === folder ? { ...r, pinned } : r));
    Object.assign(k, c);
  });
  return workspacesState();
}

/** Takes a folder out of the recents (and closes it); the folder itself stays as it is. */
export async function forgetWorkspace(folder: string): Promise<SqlWorkspacesState> {
  await store.change((k) => {
    const c = cleanKept(k);
    c.recents = c.recents.filter((r) => r.path !== folder);
    c.open = c.open.filter((p) => p !== folder);
    delete c.lastFile[folder];
    Object.assign(k, c);
  });
  return workspacesState();
}

export async function workspaceView(id: string): Promise<SqlWorkspaceView> {
  return scan(await folderOf(id));
}

export async function setLastFile(id: string, rel: string): Promise<void> {
  const folder = await folderOf(id);
  const safe = safeRelativePath(rel);
  if (!safe) return;
  await store.change((k) => {
    const c = cleanKept(k);
    c.lastFile[folder] = safe;
    Object.assign(k, c);
  });
}

/** A file's text as it is on disk: BOM and line endings kept apart. */
async function readRaw(full: string): Promise<{ text: string; bom: boolean }> {
  const st = await fs.stat(full);
  if (st.size > WORKSPACE_FILE_MAX) throw new BrokerError(`This file is ${Math.round(st.size / 1024 / 1024)} MB: Ridestack reads files of 5 MB at most.`, 'refused');
  const raw = await fs.readFile(full, 'utf8');
  return raw.charCodeAt(0) === 0xfeff ? { text: raw.slice(1), bom: true } : { text: raw, bom: false };
}

function fileText(rel: string, text: string): SqlWorkspaceFileText {
  const secrets = findSecrets(text);
  const eol = eolOf(text);
  const ef = efMigration(rel);
  const fw = flywayMigration(rel);
  const masked = maskSecrets(text, secrets);
  return {
    path: rel,
    text: masked.replace(/\r\n/g, '\n'),
    eol,
    // Where the window's text has \n, a secret's place is told in lines (the offsets are the file's).
    secrets,
    readOnly: secrets.length > 0 || rel.endsWith('.cs'),
    ...(ef ? { migration: { tool: 'ef', id: ef.id } } : fw?.version ? { migration: { tool: 'flyway', id: fw.version } } : {}),
  };
}

export async function readWorkspaceFile(id: string, rel: string): Promise<SqlWorkspaceFileText> {
  const folder = await folderOf(id);
  const { rel: safe, full } = await inside(folder, rel);
  return fileText(safe, (await readRaw(full)).text);
}

/** A migration file's text as main reads it (what "from a migration" is checked against). */
export async function migrationFileText(id: string, rel: string): Promise<{ text: string; name: string; tool: 'ef' | 'flyway' | null; version?: string; description?: string } | null> {
  const folder = await folderOf(id).catch(() => null);
  if (!folder) return null;
  const at = await inside(folder, rel).catch(() => null);
  if (!at) return null;
  const raw = await readRaw(at.full).catch(() => null);
  if (!raw) return null;
  const fw = flywayMigration(at.rel);
  return { text: raw.text, name: at.rel.split('/').pop() ?? at.rel, tool: fw?.version ? 'flyway' : efMigration(at.rel) ? 'ef' : null, ...(fw?.version ? { version: fw.version, description: fw.description } : {}) };
}

/** Saves the editor's text with the file's own line endings and BOM; refused while the file holds a secret. */
export async function saveWorkspaceFile(id: string, rel: string, textIn: unknown): Promise<SqlWorkspaceFileText> {
  const folder = await folderOf(id);
  if (typeof textIn !== 'string' || textIn.length > WORKSPACE_FILE_MAX) throw new BrokerError('The text is missing or too long.', 'refused');
  const { rel: safe, full } = await inside(folder, rel);
  if (!WRITABLE.test(safe)) throw new BrokerError('Ridestack writes only .sql, .graphql, .json, .md and .conf files.', 'refused');
  const was = await readRaw(full);
  if (findSecrets(was.text).length > 0) throw new BrokerError('This file holds a password: move it to Ridestack first, then edit the file.', 'refused');
  if (safe === CONFIG_PATH) checkWorkspaceConfig(textIn, path.basename(folder));
  const text = withEol(textIn, eolOf(was.text));
  await fs.writeFile(full, `${was.bom ? '﻿' : ''}${text}`, 'utf8');
  return fileText(safe, text);
}

/** New files (a migration the Model saved), never over one that exists; their line endings those of the folder's .sql files. */
export async function createWorkspaceFiles(input: unknown): Promise<SqlWorkspaceView> {
  const v = (input ?? {}) as SqlSaveMigration;
  const folder = await folderOf(typeof v.workspaceId === 'string' ? v.workspaceId : '');
  if (!Array.isArray(v.files) || v.files.length === 0 || v.files.length > 10) throw new BrokerError('The files are missing.', 'bug');
  const view = await scan(folder);
  const sibling = view.files.find((f) => f.path.endsWith('.sql'));
  const eol = sibling ? eolOf((await readRaw(path.join(folder, ...sibling.path.split('/')))).text) : '\n';
  const planned: { full: string; text: string }[] = [];
  for (const f of v.files) {
    if (typeof f?.text !== 'string' || f.text.length > WORKSPACE_FILE_MAX) throw new BrokerError('A file is too long.', 'refused');
    const safe = safeRelativePath(String(f.path ?? ''));
    if (!safe || !workspaceFileKind(safe) || !WRITABLE.test(safe)) throw new BrokerError('Ridestack writes only .sql, .graphql, .json, .md and .conf files inside the workspace.', 'refused');
    if (findSecrets(f.text).length > 0) throw new BrokerError('Ridestack writes no password into a workspace’s file.', 'refused');
    const full = path.join(await fs.realpath(folder), ...safe.split('/'));
    if (await fs.stat(full).catch(() => null)) throw new BrokerError(`${safe} exists already: Ridestack never writes over a file.`, 'refused');
    planned.push({ full, text: withEol(f.text, eol) });
  }
  for (const p of planned) {
    await fs.mkdir(path.dirname(p.full), { recursive: true });
    const back = path.relative(await fs.realpath(folder), await fs.realpath(path.dirname(p.full)));
    if (back.startsWith('..') || path.isAbsolute(back)) throw new BrokerError('That path leads outside the workspace.', 'refused');
    await fs.writeFile(p.full, p.text, { encoding: 'utf8', flag: 'wx' });
  }
  return scan(folder);
}

/** Writes .ridestack/workspace.json: the connections by name and environment, never a secret. */
export async function saveWorkspaceConfig(id: string, configIn: unknown): Promise<SqlWorkspaceView> {
  const folder = await folderOf(id);
  const text = workspaceConfigText(checkWorkspaceConfig(JSON.stringify(configIn ?? {}), path.basename(folder)));
  const full = path.join(folder, '.ridestack', 'workspace.json');
  await fs.mkdir(path.dirname(full), { recursive: true });
  const was = await fs.readFile(full, 'utf8').catch(() => null);
  await fs.writeFile(full, was === null ? text : withEol(text, eolOf(was)), 'utf8');
  return scan(folder);
}

/**
 * Move to Ridestack (15A): the connection string around a found password is saved as a Ridestack
 * connection (its password sealed like the others), then the password leaves the file: a comment
 * line of a .sql file becomes a note naming the connection, anywhere else the value is replaced
 * by a placeholder (the app that reads the file is told where it went).
 */
export async function moveSecret(id: string, rel: string, index: number, labelIn: unknown): Promise<{ connection: SavedConnection; file: SqlWorkspaceFileText }> {
  const folder = await folderOf(id);
  const { rel: safe, full } = await inside(folder, rel);
  const raw = await readRaw(full);
  const secrets = findSecrets(raw.text);
  const s = secrets[index];
  if (!s) throw new BrokerError('This password isn’t in the file any more.', 'notFound');
  if (!s.movable) throw new BrokerError('This password isn’t part of a connection string: remove it from the file by hand.', 'refused');
  const around = connectionTextAround(raw.text, s);
  const found = detectSqlConnection(around.text);
  if (!found) throw new BrokerError('Ridestack can’t read a SQL Server or PostgreSQL connection around this password.', 'refused');
  const defaults = found.engine === 'sqlserver' ? { auth: 'sql', encrypt: 'mandatory' } : { auth: 'password', sslmode: 'prefer' };
  const secret = checkSecret({ broker: found.engine, ...defaults, ...found.fields });
  const label = typeof labelIn === 'string' && labelIn.trim() ? labelIn.trim().slice(0, 120) : `${path.basename(rel, path.extname(rel))} (${found.engine === 'sqlserver' ? 'SQL Server' : 'PostgreSQL'})`;
  const connection = await connectionsStore.save({ label, secret, environment: null });
  const lineStart = raw.text.lastIndexOf('\n', s.start - 1) + 1;
  const nl = raw.text.indexOf('\n', s.end);
  const lineEnd = nl < 0 ? raw.text.length : raw.text[nl - 1] === '\r' ? nl - 1 : nl;
  const line = raw.text.slice(lineStart, lineEnd);
  const commentLine = /^\s*--/.test(line) && safe.endsWith('.sql');
  let text = commentLine
    ? `${raw.text.slice(0, lineStart)}${line.match(/^\s*/)?.[0] ?? ''}${movedNote(label, 'sql')}${raw.text.slice(lineEnd)}`
    : `${raw.text.slice(0, s.start)}<kept in Ridestack: ${label.replace(/[<>]/g, '')}>${raw.text.slice(s.end)}`;
  // Another password of the same connection string on the line (a URL's and a Password=) goes too.
  for (const other of findSecrets(text)) if (other.start >= around.start && other.end <= around.end && !commentLine) text = `${text.slice(0, other.start)}<kept in Ridestack>${text.slice(other.end)}`;
  await fs.writeFile(full, `${raw.bom ? '﻿' : ''}${text}`, 'utf8');
  connectionsChanged();
  return { connection, file: fileText(safe, text) };
}

/**
 * The state of the folder's migrations in each database its workspace.json names (15A): each
 * connection matched with a saved one by its name, its history read (reads only, in the
 * workspaces' own pool), each file applied, pending, failed or with a checksum that differs.
 */
export async function workspaceMigrations(id: string): Promise<SqlWorkspaceMigrations> {
  const folder = await folderOf(id);
  const view = await scan(folder);
  const tool = view.migrations?.tool === 'ef' || view.migrations?.tool === 'flyway' ? view.migrations.tool : null;
  const saved = connectionsStore.list().filter((c) => !c.unreadable);
  const connections: SqlWorkspaceMigrations['connections'] = [];
  const histories: Record<string, SqlMigrationHistory | null> = {};
  for (const c of view.config?.connections ?? []) {
    const match = matchConnection(c, saved);
    if (!match) {
      connections.push({ name: c.name, ...(c.environment ? { environment: c.environment } : {}), error: 'Not on this computer: add it to Ridestack’s connections with this name.', history: false });
      histories[c.name] = null;
      continue;
    }
    try {
      const history = await workspacePool.with(match.id, (service) => service.migrationHistory(c.database ?? service.serverInfo().database));
      histories[c.name] = history;
      connections.push({ name: c.name, savedId: match.id, ...(c.environment ? { environment: c.environment } : {}), history: !!history });
    } catch (err) {
      histories[c.name] = null;
      connections.push({ name: c.name, savedId: match.id, ...(c.environment ? { environment: c.environment } : {}), error: (err as Error).message.slice(0, 300), history: false });
    }
  }
  const migrationFiles = view.files.filter((f) => f.kind === 'migration');
  const withText = await Promise.all(
    migrationFiles.map(async (f) => ({ path: f.path, ...(f.path.endsWith('.sql') ? { text: (await readRaw(path.join(folder, ...f.path.split('/'))).catch(() => ({ text: '' }))).text } : {}) })),
  );
  const states = migrationStates(withText, histories);
  return { tool, connections, files: states.files, missing: states.missing };
}

export function closeWorkspacePool(): Promise<void> {
  return workspacePool.closeAll();
}
