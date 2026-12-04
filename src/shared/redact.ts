// What an error report could leak, taken out before it leaves the computer (the
// Error details dialog). Secrets are always removed; names and addresses are
// masked unless the user chooses to show them. Pure: the renderer uses it, and
// it can be tested on its own.

/** What a known name stands for: it becomes "<queue-1>", "<namespace-1>"… */
export type NameKind = 'namespace' | 'host' | 'connection' | 'queue' | 'topic' | 'subscription' | 'exchange' | 'address' | 'entity' | 'key' | 'user' | 'directory' | 'ip';

export interface KnownName {
  value: string;
  kind: NameKind;
}

// The names a secret goes by: keys, passwords, tokens.
const SECRET_NAME = String.raw`(?:password|passwd|pwd|secret|client[-_]?secret|token|access[-_]?token|refresh[-_]?token|api[-_]?key|access[-_]?key|account[-_]?key|subscription[-_]?key|functions[-_]?key|SharedAccessKey)`;

// Always removed: keys, signatures, passwords and tokens, wherever they show.
const SECRETS: [RegExp, string][] = [
  // Quoted, as JSON or a setting writes it: "password": "…", password = '…'.
  [new RegExp(String.raw`(\b${SECRET_NAME}["']?\s*[=:]\s*)(["'])(?:\\.|(?!\2)[^\\\r\n])*\2`, 'gi'), '$1$2[removed]$2'],
  // In a connection string (Key=Value;…), where a value runs to the next ";" and may hold spaces.
  [new RegExp(String.raw`((?:^|;)\s*${SECRET_NAME}\s*=(?!\s*["'])\s*)[^;\r\n]*`, 'gim'), '$1[removed]'],
  // Anywhere else, up to the next space or separator.
  [new RegExp(String.raw`(\b${SECRET_NAME}["']?\s*[=:]\s*)[^;&,"'\s]+`, 'gi'), '$1[removed]'],
  [/(SharedAccessSignature\s+)[^"'\s]+/gi, '$1[removed]'],
  [/([?&;]sig=)[^&;"'\s]+/gi, '$1[removed]'],
  [/(\bAuthorization\s*:\s*(?:Basic|Bearer)\s+)[^"'\s]+/gi, '$1[removed]'],
  // A Bearer token on its own (a GraphQL API's, in a cURL or a message): whatever its shape.
  [/(\bBearer\s+)[\w\-.~+/]{16,}=*/g, '$1[removed]'],
  // scheme://user:password@host, the password up to the last "@" of the address (it may hold "/";
  // a dev server's "host:port/@fs/…" is a path, not a password).
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^:/@\s]+:)(?!\d+\/@)[^@\s]+@/gi, '$1[removed]@'],
  // JSON Web Tokens, and Supabase secret keys, whatever names them.
  [/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, '[removed]'],
  [/\bsb_secret_[\w-]+/g, '[removed]'],
];

// Always shortened: a Windows or Unix home folder names its user.
const HOMES: [RegExp, string][] = [
  [/\b[A-Za-z]:\\Users\\[^\\\s"']+/g, '%USERPROFILE%'],
  [/\/(?:home|Users)\/[^/\s"']+/g, '~'],
];

/** Keys, passwords, tokens and home folders out; always applied. */
export function removeSecrets(text: string): string {
  let out = text;
  for (const [pattern, replacement] of [...SECRETS, ...HOMES]) out = out.replace(pattern, replacement);
  return out;
}

/** removeSecrets on every string of a value (an error, a crash record): what may be written to disk. */
export function removeSecretsDeep<T>(value: T): T {
  if (typeof value === 'string') return removeSecrets(value) as T;
  if (Array.isArray(value)) return value.map((v: unknown) => removeSecretsDeep(v)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, removeSecretsDeep(v)])) as T;
  }
  return value;
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A user name written as an address: a Microsoft Entra ID account ("sam@contoso.com"), an AMQP
// user. Masked wherever it shows, known or not.
const EMAIL = /(?<![\w.+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![\w-])/g;
// A directory's ID where the text says it is one: "tenant 3ccd…", "tenantId": "…", "/tenants/…",
// login.microsoftonline.com/…/. Other GUIDs (correlation and trace IDs) stay: support needs them.
const DIRECTORY_ID =
  /(\b(?:tenant(?:[-_ ]?id)?|tenants|directory(?:[-_ ]?id)?|tid|microsoftonline\.com)["']?\s*[:=/ ]\s*["']?)([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?![\w-])/gi;

// Hosts nobody needs hidden.
const PUBLIC_HOSTS = new Set(['localhost', 'ridestack.dev', 'busrider.app', 'servicebus.windows.net', 'windows.net']);
// A dotted word that is a file, not a host: stacks are full of them.
const FILE_EXTENSIONS = /\.(?:js|mjs|cjs|ts|tsx|jsx|json|map|node|html|css|exe|dll|md|txt|xml|yml|yaml|log)$/i;
const COMMON_TLDS = new Set(['com', 'net', 'org', 'io', 'local', 'lan', 'corp', 'internal', 'cloud', 'app', 'dev', 'fr', 'de', 'uk', 'eu', 'us', 'info', 'biz', 'co', 'azure']);

/** A dotted word that looks like a host name: two dots or more, or a known top-level domain. */
function looksLikeHost(word: string): boolean {
  if (FILE_EXTENSIONS.test(word) || PUBLIC_HOSTS.has(word.toLowerCase())) return false;
  const labels = word.split('.');
  if (labels.length < 2 || labels.some((l) => l.length === 0)) return false;
  const tld = labels[labels.length - 1].toLowerCase();
  if (!/^[a-z][a-z0-9-]*$/.test(tld)) return false;
  return labels.length >= 3 || COMMON_TLDS.has(tld);
}

export interface Masker {
  /**
   * Masks a text. `hosts` also masks host names and addresses the window doesn't
   * know (an error message's); off for stack traces, whose dotted words are code.
   */
  mask(text: string, options?: { hosts?: boolean }): string;
}

/**
 * Masks names consistently across the sections of one report: the same name
 * gets the same placeholder everywhere, numbered in the order it first shows.
 */
export function createMasker(known: readonly KnownName[]): Masker {
  const placeholders = new Map<string, string>();
  const counts = new Map<NameKind, number>();
  const placeholder = (value: string, kind: NameKind): string => {
    const key = value.toLowerCase();
    let p = placeholders.get(key);
    if (!p) {
      const n = (counts.get(kind) ?? 0) + 1;
      counts.set(kind, n);
      p = `<${kind}-${n}>`;
      placeholders.set(key, p);
    }
    return p;
  };

  // The longest first, so "orders-archive" isn't masked as "<queue-1>-archive".
  const kindOf = new Map<string, NameKind>();
  for (const k of known) {
    const value = k.value.trim();
    if (value.length < 3 || PUBLIC_HOSTS.has(value.toLowerCase())) continue;
    if (!kindOf.has(value.toLowerCase())) kindOf.set(value.toLowerCase(), k.kind);
  }
  const names = [...kindOf.keys()].sort((a, b) => b.length - a.length);
  const knownPattern = names.length > 0 ? new RegExp(`(?<![\\w.-])(?:${names.map(escape).join('|')})(?![\\w-])`, 'gi') : null;

  return {
    mask(text, options = {}) {
      let out = removeSecrets(text);
      // Key names and users carry their kind in the text itself.
      out = out.replace(/(SharedAccessKeyName\s*=\s*)([^;"'\s]+)/gi, (_m, pre: string, name: string) => pre + placeholder(name, 'key'));
      out = out.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)([^:/@\s]+)(:\[removed\]@|@)/gi, (_m, pre: string, user: string, post: string) => pre + placeholder(user, 'user') + post);
      if (knownPattern) out = out.replace(knownPattern, (m) => placeholder(m, kindOf.get(m.toLowerCase()) ?? 'entity'));
      out = out.replace(EMAIL, (m) => placeholder(m, 'user'));
      out = out.replace(DIRECTORY_ID, (_m, pre: string, id: string) => pre + placeholder(id, 'directory'));
      if (options.hosts) {
        out = out.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, (ip) => (ip === '127.0.0.1' || ip === '0.0.0.0' ? ip : placeholder(ip, 'ip')));
        out = out.replace(/(?<![\w<-])[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+(?![\w-])/g, (word) =>
          looksLikeHost(word) ? placeholder(word, 'host') : word,
        );
      }
      return out;
    },
  };
}

/** What a masked text shows in place of a name or a secret, to highlight it. */
export const MASKED_TOKEN = /<(?:namespace|host|connection|queue|topic|subscription|exchange|address|entity|key|user|directory|ip)-\d+>|\[removed\]|%USERPROFILE%/g;
