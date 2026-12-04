// OAuth 2.0 token sources of a GraphQL API (design canvas « Ridestack — Module GraphQL », decision 5A
// revised, lot ②): client credentials (the client's secret, or a certificate signing a client
// assertion), and the browser's authorization code with PKCE on a loopback of this computer, like
// azure/entra.ts, its refresh token sealed. The endpoints come from the issuer's OpenID
// configuration, or are given. Never the implicit flow nor the password grant (OAuth 2.1 drops
// them). Tokens never leave main; the browser opens only from a click (signIn), never by itself.
import { net, shell } from 'electron';
import { createHash, createPrivateKey, createSign, randomBytes, randomUUID, X509Certificate } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { GraphqlOAuth } from '../../shared/types';
import { decodeJwt } from '../../shared/gqlToken';
import { BrokerError } from '../brokers/engine/errors';
import { sealedStore, type SealedStore } from '../sql/sealedStore';

/** A token is renewed this long before it ends. */
const EARLY_MS = 60_000;
/** The browser's sign-in gives up after this. */
const SIGN_IN_MS = 5 * 60_000;

interface Held {
  refreshToken?: string;
  user?: string;
  at: number;
}

let tokens: SealedStore<Record<string, Held>> | null = null;
const tokenStore = (): SealedStore<Record<string, Held>> => (tokens ??= sealedStore<Record<string, Held>>('gql-oauth', () => ({})));

/** Access tokens in memory only, by the connection's key. */
const access = new Map<string, { token: string; expiresAt: number }>();
const endpoints = new Map<string, { token: string; authorize?: string; at: number }>();

/** The browser's flow needs the user (a click on Sign in): no refresh token, or it was refused. */
export class OAuthSignInNeeded extends BrokerError {
  constructor(message = 'Sign in with the browser to get a token.') {
    super(message, 'auth');
    this.name = 'SIGN_IN_NEEDED';
  }
}

async function getJson(url: string): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await net.fetch(url, { headers: { accept: 'application/json' }, redirect: 'manual', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  } catch (err) {
    throw new BrokerError(`Couldn’t reach ${new URL(url).host}: ${(err as Error).message}`, 'network', { cause: err });
  }
  if (res.status >= 300) throw new BrokerError(`${new URL(url).host} answered HTTP ${res.status} for its OpenID configuration.`, res.status === 404 ? 'notFound' : 'refused');
  const v = (await res.json().catch(() => null)) as unknown;
  if (!v || typeof v !== 'object') throw new BrokerError('The OpenID configuration isn’t JSON.', 'refused');
  return v as Record<string, unknown>;
}

