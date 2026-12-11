// SQL Server and PostgreSQL connections (feature sql): what a pasted text says (an ADO.NET or
// Npgsql connection string, a JDBC URL, a postgres:// URI, libpq keywords, an Azure portal page,
// a server's address), and the fields checked before main saves or connects with them.
// Pure: no Node, Electron or relative imports (tests/sqlConnection.test.mjs reads it directly).
import type {
  PostgresAuth,
  PostgresOptions,
  PostgresSecret,
  PostgresSslMode,
  SqlServerAuth,
  SqlServerEncrypt,
  SqlServerOptions,
  SqlServerSecret,
} from './types';

export const SQLSERVER_PORT = 1433;
export const POSTGRES_PORT = 5432;

/** What a pasted text gives: the fields it holds, and where it came from. */
export type SqlDetection =
  | { engine: 'sqlserver'; from: SqlSource; fields: Partial<SqlServerSecret>; ignored: string[] }
  | { engine: 'postgres'; from: SqlSource; fields: Partial<PostgresSecret>; ignored: string[] };

export type SqlSource = 'connectionString' | 'jdbc' | 'uri' | 'keywords' | 'portal' | 'host';

/** Key=Value pairs separated by semicolons, values quoted with '…', "…" or {…} where they hold one. */
export function parseKeyValues(text: string): { key: string; value: string }[] | null {
  const pairs: { key: string; value: string }[] = [];
  let i = 0;
  const s = text.trim();
  while (i < s.length) {
    while (i < s.length && (s[i] === ';' || /\s/.test(s[i]))) i++;
    if (i >= s.length) break;
    const eq = s.indexOf('=', i);
    if (eq < 0) return null;
    const key = s.slice(i, eq).trim();
    if (!key || /[;'"{}]/.test(key)) return null;
    i = eq + 1;
    while (i < s.length && s[i] === ' ') i++;
    let value = '';
    const q = s[i];
    if (q === "'" || q === '"' || q === '{') {
      const close = q === '{' ? '}' : q;
      i++;
      for (;;) {
        if (i >= s.length) return null;
        if (s[i] === close) {
          if (s[i + 1] === close) {
            value += close;
            i += 2;
            continue;
          }
          i++;
          break;
        }
        value += s[i++];
      }
      while (i < s.length && s[i] !== ';') {
        if (!/\s/.test(s[i])) return null;
        i++;
      }
    } else {
      const end = s.indexOf(';', i);
      value = (end < 0 ? s.slice(i) : s.slice(i, end)).trim();
      i = end < 0 ? s.length : end;
    }
    pairs.push({ key, value });
  }
  return pairs.length > 0 ? pairs : null;
}

const norm = (k: string): string => k.toLowerCase().replace(/[\s_]/g, '');

const truthy = (v: string): boolean | undefined =>
  /^(true|yes|1|sspi)$/i.test(v) ? true : /^(false|no|0)$/i.test(v) ? false : undefined;

/** SQL Server's Encrypt: true/yes/mandatory, strict, false/no/optional. */
export function encryptOf(value: string): SqlServerEncrypt | undefined {
  const v = value.trim().toLowerCase();
  if (v === 'strict') return 'strict';
  if (v === 'true' || v === 'yes' || v === 'mandatory') return 'mandatory';
  if (v === 'false' || v === 'no' || v === 'optional') return 'optional';
  return undefined;
}

/** "tcp:host,1433", "host\\INSTANCE", "host:1433" (JDBC style), "[::1],1433". */
export function parseServerAddress(raw: string): { server: string; port?: number; instance?: string } | null {
  let v = raw.trim().replace(/^(tcp|np|lpc|admin):/i, '');
  if (!v || /\s/.test(v) || /^\(localdb\)/i.test(v)) return null;
  let port: number | undefined;
  let instance: string | undefined;
  const comma = v.lastIndexOf(',');
  if (comma > 0) {
    const p = Number(v.slice(comma + 1));
    if (!Number.isInteger(p) || p <= 0 || p > 65535) return null;
    port = p;
    v = v.slice(0, comma);
  }
  const slash = v.indexOf('\\');
  if (slash > 0) {
    instance = v.slice(slash + 1);
    v = v.slice(0, slash);
    if (!instance || !/^[\w$#-]+$/.test(instance)) return null;
  }
  if (port === undefined && !v.startsWith('[')) {
    const m = /^([^:]+):(\d{1,5})$/.exec(v);
    if (m) {
      v = m[1];
      port = Number(m[2]);
    }
  }
  if (v === '.' || v === '(local)') v = 'localhost';
  v = v.replace(/^\[(.*)\]$/, '$1');
  if (!isHostName(v)) return null;
  return { server: v, ...(port ? { port } : {}), ...(instance ? { instance } : {}) };
}

/** A DNS name, an IPv4 or an IPv6 address. */
export function isHostName(v: string): boolean {
  if (!v || v.length > 253) return false;
  if (/^[0-9a-f:]+$/i.test(v) && v.includes(':')) return true;
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i.test(v);
}

/** Azure SQL's servers: "contoso.database.windows.net" (and the sovereign clouds'). */
export function isAzureSqlHost(host: string): boolean {
  return /\.database\.(windows\.net|chinacloudapi\.cn|usgovcloudapi\.net|cloudapi\.de)$/i.test(host);
}

/** Azure Database for PostgreSQL: "contoso.postgres.database.azure.com". */
export function isAzurePostgresHost(host: string): boolean {
  return /\.postgres\.database\.(azure\.com|chinacloudapi\.cn|usgovcloudapi\.net)$/i.test(host);
}

/** SSMS's authentications in a connection string's Authentication. */
function authOf(value: string): { auth?: SqlServerAuth } {
  const v = norm(value).replace(/-/g, '');
  if (v === 'sqlpassword') return { auth: 'sql' };
  if (v === 'activedirectoryintegrated') return { auth: 'entra-integrated' };
  if (v === 'activedirectoryserviceprincipal') return { auth: 'entra-sp' };
  if (v === 'activedirectorymanagedidentity' || v === 'activedirectorymsi') return { auth: 'entra-mi' };
  if (v === 'activedirectorydefault') return { auth: 'entra-default' };
  if (v === 'activedirectorypassword') return { auth: 'entra-password' };
  if (v.startsWith('activedirectory')) return { auth: 'entra' };
  return {};
}

/** SQL Server keys, by their normalized name, to the field they fill. */
function applySqlServerKey(f: Partial<SqlServerSecret>, o: SqlServerOptions, key: string, value: string, ignored: string[]): boolean {
  switch (norm(key)) {
    case 'server':
    case 'datasource':
    case 'address':
    case 'addr':
    case 'networkaddress': {
      const a = parseServerAddress(value);
      if (!a) return false;
      Object.assign(f, a);
      return true;
    }
    case 'initialcatalog':
    case 'database':
    case 'databasename':
      f.database = value;
      return true;
    case 'userid':
    case 'uid':
    case 'user':
    case 'username':
      f.user = value;
      return true;
    case 'password':
    case 'pwd':
      f.password = value;
      return true;
    case 'encrypt': {
      const e = encryptOf(value);
      if (e) f.encrypt = e;
      return true;
    }
    case 'trustservercertificate':
      o.trustServerCertificate = truthy(value) ?? false;
      return true;
    case 'hostnameincertificate':
    case 'servercertificate':
      if (norm(key) === 'hostnameincertificate') o.hostNameInCertificate = value;
      else ignored.push(key);
      return true;
    case 'integratedsecurity':
    case 'trustedconnection':
      if (truthy(value)) f.auth = 'ntlm';
      return true;
    case 'authentication': {
      const a = authOf(value);
      if (a.auth) f.auth = a.auth;
      else ignored.push(key);
      return true;
    }
    case 'connecttimeout':
    case 'connectiontimeout':
    case 'timeout':
    case 'logintimeout': {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0) o.connectTimeout = n;
      return true;
    }
    case 'commandtimeout': {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0) o.commandTimeout = n;
      return true;
    }
    case 'applicationname':
    case 'app':
      o.applicationName = value;
      return true;
    case 'applicationintent':
      o.readOnlyIntent = /^readonly$/i.test(value);
      return true;
    case 'multisubnetfailover':
      o.multiSubnetFailover = truthy(value) ?? false;
      return true;
    case 'packetsize': {
      const n = Number(value);
      if (Number.isInteger(n) && n >= 512 && n <= 32767) o.packetSize = n;
      return true;
    }
    case 'persistsecurityinfo':
    case 'pooling':
    case 'maxpoolsize':
    case 'minpoolsize':
    case 'multipleactiveresultsets':
    case 'provider':
      ignored.push(key);
      return true;
    default: {
      if (ADDITIONAL_SQLSERVER[norm(key)]) {
        o.additional = [o.additional, `${key}=${value}`].filter(Boolean).join('\n');
      } else ignored.push(key);
      return true;
    }
  }
}

/** The Additional connection parameters Ridestack passes on (SSMS's tab), by normalized name → tedious option. */
export const ADDITIONAL_SQLSERVER: Record<string, { option: string; kind: 'text' | 'number' | 'boolean' }> = {
  workstationid: { option: 'workstationId', kind: 'text' },
  currentlanguage: { option: 'language', kind: 'text' },
  language: { option: 'language', kind: 'text' },
  dateformat: { option: 'dateFormat', kind: 'text' },
  textsize: { option: 'textsize', kind: 'number' },
  connectretrycount: { option: 'maxRetriesOnTransientErrors', kind: 'number' },
  connectretryinterval: { option: 'connectionRetryInterval', kind: 'number' },
  arithabort: { option: 'enableArithAbort', kind: 'boolean' },
};

/** The Additional connection parameters, each line checked: what passes on, and the lines refused (with why). */
export function checkAdditionalParams(text: string | undefined): {
  options: Record<string, string | number | boolean>;
  problems: { line: number; text: string; reason: string }[];
} {
  const options: Record<string, string | number | boolean> = {};
  const problems: { line: number; text: string; reason: string }[] = [];
  (text ?? '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const eq = line.indexOf('=');
    if (eq <= 0) {
      problems.push({ line: i + 1, text: line, reason: 'Write it Key=Value.' });
      return;
    }
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    const known = ADDITIONAL_SQLSERVER[norm(key)];
    if (!known) {
      problems.push({ line: i + 1, text: line, reason: `Ridestack doesn’t know ${key}.` });
      return;
    }
    if (known.kind === 'number') {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 0) problems.push({ line: i + 1, text: line, reason: `${key} is a whole number.` });
      else options[known.option] = n;
    } else if (known.kind === 'boolean') {
      const b = truthy(value);
      if (b === undefined) problems.push({ line: i + 1, text: line, reason: `${key} is true or false.` });
      else options[known.option] = b;
    } else if (!value || value.length > 128) problems.push({ line: i + 1, text: line, reason: `${key} needs a value.` });
    else options[known.option] = value;
  });
  return { options, problems };
}

