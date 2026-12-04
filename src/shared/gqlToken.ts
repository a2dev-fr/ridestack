// The token at the GraphQL gate (decisions 5A, 6A): a JWT decoded on this computer into a boarding
// pass (from, to, passenger, class, valid until) with three checks (the audience is the API's, not
// expired, already valid), the 401's WWW-Authenticate read into a suggested source, and the token's
// masked form, the only one the window ever gets. Decoding isn't verifying: the signature is the
// server's to check. Pure (main draws the pass; tests import it directly).
import type { GraphqlPass, GraphqlPassCheck, GraphqlProbeAdvice } from './types';

/** base64url to text (UTF-8); null when it isn't. */
function base64UrlText(part: string): string | null {
  try {
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const bin = atob(padded);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** A JWT's header and claims, or null for an opaque token. */
export function decodeJwt(token: string): { header: Record<string, unknown>; claims: Record<string, unknown> } | null {
  const parts = token.trim().split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1]) return null;
  const header = base64UrlText(parts[0]);
  const claims = base64UrlText(parts[1]);
  if (!header || !claims) return null;
  try {
    const h = JSON.parse(header) as unknown;
    const c = JSON.parse(claims) as unknown;
    if (!h || typeof h !== 'object' || !c || typeof c !== 'object' || Array.isArray(c)) return null;
    return { header: h as Record<string, unknown>, claims: c as Record<string, unknown> };
  } catch {
    return null;
  }
}

/** The masked form of a token: what the window, the log and a report show. */
export function maskToken(token: string): string {
  const t = token.trim();
  // A JWT's first part is its header (the algorithm), never the secret.
  const shown = decodeJwt(t) ? Math.min(12, t.indexOf('.')) : Math.min(4, Math.floor(t.length / 4));
  return `${t.slice(0, shown)}…•••• (${t.length.toLocaleString('en-US')} characters)`;
}

/** A secret value's masked form (a header): its length only. */
export function maskSecret(value: string): string {
  return `•••• (${value.length.toLocaleString('en-US')} characters)`;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : typeof v === 'string' && v ? [v] : []);

/** The issuer's host, or its text ("login.microsoftonline.com"). */
function hostOf(value: string): string {
  try {
    return new URL(value).host;
  } catch {
    return value;
  }
}

/** Microsoft Entra ID's issuers: their directory. */
function entraTenant(iss: string): string | undefined {
  const m = /^https:\/\/(?:login\.microsoftonline\.com|sts\.windows\.net)\/([0-9a-f-]{36}|[\w.-]+)\/?(?:v2\.0)?\/?$/i.exec(iss);
  return m?.[1];
}

/** Two audiences are the same one (case, a trailing slash, /.default). */
export function sameAudience(a: string, b: string): boolean {
  const norm = (s: string): string => s.trim().toLowerCase().replace(/\/\.default$/, '').replace(/\/+$/, '');
  return norm(a) === norm(b);
}

/** The resource of an Entra ID scope ("api://orders-api/.default" → "api://orders-api"). */
export function resourceOfScope(scope: string): string {
  const s = scope.trim().split(/\s+/)[0] ?? '';
  if (/\/\.default$/i.test(s)) return s.replace(/\/\.default$/i, '');
  // A named scope ("api://orders-api/Orders.Read"): the resource is what comes before its name.
  const scheme = s.indexOf('://');
  const last = s.lastIndexOf('/');
  return scheme >= 0 && last > scheme + 2 ? s.slice(0, last) : s;
}

const MINUTE = 60_000;

/**
 * The boarding pass of a token: what it says, read on this computer, and the three checks.
 * `audience` is the one the API expects when Ridestack knows it (the 401's resource_id, the
 * Entra scope chosen): only then can a token for another API be refused before it is sent.
 */