/** The token and authorization endpoints: given, or read from the issuer's OpenID configuration (cached an hour). */
export async function endpointsOf(o: GraphqlOAuth): Promise<{ token: string; authorize?: string }> {
  if (o.tokenUrl && (o.authorizeUrl || !o.issuer)) return { token: o.tokenUrl, ...(o.authorizeUrl ? { authorize: o.authorizeUrl } : {}) };
  if (!o.issuer) throw new BrokerError('Give the issuer or the token endpoint.', 'refused');
  const cached = endpoints.get(o.issuer);
  if (cached && Date.now() - cached.at < 3600_000) return { token: o.tokenUrl ?? cached.token, authorize: o.authorizeUrl ?? cached.authorize };
  const conf = await getJson(`${o.issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`);
  const token = typeof conf.token_endpoint === 'string' ? conf.token_endpoint : undefined;
  const authorize = typeof conf.authorization_endpoint === 'string' ? conf.authorization_endpoint : undefined;
  if (!token) throw new BrokerError('The issuer’s OpenID configuration names no token endpoint.', 'refused');
  for (const u of [token, authorize]) if (u && !/^https:\/\//i.test(u) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])[:/]/i.test(u)) throw new BrokerError('The issuer names an endpoint over plain http: Ridestack sends secrets over https only.', 'refused');
  endpoints.set(o.issuer, { token, ...(authorize ? { authorize } : {}), at: Date.now() });
  return { token: o.tokenUrl ?? token, authorize: o.authorizeUrl ?? authorize };
}

const b64url = (b: Buffer): string => b.toString('base64url');

/** A client assertion (RFC 7523) signed with the certificate's private key, its thumbprint in x5t. */
export function clientAssertion(pem: string, clientId: string, audience: string, now = Date.now()): string {
  const key = createPrivateKey(pem);
  const certPem = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/.exec(pem)?.[0];
  const header: Record<string, string> = { alg: 'RS256', typ: 'JWT' };
  if (certPem) {
    const der = new X509Certificate(certPem).raw;
    header.x5t = b64url(createHash('sha1').update(der).digest());
    header['x5t#S256'] = b64url(createHash('sha256').update(der).digest());
  }
  const s = Math.floor(now / 1000);
  const claims = { aud: audience, iss: clientId, sub: clientId, jti: randomUUID(), nbf: s - 30, iat: s, exp: s + 600 };
  const body = `${b64url(Buffer.from(JSON.stringify(header)))}.${b64url(Buffer.from(JSON.stringify(claims)))}`;
  const signature = createSign('RSA-SHA256').update(body).sign(key);
  return `${body}.${b64url(signature)}`;
}

interface TokenAnswer {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  id_token?: string;
  error?: string;
  error_description?: string;
}

async function postToken(url: string, form: Record<string, string>): Promise<TokenAnswer> {
  let res: Response;
  try {
    res = await net.fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(form).toString(),
      redirect: 'manual',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new BrokerError(`Couldn’t reach ${new URL(url).host}: ${(err as Error).message}`, 'network', { cause: err });
  }
  const answer = ((await res.json().catch(() => null)) ?? {}) as TokenAnswer;
  if (!res.ok || !answer.access_token) {
    const why = answer.error ? `${answer.error}${answer.error_description ? `: ${answer.error_description}` : ''}` : `HTTP ${res.status}`;
    if (answer.error === 'invalid_grant') throw new OAuthSignInNeeded(`The provider refused the sign-in (${why}): sign in again.`);
    throw new BrokerError(`The token endpoint refused (${why}).`, res.status === 401 || answer.error === 'invalid_client' ? 'auth' : 'refused');
  }
  return answer;
}

function keep(key: string, a: TokenAnswer): string {
  const token = a.access_token!;
  const seconds = typeof a.expires_in === 'number' && a.expires_in > 0 ? a.expires_in : decodeJwtExpiry(token);
  access.set(key, { token, expiresAt: Date.now() + seconds * 1000 });
  return token;
}

function decodeJwtExpiry(token: string): number {
  const exp = decodeJwt(token)?.claims.exp;
  return typeof exp === 'number' ? Math.max(60, exp - Math.floor(Date.now() / 1000)) : 3600;
}

/** The base of every token request: the client, its scope and resource. */
function clientForm(o: GraphqlOAuth): Record<string, string> {
  return { client_id: o.clientId, ...(o.scope ? { scope: o.scope } : {}), ...(o.resource ? { resource: o.resource } : {}) };
}

/** A token for the connection: held, renewed (client credentials, the refresh token), or a sign-in needed. */
export async function oauthToken(auth: 'oauth-client' | 'oauth-browser', o: GraphqlOAuth): Promise<string> {
  const held = access.get(o.key);
  if (held && held.expiresAt - EARLY_MS > Date.now()) return held.token;
  const { token: url } = await endpointsOf(o);
  if (auth === 'oauth-client') {
    const form: Record<string, string> = { grant_type: 'client_credentials', ...clientForm(o) };
    if (o.certificate) {
      form.client_assertion_type = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer';
      form.client_assertion = clientAssertion(o.certificate, o.clientId, url);
    } else if (o.clientSecret) form.client_secret = o.clientSecret;
    return keep(o.key, await postToken(url, form));
  }
  const all = await tokenStore().read();
  const refresh = all[o.key]?.refreshToken;
  if (!refresh) throw new OAuthSignInNeeded();
  const a = await postToken(url, { grant_type: 'refresh_token', refresh_token: refresh, ...clientForm(o), ...(o.clientSecret ? { client_secret: o.clientSecret } : {}) }).catch(async (err: unknown) => {
    if (err instanceof OAuthSignInNeeded) await tokenStore().change((s) => void delete s[o.key]);
    throw err;
  });
  if (a.refresh_token && a.refresh_token !== refresh) await tokenStore().change((s) => void (s[o.key] = { ...s[o.key], refreshToken: a.refresh_token, at: Date.now() }));
  return keep(o.key, a);
}

/** Whether the browser's flow holds a refresh token, since when, as whom. */
export async function oauthSignedIn(key: string): Promise<{ at: number; user?: string } | undefined> {
  const h = (await tokenStore().read())[key];
  return h?.refreshToken ? { at: h.at, ...(h.user ? { user: h.user } : {}) } : undefined;
}

export async function forgetOAuth(key: string): Promise<void> {
  access.delete(key);
  await tokenStore().change((s) => void delete s[key]);
}

let signingIn: { server: Server; cancel: () => void } | null = null;

/**
 * The browser's flow (a click): Ridestack listens on 127.0.0.1 at a free port, opens the provider's
 * page, takes the code it sends back (state checked), and exchanges it with the PKCE verifier.
 * Its redirect address must be allowed by the provider (RFC 8252: a loopback, any port).
 */
export async function oauthSignIn(o: GraphqlOAuth): Promise<{ user?: string }> {
  signingIn?.cancel();
  const { token: tokenUrl, authorize } = await endpointsOf(o);
  if (!authorize) throw new BrokerError('The provider names no authorization endpoint: give it.', 'refused');
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const state = b64url(randomBytes(16));
  const result = await new Promise<{ code: string; redirect: string }>((resolve, reject) => {
    let redirect = '';
    const server = createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (u.pathname !== '/callback') {
        res.writeHead(404).end();
        return;
      }
      const page = (title: string, body: string): void => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(`<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:15px system-ui;margin:48px"><h2>${title}</h2><p>${body}</p></body>`);
      };
      if (u.searchParams.get('state') !== state) {
        page('Ridestack didn’t ask for this', 'The answer doesn’t match the sign-in Ridestack started: close this page.');
        return;
      }
      const error = u.searchParams.get('error');
      const code = u.searchParams.get('code');
      finish();
      if (error || !code) {
        page('Not signed in', `The provider said: ${(error ?? 'no code').replace(/[<>&]/g, '')}. You can close this page.`);
        reject(new BrokerError(`The provider didn’t sign you in: ${error ?? 'no code'}${u.searchParams.get('error_description') ? ` (${u.searchParams.get('error_description')})` : ''}.`, 'auth'));
        return;
      }
      page('Signed in to Ridestack', 'You can close this page and go back to Ridestack.');
      resolve({ code, redirect });
    });
    const timer = setTimeout(() => {
      finish();
      reject(new BrokerError('The sign-in took more than 5 minutes: try again.', 'timeout'));
    }, SIGN_IN_MS);
    const finish = (): void => {
      clearTimeout(timer);
      server.close();
      if (signingIn?.server === server) signingIn = null;
    };
    signingIn = {
      server,
      cancel: () => {
        finish();
        reject(new BrokerError('Stopped.', 'refused'));
      },
    };
    server.on('error', (err) => {
      finish();
      reject(new BrokerError(`Ridestack couldn’t listen for the sign-in: ${err.message}`, 'refused', { cause: err }));
    });
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      redirect = `http://127.0.0.1:${port}/callback`;
      const url = new URL(authorize);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('client_id', o.clientId);
      url.searchParams.set('redirect_uri', redirect);
      url.searchParams.set('code_challenge', challenge);
      url.searchParams.set('code_challenge_method', 'S256');
      url.searchParams.set('state', state);
      const scope = [o.scope, 'offline_access'].filter(Boolean).join(' ');
      url.searchParams.set('scope', scope);
      if (o.resource) url.searchParams.set('resource', o.resource);
      void shell.openExternal(url.toString());
    });
  });
  const a = await postToken(tokenUrl, {
    grant_type: 'authorization_code',
    code: result.code,
    redirect_uri: result.redirect,
    code_verifier: verifier,
    ...clientForm(o),
    ...(o.clientSecret ? { client_secret: o.clientSecret } : {}),
  });
  const claims = a.id_token ? decodeJwt(a.id_token)?.claims : decodeJwt(a.access_token!)?.claims;
  const user = ['preferred_username', 'upn', 'email', 'name', 'sub'].map((k) => claims?.[k]).find((v): v is string => typeof v === 'string');
  keep(o.key, a);
  await tokenStore().change((s) => void (s[o.key] = { ...(a.refresh_token ? { refreshToken: a.refresh_token } : {}), ...(user ? { user } : {}), at: Date.now() }));
  return user ? { user } : {};
}

export function cancelOAuthSignIn(): void {
  signingIn?.cancel();
}
