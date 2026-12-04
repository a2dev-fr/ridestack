import Store from 'electron-store';
import { randomUUID } from 'node:crypto';
import { canEncrypt, decryptText, encryptText, initSecretBox } from './secretBox';
import {
  ENTITY_KINDS,
  DEV_ENVIRONMENT_ID,
  ENVIRONMENT_COLORS,
  PROD_ENVIRONMENT_ID,
  type BrokerKind,
  type LocalBrokerCounts,
  type LocalBrokerInfo,
  type LocalBrokerOnQuit,
  type LocalBrokerRight,
  type LocalBrokerSettings,
  type LocalBrokerSource,
  type AllowLevel,
  type ConnectionEnvironment,
  type ConnectionEnvironmentInput,
  type ConnectionDetails,
  type ConnectionMetaPatch,
  type ConnectionSecret,
  type EntityCapabilities,
  type EntityKind,
  type EnvironmentColor,
  type EnvironmentRules,
  type LastEntity,
  type SavedConnection,
  type SavedConnectionInput,
  type SqlRules,
  type GqlRules,
  usesEntra,
} from '../../shared/types';
import { checkSqlRules, DEFAULT_SQL_RULES, NO_SQL_RULES } from '../../shared/sqlRules';
import { checkGqlRules, DEFAULT_GQL_RULES, NO_GQL_RULES } from '../../shared/gqlRules';
import {
  checkSecret,
  keepsSavedConsolePassword,
  keepsSavedPassword,
  requireBrokerAvailable,
  summarizeSecret,
} from '../../shared/connections';
import { keepsSavedSqlPassword } from '../../shared/sqlConnection';
import { DEFAULT_RULES, isAllowLevel, lowerLevel } from '../../shared/environmentRules';
import { checkEnvironmentTheme } from '../../shared/environmentTheme';
import {
  LOCAL_ROOT_KEY_NAME,
  LOCAL_TLS_OFFSET,
  isLocalKeyName,
  isLocalPort,
  localConnectionString,
} from '../../shared/local';
import { queueNode, subscriptionNode } from '../brokers/servicebus/ids';
import { localDataDir } from '../brokers/local/paths';

/** An added key of a local broker; kept encrypted with the connection's other secrets. */
export interface LocalKey {
  name: string;
  key: string;
  rights: LocalBrokerRight[];
}

/** An added key without its secret: what can be shown and listed. */
export type LocalKeyInfo = Pick<LocalKey, 'name' | 'rights'>;

/** A local broker as main uses it: its settings, folder and the names of its added keys. */
export interface LocalBroker extends LocalBrokerSettings {
  id: string;
  label: string;
  folder: string;
  dataDir: string;
  tlsPort: number;
  source: LocalBrokerSource;
  /** Names and rights only: the keys themselves come from localKeys(). */
  keys: LocalKeyInfo[];
}

/** On disk, next to the connection: no secret but the sealed keys. */
interface StoredLocal extends LocalBrokerSettings {
  folder: string;
  source: LocalBrokerSource;
  counts?: LocalBrokerCounts;
  /** safeStorage-encrypted LocalKey[] as JSON, base64. */
  keys?: string;
  /** The same in plaintext, when the OS offers no encryption. */
  plainKeys?: string;
}

const RIGHTS: readonly LocalBrokerRight[] = ['Manage', 'Send', 'Listen'];

/**
 * On-disk shape. Secrets (SAS keys, passwords) are encrypted with the OS
 * keystore (DPAPI on Windows, Keychain on macOS, libsecret on Linux) through
 * Electron's safeStorage. Plaintext is only kept when the OS offers no
 * encryption, and entries saved by older versions are migrated on first read.
 *
 * Format 2 (multi-broker) stores the whole ConnectionSecret as JSON; entries
 * without `format` were saved by Ridestack 1.x and hold a Service Bus
 * connection string.
 */
interface StoredConnection {
  id: string;
  label: string;
  /** Absent in 1.x entries: Service Bus. */
  broker?: BrokerKind;
  /** 2: the secret is a ConnectionSecret as JSON. Absent: a 1.x connection string. */
  format?: 2;
  /** safeStorage-encrypted secret, base64. */
  secret?: string;
  /** Format 2 secret in plaintext, when the OS offers no encryption. */
  plainSecret?: string;
  /** Plaintext saved by Ridestack 1.1 and earlier, or its fallback when encryption is unavailable. */
  connectionString?: string;
  /** Where it connects (no secret), kept in clear since format 2. */
  endpoint?: string;
  // Start page details: no secret, sent to the renderer as they are.
  /** Environment id. */
  environment?: string;
  pinned?: boolean;
  lastUsedAt?: number;
  lastEntity?: LastEntity;
  /** A local broker: Ridestack runs the emulator it connects to. */
  local?: StoredLocal;
  /**
   * Written in clear before 1.1.1: the Entra ID account a connection signs in with. init() removes
   * it; the account is read from the encrypted secret and kept in memory (`accounts`).
   */
  account?: { id: string; username: string };
}

interface Schema {
  connections: StoredConnection[];
  /** PROD (once its colour was changed) and the environments the user created. */
  environments: ConnectionEnvironment[];
  /** The rules of connections without an environment, once changed. */
  untagged?: Partial<EnvironmentRules>;
  /** Database changes' rules (17A) by environment id, 'untagged' for connections without one, once changed. */
  sqlRules?: Record<string, unknown>;
  /** GraphQL's rules (10A, 11A) by environment id, 'untagged' for connections without one, once changed. */
  gqlRules?: Record<string, unknown>;
}