export function boardingPass(token: string, options: { audience?: string; now?: number } = {}): GraphqlPass {
  const now = options.now ?? Date.now();
  const t = token.trim();
  const decoded = decodeJwt(t);
  if (!decoded) {
    return {
      kind: 'opaque',
      mask: maskToken(t),
      length: t.length,
      audience: [],
      scopes: [],
      roles: [],
      checks: [
        {
          id: 'opaque',
          state: 'unknown',
          title: 'An opaque token',
          detail: 'Ridestack can’t read it: it will know it has expired when the API refuses it.',
        },
      ],
      blocked: false,
    };
  }
  const c = decoded.claims;
  const iss = str(c.iss);
  const aud = list(c.aud);
  const exp = num(c.exp);
  const nbf = num(c.nbf);
  const iat = num(c.iat);
  const scopes = (str(c.scp) ?? '').split(/\s+/).filter(Boolean);
  const roles = list(c.roles);
  const passenger = str(c.upn) ?? str(c.preferred_username) ?? str(c.email) ?? str(c.unique_name) ?? str(c.name) ?? str(c.sub) ?? str(c.client_id) ?? str(c.appid);
  const checks: GraphqlPassCheck[] = [];

  // To: the audience.
  if (options.audience) {
    const ok = aud.some((a) => sameAudience(a, options.audience!));
    checks.push(
      ok
        ? { id: 'audience', state: 'ok', title: 'For this API', detail: `aud is ${aud.join(', ')}, the API’s.` }
        : {
            id: 'audience',
            state: 'fail',
            title: 'For another API',
            detail: `aud is ${aud.join(', ') || 'missing'}, not ${options.audience}: Ridestack won’t send it to this API, which would refuse it (and learn it).`,
          },
    );
  } else {
    checks.push({
      id: 'audience',
      state: 'unknown',
      title: aud.length ? `For ${aud.join(', ')}` : 'No audience',
      detail: 'Ridestack doesn’t know which audience this API expects: the server will say if it isn’t its own.',
    });
  }

  // Not expired.
  if (exp !== undefined) {
    const ms = exp * 1000 - now;
    if (ms <= 0) {
      checks.push({ id: 'expiry', state: 'fail', title: 'Expired', detail: `exp was ${new Date(exp * 1000).toISOString().slice(11, 16)} UTC, ${ago(-ms)} ago.` });
    } else if (ms < 5 * MINUTE) {
      checks.push({ id: 'expiry', state: 'warn', title: 'Ends soon', detail: `It ends in ${ago(ms)}.` });
    } else {
      checks.push({ id: 'expiry', state: 'ok', title: 'Not expired', detail: `Valid until ${new Date(exp * 1000).toISOString().slice(11, 16)} UTC (${ago(ms)} left).` });
    }
  } else {
    checks.push({ id: 'expiry', state: 'unknown', title: 'No end date', detail: 'The token has no exp: the API decides how long it lasts.' });
  }

  // Already valid.
  if (nbf !== undefined && nbf * 1000 > now + MINUTE) {
    checks.push({ id: 'notBefore', state: 'fail', title: 'Not valid yet', detail: `nbf is ${new Date(nbf * 1000).toISOString().slice(11, 16)} UTC: this computer’s clock may be behind.` });
  } else {
    checks.push({ id: 'notBefore', state: 'ok', title: 'Already valid', detail: nbf !== undefined ? `nbf ${new Date(nbf * 1000).toISOString().slice(11, 16)} UTC.` : 'No nbf: valid from its issue.' });
  }

  const tenant = iss ? entraTenant(iss) : undefined;
  return {
    kind: 'jwt',
    mask: maskToken(t),
    length: t.length,
    ...(iss ? { issuer: iss, issuerHost: hostOf(iss) } : {}),
    ...(tenant ? { entraTenant: tenant } : {}),
    audience: aud,
    ...(passenger ? { passenger } : {}),
    scopes,
    roles,
    ...(exp !== undefined ? { expiresAt: exp * 1000 } : {}),
    ...(nbf !== undefined ? { notBefore: nbf * 1000 } : {}),
    ...(iat !== undefined ? { issuedAt: iat * 1000 } : {}),
    ...(str(decoded.header.alg) ? { algorithm: str(decoded.header.alg) } : {}),
    checks,
    blocked: checks.some((k) => k.state === 'fail'),
  };
}

