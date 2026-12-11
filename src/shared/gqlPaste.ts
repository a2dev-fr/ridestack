// What a text pasted at the GraphQL gate is (design canvas « Ridestack — Module GraphQL », decisions
// 5A, 14A, 23A): an address, a cURL copied from the browser's DevTools (bash, cmd or PowerShell),
// PowerShell's Invoke-WebRequest, or a fetch(). Read here into the address, the headers (the token
// and the secret ones told apart from the simple ones, the browser's own left out) and the
// operation. Pure (main parses the paste, so a token goes straight to the keystore; tests import
// it directly).
import type { GraphqlAuth, GraphqlHeaderEntry, GraphqlOAuth, GraphqlSecret } from './types';

export interface PastedHeader {
  name: string;
  value: string;
}

export interface PastedOperation {
  query: string;
  variables?: string;
  operationName?: string;
}

export interface PastedRequest {
  kind: 'url' | 'curl' | 'fetch' | 'powershell';
  url: string;
  method: string;
  /** Every header, as written (lower-case names). */
  headers: PastedHeader[];
  /** The body's query, variables (as JSON text) and operation name, when it carries one. */
  operation?: PastedOperation;
}

/** A pasted request sorted for a connection: what is kept, what is a secret, what is left out. */
export interface SortedHeaders {
  /** Authorization, read: a Bearer token, Basic's user and password. */
  bearer?: string;
  basic?: { user: string; password: string };
  /** Kept and sealed (x-api-key, Ocp-Apim-Subscription-Key…). */
  secret: PastedHeader[];
  /** Kept as they are (x-tenant, apollographql-client-name…). */
  simple: PastedHeader[];
  /** The browser's own, left out (cookie, user-agent, sec-*…): their names only. */
  dropped: string[];
  /** A cookie was there: Ridestack never keeps a browser's session. */
  cookie: boolean;
}

// ─── Headers ────────────────────────────────────────────────────────────────────────────────

/** Headers the browser or the transport writes, never kept on a connection. */
const DROPPED = /^(?::.*|accept|accept-encoding|accept-language|cache-control|connection|content-length|content-type|cookie|dnt|host|origin|pragma|priority|referer|referrer-policy|sec-.*|te|upgrade-insecure-requests|user-agent|authority|method|path|scheme)$/i;

/** Header names that hold a secret: sealed, never shown, masked in reports. */
const SECRET_HEADER = /(^x-api-key$|^api-?key$|^apikey$|subscription-key|admin-secret|access-key|functions-key|auth-token|access-token|^x-amz-security-token$|secret|token|password|passwd|signature|credential|(^|-)key$)/i;

export function isSecretHeader(name: string): boolean {
  return SECRET_HEADER.test(name.trim());
}

/** A header Ridestack sets itself or the browser writes: never kept. */
export function isDroppedHeader(name: string): boolean {
  return DROPPED.test(name.trim());
}

/** A header name as HTTP allows it (a token: letters, digits and !#$%&'*+-.^_`|~). */
export function isHeaderName(name: string): boolean {
  return /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name);
}

function decodeBase64(text: string): string | null {
  try {
    if (typeof atob === 'function') {
      const bin = atob(text);
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    }
  } catch {
    return null;
  }
  return null;
}

/** Sorts a request's headers: the token, the secret ones, the simple ones, those left out. */
export function sortHeaders(headers: readonly PastedHeader[]): SortedHeaders {
  const out: SortedHeaders = { secret: [], simple: [], dropped: [], cookie: false };
  for (const h of headers) {
    const name = h.name.trim().toLowerCase();
    const value = h.value.trim();
    if (!name) continue;
    if (name === 'authorization') {
      const bearer = /^bearer\s+(\S+)$/i.exec(value);
      const basic = /^basic\s+(\S+)$/i.exec(value);
      if (bearer) out.bearer = bearer[1];
      else if (basic) {
        const decoded = decodeBase64(basic[1]);
        const colon = decoded?.indexOf(':') ?? -1;
        if (decoded && colon >= 0) out.basic = { user: decoded.slice(0, colon), password: decoded.slice(colon + 1) };
        else out.secret.push({ name, value });
      } else out.secret.push({ name, value });
      continue;
    }
    if (name === 'cookie') {
      out.cookie = true;
      out.dropped.push(name);
      continue;
    }
    if (isDroppedHeader(name)) {
      out.dropped.push(name);
      continue;
    }
    (isSecretHeader(name) ? out.secret : out.simple).push({ name, value });
  }
  return out;
}

// ─── Addresses ──────────────────────────────────────────────────────────────────────────────

/** A host on this computer, or a development name (*.localhost, *.test). */
export function isLocalHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  return h === 'localhost' || h === '::1' || /^127\./.test(h) || h.endsWith('.localhost') || h.endsWith('.test') || h === '0.0.0.0';
}