const PROD_DEFAULT: ConnectionEnvironment = { id: PROD_ENVIRONMENT_ID, name: 'PROD', color: 'red', allow: 'all', confirm: true };
const DEV_DEFAULT: ConnectionEnvironment = { id: DEV_ENVIRONMENT_ID, name: 'DEV', color: 'purple', allow: 'all', confirm: false };
const BUILT_IN = [PROD_DEFAULT, DEV_DEFAULT];
/** The id of DEV when it was LOCAL, in the builds before 1.0. */
const FORMER_LOCAL_ID = 'local';
const ENVIRONMENT_NAME_MAX = 24;
const UNREADABLE_ERROR =
  'This connection was saved by another Windows account or computer: edit it to enter its secret again.';

/** An environment's theme as kept: none when it follows the app (shared/environmentTheme.ts). */
function themeOf(value: unknown): Pick<ConnectionEnvironment, 'theme'> {
  const theme = checkEnvironmentTheme(value);
  return theme ? { theme } : {};
}

function isColor(value: unknown): value is EnvironmentColor {
  return ENVIRONMENT_COLORS.includes(value as EnvironmentColor);
}

function shortText(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value !== '' && value.length <= max ? value : undefined;
}

function entityKind(value: unknown): EntityKind | undefined {
  return ENTITY_KINDS.includes(value as EntityKind) ? (value as EntityKind) : undefined;
}

/**
 * A last entity from the renderer or from disk, checked field by field.
 * Entries saved before entity ids existed ({ kind, name, topic? }, Service
 * Bus only) are converted.
 */
function cleanLastEntity(value: unknown): LastEntity | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const name = shortText(v.name, 260);
  const kind = entityKind(v.kind);
  if (!name || !kind) return undefined;
  if (v.id === undefined) {
    if (kind === 'queue') return queueNode(name);
    const topic = shortText(v.topic, 260);
    if (kind === 'subscription' && topic) return subscriptionNode(topic, name);
    return undefined;
  }
  const id = shortText(v.id, 600);
  if (!id) return undefined;
  const p = v.parent as Record<string, unknown> | undefined;
  const parentId = shortText(p?.id, 600);
  const parentName = shortText(p?.name, 260);
  const parentKind = entityKind(p?.kind);
  return {
    id,
    kind,
    name,
    parent: parentId && parentName && parentKind ? { id: parentId, kind: parentKind, name: parentName } : undefined,
    browsable: v.browsable === true,
    sendable: v.sendable === true,
    childKind: entityKind(v.childKind),
    capabilities: cleanEntityCapabilities(v.capabilities),
    detail: shortText(v.detail, 40),
  };
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return allowed.includes(value as T) ? (value as T) : undefined;
}

function flags<K extends string>(value: unknown, keys: readonly K[]): Record<K, boolean> | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  if (!keys.every((k) => typeof v[k] === 'boolean')) return undefined;
  return Object.fromEntries(keys.map((k) => [k, v[k]])) as Record<K, boolean>;
}

/** An entity's capability overrides from the renderer or from disk, field by field. */
function cleanEntityCapabilities(value: unknown): EntityCapabilities | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const bool = (x: unknown): boolean | undefined => (typeof x === 'boolean' ? x : undefined);
  const caps: EntityCapabilities = {
    browse: oneOf(v.browse, ['peek', 'snapshot'] as const),
    paging: bool(v.paging),
    liveTail: bool(v.liveTail),
    positions: bool(v.positions),
    enqueuedTime: oneOf(v.enqueuedTime, ['broker', 'sender', 'none'] as const),
    deadLetter: oneOf(v.deadLetter, ['subqueue', 'none'] as const),
    actions: flags(v.actions, ['delete', 'deadLetter', 'resubmit', 'cancelScheduled'] as const),
    purge: flags(v.purge, ['full', 'byDate'] as const),
  };
  const set = Object.fromEntries(Object.entries(caps).filter(([, x]) => x !== undefined));
  return Object.keys(set).length > 0 ? (set as EntityCapabilities) : undefined;
}

/**
 * Passwords left empty while editing come from the saved secret, only while they would go to
 * the same user at the same addresses (keepsSavedPassword): the window can never have a saved
 * password sent to a host of its choosing.
 */
function keepPasswords(next: ConnectionSecret, old: ConnectionSecret): ConnectionSecret {
  if (next.broker === 'rabbitmq' && old.broker === 'rabbitmq') {
    return next.password === '' && keepsSavedPassword(next, old) ? { ...next, password: old.password } : next;
  }
  if ((next.broker === 'activemq' || next.broker === 'artemis') && old.broker === next.broker) {
    const kept = { ...next };
    if (kept.password === '' && keepsSavedPassword(kept, old)) kept.password = old.password;
    if (kept.jolokiaPassword === '' && keepsSavedConsolePassword(kept, old)) kept.jolokiaPassword = old.jolokiaPassword;
    return kept;
  }
  if (next.broker === 'sqlserver' && old.broker === 'sqlserver') {
    if (next.auth === 'entra-sp') {
      // The app's secret or certificate stays with the same app in the same directory.
      if (next.clientSecret || next.clientCertificate || !keepsSavedSqlPassword(next, old)) return next;
      return { ...next, ...(old.clientCertificate ? { clientCertificate: old.clientCertificate } : { clientSecret: old.clientSecret }) };
    }
    return next.password === '' && keepsSavedSqlPassword(next, old) ? { ...next, password: old.password } : next;
  }
  if (next.broker === 'postgres' && old.broker === 'postgres') {
    // The password, and the client key and its password, stay with the same role at the same server.
    if (!keepsSavedSqlPassword(next, old)) return next;
    const kept = { ...next };
    if (kept.password === '') kept.password = old.password;
    if (kept.auth === 'cert' && !kept.sslKey) {
      kept.sslKey = old.sslKey;
      kept.sslKeyPassword = kept.sslKeyPassword || old.sslKeyPassword;
    }
    return kept;
  }
  return next;
}

