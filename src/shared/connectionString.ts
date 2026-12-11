import { PROD_ENVIRONMENT_ID, type ConnectionEnvironment } from './types';

/** What a Service Bus connection string says, without its key. */
export interface ParsedConnectionString {
  /** "contoso.servicebus.windows.net" */
  endpoint: string;
  /** "contoso" */
  namespace: string;
  /** SharedAccessKeyName, when the string has one. */
  policy?: string;
  /** EntityPath: the string only gives access to this entity. */
  entityPath?: string;
  /** Holds a SharedAccessKey or a SharedAccessSignature. */
  hasSecret: boolean;
}

/** Whether a typed or pasted text is a connection string rather than a search. */
export function looksLikeConnectionString(text: string): boolean {
  return /^\s*Endpoint\s*=\s*sb:\/\//i.test(text);
}

/**
 * A short name for a host: its first label ("contoso" of contoso.servicebus.windows.net), or
 * the whole host when it is an IP address ("127.0.0.1:5300", never "127").
 */
export function shortHostName(host: string): string {
  const name = host.split(':')[0];
  return /^[0-9]+(?:[.][0-9]+){3}$/.test(name) || host.startsWith('[') ? host : name.split('.')[0];
}

export function parseConnectionString(text: string): ParsedConnectionString | null {
  const fields = new Map<string, string>();
  for (const part of text.split(';')) {
    // Keys are base64 and end with "=": split on the first one only.
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    fields.set(part.slice(0, eq).trim().toLowerCase(), part.slice(eq + 1).trim());
  }
  const endpoint = /^sb:\/\/([^/;\s]+)/i.exec(fields.get('endpoint') ?? '')?.[1];
  if (!endpoint) return null;
  return {
    endpoint,
    namespace: shortHostName(endpoint),
    policy: fields.get('sharedaccesskeyname') || undefined,
    entityPath: fields.get('entitypath') || undefined,
    hasSecret: !!(fields.get('sharedaccesskey') || fields.get('sharedaccesssignature')),
  };
}

/** Words that also mean production, besides PROD's own name. */
const PROD_WORDS = ['prod', 'production', 'prd', 'live'];

/**
 * The environment a namespace or label name points to, and the word that says
 * so: "acme-prod" → PROD, "contoso-rec-ns" → an environment named REC. Whole
 * words only ("preprod" is not PROD).
 */
export function suggestEnvironment(
  name: string,
  environments: readonly ConnectionEnvironment[],
): { environment: ConnectionEnvironment; word: string } | null {
  const words = name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  for (const environment of environments) {
    const own = environment.name.trim().toLowerCase();
    const candidates = environment.id === PROD_ENVIRONMENT_ID ? [own, ...PROD_WORDS] : [own];
    const word = words.find((w) => candidates.includes(w));
    if (word) return { environment, word };
  }
  return null;
}