/** What an address is worth for an API: refused, http (said), or fine. */
export function addressProblem(url: string): { error: string } | { insecure: boolean; local: boolean; host: string } {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { error: 'This isn’t an address (https://api.contoso.com/graphql).' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { error: 'A GraphQL API is reached over https (or http on this computer).' };
  if (u.username || u.password) return { error: 'Put the user and password in Basic, not in the address.' };
  const local = isLocalHost(u.hostname);
  return { insecure: u.protocol === 'http:', local, host: u.host };
}

// ─── Quoting: bash, cmd, PowerShell ─────────────────────────────────────────────────────────

const ANSI_C: Record<string, string> = { n: '\n', t: '\t', r: '\r', '\\': '\\', "'": "'", '"': '"', a: '\x07', b: '\b', e: '\x1b', f: '\f', v: '\v', '?': '?' };

/** Words of a POSIX shell command line ('…', "…", $'…', \ escapes and line continuations). */
export function bashWords(text: string): string[] {
  const words: string[] = [];
  let cur = '';
  let has = false;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '\\' && (text[i + 1] === '\n' || (text[i + 1] === '\r' && text[i + 2] === '\n'))) {
      i += text[i + 1] === '\r' ? 3 : 2;
      continue;
    }
    if (/\s/.test(c)) {
      if (has) words.push(cur);
      cur = '';
      has = false;
      i++;
      continue;
    }
    has = true;
    if (c === "'") {
      const end = text.indexOf("'", i + 1);
      const stop = end < 0 ? n : end;
      cur += text.slice(i + 1, stop);
      i = stop + 1;
    } else if (c === '$' && text[i + 1] === "'") {
      i += 2;
      while (i < n && text[i] !== "'") {
        if (text[i] === '\\' && i + 1 < n) {
          const e = text[i + 1];
          if (e === 'x' && /^[0-9a-f]{1,2}/i.test(text.slice(i + 2))) {
            const hex = /^[0-9a-f]{1,2}/i.exec(text.slice(i + 2))![0];
            cur += String.fromCharCode(parseInt(hex, 16));
            i += 2 + hex.length;
          } else if ((e === 'u' || e === 'U') && /^[0-9a-f]{4}/i.test(text.slice(i + 2))) {
            const hex = /^[0-9a-f]{4,8}/i.exec(text.slice(i + 2))![0].slice(0, e === 'u' ? 4 : 8);
            cur += String.fromCodePoint(parseInt(hex, 16));
            i += 2 + hex.length;
          } else {
            cur += ANSI_C[e] ?? e;
            i += 2;
          }
        } else cur += text[i++];
      }
      i++;
    } else if (c === '"') {
      i++;
      while (i < n && text[i] !== '"') {
        if (text[i] === '\\' && i + 1 < n && '"\\$`\n'.includes(text[i + 1])) {
          if (text[i + 1] !== '\n') cur += text[i + 1];
          i += 2;
        } else cur += text[i++];
      }
      i++;
    } else if (c === '\\' && i + 1 < n) {
      cur += text[i + 1];
      i += 2;
    } else {
      cur += c;
      i++;
    }
  }
  if (has) words.push(cur);
  return words;
}

/**
 * Words of a cmd.exe command line as the program sees them: cmd's ^ escapes (and ^ line
 * continuations) first, then the C runtime's argument rules ("…", \" and its backslashes).
 */
export function cmdWords(text: string): string[] {
  const unescaped = text.replace(/\^\r?\n/g, ' ').replace(/\^([\s\S])/g, '$1');
  const words: string[] = [];
  let cur = '';
  let has = false;
  let quoted = false;
  let i = 0;
  while (i < unescaped.length) {
    const c = unescaped[i];
    if (c === '\\') {
      let k = i;
      while (unescaped[k] === '\\') k++;
      const count = k - i;
      if (unescaped[k] === '"') {
        cur += '\\'.repeat(Math.floor(count / 2));
        if (count % 2 === 1) {
          cur += '"';
          i = k + 1;
        } else i = k;
      } else {
        cur += '\\'.repeat(count);
        i = k;
      }
      has = true;
      continue;
    }
    if (c === '"') {
      quoted = !quoted;
      has = true;
      i++;
      continue;
    }
    if (!quoted && /\s/.test(c)) {
      if (has) words.push(cur);
      cur = '';
      has = false;
      i++;
      continue;
    }
    cur += c;
    has = true;
    i++;
  }
  if (has) words.push(cur);
  return words;
}