class ConnectionsStore {
  private store = new Store<Schema>({
    name: 'connections',
    defaults: { connections: [], environments: [] },
  });

  /** Saved connections whose secret this account can't decrypt (another Windows account or computer). */
  private unreadable = new Set<string>();
  /** The names and rights of each local broker's added keys, read once at start: no secret. */
  private keyInfo = new Map<string, LocalKeyInfo[]>();
  /**
   * The Entra ID account each saved connection signs in with (its ID and user name), for the start
   * page: read from the encrypted secret, never written in clear.
   */
  private accounts = new Map<string, { id: string; username: string }>();
  /** A SQL connection's database, read from its secret (kept in memory, as accounts). */
  private databases = new Map<string, string>();

  /**
   * Run once at start, before the window or an assistant asks for anything. It seals the
   * plaintext secrets older versions left, moves LOCAL's connections to DEV (mergeDevEnvironment),
   * notes which secrets this account can't read,
   * fills the addresses older entries lack, and encrypts again what the OS asks to.
   * Nothing it decrypts is kept: only whether it could, the names of the added keys, and the Entra
   * ID account a connection signs in with (removed from the clear part of older entries).
   */
  async init(): Promise<void> {
    this.mergeDevEnvironment();
    const encrypt = await initSecretBox();
    const patches = new Map<string, Partial<StoredConnection>>();
    for (const c of this.raw()) {
      const patch: Partial<StoredConnection> = {};
      let text: string | undefined;
      if (c.secret) {
        try {
          const read = await decryptText(c.secret);
          text = read.text;
          if (read.reEncrypt) patch.secret = await encryptText(read.text);
        } catch {
          this.unreadable.add(c.id);
        }
      } else {
        text = (c.format === 2 ? c.plainSecret : c.connectionString) ?? undefined;
        // Plaintext kept by Ridestack 1.1 and earlier, or while the OS offered no encryption.
        if (text && encrypt) {
          patch.secret = await encryptText(text);
          patch.plainSecret = undefined;
          patch.connectionString = undefined;
        }
      }
      if (text !== undefined) {
        try {
          const secret = this.parseSecret(c, text);
          if (!c.endpoint) patch.endpoint = summarizeSecret(secret)?.endpoint;
          this.rememberAccount(c.id, secret);
        } catch {
          // An entry that doesn't parse shows no address.
        }
      }
      if (c.account !== undefined) patch.account = undefined;
      if (c.local) {
        const keys = await this.readKeys(c.local);
        this.keyInfo.set(c.id, keys.map(({ name, rights }) => ({ name, rights })));
        if (c.local.keys === undefined && c.local.plainKeys && encrypt && keys.length > 0) {
          patch.local = { ...c.local, ...(await this.sealKeys(keys)) };
        }
      }
      if (Object.keys(patch).length > 0) patches.set(c.id, patch);
    }
    if (patches.size > 0) {
      this.store.set(
        'connections',
        this.raw().map((c) => {
          const patch = patches.get(c.id);
          return patch ? { ...c, ...patch } : c;
        }),
      );
    }
  }

  /** Only meaningful once init() has run. */
  isEncrypted(): boolean {
    return canEncrypt();
  }

  /**
   * A secret as format 2 fields; every other secret field is cleared, so no old copy remains.
   * Encryption is the only wait: callers seal first, then change the store in one go.
   */
  private async seal(secret: ConnectionSecret): Promise<Partial<StoredConnection>> {
    const json = JSON.stringify(secret);
    const encrypted = this.isEncrypted() ? await encryptText(json) : undefined;
    return {
      format: 2,
      broker: secret.broker,
      secret: encrypted,
      plainSecret: encrypted === undefined ? json : undefined,
      connectionString: undefined,
      endpoint: summarizeSecret(secret)?.endpoint,
      // Never in clear: rememberAccount keeps it in memory.
      account: undefined,
    };
  }

  /** The Entra ID account a secret signs in with, and a SQL connection's database, kept in memory for list(). */
  private rememberAccount(id: string, secret: ConnectionSecret): void {
    const database = secret.broker === 'sqlserver' || secret.broker === 'postgres' ? secret.database : undefined;
    if (database) this.databases.set(id, database);
    else this.databases.delete(id);
    if (usesEntra(secret)) this.accounts.set(id, { id: secret.accountId, username: secret.username });
    else if ((secret.broker === 'sqlserver' || secret.broker === 'postgres' || secret.broker === 'graphql') && secret.auth === 'entra' && secret.accountId && secret.username) {
      this.accounts.set(id, { id: secret.accountId, username: secret.username });
    } else this.accounts.delete(id);
  }

  private parseSecret(c: StoredConnection, text: string): ConnectionSecret {
    if (c.format === 2) return checkSecret(JSON.parse(text));
    return { broker: 'servicebus', connectionString: text };
  }

  /** The secret of an entry; throws when it was encrypted elsewhere. */
  private async readSecret(c: StoredConnection): Promise<ConnectionSecret> {
    const text = c.secret
      ? (await decryptText(c.secret)).text
      : ((c.format === 2 ? c.plainSecret : c.connectionString) ?? '');
    return this.parseSecret(c, text);
  }

  private async endpointOf(c: StoredConnection): Promise<string | undefined> {
    if (c.endpoint) return c.endpoint;
    try {
      return summarizeSecret(await this.readSecret(c))?.endpoint;
    } catch {
      return undefined;
    }
  }