/** PostgreSQL keys (libpq, Npgsql, JDBC), by normalized name. */
function applyPostgresKey(f: Partial<PostgresSecret>, o: PostgresOptions, key: string, value: string, ignored: string[]): void {
  switch (norm(key)) {
    case 'host':
    case 'server':
    case 'hostaddr':
      if (isHostName(value)) f.host = value;
      else ignored.push(key);
      return;
    case 'port': {
      const n = Number(value);
      if (Number.isInteger(n) && n > 0 && n <= 65535) f.port = n;
      return;
    }
    case 'dbname':
    case 'database':
      f.database = value;
      return;
    case 'user':
    case 'username':
    case 'userid':
      f.user = value;
      return;
    case 'password':
      f.password = value;
      return;
    case 'sslmode': {
      const m = sslModeOf(value);
      if (m) f.sslmode = m;
      return;
    }
    case 'applicationname':
      o.applicationName = value;
      return;
    case 'connecttimeout':
    case 'timeout': {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0) o.connectTimeout = n;
      return;
    }
    case 'commandtimeout':
    case 'statementtimeout': {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0) o.statementTimeout = n;
      return;
    }
    case 'targetsessionattrs': {
      const v = value.toLowerCase() as NonNullable<PostgresOptions['targetSessionAttrs']>;
      if (['any', 'read-write', 'read-only', 'primary', 'standby', 'prefer-standby'].includes(v)) o.targetSessionAttrs = v;
      return;
    }
    case 'searchpath':
      o.searchPath = value;
      return;
    default:
      ignored.push(key);
  }
}