/** "2 h 43 min", "4 min", "12 s". */
export function ago(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h${m % 60 ? ` ${m % 60} min` : ''}`;
  return `${Math.round(h / 24)} days`;
}

// ─── WWW-Authenticate ───────────────────────────────────────────────────────────────────────

export interface AuthChallenge {
  scheme: string;
  params: Record<string, string>;
}

/** The challenges of a WWW-Authenticate header (RFC 9110): `Bearer realm="x", error="invalid_token", Basic realm="y"`. */
export function parseWwwAuthenticate(header: string): AuthChallenge[] {
  const out: AuthChallenge[] = [];
  const re = /\s*([A-Za-z][\w!#$%&'*+.^`|~-]*)(?:\s+|$)((?:[\w!#$%&'*+.^`|~-]+\s*=\s*(?:"(?:[^"\\]|\\.)*"|[^,\s]*)\s*,?\s*)*)/g;
  let m: RegExpExecArray | null;
  let guard = 0;
  while ((m = re.exec(header)) && guard++ < 20) {
    if (!m[0].trim()) {
      re.lastIndex++;
      continue;
    }
    const params: Record<string, string> = {};
    for (const p of m[2].matchAll(/([\w!#$%&'*+.^`|~-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^,\s]*))/g)) {
      params[p[1].toLowerCase()] = p[2] !== undefined ? p[2].replace(/\\(.)/g, '$1') : (p[3] ?? '');
    }
    out.push({ scheme: m[1], params });
  }
  return out;
}

/** What the probe's 401 (or 403) suggests: the source of the token, the scope, the problem. */
export function probeAdvice(status: number, wwwAuthenticate: string | null | undefined): GraphqlProbeAdvice {
  const challenges = wwwAuthenticate ? parseWwwAuthenticate(wwwAuthenticate) : [];
  const bearer = challenges.find((c) => c.scheme.toLowerCase() === 'bearer');
  const basic = challenges.find((c) => c.scheme.toLowerCase() === 'basic');
  const advice: GraphqlProbeAdvice = { status, challenges: challenges.map((c) => c.scheme) };
  if (bearer) {
    const uri = bearer.params.authorization_uri ?? bearer.params.authorization ?? bearer.params.realm ?? '';
    const tenant = /login\.microsoftonline\.com\/([\w.-]+)/i.exec(uri)?.[1] ?? /sts\.windows\.net\/([\w.-]+)/i.exec(uri)?.[1];
    const resource = bearer.params.resource_id ?? bearer.params.resource;
    advice.source = tenant ? 'entra' : 'bearer';
    if (tenant) advice.tenant = tenant;
    if (resource) {
      advice.audience = resource;
      advice.scope = `${resource.replace(/\/+$/, '')}/.default`;
    } else if (bearer.params.scope) advice.scope = bearer.params.scope;
    if (bearer.params.error) advice.error = bearer.params.error;
    if (bearer.params.error_description) advice.errorDescription = bearer.params.error_description;
    if (uri) advice.authorizationUri = uri;
  } else if (basic) {
    advice.source = 'basic';
    if (basic.params.realm) advice.realm = basic.params.realm;
  } else if (status === 401 || status === 403) {
    advice.source = 'bearer';
  }
  return advice;
}

/** The words of a token problem the server named (error=…). */
export function tokenErrorText(error: string | undefined, description?: string): string | undefined {
  if (!error) return undefined;
  const words: Record<string, string> = {
    invalid_token: 'The API refused the token: expired, revoked, or not for it.',
    insufficient_scope: 'The token is valid, but lacks the scope this API asks for.',
    invalid_request: 'The API found the request malformed.',
  };
  return [words[error] ?? `The API says ${error}.`, description].filter(Boolean).join(' ');
}