  private raw(): StoredConnection[] {
    return this.store.get('connections');
  }

  private update(id: string, change: (c: StoredConnection) => StoredConnection): void {
    const connections = this.raw();
    const idx = connections.findIndex((c) => c.id === id);
    if (idx < 0) throw new Error('This saved connection no longer exists.');
    const next = [...connections];
    next[idx] = change(connections[idx]);
    this.store.set('connections', next);
  }

  /**
   * Run by init(). A DEV environment the user made by hand becomes the built-in one,
   * and so does LOCAL, built in before DEV replaced it: their connections are tagged
   * DEV. The colour and rules kept are the built-in DEV's once saved, else the
   * hand-made DEV's, else LOCAL's.
   */
  private mergeDevEnvironment(): void {
    const stored = this.store.get('environments') ?? [];
    const own = stored.find(
      (e) => e.id !== DEV_ENVIRONMENT_ID && e.id !== FORMER_LOCAL_ID && e.name.trim().toLowerCase() === 'dev',
    );
    const former = stored.find((e) => e.id === FORMER_LOCAL_ID);
    // LOCAL was stored only once changed: its connections may be all that is left of it.
    const ids = new Set([FORMER_LOCAL_ID, ...(own ? [own.id] : [])]);
    const retag = this.raw().some((c) => c.environment !== undefined && ids.has(c.environment));
    if (!own && !former && !retag) return;
    const next = stored.filter((e) => !ids.has(e.id));
    const from = own ?? former;
    if (from && !next.some((e) => e.id === DEV_ENVIRONMENT_ID)) {
      next.push({
        ...DEV_DEFAULT,
        color: isColor(from.color) ? from.color : DEV_DEFAULT.color,
        allow: isAllowLevel(from.allow) ? from.allow : DEV_DEFAULT.allow,
        confirm: !!from.confirm,
        ...themeOf(from.theme),
      });
    }
    this.store.set('environments', next);
    this.store.set(
      'connections',
      this.raw().map((c) =>
        c.environment !== undefined && ids.has(c.environment) ? { ...c, environment: DEV_ENVIRONMENT_ID } : c,
      ),
    );
  }

  /**
   * PROD and DEV first (always there), then the environments the user
   * created. Entries saved before the confirmation or the level existed get
   * their defaults: the name asked on PROD only, everything allowed.
   */
  environments(): ConnectionEnvironment[] {
    const stored = this.store.get('environments') ?? [];
    const builtIn = BUILT_IN.map((def) => {
      const saved = stored.find((e) => e.id === def.id);
      return {
        ...def,
        color: isColor(saved?.color) ? saved.color : def.color,
        allow: isAllowLevel(saved?.allow) ? saved.allow : def.allow,
        confirm: typeof saved?.confirm === 'boolean' ? saved.confirm : def.confirm,
        ...themeOf(saved?.theme),
      };
    });
    return [
      ...builtIn,
      ...stored
        .filter((e) => !BUILT_IN.some((b) => b.id === e.id))
        .map(({ theme, ...e }) => ({
          ...e,
          allow: isAllowLevel(e.allow) ? e.allow : DEFAULT_RULES.allow,
          confirm: typeof e.confirm === 'boolean' ? e.confirm : DEFAULT_RULES.confirm,
          ...themeOf(theme),
        })),
    ];
  }

  /** The rules of saved connections without an environment, and of connections used once. */
  untaggedRules(): EnvironmentRules {
    const saved = this.store.get('untagged') ?? {};
    return {
      allow: isAllowLevel(saved.allow) ? saved.allow : DEFAULT_RULES.allow,
      confirm: typeof saved.confirm === 'boolean' ? saved.confirm : DEFAULT_RULES.confirm,
    };
  }

  saveUntaggedRules(input: Partial<EnvironmentRules>): EnvironmentRules {
    const current = this.untaggedRules();
    const next: EnvironmentRules = {
      allow: isAllowLevel(input?.allow) ? input.allow : current.allow,
      confirm: typeof input?.confirm === 'boolean' ? input.confirm : current.confirm,
    };
    this.store.set('untagged', next);
    return next;
  }

  /**
   * What a tab may change: the rules of its saved connection's environment,
   * else those of connections without one (a connection used once has no id).
   */
  rulesFor(savedId: string | undefined): { rules: EnvironmentRules; environment?: ConnectionEnvironment } {
    const tag = savedId ? this.raw().find((c) => c.id === savedId)?.environment : undefined;
    const environment = tag ? this.environments().find((e) => e.id === tag) : undefined;
    return environment
      ? { rules: { allow: environment.allow, confirm: environment.confirm }, environment }
      : { rules: this.untaggedRules() };
  }

  /**
   * The rules of database changes (17A) of an environment ('untagged': connections without one):
   * PROD's start on with the canvas's defaults, the others off until switched on.
   */
  sqlRulesOf(environmentId: string): SqlRules {
    const saved = (this.store.get('sqlRules') ?? {})[environmentId];
    const fallback = environmentId === PROD_ENVIRONMENT_ID ? DEFAULT_SQL_RULES : NO_SQL_RULES;
    return saved ? checkSqlRules(saved, fallback) : fallback;
  }

  /** Every environment's rules of database changes, and those of connections without one. */
  allSqlRules(): Record<string, SqlRules> {
    const out: Record<string, SqlRules> = { untagged: this.sqlRulesOf('untagged') };
    for (const e of this.environments()) out[e.id] = this.sqlRulesOf(e.id);
    return out;
  }