/** PowerShell's escapes in a double-quoted string (`" `` `n `t `$…). */
function psUnescape(s: string): string {
  return s.replace(/`([\s\S])/g, (_m, c: string) => ({ n: '\n', t: '\t', r: '\r', '0': '\0' })[c] ?? c).replace(/""/g, '"');
}

/** Words of a PowerShell command line ('…' with '', "…" with ` escapes, ` line continuations). */
export function powershellWords(text: string): string[] {
  const words: string[] = [];
  let cur = '';
  let has = false;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '`' && (text[i + 1] === '\n' || text[i + 1] === '\r')) {
      i += text[i + 1] === '\r' && text[i + 2] === '\n' ? 3 : 2;
      continue;
    }
    if (/\s/.test(c)) {
      if (has) words.push(cur);
      cur = '';
      has = false;
      i++;
      continue;
    }
    has = true;
    if (c === "'") {
      i++;
      while (i < n) {
        if (text[i] === "'" && text[i + 1] === "'") {
          cur += "'";
          i += 2;
        } else if (text[i] === "'") break;
        else cur += text[i++];
      }
      i++;
    } else if (c === '"') {
      let raw = '';
      i++;
      while (i < n) {
        if (text[i] === '`' && i + 1 < n) {
          raw += text.slice(i, i + 2);
          i += 2;
        } else if (text[i] === '"' && text[i + 1] === '"') {
          raw += '""';
          i += 2;
        } else if (text[i] === '"') break;
        else raw += text[i++];
      }
      cur += psUnescape(raw);
      i++;
    } else if (c === '`' && i + 1 < n) {
      cur += text[i + 1];
      i += 2;
    } else {
      cur += c;
      i++;
    }
  }
  if (has) words.push(cur);
  return words;
}

// ─── cURL ───────────────────────────────────────────────────────────────────────────────────

const DATA_FLAGS = new Set(['-d', '--data', '--data-raw', '--data-binary', '--data-ascii', '--data-urlencode', '--json']);
const IGNORED_WITH_VALUE = new Set(['-b', '--cookie', '-A', '--user-agent', '-e', '--referer', '-o', '--output', '-x', '--proxy', '-m', '--max-time', '--connect-timeout', '-w', '--write-out']);

function headerOf(line: string): PastedHeader | null {
  const colon = line.indexOf(':');
  if (colon <= 0) return null;
  return { name: line.slice(0, colon).trim().toLowerCase(), value: line.slice(colon + 1).trim() };
}

function fromCurlWords(words: string[]): PastedRequest | null {
  if (!words.length || !/^curl(\.exe)?$/i.test(words[0])) return null;
  let url = '';
  let method = '';
  const headers: PastedHeader[] = [];
  let data: string | undefined;
  let user: string | undefined;
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    const next = (): string => words[++i] ?? '';
    if (w === '-H' || w === '--header') {
      const h = headerOf(next());
      if (h) headers.push(h);
    } else if (w === '-X' || w === '--request') method = next().toUpperCase();
    else if (DATA_FLAGS.has(w)) {
      const value = next();
      data = data === undefined ? value : `${data}&${value}`;
      if (w === '--json') headers.push({ name: 'content-type', value: 'application/json' });
    } else if (w === '-u' || w === '--user') user = next();
    else if (w === '--url') url = next();
    else if (IGNORED_WITH_VALUE.has(w)) next();
    else if (w.startsWith('-')) continue;
    else if (!url) url = w;
  }
  if (!url) return null;
  if (user !== undefined && !headers.some((h) => h.name === 'authorization')) {
    const colon = user.indexOf(':');
    const pair = colon < 0 ? `${user}:` : user;
    headers.push({ name: 'authorization', value: `Basic ${toBase64(pair)}` });
  }
  return { kind: 'curl', url, method: method || (data !== undefined ? 'POST' : 'GET'), headers, operation: operationOf(data, url) };
}

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

// ─── PowerShell's Invoke-WebRequest / Invoke-RestMethod ────────────────────────────────────

/** The entries of a hashtable literal @{ "k"="v"; k2 = 'v2' }. */
function psHashtable(text: string): PastedHeader[] {
  const out: PastedHeader[] = [];
  const entry = /(?:"((?:[^"`]|`.|"")*)"|'((?:[^']|'')*)'|([\w-]+))\s*=\s*(?:"((?:[^"`]|`[\s\S]|"")*)"|'((?:[^']|'')*)')/g;
  for (const m of text.matchAll(entry)) {
    const name = m[1] !== undefined ? psUnescape(m[1]) : m[2] !== undefined ? m[2].replace(/''/g, "'") : m[3];
    const value = m[4] !== undefined ? psUnescape(m[4]) : (m[5] ?? '').replace(/''/g, "'");
    out.push({ name: name.toLowerCase(), value });
  }
  return out;
}