/** libpq's sslmode, Npgsql's SSL Mode (Disable, Prefer, Require, VerifyCA, VerifyFull). */
export function sslModeOf(value: string): PostgresSslMode | undefined {
  const v = value.trim().toLowerCase().replace(/[\s_]/g, '');
  if (v === 'disable' || v === 'allow') return 'disable';
  if (v === 'prefer') return 'prefer';
  if (v === 'require') return 'require';
  if (v === 'verify-ca' || v === 'verifyca') return 'verify-ca';
  if (v === 'verify-full' || v === 'verifyfull') return 'verify-full';
  return undefined;
}

/** libpq's keywords: host=… port=… dbname=… user=… (values with spaces quoted '…'). */
export function parseLibpqKeywords(text: string): { key: string; value: string }[] | null {
  const pairs: { key: string; value: string }[] = [];
  const re = /\s*([a-z_]+)\s*=\s*(?:'((?:[^'\\]|\\.)*)'|(\S*))/giy;
  const s = text.trim();
  let m: RegExpExecArray | null;
  let end = 0;
  while ((m = re.exec(s))) {
    pairs.push({ key: m[1], value: m[2] !== undefined ? m[2].replace(/\\(.)/g, '$1') : (m[3] ?? '') });
    end = re.lastIndex;
    if (end >= s.length) break;
  }
  if (end !== s.length || pairs.length < 2) return null;
  return pairs;
}