  saveSqlRules(environmentId: string, rules: unknown): SqlRules {
    if (environmentId !== 'untagged' && !this.environments().some((e) => e.id === environmentId)) throw new Error('This environment no longer exists.');
    const next = checkSqlRules(rules, this.sqlRulesOf(environmentId));
    this.store.set('sqlRules', { ...(this.store.get('sqlRules') ?? {}), [environmentId]: next });
    return next;
  }

  /** GraphQL's rules (10A, 11A) of an environment: PROD's on with the canvas's defaults, the others off. */
  gqlRulesOf(environmentId: string): GqlRules {
    const saved = (this.store.get('gqlRules') ?? {})[environmentId];
    const fallback = environmentId === PROD_ENVIRONMENT_ID ? DEFAULT_GQL_RULES : NO_GQL_RULES;
    return saved ? checkGqlRules(saved, fallback) : fallback;
  }

  allGqlRules(): Record<string, GqlRules> {
    const out: Record<string, GqlRules> = { untagged: this.gqlRulesOf('untagged') };
    for (const e of this.environments()) out[e.id] = this.gqlRulesOf(e.id);
    return out;
  }

  saveGqlRules(environmentId: string, rules: unknown): GqlRules {
    if (environmentId !== 'untagged' && !this.environments().some((e) => e.id === environmentId)) throw new Error('This environment no longer exists.');
    const next = checkGqlRules(rules, this.gqlRulesOf(environmentId));
    this.store.set('gqlRules', { ...(this.store.get('gqlRules') ?? {}), [environmentId]: next });
    return next;
  }

  /** A GraphQL tab's rules: its saved connection's environment's, else those without one. */
  gqlRulesFor(savedId: string | undefined): GqlRules {
    const tag = savedId ? this.raw().find((c) => c.id === savedId)?.environment : undefined;
    const known = tag && this.environments().some((e) => e.id === tag) ? tag : 'untagged';
    return this.gqlRulesOf(known);
  }

  /** A tab's rules of database changes: its saved connection's environment's, else those without one. */
  sqlRulesFor(savedId: string | undefined): SqlRules {
    const tag = savedId ? this.raw().find((c) => c.id === savedId)?.environment : undefined;
    const known = tag && this.environments().some((e) => e.id === tag) ? tag : 'untagged';
    return this.sqlRulesOf(known);
  }

  /** Every environment, and the connections without one, down to `level` at most. */
  lowerAllLevels(level: AllowLevel): void {
    if (!isAllowLevel(level)) throw new Error('Unknown level.');
    // Built-in ones are written in full, as saveEnvironment does.
    this.store.set(
      'environments',
      this.environments().map((e) => ({ ...e, allow: lowerLevel(e.allow, level) })),
    );
    const untagged = this.untaggedRules();
    this.store.set('untagged', { ...untagged, allow: lowerLevel(untagged.allow, level) });
  }

  /** Values come from the renderer: an unknown environment means none. */
  private cleanEnvironment(value: unknown): string | undefined {
    return typeof value === 'string' && this.environments().some((e) => e.id === value)
      ? value
      : undefined;
  }

  saveEnvironment(input: ConnectionEnvironmentInput): ConnectionEnvironment {
    if (!input || !isColor(input.color)) throw new Error('Pick one of the proposed colours.');
    const all = this.environments();
    const builtIn = all.filter((e) => BUILT_IN.some((b) => b.id === e.id));
    const stored = all.filter((e) => !BUILT_IN.some((b) => b.id === e.id));
    const def = BUILT_IN.find((b) => b.id === input.id);
    if (def) {
      // PROD's and DEV's colour and rules change, not their names.
      const current = builtIn.find((e) => e.id === def.id) ?? def;
      const env: ConnectionEnvironment = {
        ...def,
        color: input.color,
        allow: isAllowLevel(input.allow) ? input.allow : current.allow,
        confirm: typeof input.confirm === 'boolean' ? input.confirm : current.confirm,
        ...themeOf(input.theme === undefined ? current.theme : input.theme),
      };
      this.store.set('environments', [...builtIn.map((e) => (e.id === env.id ? env : e)), ...stored]);
      return env;
    }
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) throw new Error('An environment needs a name.');
    if (name.length > ENVIRONMENT_NAME_MAX) {
      throw new Error(`An environment name has ${ENVIRONMENT_NAME_MAX} characters at most.`);
    }
    if (all.some((e) => e.id !== input.id && e.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(`There is already an environment named ${name}.`);
    }
    const idx = input.id ? stored.findIndex((e) => e.id === input.id) : -1;
    if (input.id && idx < 0) throw new Error('This environment no longer exists.');
    const env: ConnectionEnvironment = {
      id: idx >= 0 ? stored[idx].id : `env-${randomUUID()}`,
      name,
      color: input.color,
      allow: isAllowLevel(input.allow) ? input.allow : idx >= 0 ? stored[idx].allow : DEFAULT_RULES.allow,
      confirm:
        typeof input.confirm === 'boolean' ? input.confirm : idx >= 0 ? stored[idx].confirm : DEFAULT_RULES.confirm,
      ...themeOf(input.theme === undefined && idx >= 0 ? stored[idx].theme : input.theme),
    };
    const next = [...stored];
    if (idx >= 0) next[idx] = env;
    else next.push(env);
    this.store.set('environments', [...builtIn, ...next]);
    return env;
  }

  /** Connections tagged with it lose the tag. */
  deleteEnvironment(id: string): void {
    const def = BUILT_IN.find((b) => b.id === id);
    if (def) throw new Error(`${def.name} is built in: it can’t be deleted.`);
    const all = this.environments();
    this.store.set('environments', all.filter((e) => e.id !== id));
    this.store.set(
      'connections',
      this.raw().map((c) => (c.environment === id ? { ...c, environment: undefined } : c)),
    );
  }