function fromPowershell(text: string): PastedRequest | null {
  if (!/\bInvoke-(WebRequest|RestMethod)\b|\biwr\b|\birm\b/i.test(text)) return null;
  const at = text.search(/\bInvoke-(WebRequest|RestMethod)\b|\biwr\b|\birm\b/i);
  const command = text.slice(at);
  // The headers' hashtable, read apart: it may run over several lines.
  const headersMatch = /-Headers\s+@\{([\s\S]*?)\}\s*(?:`|$|-)/i.exec(command);
  const headers = headersMatch ? psHashtable(headersMatch[1]) : [];
  const rest = headersMatch ? command.slice(0, headersMatch.index) + ' ' + command.slice(headersMatch.index + headersMatch[0].length - 1) : command;
  const words = powershellWords(rest);
  let url = '';
  let method = '';
  let body: string | undefined;
  for (let i = 1; i < words.length; i++) {
    const w = words[i].toLowerCase();
    if (w === '-uri') url = words[++i] ?? '';
    else if (w === '-method') method = (words[++i] ?? '').toUpperCase();
    else if (w === '-body') body = words[++i];
    else if (w === '-contenttype') headers.push({ name: 'content-type', value: words[++i] ?? '' });
    else if (!w.startsWith('-') && !url && /^https?:\/\//i.test(words[i])) url = words[i];
  }
  if (!url) return null;
  return { kind: 'powershell', url, method: method || (body !== undefined ? 'POST' : 'GET'), headers, operation: operationOf(body, url) };
}

// ─── fetch() ────────────────────────────────────────────────────────────────────────────────

/** A JavaScript literal (strings, numbers, true/false/null, objects, arrays, trailing commas). */
function parseJsLiteral(text: string, from: number): { value: unknown; end: number } | null {
  let i = from;
  const ws = (): void => {
    for (;;) {
      while (i < text.length && /\s/.test(text[i])) i++;
      if (text.startsWith('//', i)) {
        while (i < text.length && text[i] !== '\n') i++;
      } else if (text.startsWith('/*', i)) {
        const end = text.indexOf('*/', i + 2);
        i = end < 0 ? text.length : end + 2;
      } else return;
    }
  };
  const str = (): string | null => {
    const q = text[i];
    if (q !== '"' && q !== "'" && q !== '`') return null;
    i++;
    let out = '';
    while (i < text.length && text[i] !== q) {
      if (q === '`' && text[i] === '$' && text[i + 1] === '{') return null;
      if (text[i] === '\\' && i + 1 < text.length) {
        const e = text[i + 1];
        if (e === 'u' && /^[0-9a-f]{4}/i.test(text.slice(i + 2))) {
          out += String.fromCharCode(parseInt(text.slice(i + 2, i + 6), 16));
          i += 6;
        } else if (e === 'x' && /^[0-9a-f]{2}/i.test(text.slice(i + 2))) {
          out += String.fromCharCode(parseInt(text.slice(i + 2, i + 4), 16));
          i += 4;
        } else {
          out += ({ n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', '0': '\0' } as Record<string, string>)[e] ?? (e === '\n' ? '' : e);
          i += 2;
        }
      } else out += text[i++];
    }
    if (text[i] !== q) return null;
    i++;
    return out;
  };
  const value = (): unknown => {
    ws();
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') {
      const s = str();
      if (s === null) throw new Error('string');
      return s;
    }
    if (c === '{') {
      i++;
      const obj: Record<string, unknown> = {};
      for (;;) {
        ws();
        if (text[i] === '}') {
          i++;
          return obj;
        }
        let key: string | null;
        if (text[i] === '"' || text[i] === "'") key = str();
        else {
          const m = /^[A-Za-z_$][\w$]*/.exec(text.slice(i));
          key = m ? m[0] : null;
          if (m) i += m[0].length;
        }
        if (key === null) throw new Error('key');
        ws();
        if (text[i] !== ':') throw new Error(':');
        i++;
        obj[key] = value();
        ws();
        if (text[i] === ',') i++;
        else if (text[i] !== '}') throw new Error('}');
      }
    }
    if (c === '[') {
      i++;
      const arr: unknown[] = [];
      for (;;) {
        ws();
        if (text[i] === ']') {
          i++;
          return arr;
        }
        arr.push(value());
        ws();
        if (text[i] === ',') i++;
        else if (text[i] !== ']') throw new Error(']');
      }
    }
    const m = /^(?:true|false|null|undefined|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i));
    if (!m) throw new Error('value');
    i += m[0].length;
    return m[0] === 'true' ? true : m[0] === 'false' ? false : m[0] === 'null' || m[0] === 'undefined' ? null : Number(m[0]);
  };
  try {
    const v = value();
    return { value: v, end: i };
  } catch {
    return null;
  }
}