/** An Azure portal page of a SQL database (or server) or of a PostgreSQL flexible server. */
export function parsePortalUrl(text: string): SqlDetection | null {
  let u: URL;
  try {
    u = new URL(text.trim());
  } catch {
    return null;
  }
  if (!/^portal\.azure\.(com|cn|us)$/i.test(u.hostname)) return null;
  const hash = decodeURIComponent(u.hash);
  const tenant = /#@([^/]+)/.exec(hash)?.[1];
  const sql = /(\/subscriptions\/[^/]+\/resourceGroups\/[^/]+\/providers\/Microsoft\.Sql\/servers\/([a-z0-9-]+))(?:\/databases\/([^/?]+))?/i.exec(hash);
  if (sql) {
    // The server's resource: its firewall lives there.
    const [, resourceId, server, database] = sql;
    return {
      engine: 'sqlserver',
      from: 'portal',
      ignored: [],
      fields: {
        server: `${server.toLowerCase()}.database.windows.net`,
        ...(database ? { database } : {}),
        auth: 'entra',
        encrypt: 'mandatory',
        ...(tenant ? { tenantId: tenant } : {}),
        resourceId,
      },
    };
  }
  const pg = /\/subscriptions\/[^/]+\/resourceGroups\/[^/]+\/providers\/Microsoft\.DBforPostgreSQL\/(?:flexibleServers|servers)\/([a-z0-9-]+)/i.exec(hash);
  if (pg) {
    return {
      engine: 'postgres',
      from: 'portal',
      ignored: [],
      fields: {
        host: `${pg[1].toLowerCase()}.postgres.database.azure.com`,
        auth: 'entra',
        sslmode: 'require',
        ...(tenant ? { tenantId: tenant } : {}),
        resourceId: pg[0],
      },
    };
  }
  return null;
}

function fromSqlServerPairs(pairs: { key: string; value: string }[], from: SqlSource): SqlDetection | null {
  const fields: Partial<SqlServerSecret> = {};
  const options: SqlServerOptions = {};
  const ignored: string[] = [];
  for (const { key, value } of pairs) {
    if (!applySqlServerKey(fields, options, key, value, ignored)) return null;
  }
  if (!fields.server) return null;
  if (!fields.auth) fields.auth = fields.user ? 'sql' : isAzureSqlHost(fields.server) ? 'entra' : 'sql';
  // Integrated Security without a user is this Windows session's own account: Kerberos (or NTLM) through the system.
  if (fields.auth === 'ntlm' && !fields.user) fields.auth = 'windows';
  if (fields.auth === 'ntlm' && fields.user?.includes('\\')) {
    const [domain, user] = fields.user.split('\\', 2);
    fields.domain = domain;
    fields.user = user;
  }
  if ((fields.auth === 'entra' || fields.auth === 'entra-integrated') && fields.user) {
    fields.username = fields.user;
    delete fields.user;
    delete fields.password;
  }
  // Service principal: User ID is the app's client ID, Password its secret; managed identity: a user-assigned one's client ID.
  if (fields.auth === 'entra-sp' || fields.auth === 'entra-mi') {
    if (fields.user) fields.clientId = fields.user;
    if (fields.auth === 'entra-sp' && fields.password) fields.clientSecret = fields.password;
    delete fields.user;
    delete fields.password;
  }
  if (fields.auth === 'entra-default') {
    delete fields.user;
    delete fields.password;
  }
  if (!fields.encrypt) fields.encrypt = 'mandatory';
  if (Object.keys(options).length > 0) fields.options = options;
  return { engine: 'sqlserver', from, fields, ignored };
}

function fromPostgresPairs(pairs: { key: string; value: string }[], from: SqlSource): SqlDetection | null {
  const fields: Partial<PostgresSecret> = {};
  const options: PostgresOptions = {};
  const ignored: string[] = [];
  for (const { key, value } of pairs) applyPostgresKey(fields, options, key, value, ignored);
  if (!fields.host) return null;
  if (!fields.sslmode) fields.sslmode = isAzurePostgresHost(fields.host) ? 'require' : 'prefer';
  fields.auth = fields.password || !isAzurePostgresHost(fields.host) ? 'password' : 'entra';
  if (Object.keys(options).length > 0) fields.options = options;
  return { engine: 'postgres', from, fields, ignored };
}