  /** What the renderer may see: no secret, only where it connects. */
  list(): SavedConnection[] {
    const known = new Set(this.environments().map((e) => e.id));
    return this.raw().map((c) => {
      const base = {
        id: c.id,
        label: c.label,
        broker: c.broker ?? 'servicebus',
        environment: c.environment && known.has(c.environment) ? c.environment : undefined,
        pinned: c.pinned,
        lastUsedAt: c.lastUsedAt,
        // Older entries are converted to the current shape on the way out.
        lastEntity: cleanLastEntity(c.lastEntity),
        local: c.local ? this.localInfo(c.id, c.local) : undefined,
        account: this.accounts.get(c.id),
        database: this.databases.get(c.id),
      };
      if (c.local) return { ...base, endpoint: `localhost:${c.local.port}` };
      // Encrypted by another Windows user or machine: the key is gone (init() tried it).
      return this.unreadable.has(c.id) ? { ...base, endpoint: c.endpoint, unreadable: true } : { ...base, endpoint: c.endpoint };
    });
  }

  /** The secret, for main only (connecting). Throws if unknown or unreadable. */
  async secretFor(id: string): Promise<ConnectionSecret> {
    const c = this.raw().find((x) => x.id === id);
    if (!c) throw new Error('This saved connection no longer exists.');
    // A local broker: its emulator, on the port it has now, with its public root key.
    if (c.local) return { broker: 'servicebus', connectionString: localConnectionString(c.local.port), localEmulator: true };
    let secret: ConnectionSecret;
    try {
      secret = await this.readSecret(c);
    } catch {
      throw new Error(UNREADABLE_ERROR);
    }
    if (secret.broker === 'servicebus' && secret.auth !== 'entra' && !secret.connectionString) {
      throw new Error('This saved connection has no connection string.');
    }
    return secret;
  }

  /**
   * A secret being edited, its empty passwords taken from the saved one (as
   * saving would): what the connection checks run with, before saving.
   */
  async secretWithSaved(id: string | undefined, next: ConnectionSecret): Promise<ConnectionSecret> {
    const existing = id ? this.raw().find((x) => x.id === id) : undefined;
    if (!existing || next.broker === 'servicebus') return next;
    try {
      return keepPasswords(next, await this.readSecret(existing));
    } catch {
      return next;
    }
  }

  /** The fields of a saved secret that may be shown to edit it (no key, no password). */
  async details(id: string): Promise<ConnectionDetails> {
    const c = this.raw().find((x) => x.id === id);
    if (!c) throw new Error('This saved connection no longer exists.');
    let secret: ConnectionSecret;
    try {
      secret = await this.readSecret(c);
    } catch {
      return null;
    }
    switch (secret.broker) {
      case 'rabbitmq': {
        const { managementUrl, amqpUrl, vhost, username } = secret;
        return { broker: 'rabbitmq', managementUrl, amqpUrl, vhost, username };
      }
      case 'activemq':
      case 'artemis': {
        const { broker, amqpUrl, username, jolokiaUrl, jolokiaUsername, queues } = secret;
        return { broker, amqpUrl, username, jolokiaUrl, jolokiaUsername, queues };
      }
      case 'servicebus':
      case 'queuestorage':
        // Entra ID: the namespace (the storage account), directory and account, none of them secret.
        return secret.auth === 'entra' ? secret : null;
      case 'sqlserver': {
        // Everything but the password: the server, the login, the options.
        const shown = { ...secret };
        delete shown.password;
        delete shown.clientSecret;
        delete shown.clientCertificate;
        return shown;
      }
      case 'postgres': {
        const shown = { ...secret };
        delete shown.password;
        delete shown.sslKey;
        delete shown.sslKeyPassword;
        return shown;
      }
      case 'graphql':
        // The address and the token's source: the gate edits the rest through a draft held in main.
        return { broker: 'graphql', url: secret.url, auth: secret.auth };
      default:
        return null;
    }
  }

  /**
   * Editing without a new secret keeps the saved one, and keeps what isn't
   * given. An edited connection with an empty password (RabbitMQ, ActiveMQ)
   * keeps the saved password.
   */
  async save(input: SavedConnectionInput): Promise<SavedConnection> {
    const before = input.id ? this.raw().find((c) => c.id === input.id) : undefined;
    // A local broker's connection string follows its settings (updateLocal).
    let newSecret = input.secret !== undefined && !before?.local ? checkSecret(input.secret) : undefined;
    if (newSecret) requireBrokerAvailable(newSecret.broker);
    if (newSecret && newSecret.broker !== 'servicebus' && before) {
      try {
        newSecret = keepPasswords(newSecret, await this.readSecret(before));
      } catch {
        // Unreadable: the empty passwords stand.
      }
    }
    if (!newSecret && !before) throw new Error('The connection details are required.');
    // The waits (decrypting, encrypting) come first; the store changes in one go after them.
    const sealed = newSecret ? await this.seal(newSecret) : undefined;
    const oldEndpoint = newSecret && before ? await this.endpointOf(before) : undefined;
    const connections = [...this.raw()];
    const idx = before ? connections.findIndex((c) => c.id === before.id) : -1;
    if (!newSecret && idx < 0) throw new Error('This saved connection no longer exists.');
    const existing: StoredConnection | undefined = idx >= 0 ? connections[idx] : undefined;
    let stored: StoredConnection = {
      ...existing,
      id: existing?.id ?? randomUUID(),
      label: input.label,
    };
    if (newSecret && sealed) {
      const oldBroker = existing ? (existing.broker ?? 'servicebus') : undefined;
      stored = { ...stored, ...sealed };
      // Another broker or namespace: the last opened entity isn't there.
      if (oldBroker !== newSecret.broker || oldEndpoint?.toLowerCase() !== stored.endpoint?.toLowerCase()) {
        stored.lastEntity = undefined;
      }
    }
    if (input.environment !== undefined) stored.environment = this.cleanEnvironment(input.environment);
    if (typeof input.pinned === 'boolean') stored.pinned = input.pinned;
    if (existing) connections[idx] = stored;
    else connections.push(stored);
    this.store.set('connections', connections);
    if (sealed) this.unreadable.delete(stored.id);
    if (newSecret) this.rememberAccount(stored.id, newSecret);
    return (
      this.list().find((c) => c.id === stored.id) ?? {
        id: stored.id,
        label: stored.label,
        broker: stored.broker ?? 'servicebus',
      }
    );
  }