function fromFetch(text: string): PastedRequest | null {
  const m = /\bfetch\s*\(/.exec(text);
  if (!m) return null;
  let i = m.index + m[0].length;
  const first = parseJsLiteral(text, i);
  if (!first || typeof first.value !== 'string') return null;
  const url = first.value;
  i = first.end;
  while (/\s/.test(text[i] ?? '')) i++;
  let options: Record<string, unknown> = {};
  if (text[i] === ',') {
    const second = parseJsLiteral(text, i + 1);
    if (second && second.value && typeof second.value === 'object' && !Array.isArray(second.value)) options = second.value as Record<string, unknown>;
  }
  const headers: PastedHeader[] = [];
  const h = options.headers;
  if (h && typeof h === 'object' && !Array.isArray(h)) {
    for (const [name, value] of Object.entries(h)) if (typeof value === 'string') headers.push({ name: name.toLowerCase(), value });
  } else if (Array.isArray(h)) {
    for (const pair of h) if (Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string') headers.push({ name: pair[0].toLowerCase(), value: pair[1] });
  }
  const body = typeof options.body === 'string' ? options.body : undefined;
  const method = typeof options.method === 'string' ? options.method.toUpperCase() : body !== undefined ? 'POST' : 'GET';
  return { kind: 'fetch', url, method, headers, operation: operationOf(body, url) };
}

// ─── The operation ──────────────────────────────────────────────────────────────────────────

/** The operation a body carries (JSON), or the address's ?query= of a GET. */
export function operationOf(body: string | undefined, url: string): PastedOperation | undefined {
  if (body !== undefined && body.trim()) {
    try {
      const parsed = JSON.parse(body) as unknown;
      // A batch: the first operation.
      const one = Array.isArray(parsed) ? parsed[0] : parsed;
      if (one && typeof one === 'object') {
        const o = one as Record<string, unknown>;
        if (typeof o.query === 'string') {
          return {
            query: o.query,
            ...(o.variables && typeof o.variables === 'object' ? { variables: JSON.stringify(o.variables, null, 2) } : {}),
            ...(typeof o.operationName === 'string' && o.operationName ? { operationName: o.operationName } : {}),
          };
        }
      }
    } catch {
      // application/graphql: the body is the document itself.
      if (/^\s*(query|mutation|subscription|fragment|\{)/.test(body)) return { query: body };
    }
    return undefined;
  }
  try {
    const u = new URL(url);
    const query = u.searchParams.get('query');
    if (!query) return undefined;
    const variables = u.searchParams.get('variables');
    const operationName = u.searchParams.get('operationName');
    return { query, ...(variables ? { variables } : {}), ...(operationName ? { operationName } : {}) };
  } catch {
    return undefined;
  }
}

/** The address without what a GET put in it for one operation (?query=, ?variables=…). */
export function endpointOf(url: string): string {
  try {
    const u = new URL(url);
    for (const p of ['query', 'variables', 'operationName', 'extensions']) u.searchParams.delete(p);
    u.hash = '';
    return u.toString();
  } catch {
    return url.trim();
  }
}

// ─── Entry point ────────────────────────────────────────────────────────────────────────────

/** Whether a text looks like a request copied from a browser (cURL, fetch, PowerShell). */
export function looksLikeRequest(text: string): boolean {
  const t = text.trim();
  return /^curl(\.exe)?\s/i.test(t) || /^(await\s+)?fetch\s*\(/.test(t) || /\bInvoke-(WebRequest|RestMethod)\b/i.test(t);
}

/** Reads a pasted text: an address, a cURL (bash, cmd, PowerShell), Invoke-WebRequest, or fetch(). Null: none of them. */
export function parsePastedRequest(raw: string): PastedRequest | null {
  const text = raw.trim();
  if (!text) return null;
  if (/^curl(\.exe)?\s/i.test(text)) {
    // cmd's DevTools copy escapes with ^; PowerShell's curl.exe quotes with '' and continues with `.
    const words = /\^"|\^\r?\n/.test(text) ? cmdWords(text) : /`\r?\n/.test(text) ? powershellWords(text) : bashWords(text);
    const req = fromCurlWords(words);
    return req ? { ...req, url: endpointOf(req.url) } : null;
  }
  if (/\bfetch\s*\(/.test(text) && /^(await\s+)?fetch\s*\(/.test(text)) {
    const req = fromFetch(text);
    return req ? { ...req, url: endpointOf(req.url) } : null;
  }
  const ps = fromPowershell(text);
  if (ps) return { ...ps, url: endpointOf(ps.url) };
  if (/^https?:\/\/\S+$/i.test(text)) {
    return { kind: 'url', url: endpointOf(text), method: 'POST', headers: [], operation: operationOf(undefined, text) };
  }
  return null;
}

/** Whether an address looks like a GraphQL API's (the start page offers the gate for it). */
export function looksLikeGraphqlAddress(text: string): boolean {
  const t = text.trim();
  if (!/^https?:\/\/\S+$/i.test(t)) return false;
  try {
    const u = new URL(t);
    return /graphql|\/gql\b|\/graphiql|\/v1\/graphql/i.test(u.pathname) || /^graphql\./i.test(u.hostname);
  } catch {
    return false;
  }
}

// ─── The saved connection ───────────────────────────────────────────────────────────────────


const AUTHS: readonly GraphqlAuth[] = ['none', 'bearer', 'basic', 'entra', 'oauth-client', 'oauth-browser'];

const optText = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** A GraphQL connection checked before it is saved or opened (main's ConnectionsStore, through shared/connections.ts). */
export function checkGraphqlSecret(v: Record<string, unknown>): GraphqlSecret {
  const url = optText(v.url);
  if (!url) throw new Error('The API’s address is required.');
  const address = addressProblem(url);
  if ('error' in address) throw new Error(address.error);
  const auth = AUTHS.includes(v.auth as GraphqlAuth) ? (v.auth as GraphqlAuth) : 'none';
  const secret: GraphqlSecret = { broker: 'graphql', url: endpointOf(url), auth };
  if (auth === 'bearer') {
    const token = optText(v.token);
    if (!token) throw new Error('Paste the token.');
    if (/\s/.test(token)) throw new Error('A token has no spaces: paste the token alone, without “Bearer”.');
    secret.token = token;
  } else if (auth === 'basic') {
    const user = typeof v.user === 'string' ? v.user : '';
    if (!user) throw new Error('Basic needs a user.');
    if (user.includes(':')) throw new Error('A Basic user has no “:”.');
    secret.user = user;
    secret.password = typeof v.password === 'string' ? v.password : '';
  } else if (auth === 'entra') {
    const accountId = optText(v.accountId);
    const tenantId = optText(v.tenantId);
    const scope = optText(v.scope);
    if (!accountId || !tenantId) throw new Error('Pick the Microsoft Entra ID account.');
    if (!scope) throw new Error('Entra ID needs the API’s scope (api://…/.default).');
    secret.accountId = accountId;
    secret.tenantId = tenantId;
    secret.scope = scope;
    const username = optText(v.username);
    if (username) secret.username = username;
  } else if (auth === 'oauth-client' || auth === 'oauth-browser') {
    secret.oauth = checkOAuth(v.oauth, auth);
  }
  const audience = optText(v.audience);
  if (audience) secret.audience = audience;
  if (Array.isArray(v.headers)) {
    const headers: GraphqlHeaderEntry[] = [];
    for (const h of v.headers as unknown[]) {
      if (!h || typeof h !== 'object') continue;
      const e = h as Record<string, unknown>;
      const name = optText(e.name)?.toLowerCase();
      if (!name) continue;
      if (!isHeaderName(name)) throw new Error(`“${name}” isn’t a header name.`);
      if (name === 'authorization') throw new Error('The token’s source sets Authorization: pick Bearer or Basic instead.');
      if (isDroppedHeader(name)) continue;
      const value = typeof e.value === 'string' ? e.value : '';
      if (/[\r\n]/.test(value)) throw new Error(`The value of ${name} holds a line break.`);
      headers.push({ name, value, ...(e.secret === true || isSecretHeader(name) ? { secret: true } : {}) });
    }
    if (headers.length) secret.headers = headers;
  }
  const timeout = typeof v.timeout === 'number' && Number.isFinite(v.timeout) ? Math.round(v.timeout) : undefined;
  if (timeout !== undefined) {
    if (timeout < 1 || timeout > 600) throw new Error('The timeout is between 1 and 600 seconds.');
    secret.timeout = timeout;
  }
  const schemaUrl = optText(v.schemaUrl);
  if (schemaUrl) {
    const a = addressProblem(schemaUrl);
    if ('error' in a) throw new Error(`The schema’s address: ${a.error}`);
    secret.schemaUrl = schemaUrl;
  }
  return secret;
}

/** The host a connection shows (the start page, the tab), never a token. */
/** An OAuth 2.0 provider's address: https, or http on this computer. */
function oauthAddress(v: unknown, what: string): string | undefined {
  const t = optText(v);
  if (!t) return undefined;
  const a = addressProblem(t);
  if ('error' in a) throw new Error(`${what}: ${a.error}`);
  if (a.insecure && !a.local) throw new Error(`${what} is https: a token never goes over plain http.`);
  return t.replace(/\/+$/, '');
}

/** OAuth 2.0's settings (decision 5A): client credentials (a secret or a certificate), or the browser's code and PKCE. */
export function checkOAuth(v: unknown, auth: 'oauth-client' | 'oauth-browser'): GraphqlOAuth {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const clientId = optText(o.clientId);
  if (!clientId) throw new Error('OAuth needs the client ID.');
  const issuer = oauthAddress(o.issuer, 'The issuer');
  const tokenUrl = oauthAddress(o.tokenUrl, 'The token endpoint');
  const authorizeUrl = oauthAddress(o.authorizeUrl, 'The authorization endpoint');
  if (!issuer && !tokenUrl) throw new Error('Give the issuer (Ridestack reads its OpenID configuration) or the token endpoint.');
  if (auth === 'oauth-browser' && !issuer && !authorizeUrl) throw new Error('The browser’s flow needs the issuer or the authorization endpoint.');
  const key = optText(o.key);
  if (!key) throw new Error('OAuth’s tokens have no place yet.');
  const out: GraphqlOAuth = { clientId, key, ...(issuer ? { issuer } : {}), ...(tokenUrl ? { tokenUrl } : {}), ...(authorizeUrl ? { authorizeUrl } : {}) };
  const scope = optText(o.scope);
  if (scope) out.scope = scope;
  const resource = optText(o.resource);
  if (resource) out.resource = resource;
  if (auth === 'oauth-client') {
    const secret = typeof o.clientSecret === 'string' && o.clientSecret ? o.clientSecret : undefined;
    const certificate = optText(o.certificate);
    if (!secret && !certificate) throw new Error('Client credentials need the client’s secret or its certificate.');
    if (certificate && !/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(certificate)) throw new Error('The certificate is a PEM holding the private key (and the certificate).');
    if (secret) out.clientSecret = secret;
    if (certificate) out.certificate = certificate;
  } else if (typeof o.clientSecret === 'string' && o.clientSecret) {
    // A confidential web app's secret, sent with the code (PKCE stays).
    out.clientSecret = o.clientSecret;
  }
  return out;
}

export function summarizeGraphql(secret: GraphqlSecret): { endpoint: string; name: string } | null {
  try {
    const u = new URL(secret.url);
    const path = u.pathname.replace(/\/graphql\/?$/i, '').replace(/\/+$/, '');
    return { endpoint: `${u.host}${path}`, name: u.hostname.split('.')[0] || u.host };
  } catch {
    return null;
  }
}

// ─── Copy as cURL ───────────────────────────────────────────────────────────────────────────

/** A shell variable's name for a secret header ("x-api-key" → RIDESTACK_X_API_KEY). */
export function envNameOf(header: string): string {
  return `RIDESTACK_${header.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '')}`;
}

const bashQuote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * The operation as a bash cURL (Nitro's Ctrl Alt C): the token and secret headers as environment
 * variables ($RIDESTACK_TOKEN…), never their values, which stay in the keystore.
 */
export function curlOf(input: {
  url: string;
  auth: GraphqlAuth;
  headers: readonly { name: string; secret: boolean; value?: string }[];
  query: string;
  variables?: string;
  operationName?: string;
}): string {
  let variables: unknown;
  try {
    variables = input.variables?.trim() ? (JSON.parse(input.variables) as unknown) : undefined;
  } catch {
    variables = undefined;
  }
  const body = JSON.stringify({ query: input.query, ...(variables ? { variables } : {}), ...(input.operationName ? { operationName: input.operationName } : {}) });
  const lines = [`curl ${bashQuote(input.url)}`, `-H 'content-type: application/json'`, `-H 'accept: application/graphql-response+json, application/json'`];
  if (bearerOf(input.auth)) lines.push('-H "authorization: Bearer $RIDESTACK_TOKEN"');
  if (input.auth === 'basic') lines.push('-u "$RIDESTACK_USER:$RIDESTACK_PASSWORD"');
  for (const h of input.headers) {
    lines.push(h.secret ? `-H "${h.name}: $${envNameOf(h.name)}"` : `-H ${bashQuote(`${h.name}: ${h.value ?? ''}`)}`);
  }
  lines.push(`--data-raw ${bashQuote(body)}`);
  return lines.join(' \\\n  ');
}

// ─── Copy as (decision 14A, lot ②) ─────────────────────────────────────────────────────────

export type CopyFormat = 'curl' | 'powershell' | 'fetch' | 'csharp';

export const COPY_FORMATS: readonly { id: CopyFormat; label: string; token: string }[] = [
  { id: 'curl', label: 'cURL (bash)', token: '$RIDESTACK_TOKEN' },
  { id: 'powershell', label: 'PowerShell', token: '$env:RIDESTACK_TOKEN' },
  { id: 'fetch', label: 'fetch (JavaScript)', token: 'process.env.RIDESTACK_TOKEN' },
  { id: 'csharp', label: 'C# (HttpClient)', token: 'Environment.GetEnvironmentVariable("RIDESTACK_TOKEN")' },
];

/** Whether a source sends a Bearer token (the copies name it by an environment variable). */
function bearerOf(auth: GraphqlAuth): boolean {
  return auth === 'bearer' || auth === 'entra' || auth === 'oauth-client' || auth === 'oauth-browser';
}

/** The request's body as JSON text: query, variables, operationName (variables that don't parse are left out). */
export function requestBody(input: { query: string; variables?: string; operationName?: string }, indent?: number): string {
  let variables: unknown;
  try {
    variables = input.variables?.trim() ? (JSON.parse(input.variables) as unknown) : undefined;
  } catch {
    variables = undefined;
  }
  return JSON.stringify({ query: input.query, ...(variables ? { variables } : {}), ...(input.operationName ? { operationName: input.operationName } : {}) }, null, indent);
}

const psQuote = (s: string): string => `'${s.replace(/'/g, "''")}'`;
const csString = (s: string): string => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r').replace(/\n/g, '\\n')}"`;

/**
 * The operation as a command or code to paste elsewhere (Copy as ▾): the token and every secret
 * header as environment variables, never their values, which stay in Windows' keystore.
 */
export function copyAs(
  format: CopyFormat,
  input: { url: string; auth: GraphqlAuth; headers: readonly { name: string; secret: boolean; value?: string }[]; query: string; variables?: string; operationName?: string },
): string {
  if (format === 'curl') return curlOf(input);
  const bearer = bearerOf(input.auth);
  if (format === 'powershell') {
    const lines = ['$headers = @{', `  'content-type' = 'application/json'`, `  'accept' = 'application/graphql-response+json, application/json'`];
    if (bearer) lines.push(`  'authorization' = "Bearer $env:RIDESTACK_TOKEN"`);
    if (input.auth === 'basic') lines.push(`  'authorization' = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("$env:RIDESTACK_USER:$env:RIDESTACK_PASSWORD"))`);
    for (const h of input.headers) lines.push(`  ${psQuote(h.name)} = ${h.secret ? `$env:${envNameOf(h.name)}` : psQuote(h.value ?? '')}`);
    lines.push('}');
    lines.push(`$body = @'\n${requestBody(input, 2)}\n'@`);
    lines.push(`Invoke-RestMethod -Method Post -Uri ${psQuote(input.url)} -Headers $headers -Body $body -MaximumRedirection 0 | ConvertTo-Json -Depth 32`);
    return lines.join('\n');
  }
  if (format === 'fetch') {
    const headers: string[] = [`    'content-type': 'application/json',`, `    accept: 'application/graphql-response+json, application/json',`];
    if (bearer) headers.push('    authorization: `Bearer ${process.env.RIDESTACK_TOKEN}`,');
    if (input.auth === 'basic') headers.push("    authorization: `Basic ${Buffer.from(`${process.env.RIDESTACK_USER}:${process.env.RIDESTACK_PASSWORD}`).toString('base64')}`,");
    for (const h of input.headers) headers.push(`    ${JSON.stringify(h.name)}: ${h.secret ? `process.env.${envNameOf(h.name)}` : JSON.stringify(h.value ?? '')},`);
    const body = requestBody(input, 2).split('\n').join('\n  ');
    return [`const res = await fetch(${JSON.stringify(input.url)}, {`, `  method: 'POST',`, `  redirect: 'manual',`, '  headers: {', ...headers, '  },', `  body: JSON.stringify(${body}),`, '});', 'console.log(await res.json());'].join('\n');
  }
  // C#: HttpClient, the secrets from the environment.
  const lines = ['using var http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false });', `using var request = new HttpRequestMessage(HttpMethod.Post, ${csString(input.url)});`, 'request.Headers.Accept.ParseAdd("application/graphql-response+json, application/json");'];
  if (bearer) lines.push('request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", Environment.GetEnvironmentVariable("RIDESTACK_TOKEN"));');
  if (input.auth === 'basic') lines.push('request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Basic", Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes($"{Environment.GetEnvironmentVariable("RIDESTACK_USER")}:{Environment.GetEnvironmentVariable("RIDESTACK_PASSWORD")}")));');
  for (const h of input.headers) lines.push(`request.Headers.TryAddWithoutValidation(${csString(h.name)}, ${h.secret ? `Environment.GetEnvironmentVariable(${csString(envNameOf(h.name))})` : csString(h.value ?? '')});`);
  lines.push(`request.Content = new StringContent(${csString(requestBody(input))}, System.Text.Encoding.UTF8, "application/json");`);
  lines.push('using var response = await http.SendAsync(request);');
  lines.push('Console.WriteLine(await response.Content.ReadAsStringAsync());');
  return lines.join('\n');
}