function fromPostgresUrl(text: string, from: SqlSource): SqlDetection | null {
  let u: URL;
  try {
    u = new URL(text.replace(/^jdbc:/i, '').replace(/^postgres:/i, 'postgresql:'));
  } catch {
    return null;
  }
  if (u.protocol !== 'postgresql:') return null;
  const host = decodeURIComponent(u.hostname).replace(/^\[(.*)\]$/, '$1');
  const pairs: { key: string; value: string }[] = [];
  if (host) pairs.push({ key: 'host', value: host });
  if (u.port) pairs.push({ key: 'port', value: u.port });
  const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (db) pairs.push({ key: 'dbname', value: db });
  if (u.username) pairs.push({ key: 'user', value: decodeURIComponent(u.username) });
  if (u.password) pairs.push({ key: 'password', value: decodeURIComponent(u.password) });
  for (const [key, value] of u.searchParams) pairs.push({ key, value });
  return fromPostgresPairs(pairs, from);
}

/**
 * What a pasted text says of a SQL Server or PostgreSQL connection, or null when it isn't one.
 * Never a Service Bus or storage connection string (they have their own detection).
 */
export function detectSqlConnection(input: string): SqlDetection | null {
  const text = input.trim();
  if (!text || text.length > 8000) return null;
  const portal = parsePortalUrl(text);
  if (portal) return portal;
  if (/^(jdbc:)?postgres(ql)?:\/\//i.test(text)) return fromPostgresUrl(text, /^jdbc:/i.test(text) ? 'jdbc' : 'uri');
  const jdbc = /^jdbc:sqlserver:\/\/([^;]*)(;.*)?$/i.exec(text);
  if (jdbc) {
    const pairs = parseKeyValues(jdbc[2] ?? '') ?? [];
    const address = jdbc[1].replace(/\\/, '\\');
    const det = fromSqlServerPairs([{ key: 'server', value: address }, ...pairs.map((p) => ({ ...p, key: p.key === 'authentication' ? 'Authentication' : p.key }))], 'jdbc');
    if (det && det.engine === 'sqlserver') {
      // JDBC's "authentication=ActiveDirectoryInteractive" has no space.
      const auth = pairs.find((p) => norm(p.key) === 'authentication')?.value;
      const a = auth ? authOf(auth.replace(/^activedirectory/i, 'ActiveDirectory')) : {};
      if (a.auth) det.fields.auth = a.auth;
    }
    return det;
  }
  if (/^\s*[a-z_]+\s*=/i.test(text) && !text.includes(';')) {
    const kw = parseLibpqKeywords(text);
    if (kw && kw.some((p) => p.key.toLowerCase() === 'host') && kw.some((p) => ['dbname', 'user', 'port', 'sslmode'].includes(p.key.toLowerCase()))) {
      return fromPostgresPairs(kw, 'keywords');
    }
  }
  const pairs = parseKeyValues(text);
  if (pairs) {
    const keys = new Set(pairs.map((p) => norm(p.key)));
    if (keys.has('endpoint') || keys.has('accountname') || keys.has('usedevelopmentstorage') || keys.has('defaultendpointsprotocol')) return null;
    const npgsql =
      keys.has('host') ||
      keys.has('sslmode') ||
      (keys.has('username') && !keys.has('initialcatalog')) ||
      pairs.some((p) => norm(p.key) === 'port' && p.value === String(POSTGRES_PORT));
    if (npgsql && !keys.has('datasource') && !keys.has('initialcatalog')) return fromPostgresPairs(pairs, 'connectionString');
    if (['server', 'datasource', 'address', 'addr', 'networkaddress'].some((k) => keys.has(k))) {
      return fromSqlServerPairs(pairs, 'connectionString');
    }
    return null;
  }
  // A server's address alone.
  const hostPort = /^([a-z0-9.-]+)(?:[:,](\d{1,5}))?$/i.exec(text);
  if (hostPort && hostPort[1].includes('.')) {
    const host = hostPort[1].toLowerCase();
    const port = hostPort[2] ? Number(hostPort[2]) : undefined;
    if (isAzureSqlHost(host) || port === SQLSERVER_PORT) {
      return {
        engine: 'sqlserver',
        from: 'host',
        ignored: [],
        fields: { server: host, ...(port && port !== SQLSERVER_PORT ? { port } : {}), auth: isAzureSqlHost(host) ? 'entra' : 'sql', encrypt: 'mandatory' },
      };
    }
    if (isAzurePostgresHost(host) || port === POSTGRES_PORT) {
      return {
        engine: 'postgres',
        from: 'host',
        ignored: [],
        fields: { host, ...(port && port !== POSTGRES_PORT ? { port } : {}), auth: isAzurePostgresHost(host) ? 'entra' : 'password', sslmode: isAzurePostgresHost(host) ? 'require' : 'prefer' },
      };
    }
  }
  return null;
}

/** Where a SQL connection connects ("localhost,1433", "db.postgres.database.azure.com") and a name for it. */
export function summarizeSql(secret: SqlServerSecret | PostgresSecret): { endpoint: string; name: string } {
  if (secret.broker === 'sqlserver') {
    const host = secret.server + (secret.instance ? `\\${secret.instance}` : '') + (secret.port && secret.port !== SQLSERVER_PORT ? `,${secret.port}` : '');
    const short = secret.server.split('.')[0];
    const scope = secret.databaseScope;
    const caption = Array.isArray(scope) && scope.length > 1 ? `${scope.length} databases` : secret.database;
    return { endpoint: host, name: caption ? `${short} · ${caption}` : short };
  }
  const host = secret.host + (secret.port && secret.port !== POSTGRES_PORT ? `:${secret.port}` : '');
  const short = secret.host.split('.')[0];
  return { endpoint: host, name: secret.database ? `${short} · ${secret.database}` : short };
}

const str = (v: unknown, max = 512): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown, min: number, max: number): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : undefined;
};
const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Every SQL Server authentication Ridestack takes (types.ts' SqlServerAuth). */
const SQLSERVER_AUTHS: readonly SqlServerAuth[] = ['sql', 'ntlm', 'entra', 'entra-sp', 'entra-mi', 'entra-default', 'entra-password', 'windows', 'entra-integrated'];
const PEM = /^-----BEGIN [A-Z0-9 ]+-----[\s\S]+-----END [A-Z0-9 ]+-----\s*$/;

function entraFields(v: Record<string, unknown>): { tenantId: string; accountId: string; username: string } {
  const tenantId = str(v.tenantId, 200);
  const accountId = str(v.accountId, 200);
  const username = str(v.username, 320);
  if (!accountId || !username) throw new Error('Sign in with a Microsoft Entra ID account first.');
  if (!tenantId) throw new Error('The directory is its ID or one of its domains (contoso.onmicrosoft.com).');
  return { tenantId, accountId, username };
}

/** A SQL Server secret from the renderer, checked field by field. Throws an error meant for the user. */
export function checkSqlServerSecret(v: Record<string, unknown>): SqlServerSecret {
  const address = parseServerAddress(str(v.server));
  if (!address) throw new Error('This is not a server’s address (contoso.database.windows.net, localhost, db01\\SQLEXPRESS).');
  const port = v.port === undefined || v.port === '' ? address.port : num(v.port, 1, 65535);
  if (v.port !== undefined && v.port !== '' && port === undefined) throw new Error('The port is a number from 1 to 65535.');
  const instance = str(v.instance, 64) || address.instance;
  if (instance && !/^[\w$#-]+$/.test(instance)) throw new Error('This is not an instance name.');
  const auth = SQLSERVER_AUTHS.includes(v.auth as SqlServerAuth) ? (v.auth as SqlServerAuth) : null;
  if (!auth) throw new Error('Choose how to sign in.');
  const encrypt = v.encrypt === 'strict' || v.encrypt === 'optional' ? v.encrypt : 'mandatory';
  const secret: SqlServerSecret = { broker: 'sqlserver', auth, server: address.server, encrypt };
  if (port && port !== SQLSERVER_PORT) secret.port = port;
  if (instance) secret.instance = instance;
  const database = str(v.database, 128);
  if (database) secret.database = database;
  if (auth === 'entra') {
    Object.assign(secret, entraFields(v));
    if (v.databaseScope === 'server') {
      secret.databaseScope = 'server';
      delete secret.database;
    } else if (v.databaseScope !== undefined) {
      if (!Array.isArray(v.databaseScope) || v.databaseScope.length === 0 || v.databaseScope.some((name) =>
        typeof name !== 'string' || !name.trim() || name.length > 128 || name.includes('\0'),
      )) throw new Error('Select at least one valid database name.');
      const names = [...new Set<string>(v.databaseScope)];
      secret.databaseScope = names;
      secret.database = names.find((name) => name === v.database) ?? names.find((name) => name === database) ?? names[0];
    }
  } else if (auth === 'entra-sp') {
    const tenantId = str(v.tenantId, 200);
    if (!tenantId) throw new Error('The service principal’s directory is its ID or one of its domains (contoso.onmicrosoft.com).');
    const clientId = str(v.clientId, 100);
    if (!GUID.test(clientId)) throw new Error('The application (client) ID is a GUID, from the app’s registration.');
    const clientSecret = typeof v.clientSecret === 'string' ? v.clientSecret.trim() : '';
    const clientCertificate = typeof v.clientCertificate === 'string' ? v.clientCertificate.trim() : '';
    if (clientCertificate && !(/-----BEGIN CERTIFICATE-----/.test(clientCertificate) && /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(clientCertificate))) {
      throw new Error('The certificate is a PEM file holding the certificate and its private key.');
    }
    Object.assign(secret, { tenantId, clientId });
    if (clientCertificate) secret.clientCertificate = clientCertificate;
    else secret.clientSecret = clientSecret;
  } else if (auth === 'entra-mi') {
    const clientId = str(v.clientId, 100);
    if (clientId && !GUID.test(clientId)) throw new Error('A user-assigned identity’s client ID is a GUID (empty: the system-assigned one).');
    if (clientId) secret.clientId = clientId;
  } else if (auth === 'entra-default') {
    const tenantId = str(v.tenantId, 200);
    if (tenantId) secret.tenantId = tenantId;
  } else if (auth === 'entra-integrated') {
    const tenantId = str(v.tenantId, 200);
    if (tenantId) secret.tenantId = tenantId;
    const username = str(v.username, 320);
    if (username) secret.username = username;
  } else if (auth === 'windows') {
    const spn = str(v.spn, 300);
    if (spn && !/^[\w$-]+\/[^\s/]+$/.test(spn)) throw new Error('The server’s principal name looks like MSSQLSvc/db01.contoso.com:1433.');
    if (spn) secret.spn = spn;
  } else {
    const user = str(v.user, 128);
    if (!user) throw new Error(auth === 'ntlm' ? 'A Windows user name is required.' : auth === 'entra-password' ? 'The Entra ID user name is required (user@contoso.com).' : 'A login is required.');
    if (auth === 'entra-password' && !user.includes('@')) throw new Error('The Entra ID user name is an address (user@contoso.com).');
    secret.user = user;
    secret.password = typeof v.password === 'string' ? v.password : '';
    if (auth === 'entra-password') {
      const tenantId = str(v.tenantId, 200);
      if (tenantId) secret.tenantId = tenantId;
    }
    if (auth === 'ntlm') {
      const domain = str(v.domain, 128);
      if (!domain) throw new Error('NTLM needs the Windows domain (CONTOSO).');
      secret.domain = domain;
    }
  }
  const resourceId = str(v.resourceId, 400);
  if (resourceId && /^\/subscriptions\/[^/]+\/resourceGroups\/[^/]+\/providers\/Microsoft\.Sql\/servers\/[a-z0-9-]+/i.test(resourceId)) secret.resourceId = resourceId;
  const o = (v.options ?? {}) as Record<string, unknown>;
  const options: SqlServerOptions = {};
  const appName = str(o.applicationName, 128);
  if (appName) options.applicationName = appName;
  const ct = num(o.connectTimeout, 0, 600);
  if (ct !== undefined) options.connectTimeout = ct;
  const cmd = num(o.commandTimeout, 0, 86400);
  if (cmd !== undefined) options.commandTimeout = cmd;
  const ps = num(o.packetSize, 512, 32767);
  if (ps !== undefined) options.packetSize = ps;
  if (bool(o.readOnlyIntent)) options.readOnlyIntent = true;
  if (bool(o.multiSubnetFailover)) options.multiSubnetFailover = true;
  if (bool(o.trustServerCertificate)) options.trustServerCertificate = true;
  const hnic = str(o.hostNameInCertificate, 253);
  if (hnic) {
    if (!isHostName(hnic.replace(/^\*\./, 'x.'))) throw new Error('The certificate’s host name is not a host name.');
    options.hostNameInCertificate = hnic;
  }
  const additional = typeof o.additional === 'string' ? o.additional.trim() : '';
  if (additional) {
    const { problems } = checkAdditionalParams(additional);
    if (problems.length > 0) throw new Error(`Additional parameter, line ${problems[0].line}: ${problems[0].reason}`);
    options.additional = additional;
  }
  if (Object.keys(options).length > 0) secret.options = options;
  return secret;
}

/** A PostgreSQL secret from the renderer, checked field by field. */
export function checkPostgresSecret(v: Record<string, unknown>): PostgresSecret {
  const host = str(v.host, 253).replace(/^\[(.*)\]$/, '$1');
  if (!isHostName(host)) throw new Error('This is not a server’s address (contoso.postgres.database.azure.com, localhost).');
  const port = v.port === undefined || v.port === '' ? undefined : num(v.port, 1, 65535);
  if (v.port !== undefined && v.port !== '' && port === undefined) throw new Error('The port is a number from 1 to 65535.');
  const auth: PostgresAuth | null = v.auth === 'cert' || v.auth === 'entra' ? v.auth : v.auth === 'password' ? 'password' : null;
  if (!auth) throw new Error('Choose how to sign in.');
  const sslmode = sslModeOf(str(v.sslmode)) ?? 'prefer';
  const secret: PostgresSecret = { broker: 'postgres', auth, host, user: '', sslmode };
  if (port && port !== POSTGRES_PORT) secret.port = port;
  const database = str(v.database, 63);
  if (database) secret.database = database;
  if (auth === 'entra') {
    const e = entraFields(v);
    Object.assign(secret, e);
    // The role is the user's name in the directory, unless a group's is given.
    secret.user = str(v.user, 128) || e.username;
    if (sslmode === 'disable' || sslmode === 'prefer') secret.sslmode = 'require';
  } else {
    const user = str(v.user, 128);
    if (!user) throw new Error('A role (user name) is required.');
    secret.user = user;
    if (auth === 'password') secret.password = typeof v.password === 'string' ? v.password : '';
  }
  const rootCert = str(v.sslRootCert, 20000);
  if (rootCert) {
    if (!PEM.test(rootCert)) throw new Error('The certificate authority is a PEM file (-----BEGIN CERTIFICATE-----).');
    secret.sslRootCert = rootCert;
  }
  if (auth === 'cert') {
    const cert = str(v.sslCert, 20000);
    const key = typeof v.sslKey === 'string' ? v.sslKey.trim() : '';
    if (!PEM.test(cert)) throw new Error('The client certificate is a PEM file (-----BEGIN CERTIFICATE-----).');
    if (key && !PEM.test(key)) throw new Error('The client key is a PEM file (-----BEGIN PRIVATE KEY-----).');
    secret.sslCert = cert;
    secret.sslKey = key;
    if (typeof v.sslKeyPassword === 'string' && v.sslKeyPassword) secret.sslKeyPassword = v.sslKeyPassword;
    if (sslmode === 'disable' || sslmode === 'prefer') secret.sslmode = 'require';
  }
  const resourceId = str(v.resourceId, 400);
  if (resourceId && /^\/subscriptions\/[^/]+\/resourceGroups\/[^/]+\/providers\/Microsoft\.DBforPostgreSQL\//i.test(resourceId)) secret.resourceId = resourceId;
  const o = (v.options ?? {}) as Record<string, unknown>;
  const options: PostgresOptions = {};
  const appName = str(o.applicationName, 63);
  if (appName) options.applicationName = appName;
  const ct = num(o.connectTimeout, 0, 600);
  if (ct !== undefined) options.connectTimeout = ct;
  const st = num(o.statementTimeout, 0, 86400);
  if (st !== undefined) options.statementTimeout = st;
  const role = str(o.role, 63);
  if (role) options.role = role;
  const searchPath = str(o.searchPath, 500);
  if (searchPath) {
    if (!/^[\w$", ]+$/.test(searchPath)) throw new Error('The search path is schema names separated by commas.');
    options.searchPath = searchPath;
  }
  const tsa = str(o.targetSessionAttrs) as NonNullable<PostgresOptions['targetSessionAttrs']>;
  if (tsa && tsa !== 'any') {
    if (!['read-write', 'read-only', 'primary', 'standby', 'prefer-standby'].includes(tsa)) throw new Error('Unknown target session attributes.');
    options.targetSessionAttrs = tsa;
  }
  const restriction = str(o.dbRestriction, 1000);
  if (restriction) options.dbRestriction = restriction;
  if (Object.keys(options).length > 0) secret.options = options;
  return secret;
}

/** Whether an edited SQL connection keeps its saved password (or key) when the field is left empty: same engine, server, port and user. */
export function keepsSavedSqlPassword(next: SqlServerSecret | PostgresSecret, old: SqlServerSecret | PostgresSecret): boolean {
  if (next.broker !== old.broker || next.auth !== old.auth) return false;
  if (next.broker === 'sqlserver' && old.broker === 'sqlserver') {
    if (next.auth === 'entra-sp') return next.clientId === old.clientId && (next.tenantId ?? '') === (old.tenantId ?? '');
    return (
      next.server.toLowerCase() === old.server.toLowerCase() &&
      (next.port ?? SQLSERVER_PORT) === (old.port ?? SQLSERVER_PORT) &&
      (next.instance ?? '').toLowerCase() === (old.instance ?? '').toLowerCase() &&
      next.user === old.user &&
      (next.domain ?? '') === (old.domain ?? '')
    );
  }
  if (next.broker === 'postgres' && old.broker === 'postgres') {
    return next.host.toLowerCase() === old.host.toLowerCase() && (next.port ?? POSTGRES_PORT) === (old.port ?? POSTGRES_PORT) && next.user === old.user;
  }
  return false;
}

/** Whether a host is this computer (a local server, like Azurite for storage). */
export function isLocalHost(host: string): boolean {
  return /^(localhost|127\.\d+\.\d+\.\d+|::1|host\.docker\.internal)$/i.test(host);
}