  /** The queues an ActiveMQ / Artemis connection without its console shows (pinned from the sidebar). */
  async updatePinnedQueues(id: string, entries: string[]): Promise<void> {
    const before = this.raw().find((c) => c.id === id);
    if (!before) throw new Error('This saved connection no longer exists.');
    const secret = await this.readSecret(before);
    if (secret.broker !== 'activemq' && secret.broker !== 'artemis') return;
    const sealed = await this.seal({ ...secret, queues: entries.join('\n') || undefined });
    // Only over the secret it was read from: one saved meanwhile wins.
    this.update(id, (c) => (c.secret === before.secret && c.plainSecret === before.plainSecret ? { ...c, ...sealed } : c));
  }

  updateMeta(id: string, patch: ConnectionMetaPatch): void {
    this.update(id, (c) => {
      const next = { ...c };
      if (typeof patch.pinned === 'boolean') next.pinned = patch.pinned;
      if (patch.environment !== undefined) next.environment = this.cleanEnvironment(patch.environment);
      if (patch.lastEntity !== undefined) next.lastEntity = cleanLastEntity(patch.lastEntity);
      return next;
    });
  }

  /** Called after a successful connection: the start page sorts by it. */
  markUsed(id: string): void {
    this.update(id, (c) => ({ ...c, lastUsedAt: Date.now() }));
  }

  delete(id: string): void {
    this.store.set(
      'connections',
      this.raw().filter((c) => c.id !== id),
    );
    this.unreadable.delete(id);
    this.keyInfo.delete(id);
    this.accounts.delete(id);
    this.databases.delete(id);
  }

  // --- Local brokers ---

  private async sealKeys(keys: LocalKey[]): Promise<Pick<StoredLocal, 'keys' | 'plainKeys'>> {
    if (keys.length === 0) return { keys: undefined, plainKeys: undefined };
    const json = JSON.stringify(keys);
    return this.isEncrypted() ? { keys: await encryptText(json), plainKeys: undefined } : { keys: undefined, plainKeys: json };
  }

  private async readKeys(local: StoredLocal): Promise<LocalKey[]> {
    try {
      const text = local.keys ? (await decryptText(local.keys)).text : local.plainKeys;
      if (!text) return [];
      const list = JSON.parse(text) as unknown;
      if (!Array.isArray(list)) return [];
      return list.filter(
        (k): k is LocalKey =>
          !!k && typeof k.name === 'string' && typeof k.key === 'string' && Array.isArray(k.rights),
      );
    } catch {
      // Encrypted by another account or machine: the added keys are lost.
      return [];
    }
  }

  /** The settings of a stored local broker, without its folder name and sealed keys. */
  private localSettings(local: StoredLocal): LocalBrokerSettings & { source: LocalBrokerSource } {
    return {
      port: local.port,
      onQuit: local.onQuit,
      startWithApp: local.startWithApp,
      network: local.network,
      checkKeys: local.checkKeys,
      autoCreate: local.autoCreate,
      tls: local.tls,
      source: local.source,
    };
  }

  private localInfo(id: string, local: StoredLocal): LocalBrokerInfo {
    return {
      ...this.localSettings(local),
      dataDir: localDataDir(local.folder),
      tlsPort: local.port + LOCAL_TLS_OFFSET,
      counts: local.counts,
      keys: [
        { name: LOCAL_ROOT_KEY_NAME, rights: ['Manage', 'Send', 'Listen'], builtIn: true },
        ...(this.keyInfo.get(id) ?? []),
      ],
    };
  }

  /** A local broker's added keys with their secrets: for starting its emulator, or copying one. */
  async localKeys(id: string): Promise<LocalKey[]> {
    const c = this.raw().find((x) => x.id === id);
    return c?.local ? this.readKeys(c.local) : [];
  }

  private rememberKeys(id: string, keys: LocalKey[]): void {
    this.keyInfo.set(id, keys.map(({ name, rights }) => ({ name, rights })));
  }

  /** Every local broker, for main (the emulator manager). */
  localBrokers(): LocalBroker[] {
    return this.raw()
      .filter((c) => c.local)
      .map((c) => this.toLocalBroker(c));
  }

  private toLocalBroker(c: StoredConnection): LocalBroker {
    const local = c.local as StoredLocal;
    return {
      ...this.localSettings(local),
      folder: local.folder,
      id: c.id,
      label: c.label,
      dataDir: localDataDir(local.folder),
      tlsPort: local.port + LOCAL_TLS_OFFSET,
      keys: this.keyInfo.get(c.id) ?? [],
    };
  }

  /** One local broker, or null when the connection isn't one. */
  localBroker(id: string): LocalBroker | null {
    const c = this.raw().find((x) => x.id === id);
    return c?.local ? this.toLocalBroker(c) : null;
  }

  /** Saves a new local broker, tagged DEV. Its folder is named after its id. */
  async createLocal(input: {
    label: string;
    port: number;
    onQuit: LocalBrokerOnQuit;
    autoCreate: boolean;
    source: LocalBrokerSource;
  }): Promise<SavedConnection> {
    const label = input.label.trim();
    if (!label) throw new Error('A local broker needs a name.');
    if (!isLocalPort(input.port)) throw new Error('Pick a port between 1024 and 55535.');
    const sealed = await this.seal({ broker: 'servicebus', connectionString: localConnectionString(input.port) });
    // Checked after the wait, right before saving.
    if (this.raw().some((c) => c.local?.port === input.port)) {
      throw new Error(`Another local broker already uses port ${input.port}.`);
    }
    const id = randomUUID();
    const stored: StoredConnection = {
      id,
      label,
      ...sealed,
      environment: DEV_ENVIRONMENT_ID,
      local: {
        port: input.port,
        onQuit: input.onQuit === 'keep' ? 'keep' : 'stop',
        startWithApp: false,
        network: 'local',
        checkKeys: true,
        autoCreate: input.autoCreate,
        tls: false,
        folder: id,
        source: input.source,
      },
    };
    this.store.set('connections', [...this.raw(), stored]);
    return this.list().find((c) => c.id === id) as SavedConnection;
  }

  /** Changes a local broker's settings (values from the renderer, checked here). */
  async updateLocal(id: string, patch: Partial<LocalBrokerSettings>): Promise<SavedConnection> {
    const p = patch ?? {};
    // A new port changes the connection string: sealed first, used only if the port moves.
    const sealed =
      p.port !== undefined && isLocalPort(p.port)
        ? await this.seal({ broker: 'servicebus', connectionString: localConnectionString(p.port) })
        : undefined;
    this.update(id, (c) => {
      if (!c.local) throw new Error('This connection is not a local broker.');
      const next: StoredLocal = { ...c.local };
      if (p.port !== undefined) {
        if (!isLocalPort(p.port)) throw new Error('Pick a port between 1024 and 55535.');
        if (this.raw().some((x) => x.id !== id && x.local?.port === p.port)) {
          throw new Error(`Another local broker already uses port ${p.port}.`);
        }
        next.port = p.port;
      }
      if (p.onQuit === 'stop' || p.onQuit === 'keep') next.onQuit = p.onQuit;
      if (p.network === 'local' || p.network === 'all') next.network = p.network;
      for (const key of ['startWithApp', 'checkKeys', 'autoCreate', 'tls'] as const) {
        if (typeof p[key] === 'boolean') next[key] = p[key];
      }
      const moved = next.port !== c.local.port;
      return {
        ...c,
        local: next,
        ...(moved ? sealed : {}),
      };
    });
    return this.list().find((c) => c.id === id) as SavedConnection;
  }

  /** What a tab counted on a local broker (values from the renderer, checked). */
  recordLocalCounts(id: string, counts: unknown): void {
    const c = (counts ?? {}) as Record<string, unknown>;
    const count = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 1e12 ? v : null);
    const queues = count(c.queues);
    const topics = count(c.topics);
    const messages = count(c.messages);
    if (queues === null || topics === null || messages === null) return;
    this.update(id, (x) => (x.local ? { ...x, local: { ...x.local, counts: { queues, topics, messages, at: Date.now() } } } : x));
  }

  /** Where the structure came from, after a copy again. */
  updateLocalSource(id: string, source: LocalBrokerSource): void {
    this.update(id, (c) => (c.local ? { ...c, local: { ...c.local, source } } : c));
  }

  async addLocalKey(id: string, key: LocalKey): Promise<SavedConnection> {
    if (!isLocalKeyName(key.name)) throw new Error('A key name takes letters, digits, dots, dashes and underscores.');
    if (key.name.toLowerCase() === LOCAL_ROOT_KEY_NAME.toLowerCase()) throw new Error('That name is the built-in key’s.');
    const rights = RIGHTS.filter((r) => key.rights.includes(r));
    if (rights.length === 0) throw new Error('A key needs at least one right.');
    return this.changeKeys(id, (keys) => {
      if (keys.some((k) => k.name.toLowerCase() === key.name.toLowerCase())) {
        throw new Error(`There is already a key named ${key.name}.`);
      }
      return [...keys, { ...key, rights }];
    });
  }

  removeLocalKey(id: string, name: string): Promise<SavedConnection> {
    return this.changeKeys(id, (keys) => keys.filter((k) => k.name !== name));
  }

  /** Reads a local broker's keys, changes them, seals them, then saves over the ones it read. */
  private async changeKeys(id: string, change: (keys: LocalKey[]) => LocalKey[]): Promise<SavedConnection> {
    const before = this.raw().find((c) => c.id === id);
    if (!before) throw new Error('This saved connection no longer exists.');
    if (!before.local) throw new Error('This connection is not a local broker.');
    const next = change(await this.readKeys(before.local));
    const sealed = await this.sealKeys(next);
    this.update(id, (c) => {
      if (!c.local) throw new Error('This connection is not a local broker.');
      if (c.local.keys !== before.local?.keys || c.local.plainKeys !== before.local?.plainKeys) {
        throw new Error('The keys changed meanwhile: try again.');
      }
      return { ...c, local: { ...c.local, ...sealed } };
    });
    this.rememberKeys(id, next);
    return this.list().find((c) => c.id === id) as SavedConnection;
  }
}

export const connectionsStore = new ConnectionsStore();
