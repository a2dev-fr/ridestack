// A GraphQL API (feature graphql, design canvas « Ridestack — Module GraphQL », lot ①): the gate's
// drafts and probe, and a tab's service (kept by BrokerSession like a SQL server). Everything goes
// through Electron's net.fetch (the system's proxy and PAC, Windows' certificates) with redirects
// refused: the token goes to the API's own address only (decision 6A). The token is never given to
// the window: a draft holds it in main from the moment a cURL is pasted, the window gets its
// boarding pass (decoded on this computer) and its masked form, and the exchange log masks it.
import { BrowserWindow, dialog, net, shell } from 'electron';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import type { GraphQLSchema } from 'graphql';
import path from 'node:path';
import type {
  BrokerInfo,
  GraphqlApiInfo,
  GraphqlCheckStep,
  GraphqlDraftPatch,
  GraphqlDraftView,
  GraphqlExchange,
  GraphqlPass,
  GraphqlProbeAdvice,
  GraphqlProbeReport,
  GraphqlRunRequest,
  GraphqlRunResult,
  GraphqlSchemaRead,
  GraphqlSecret,
  GraphqlOAuthView,
  GraphqlConnectionSettings,
  GraphqlFilePick,
  GraphqlLivePlan,
  GraphqlLiveRequest,
  GraphqlLiveUpdate,
  GraphqlPart,
  GraphqlTrustedSend,
  GraphqlTrustedView,
} from '../../shared/types';
import { INCREMENTAL_ACCEPT, MultipartReader, boundaryOf, mergeIncremental, wantsIncremental } from '../../shared/gqlIncremental';
import { UPLOAD_HEADERS, isUploadPath, mimeOf, multipartBody, uploadOperations } from '../../shared/gqlUpload';
import { apqExtension, defaultSend, findTrusted, persistedNotFound, persistedNotSupported, readManifest, squeeze, trustedBody, type TrustedManifest } from '../../shared/gqlPersisted';
import { traceUrlOf, traceparentOf } from '../../shared/gqlTrace';
import { GATEWAY_PLAN_HEADERS } from '../../shared/gqlNetwork';
import { parseDocument } from '../../shared/gqlDocument';
import { LiveHub } from './live';
import { FEATURE_ENTRA } from '../../shared/features';
import { addressProblem, checkGraphqlSecret, isSecretHeader, parsePastedRequest, sortHeaders, summarizeGraphql } from '../../shared/gqlPaste';
import { boardingPass, maskSecret, maskToken, probeAdvice, tokenErrorText } from '../../shared/gqlToken';
import { INTROSPECTION_QUERY, LEGACY_INTROSPECTION_QUERY, buildSchemaFrom, introspectionCounts, introspectionDisabled, needsLegacyIntrospection } from '../../shared/gqlSchema';
import { operationKindOf, type OperationKind } from '../../shared/gqlDocument';
import { parseServerTiming } from '../../shared/gqlResult';
import { BrokerError } from '../brokers/engine/errors';
import { entraCredential } from '../azure/entra';
import { EntraSignInNeeded } from '../azure/errors';
import { connectionsStore } from '../services/ConnectionsStore';
import { OAuthSignInNeeded, forgetOAuth, oauthSignIn, oauthSignedIn, oauthToken } from './oauth';
import { DEFAULT_SETTINGS, forgetConnection } from './library';
import { forgetRegistry } from './registry';

/** A file for an upload, at most. */
const MAX_UPLOAD = 100 * 1024 * 1024;
/** A trusted documents' manifest, at most. */
const MAX_MANIFEST = 20 * 1024 * 1024;

/** How a run goes (lot ③): the connection's settings, the parts of an incremental answer handed on. */
export interface RunOptions {
  settings?: GraphqlConnectionSettings;
  onPart?: (part: GraphqlPart) => void;
}

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

const DEFAULT_TIMEOUT_S = 30;
/** A body past this is cut (and said so). */
const MAX_BODY = 20 * 1024 * 1024;
/** What the exchange log keeps of a body. */
const LOG_BODY = 256 * 1024;
const LOG_SIZE = 200;
/** An SDL or introspection file Ridestack reads. */
const MAX_SCHEMA_FILE = 50 * 1024 * 1024;
/** A draft the gate left (closed without saying so) goes after this. */
const DRAFT_TTL = 60 * 60_000;

// ─── HTTP ───────────────────────────────────────────────────────────────────────────────────

interface Sent {
  status: number;
  statusText: string;
  contentType: string;
  headers: [string, string][];
  text: string;
  bytes: number;
  truncated: boolean;
  headersMs: number;
  totalMs: number;
  startedAt: number;
  /** An incremental answer's parts (multipart/mixed). */
  parts?: GraphqlPart[];
}

/** The credential a request carries, and what the window may know of it. */
interface Credential {
  headers: Record<string, string>;
  /** Header names (lower case) whose values are secret, for the log. */
  secretNames: Set<string>;
  pass?: GraphqlPass;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Headers as the log and the window show them: the token, a password and secret headers masked. */
function maskedHeaders(headers: Record<string, string>, secretNames: ReadonlySet<string>): [string, string][] {
  return Object.entries(headers).map(([name, value]) => {
    const n = name.toLowerCase();
    if (n === 'authorization') {
      const [scheme, ...rest] = value.split(' ');
      return [name, `${scheme} ${scheme.toLowerCase() === 'bearer' ? maskToken(rest.join(' ')) : maskSecret(rest.join(' '))}`];
    }
    return [name, secretNames.has(n) ? maskSecret(value) : value];
  });
}

/** Response headers, a cookie the API sets masked (Ridestack never keeps one). */
function responseHeaders(h: Headers): [string, string][] {
  const out: [string, string][] = [];
  h.forEach((value, name) => out.push([name, name.toLowerCase() === 'set-cookie' ? maskSecret(value) : value]));
  return out;
}

async function readBody(res: Response): Promise<{ text: string; bytes: number; truncated: boolean }> {
  if (!res.body) return { text: '', bytes: 0, truncated: false };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (bytes + value.byteLength > MAX_BODY) {
      chunks.push(value.subarray(0, MAX_BODY - bytes));
      bytes = MAX_BODY;
      truncated = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(value);
    bytes += value.byteLength;
  }
  const all = new Uint8Array(bytes);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return { text: new TextDecoder('utf-8').decode(all), bytes, truncated };
}

/** multipart/mixed read as it comes (@defer, @stream): each part handed on, then all of them merged. */
async function readParts(res: Response, boundary: string, t0: number, onPart: (p: GraphqlPart) => void): Promise<{ text: string; bytes: number; truncated: boolean; parts: GraphqlPart[] }> {
  const parts: GraphqlPart[] = [];
  if (!res.body) return { text: '', bytes: 0, truncated: false, parts };
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  const multipart = new MultipartReader(boundary);
  let bytes = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    for (const text of multipart.push(decoder.decode(value, { stream: true }))) {
      const part: GraphqlPart = { index: parts.length, ms: Math.round(performance.now() - t0), bytes: Buffer.byteLength(text), text };
      parts.push(part);
      onPart(part);
    }
    if (multipart.ended) break;
    if (bytes > MAX_BODY) {
      truncated = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
  }
  const merged = mergeIncremental(parts.map((p) => ({ ms: p.ms, bytes: p.bytes, text: p.text })));
  return { text: parts.length ? JSON.stringify(merged.answer) : '', bytes, truncated, parts };
}

/** One request, redirects refused, the timeout and the cancel both stopping it. */
async function send(
  url: string,
  init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: string | Uint8Array; timeoutS: number; signal?: AbortSignal; onPart?: (p: GraphqlPart) => void },
): Promise<Sent> {
  const startedAt = Date.now();
  const t0 = performance.now();
  const timeout = AbortSignal.timeout(init.timeoutS * 1000);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await net.fetch(url, { method: init.method, headers: init.headers, body: init.body as BodyInit | undefined, redirect: 'manual', signal, credentials: 'omit', cache: 'no-store' });
  } catch (err) {
    if (init.signal?.aborted) throw new BrokerError('Stopped.', 'refused', { cause: err });
    if (timeout.aborted) throw new BrokerError(`${hostOf(url)} didn’t answer within ${init.timeoutS} s.`, 'timeout', { cause: err });
    throw new BrokerError(`Couldn’t reach ${hostOf(url)}: ${(err as Error)?.message ?? String(err)}`, 'network', { cause: err });
  }
  const headersMs = performance.now() - t0;
  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get('location');
    await res.body?.cancel().catch(() => undefined);
    throw new BrokerError(
      `The API answered with a redirect (HTTP ${res.status}${location ? ` to ${hostOf(new URL(location, url).toString())}` : ''}): Ridestack sends the token to the API’s own address only. Use the address it redirects to.`,
      'refused',
    );
  }
  let body: { text: string; bytes: number; truncated: boolean; parts?: GraphqlPart[] };
  const boundary = init.onPart ? boundaryOf(res.headers.get('content-type') ?? '') : null;
  try {
    body = boundary && init.onPart ? await readParts(res, boundary, t0, init.onPart) : await readBody(res);
  } catch (err) {
    if (init.signal?.aborted) throw new BrokerError('Stopped.', 'refused', { cause: err });
    if (timeout.aborted) throw new BrokerError(`${hostOf(url)} didn’t finish its answer within ${init.timeoutS} s.`, 'timeout', { cause: err });
    throw err;
  }
  return {
    status: res.status,
    statusText: res.statusText,
    contentType: res.headers.get('content-type') ?? '',
    headers: responseHeaders(res.headers),
    ...body,
    headersMs,
    totalMs: performance.now() - t0,
    startedAt,
  };
}

/** The headers every request starts with: JSON in, GraphQL's response type first (GraphQL over HTTP). */
function baseHeaders(): Record<string, string> {
  return { 'content-type': 'application/json', accept: 'application/graphql-response+json, application/json;q=0.9' };
}

/** The credential of a secret: its token (Entra ID's read now, silently), Basic, its headers. */
async function credentialOf(secret: GraphqlSecret, options: { withToken?: boolean; withSecretHeaders?: boolean } = {}): Promise<Credential> {
  const withToken = options.withToken !== false;
  const withSecretHeaders = options.withSecretHeaders !== false;
  const headers: Record<string, string> = {};
  const secretNames = new Set<string>();
  let pass: GraphqlPass | undefined;
  for (const h of secret.headers ?? []) {
    const secretOne = h.secret || isSecretHeader(h.name);
    if (secretOne && !withSecretHeaders) continue;
    headers[h.name] = h.value;
    if (secretOne) secretNames.add(h.name.toLowerCase());
  }
  if (!withToken) return { headers, secretNames };
  if (secret.auth === 'bearer' && secret.token) {
    pass = boardingPass(secret.token, { audience: secret.audience });
    headers.authorization = `Bearer ${secret.token}`;
  } else if (secret.auth === 'basic') {
    headers.authorization = `Basic ${Buffer.from(`${secret.user ?? ''}:${secret.password ?? ''}`, 'utf8').toString('base64')}`;
  } else if (secret.auth === 'entra') {
    if (!FEATURE_ENTRA) throw new BrokerError('Signing in with Microsoft Entra ID comes in a later version of Ridestack.', 'refused');
    if (!secret.accountId || !secret.tenantId || !secret.scope) throw new BrokerError('Pick the Entra ID account and the API’s scope.', 'refused');
    const token = await entraCredential(secret.accountId, secret.tenantId).getToken(secret.scope);
    if (!token) throw new BrokerError('Microsoft Entra ID gave no token.', 'auth');
    pass = boardingPass(token.token, { audience: secret.audience });
    headers.authorization = `Bearer ${token.token}`;
  } else if ((secret.auth === 'oauth-client' || secret.auth === 'oauth-browser') && secret.oauth) {
    const token = await oauthToken(secret.auth, secret.oauth);
    pass = boardingPass(token, { audience: secret.audience });
    headers.authorization = `Bearer ${token}`;
  }
  return { headers, secretNames, ...(pass ? { pass } : {}) };
}

/** A token the pass refuses is never sent (another audience, expired, not valid yet). */
function refuseBlocked(pass: GraphqlPass | undefined): void {
  if (!pass?.blocked) return;
  const check = pass.checks.find((c) => c.state === 'fail');
  throw new BrokerError(`${check?.title ?? 'This token'}: ${check?.detail ?? 'Ridestack won’t send it.'}`, 'auth');
}

function jsonOf(text: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function errorMessages(body: Record<string, unknown> | null): string[] {
  const errors = body?.errors;
  return Array.isArray(errors) ? errors.map((e) => (e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string' ? (e as { message: string }).message : JSON.stringify(e))) : [];
}

function header(list: [string, string][], name: string): string | undefined {
  return list.find(([n]) => n.toLowerCase() === name)?.[1];
}

/** X-RateLimit-* / RateLimit-* in words, when the API sends them. */
function rateLimitOf(list: [string, string][]): string | null {
  const limit = header(list, 'x-ratelimit-limit') ?? header(list, 'ratelimit-limit');
  const remaining = header(list, 'x-ratelimit-remaining') ?? header(list, 'ratelimit-remaining');
  const reset = header(list, 'x-ratelimit-reset') ?? header(list, 'ratelimit-reset');
  if (!limit && !remaining) return null;
  return [limit && `${limit} a window`, remaining && `${remaining} left`, reset && `reset ${reset}`].filter(Boolean).join(' · ');
}

// ─── The gate's drafts ──────────────────────────────────────────────────────────────────────

interface Draft {
  secret: GraphqlSecret;
  pasted?: GraphqlDraftView['pasted'];
  dropped: string[];
  cookie: boolean;
  operation?: GraphqlDraftView['operation'];
  /** OAuth in the browser: signed in, as whom. */
  oauthSignedIn?: { at: number; user?: string };
  at: number;
}

const drafts = new Map<string, Draft>();

function sweepDrafts(): void {
  const now = Date.now();
  for (const [id, d] of drafts) if (now - d.at > DRAFT_TTL) drafts.delete(id);
}

function draftOf(id: unknown): Draft {
  const d = typeof id === 'string' ? drafts.get(id) : undefined;
  if (!d) throw new BrokerError('This connection’s draft is gone (closed, or left too long): paste it again.', 'refused');
  d.at = Date.now();
  return d;
}

function viewOf(id: string, d: Draft): GraphqlDraftView {
  const s = d.secret;
  let pass: GraphqlPass | undefined;
  if (s.auth === 'bearer' && s.token) pass = boardingPass(s.token, { audience: s.audience });
  return {
    draftId: id,
    ...(d.pasted ? { pasted: d.pasted } : {}),
    url: s.url,
    address: addressProblem(s.url),
    auth: s.auth,
    ...(pass ? { pass } : {}),
    ...(s.user !== undefined ? { user: s.user } : {}),
    hasPassword: !!s.password,
    ...(s.tenantId ? { tenantId: s.tenantId } : {}),
    ...(s.accountId ? { accountId: s.accountId } : {}),
    ...(s.username ? { username: s.username } : {}),
    ...(s.scope ? { scope: s.scope } : {}),
    ...(s.audience ? { audience: s.audience } : {}),
    headers: (s.headers ?? []).map((h) => {
      const secret = h.secret || isSecretHeader(h.name);
      return secret ? { name: h.name, secret: true, mask: maskSecret(h.value) } : { name: h.name, secret: false, value: h.value };
    }),
    dropped: d.dropped,
    cookie: d.cookie,
    ...(d.operation ? { operation: d.operation } : {}),
    ...(s.timeout ? { timeout: s.timeout } : {}),
    ...(s.schemaUrl ? { schemaUrl: s.schemaUrl } : {}),
    ...(s.oauth ? { oauth: oauthView(s.oauth, d.oauthSignedIn) } : {}),
  };
}

function oauthView(o: NonNullable<GraphqlSecret['oauth']>, signedIn: Draft['oauthSignedIn']): GraphqlOAuthView {
  return {
    clientId: o.clientId,
    ...(o.issuer ? { issuer: o.issuer } : {}),
    ...(o.tokenUrl ? { tokenUrl: o.tokenUrl } : {}),
    ...(o.authorizeUrl ? { authorizeUrl: o.authorizeUrl } : {}),
    hasSecret: !!o.clientSecret,
    hasCertificate: !!o.certificate,
    ...(o.scope ? { scope: o.scope } : {}),
    ...(o.resource ? { resource: o.resource } : {}),
    ...(signedIn ? { signedIn } : {}),
  };
}

/** A draft from a paste (an address, a cURL, a fetch) or from a saved connection to edit. */
export async function createDraft(input: { paste?: unknown; savedId?: unknown }): Promise<GraphqlDraftView> {
  sweepDrafts();
  const id = randomUUID();
  let draft: Draft;
  if (typeof input?.savedId === 'string') {
    const secret = await connectionsStore.secretFor(input.savedId);
    if (secret.broker !== 'graphql') throw new BrokerError('This saved connection isn’t a GraphQL API.', 'bug');
    draft = { secret: { ...secret, headers: secret.headers?.map((h) => ({ ...h })), ...(secret.oauth ? { oauth: { ...secret.oauth } } : {}) }, dropped: [], cookie: false, at: Date.now() };
    if (secret.oauth && secret.auth === 'oauth-browser') {
      const signed = await oauthSignedIn(secret.oauth.key);
      if (signed) draft.oauthSignedIn = signed;
    }
  } else {
    const text = typeof input?.paste === 'string' ? input.paste : '';
    const req = parsePastedRequest(text);
    if (!req) throw new BrokerError('Ridestack reads an address (https://…/graphql), or a request copied from the browser’s DevTools as cURL or fetch.', 'refused');
    const sorted = sortHeaders(req.headers);
    const secret: GraphqlSecret = { broker: 'graphql', url: req.url, auth: 'none' };
    if (sorted.bearer) {
      secret.auth = 'bearer';
      secret.token = sorted.bearer;
    } else if (sorted.basic) {
      secret.auth = 'basic';
      secret.user = sorted.basic.user;
      secret.password = sorted.basic.password;
    }
    const headers = [...sorted.secret.map((h) => ({ ...h, secret: true })), ...sorted.simple];
    if (headers.length) secret.headers = headers;
    draft = { secret, pasted: req.kind, dropped: sorted.dropped, cookie: sorted.cookie, ...(req.operation ? { operation: req.operation } : {}), at: Date.now() };
  }
  drafts.set(id, draft);
  return viewOf(id, draft);
}

export function updateDraft(id: unknown, patch: GraphqlDraftPatch): GraphqlDraftView {
  const d = draftOf(id);
  const s: GraphqlSecret = { ...d.secret };
  const p = patch ?? {};
  if (typeof p.url === 'string') s.url = p.url.trim();
  if (p.auth === 'none' || p.auth === 'bearer' || p.auth === 'basic' || p.auth === 'entra' || p.auth === 'oauth-client' || p.auth === 'oauth-browser') s.auth = p.auth;
  if (typeof p.token === 'string' && p.token.trim()) s.token = p.token.trim().replace(/^bearer\s+/i, '');
  if (typeof p.user === 'string') s.user = p.user;
  if (typeof p.password === 'string' && p.password) s.password = p.password;
  for (const k of ['tenantId', 'accountId', 'username', 'scope', 'audience', 'schemaUrl'] as const) {
    if (typeof p[k] === 'string') {
      const v = p[k].trim();
      if (v) s[k] = v;
      else delete s[k];
    }
  }
  if (typeof p.timeout === 'number') s.timeout = p.timeout;
  if (Array.isArray(p.headers)) {
    const before = new Map((s.headers ?? []).map((h) => [h.name.toLowerCase(), h]));
    s.headers = p.headers
      .filter((h) => h && typeof h.name === 'string' && h.name.trim())
      .map((h) => {
        const name = h.name.trim().toLowerCase();
        const value = typeof h.value === 'string' ? h.value : (before.get(name)?.value ?? '');
        return { name, value, ...(h.secret ? { secret: true } : {}) };
      });
  }
  // What the source doesn't use goes: a token left behind when Basic is picked is not kept.
  if (s.auth !== 'bearer') delete s.token;
  if (s.auth !== 'basic') {
    delete s.user;
    delete s.password;
  }
  if (s.auth !== 'entra') {
    delete s.accountId;
    delete s.tenantId;
    delete s.username;
    delete s.scope;
  }
  if (s.auth === 'oauth-client' || s.auth === 'oauth-browser') {
    // A new place for its tokens when the provider or the client changes: a sign-in is for one of them.
    const o = { ...(s.oauth ?? { clientId: '', key: randomUUID() }) };
    const q = p.oauth ?? {};
    for (const k of ['issuer', 'tokenUrl', 'authorizeUrl', 'clientId', 'scope', 'resource'] as const) {
      if (typeof q[k] !== 'string') continue;
      const v = q[k].trim().replace(/\/+$/, '');
      if (k === 'clientId') o.clientId = v;
      else if (v) o[k] = v;
      else delete o[k];
    }
    if (typeof q.clientSecret === 'string' && q.clientSecret) o.clientSecret = q.clientSecret;
    if (typeof q.certificate === 'string' && q.certificate.trim()) o.certificate = q.certificate.trim();
    const before = s.oauth;
    if (before && (before.issuer !== o.issuer || before.clientId !== o.clientId || before.tokenUrl !== o.tokenUrl || before.authorizeUrl !== o.authorizeUrl)) {
      o.key = randomUUID();
      delete d.oauthSignedIn;
    }
    if (s.auth === 'oauth-browser') delete o.certificate;
    s.oauth = o;
  } else delete s.oauth;
  d.secret = s;
  return viewOf(id as string, d);
}

/** OAuth in the browser for the draft (a click): the provider's page opens, the token comes back here. */
export async function draftOAuthSignIn(id: unknown): Promise<GraphqlDraftView> {
  const d = draftOf(id);
  if (d.secret.auth !== 'oauth-browser' || !d.secret.oauth) throw new BrokerError('Pick OAuth 2.0 in the browser first.', 'refused');
  const checked = checkGraphqlSecret(d.secret as unknown as Record<string, unknown>);
  const { user } = await oauthSignIn(checked.oauth!);
  d.oauthSignedIn = { at: Date.now(), ...(user ? { user } : {}) };
  return viewOf(id as string, d);
}

/** A saved GraphQL connection deleted: its operations, history and twins, its OAuth tokens. */
export async function forgetGraphqlConnection(savedId: string, secret?: GraphqlSecret): Promise<void> {
  await forgetConnection(savedId);
  forgetRegistry(savedId);
  if (secret?.oauth) await forgetOAuth(secret.oauth.key);
}

export function dropDraft(id: unknown): void {
  if (typeof id === 'string') drafts.delete(id);
}

/** The draft's secret, checked: what conn:save and Open without saving use. */
export function draftSecret(id: unknown): GraphqlSecret {
  return checkGraphqlSecret(draftOf(id).secret as unknown as Record<string, unknown>);
}

const TYPENAME = JSON.stringify({ query: '{ __typename }' });

/** The gate's checks (decision 5A's probe): who answers, without and with the token, what it shows. */
export async function probeDraft(id: unknown): Promise<GraphqlProbeReport> {
  const d = draftOf(id);
  const s = d.secret;
  const t0 = performance.now();
  const steps: GraphqlCheckStep[] = [];
  const report = (): GraphqlProbeReport => ({ steps, ms: Math.round(performance.now() - t0), ...extra });
  const extra: Partial<GraphqlProbeReport> = {};
  const address = addressProblem(s.url);
  if ('error' in address) {
    steps.push({ id: 'reach', state: 'fail', title: 'Not an address', detail: address.error });
    return report();
  }
  const timeoutS = Math.min(s.timeout ?? DEFAULT_TIMEOUT_S, 20);
  // 1. Without the token (and without secret headers): who answers, what it asks.
  let bare: Sent;
  try {
    const open = await credentialOf(s, { withToken: false, withSecretHeaders: false });
    bare = await send(s.url, { method: 'POST', headers: { ...baseHeaders(), ...open.headers }, body: TYPENAME, timeoutS });
  } catch (err) {
    steps.push({ id: 'reach', state: 'fail', title: `Couldn’t reach ${address.host}`, detail: (err as Error).message });
    return report();
  }
  steps.push({
    id: 'reach',
    state: address.insecure && !address.local ? 'warn' : 'ok',
    title: `${address.host} answers`,
    detail: `${address.insecure ? 'http, not encrypted' : 'https, certificate trusted by Windows'} · HTTP ${bare.status} in ${Math.round(bare.totalMs)} ms${address.insecure && !address.local ? ' · http is only for DEV or this computer' : ''}`,
  });
  const bareJson = jsonOf(bare.text);
  let advice: GraphqlProbeAdvice | undefined;
  if (bare.status === 401 || bare.status === 403) {
    advice = probeAdvice(bare.status, header(bare.headers, 'www-authenticate'));
    extra.advice = advice;
    const challenge = header(bare.headers, 'www-authenticate');
    steps.push({ id: 'probe', state: 'ok', title: 'The API asks for a token', detail: `POST {__typename} without one → ${bare.status}${challenge ? ` · WWW-Authenticate: ${challenge.slice(0, 300)}` : ''}` });
    if (!s.audience && advice.audience) s.audience = advice.audience;
  } else if (bare.status === 404) {
    steps.push({ id: 'probe', state: 'fail', title: 'Nothing at this address', detail: 'HTTP 404: check the path (often /graphql).' });
    return report();
  } else if (bareJson && (bareJson.data || bareJson.errors)) {
    const typename = (bareJson.data as { __typename?: unknown } | undefined)?.__typename;
    steps.push({
      id: 'probe',
      state: 'ok',
      title: typeof typename === 'string' ? 'A GraphQL API, open without a token' : 'A GraphQL API',
      detail: typeof typename === 'string' ? `{__typename} → ${typename}, HTTP ${bare.status}.` : `HTTP ${bare.status}: ${errorMessages(bareJson)[0] ?? 'answered'}`,
    });
  } else {
    steps.push({ id: 'probe', state: 'warn', title: 'Not a GraphQL answer', detail: /html/i.test(bare.contentType) ? `HTTP ${bare.status}, a web page: is this the API’s address?` : `HTTP ${bare.status}, ${bare.contentType || 'no content type'}.` });
  }

  // 2. With the token.
  const hasCredential = s.auth !== 'none' || (s.headers ?? []).some((h) => h.secret || isSecretHeader(h.name));
  let authed: Sent = bare;
  let cred: Credential | null = null;
  if (hasCredential) {
    try {
      cred = await credentialOf(s);
    } catch (err) {
      if (err instanceof EntraSignInNeeded) {
        extra.signInNeeded = { accountId: err.accountId, ...(s.username ? { username: s.username } : {}) };
        steps.push({ id: 'auth', state: 'fail', title: 'Sign in to Microsoft Entra ID', detail: err.message });
      } else if (err instanceof OAuthSignInNeeded) steps.push({ id: 'auth', state: 'fail', title: 'Sign in with the browser', detail: err.message });
      else steps.push({ id: 'auth', state: 'fail', title: 'No token', detail: (err as Error).message });
      return report();
    }
    if (cred.pass) extra.pass = cred.pass;
    if (cred.pass?.blocked) {
      const check = cred.pass.checks.find((c) => c.state === 'fail');
      steps.push({ id: 'auth', state: 'fail', title: `Not sent: ${check?.title.toLowerCase() ?? 'refused'}`, detail: check?.detail ?? '' });
      return report();
    }
    try {
      authed = await send(s.url, { method: 'POST', headers: { ...baseHeaders(), ...cred.headers }, body: TYPENAME, timeoutS });
    } catch (err) {
      steps.push({ id: 'auth', state: 'fail', title: 'No answer with the token', detail: (err as Error).message });
      return report();
    }
    const authedJson = jsonOf(authed.text);
    const answered = authed.status < 400 && !!authedJson?.data;
    if (authed.status === 401 || authed.status === 403) {
      const again = probeAdvice(authed.status, header(authed.headers, 'www-authenticate'));
      steps.push({ id: 'auth', state: 'fail', title: `Refused with it: ${authed.status}`, detail: tokenErrorText(again.error, again.errorDescription) ?? 'The API refused these credentials.' });
      return report();
    }
    steps.push({
      id: 'auth',
      state: answered ? (bare.status === 401 || bare.status === 403 ? 'ok' : 'warn') : 'warn',
      title: answered ? (bare.status === 401 || bare.status === 403 ? 'The token works' : 'Answered without it too') : `HTTP ${authed.status} with it`,
      detail: answered
        ? bare.status === 401 || bare.status === 403
          ? `With it: ${authed.status}. Without it: ${bare.status}. The API is protected, and this token works.`
          : 'The API answers without a token: the one given may not be needed.'
        : (errorMessages(authedJson)[0] ?? 'The API answered, without data.'),
    });
  } else if (bare.status === 401 || bare.status === 403) {
    steps.push({ id: 'auth', state: 'fail', title: 'A token is needed', detail: advice?.source === 'entra' ? 'Microsoft is the issuer: pick Entra ID.' : advice?.source === 'basic' ? 'The API asks for Basic: a user and a password.' : 'Paste a token, or pick its source.' });
    return report();
  }

  steps.push({
    id: 'transport',
    state: 'ok',
    title: 'GraphQL over HTTP',
    detail: /graphql-response\+json/i.test(authed.contentType)
      ? 'POST application/json · answers application/graphql-response+json · errors keep their HTTP status'
      : `POST application/json · answers ${authed.contentType.split(';')[0] || 'without a content type'}`,
  });

  // 3. The schema.
  const credHeaders = cred?.headers ?? {};
  try {
    let t = performance.now();
    let res = await send(s.url, { method: 'POST', headers: { ...baseHeaders(), ...credHeaders }, body: JSON.stringify({ query: INTROSPECTION_QUERY }), timeoutS });
    let body = jsonOf(res.text);
    let legacy = false;
    if (!body?.data && needsLegacyIntrospection(errorMessages(body))) {
      t = performance.now();
      res = await send(s.url, { method: 'POST', headers: { ...baseHeaders(), ...credHeaders }, body: JSON.stringify({ query: LEGACY_INTROSPECTION_QUERY }), timeoutS });
      body = jsonOf(res.text);
      legacy = true;
    }
    const counts = body?.data ? introspectionCounts(body.data) : null;
    if (counts) {
      extra.counts = counts;
      steps.push({
        id: 'introspection',
        state: 'ok',
        title: 'The schema is readable',
        detail: `Introspection${legacy ? ' (an older server: without @oneOf, specifiedByURL, isRepeatable)' : ''} · ${counts.types} types read in ${Math.round(performance.now() - t)} ms · ${counts.queries} queries, ${counts.mutations} mutations, ${counts.subscriptions} subscriptions`,
      });
    } else {
      const messages = errorMessages(body);
      steps.push({
        id: 'introspection',
        state: 'warn',
        title: 'This API hides its schema',
        detail: `${introspectionDisabled(messages) ? 'Introspection is off: common in production.' : (messages[0] ?? `HTTP ${res.status}.`)} Ridestack will never guess it from error suggestions: give it an SDL file or address once connected.`,
      });
    }
    const limits = rateLimitOf(res.headers);
    if (limits) steps.push({ id: 'rateLimit', state: 'ok', title: 'Rate limit', detail: limits });
  } catch (err) {
    steps.push({ id: 'introspection', state: 'warn', title: 'The schema couldn’t be read', detail: (err as Error).message });
  }

  // 4. Who serves it: Hot Chocolate serves Nitro on GET (decision 23A).
  try {
    const page = await send(s.url, { method: 'GET', headers: { accept: 'text/html' }, timeoutS: 5 });
    const server = /nitro|banana ?cake ?pop|chillicream/i.test(page.text)
      ? 'Hot Chocolate'
      : /apollo/i.test(page.text) && /sandbox|landing/i.test(page.text)
        ? 'Apollo Server'
        : /graphiql/i.test(page.text)
          ? 'GraphiQL served'
          : undefined;
    if (server) {
      extra.server = server;
      steps.push({ id: 'server', state: 'ok', title: server, detail: server === 'Hot Chocolate' ? 'Nitro is served on GET at this address: Ridestack reads it as Hot Chocolate.' : `Recognized from the page served on GET.` });
    }
  } catch {
    // Said by the other steps already.
  }
  return report();
}

// ─── A tab's API ────────────────────────────────────────────────────────────────────────────

function cut(text: string): string {
  return text.length > LOG_BODY ? `${text.slice(0, LOG_BODY)}\n… cut at ${LOG_BODY / 1024} KB` : text;
}

/** A trusted manifest read from the connection's registry (lot ⑤): `registry:Nitro · prod`. */
export const REGISTRY_MANIFEST = 'registry:';

export class GraphqlService {
  readonly kind = 'graphql' as const;
  private readonly secret: GraphqlSecret;
  private readonly log: GraphqlExchange[] = [];
  private readonly runs = new Map<string, AbortController>();
  private closed = new AbortController();
  /** The last schema read, for the cost ceiling (11A): built once, when a rule asks. */
  private schemaRead: GraphqlSchemaRead | null = null;
  private built: { read: GraphqlSchemaRead; schema: GraphQLSchema | null } | null = null;

  constructor(secret: GraphqlSecret) {
    this.secret = secret;
  }

  get url(): string {
    return this.secret.url;
  }

  /** The schema main counts objects with: the last read, built once (null: none read, or it doesn't build). */
  schemaForCost(): GraphQLSchema | null {
    const read = this.schemaRead;
    if (!read) return null;
    if (this.built?.read !== read) {
      let schema: GraphQLSchema | null = null;
      try {
        schema = buildSchemaFrom(read);
      } catch {
        schema = null;
      }
      this.built = { read, schema };
    }
    return this.built.schema;
  }

  private kept(read: GraphqlSchemaRead): GraphqlSchemaRead {
    this.schemaRead = read;
    return read;
  }

  /** Lot ⑤ (22A): the stage's schema read in the connection's registry, taken as this tab's. */
  fromRegistry(read: GraphqlSchemaRead): GraphqlSchemaRead {
    return this.kept({ ...read, source: 'registry', readAt: Date.now() });
  }

  /** Lot ④: a twin's schema taken as this tab's (its own API hides it), marked borrowed. */
  borrow(read: GraphqlSchemaRead, from: string): GraphqlSchemaRead {
    return this.kept({ ...read, borrowedFrom: from, readAt: Date.now() });
  }

  /** OAuth in the browser, again (a click): the refresh token was refused or is gone. */
  async oauthSignIn(): Promise<GraphqlApiInfo> {
    if (this.secret.auth !== 'oauth-browser' || !this.secret.oauth) throw new BrokerError('This connection doesn’t sign in with the browser.', 'refused');
    await oauthSignIn(this.secret.oauth);
    return this.apiInfo();
  }

  private get timeoutS(): number {
    return this.secret.timeout ?? DEFAULT_TIMEOUT_S;
  }

  private remember(e: GraphqlExchange): void {
    this.log.unshift(e);
    if (this.log.length > LOG_SIZE) this.log.length = LOG_SIZE;
  }

  /**
   * One POST to the API, logged with its token masked. Lot ③: a traceparent when asked (21A), other
   * headers (multipart's, the incremental Accept), a body of bytes described in the log, the parts
   * of an incremental answer handed on as they come.
   */
  private async post(
    body: string | Uint8Array,
    purpose: GraphqlExchange['purpose'],
    signal?: AbortSignal,
    opts: { headers?: Record<string, string>; trace?: boolean; logBody?: string; onPart?: (p: GraphqlPart) => void } = {},
  ): Promise<{ sent: Sent; exchangeId: string; requestHeaders: [string, string][]; pass?: GraphqlPass; trace?: { traceId: string; spanId: string } }> {
    const cred = await credentialOf(this.secret);
    refuseBlocked(cred.pass);
    const trace = opts.trace ? traceparentOf(randomBytes(24)) : null;
    const headers = { ...baseHeaders(), ...(opts.headers ?? {}), ...cred.headers, ...(trace ? { traceparent: trace.traceparent } : {}) };
    const requestHeaders = maskedHeaders(headers, cred.secretNames);
    const id = randomUUID();
    const at = Date.now();
    const s = signal ? AbortSignal.any([signal, this.closed.signal]) : this.closed.signal;
    const logged = opts.logBody ?? (typeof body === 'string' ? body : `${body.byteLength.toLocaleString('en-US')} bytes`);
    const traced = trace ? { trace: { traceId: trace.traceId, spanId: trace.spanId } } : {};
    try {
      const sent = await send(this.secret.url, { method: 'POST', headers, body, timeoutS: this.timeoutS, signal: s, ...(opts.onPart ? { onPart: opts.onPart } : {}) });
      this.remember({ id, at, purpose, method: 'POST', url: this.secret.url, status: sent.status, ms: Math.round(sent.totalMs), requestHeaders, requestBody: cut(logged), responseHeaders: sent.headers, responseBody: cut(sent.text) });
      return { sent, exchangeId: id, requestHeaders, ...(cred.pass ? { pass: cred.pass } : {}), ...traced };
    } catch (err) {
      this.remember({ id, at, purpose, method: 'POST', url: this.secret.url, requestHeaders, requestBody: cut(logged), responseHeaders: [], responseBody: '', error: (err as Error).message });
      throw err;
    }
  }

  /** Opens the tab: the API answers {__typename} with these credentials (a 401 says so now, not at the first query). */
  async connect(): Promise<void> {
    const address = addressProblem(this.secret.url);
    if ('error' in address) throw new BrokerError(address.error, 'refused');
    const { sent } = await this.post(TYPENAME, 'probe');
    if (sent.status === 401 || sent.status === 403) {
      const advice = probeAdvice(sent.status, header(sent.headers, 'www-authenticate'));
      throw new BrokerError(`${hostOf(this.secret.url)} refused the credentials (HTTP ${sent.status}). ${tokenErrorText(advice.error, advice.errorDescription) ?? 'Edit the connection to give another token.'}`, 'auth');
    }
    if (sent.status === 404) throw new BrokerError(`Nothing at ${this.secret.url} (HTTP 404): check the path, often /graphql.`, 'notFound');
    if (sent.status === 429) throw new BrokerError(`${hostOf(this.secret.url)} asks to slow down (HTTP 429).`, 'busy');
    if (sent.status >= 500 && !jsonOf(sent.text)) throw new BrokerError(`${hostOf(this.secret.url)} answered HTTP ${sent.status}.`, sent.status === 503 ? 'busy' : 'refused');
  }

  displayName(): string | null {
    return summarizeGraphql(this.secret)?.name ?? hostOf(this.secret.url);
  }

  info(): BrokerInfo {
    return {
      broker: 'graphql',
      sections: [],
      capabilities: {
        browse: 'peek',
        paging: false,
        liveTail: false,
        positions: false,
        enqueuedTime: 'none',
        deadLetter: 'none',
        scheduledMessages: false,
        sessions: false,
        deliveryCount: false,
        actions: { delete: false, deadLetter: false, resubmit: false, cancelScheduled: false },
        manage: { create: [], edit: [], delete: [] },
        routing: null,
        purge: { full: false, byDate: false },
        configExport: false,
        sendFields: [],
        typedProperties: false,
      },
      about: {
        endpoints: [{ label: 'Address', value: this.secret.url }],
        ...(this.secret.username ? { user: this.secret.username } : this.secret.user ? { user: this.secret.user } : {}),
      },
    };
  }

  async apiInfo(): Promise<GraphqlApiInfo> {
    let pass: GraphqlPass | undefined;
    let signInNeeded = false;
    try {
      pass = (await credentialOf(this.secret)).pass;
    } catch (err) {
      if (err instanceof OAuthSignInNeeded) signInNeeded = true;
      else if (!(err instanceof EntraSignInNeeded)) throw err;
    }
    return {
      ...(signInNeeded ? { oauthSignInNeeded: true } : {}),
      url: this.secret.url,
      host: hostOf(this.secret.url),
      auth: this.secret.auth,
      ...(pass ? { pass } : {}),
      ...(this.secret.username ? { username: this.secret.username } : this.secret.user ? { username: this.secret.user } : {}),
      headers: (this.secret.headers ?? []).map((h) => (h.secret || isSecretHeader(h.name) ? { name: h.name, secret: true } : { name: h.name, secret: false, value: h.value })),
      ...(this.secret.schemaUrl ? { schemaUrl: this.secret.schemaUrl } : {}),
      timeout: this.timeoutS,
    };
  }

  /** The schema: the introspection, its fallback for older servers, else the connection's SDL address. */
  async schema(): Promise<GraphqlSchemaRead> {
    const t0 = performance.now();
    let { sent } = await this.post(JSON.stringify({ query: INTROSPECTION_QUERY }), 'schema');
    let body = jsonOf(sent.text);
    let source: GraphqlSchemaRead['source'] = 'introspection';
    if (!body?.data && needsLegacyIntrospection(errorMessages(body))) {
      ({ sent } = await this.post(JSON.stringify({ query: LEGACY_INTROSPECTION_QUERY }), 'schema'));
      body = jsonOf(sent.text);
      source = 'introspection-legacy';
    }
    if (body?.data && introspectionCounts(body.data)) return this.kept({ source, introspection: body.data, ms: Math.round(performance.now() - t0), readAt: Date.now() });
    if (this.secret.schemaUrl) return this.schemaFromUrl(this.secret.schemaUrl);
    const messages = errorMessages(body);
    if (sent.status === 401 || sent.status === 403) throw new BrokerError(`The API refused the introspection (HTTP ${sent.status}).`, 'auth');
    throw new BrokerError(
      `${introspectionDisabled(messages) ? 'This API hides its schema: introspection is off, as is common in production.' : `The schema couldn’t be read: ${messages[0] ?? `HTTP ${sent.status}`}.`} Give Ridestack an SDL file or address; it never guesses a schema from error suggestions.`,
      'refused',
    );
  }

  /** An SDL (or an introspection JSON) at an address. The token goes along only to the API's own origin. */
  async schemaFromUrl(url: unknown): Promise<GraphqlSchemaRead> {
    if (typeof url !== 'string') throw new BrokerError('No address given.', 'bug');
    const address = addressProblem(url);
    if ('error' in address) throw new BrokerError(address.error, 'refused');
    const t0 = performance.now();
    const sameOrigin = new URL(url).origin === new URL(this.secret.url).origin;
    const cred = sameOrigin ? await credentialOf(this.secret) : null;
    if (cred) refuseBlocked(cred.pass);
    const headers = { accept: 'application/graphql, text/plain, application/json;q=0.9, */*;q=0.5', ...(cred?.headers ?? {}) };
    const sent = await send(url, { method: 'GET', headers, timeoutS: this.timeoutS, signal: this.closed.signal });
    this.remember({ id: randomUUID(), at: Date.now(), purpose: 'schema', method: 'GET', url, status: sent.status, ms: Math.round(sent.totalMs), requestHeaders: maskedHeaders(headers, cred?.secretNames ?? new Set()), requestBody: '', responseHeaders: sent.headers, responseBody: cut(sent.text) });
    if (sent.status >= 400) throw new BrokerError(`The schema’s address answered HTTP ${sent.status}.`, sent.status === 401 || sent.status === 403 ? 'auth' : sent.status === 404 ? 'notFound' : 'refused');
    return this.kept(schemaReadOf(sent.text, 'sdl-url', url, performance.now() - t0));
  }

  /** A .graphql, .graphqls or introspection .json file picked in main's own dialog. */
  async schemaFromFile(sender: Electron.WebContents): Promise<GraphqlSchemaRead | null> {
    const win = BrowserWindow.fromWebContents(sender) ?? BrowserWindow.getFocusedWindow() ?? undefined;
    const opts: Electron.OpenDialogOptions = { title: 'A schema', properties: ['openFile'], filters: [{ name: 'GraphQL schema', extensions: ['graphql', 'graphqls', 'gql', 'json'] }] };
    const picked = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    const file = picked.canceled ? undefined : picked.filePaths[0];
    if (!file) return null;
    const t0 = performance.now();
    const info = await stat(file);
    if (info.size > MAX_SCHEMA_FILE) throw new BrokerError('This file is over 50 MB.', 'refused');
    return this.kept(schemaReadOf(await readFile(file, 'utf8'), 'sdl-file', path.basename(file), performance.now() - t0));
  }

  /**
   * Runs an operation. Its kind is read by graphql-js (never guessed); `allow` says whether the tab's
   * environment lets it run (a mutation where only reading is allowed is refused before anything goes).
   */
  async run(req: GraphqlRunRequest, allow: (kind: OperationKind, name: string | undefined) => void, opts: RunOptions = {}): Promise<GraphqlRunResult> {
    if (!req || typeof req.query !== 'string' || typeof req.runId !== 'string') throw new BrokerError('No operation given.', 'bug');
    const kind = operationKindOf(req.query, req.operationName || undefined);
    if ('error' in kind) throw new BrokerError(kind.error, 'refused');
    if (kind.kind === 'subscription') throw new BrokerError('A subscription listens in Live, over a WebSocket or server-sent events: Ridestack opens it there.', 'refused');
    allow(kind.kind, kind.name);
    const settings = opts.settings ?? DEFAULT_SETTINGS;
    const variables = variablesOf(req.variables);
    const operationName = req.operationName || undefined;
    const files = Array.isArray(req.files) ? req.files : [];
    const parsed = parseDocument(req.query);
    const incremental = parsed.ok && wantsIncremental(parsed.doc);
    const controller = new AbortController();
    this.runs.set(req.runId, controller);
    const purpose = req.purpose === 'page' ? 'page' : 'run';
    // Lot ④ (20A): a federated gateway asked for its plan only where the connection's setting says so.
    const asked = { ...(settings.gatewayPlan ? GATEWAY_PLAN_HEADERS : {}), ...(incremental ? { accept: INCREMENTAL_ACCEPT } : {}) };
    const postOpts = { trace: settings.traceparent !== false, ...(Object.keys(asked).length ? { headers: asked } : {}), ...(incremental && opts.onPart ? { onPart: opts.onPart } : {}) };
    try {
      let persisted: GraphqlRunResult['persisted'];
      let uploads: GraphqlRunResult['uploads'];
      let out: Awaited<ReturnType<GraphqlService['post']>>;
      const trusted = settings.trusted ? await this.manifest(settings) : null;
      const found = trusted && 'operations' in trusted ? findTrusted(trusted, req.query, sha256(req.query), (t) => (parseDocument(t).ok ? squeeze(t) : null)) : null;
      if (files.length) {
        // The multipart request: operations, map, the files (never with APQ: the text goes along).
        if (settings.trusted?.required && !found) throw this.untrusted(trusted);
        const picked = files.map((f) => {
          const file = typeof f?.fileId === 'string' ? this.files.get(f.fileId) : undefined;
          if (!file || typeof f.path !== 'string' || !isUploadPath(f.path)) throw new BrokerError('A file to upload is gone: choose it again.', 'refused');
          return { ...file, path: f.path };
        });
        const operation = found ? trustedBody(found, settings.trusted!.send, variables, operationName) : { query: req.query, ...(variables ? { variables } : {}), ...(operationName ? { operationName } : {}) };
        const { operations, map } = uploadOperations(operation as { query: string; variables?: Record<string, unknown> }, picked.map((p) => ({ path: p.path, name: p.name, type: p.type })));
        const boundary = `ridestack-${randomUUID()}`;
        const contents = await Promise.all(picked.map(async (p) => new Uint8Array(await readFile(p.filePath))));
        const body = multipartBody(boundary, [{ name: 'operations', value: operations }, { name: 'map', value: map }, ...picked.map((p, i) => ({ name: String(i), filename: p.name, type: p.type, bytes: contents[i] }))]);
        uploads = picked.map((p, i) => ({ path: p.path, name: p.name, bytes: contents[i].byteLength }));
        const logBody = `multipart/form-data\noperations: ${operations}\nmap: ${map}\n${uploads.map((u, i) => `${i}: ${u.name} (${u.bytes.toLocaleString('en-US')} bytes)`).join('\n')}`;
        out = await this.post(body, purpose, controller.signal, { ...postOpts, headers: { ...(postOpts.headers ?? {}), 'content-type': `multipart/form-data; boundary=${boundary}`, ...UPLOAD_HEADERS }, logBody });
        if (found) persisted = { mode: 'trusted', id: found.id, ...(found.name ? { name: found.name } : {}) };
      } else if (found) {
        out = await this.post(JSON.stringify(trustedBody(found, settings.trusted!.send, variables, operationName)), purpose, controller.signal, postOpts);
        persisted = { mode: 'trusted', id: found.id, ...(found.name ? { name: found.name } : {}) };
      } else if (settings.trusted?.required) {
        throw this.untrusted(trusted);
      } else if (settings.persisted !== 'off' && this.apq !== 'no') {
        // APQ (13A): the hash first; the text with it when the server doesn't know it yet.
        const hash = sha256(req.query);
        const common = { ...(variables ? { variables } : {}), ...(operationName ? { operationName } : {}) };
        out = await this.post(JSON.stringify({ ...common, extensions: apqExtension(hash) }), purpose, controller.signal, postOpts);
        const answer = jsonOf(out.sent.text);
        if (persistedNotFound(answer)) {
          this.apq = 'yes';
          out = await this.post(JSON.stringify({ query: req.query, ...common, extensions: apqExtension(hash) }), purpose, controller.signal, postOpts);
          persisted = { mode: 'apq', hashFirst: true, textAfter: true };
        } else if (persistedNotSupported(answer) || (!answer?.data && (out.sent.status >= 400 || !!answer?.errors))) {
          // No APQ here (or it didn't understand a body without the text): the text from now on.
          this.apq = 'no';
          out = await this.post(JSON.stringify({ query: req.query, ...common }), purpose, controller.signal, postOpts);
        } else {
          this.apq = 'yes';
          persisted = { mode: 'apq', hashFirst: true };
        }
      } else {
        out = await this.post(JSON.stringify({ query: req.query, ...(variables ? { variables } : {}), ...(operationName ? { operationName } : {}) }), purpose, controller.signal, postOpts);
      }
      const { sent, exchangeId, requestHeaders } = out;
      return {
        exchangeId,
        operationKind: kind.kind,
        status: sent.status,
        statusText: sent.statusText,
        contentType: sent.contentType,
        headers: sent.headers,
        requestHeaders,
        text: sent.text,
        bytes: sent.bytes,
        ...(sent.truncated ? { truncated: true } : {}),
        timing: { startedAt: sent.startedAt, headersMs: Math.round(sent.headersMs), totalMs: Math.round(sent.totalMs), serverTiming: parseServerTiming(header(sent.headers, 'server-timing')) },
        ...(sent.parts?.length ? { parts: sent.parts } : {}),
        ...(out.trace ? { trace: out.trace } : {}),
        ...(persisted ? { persisted } : {}),
        ...(uploads ? { uploads } : {}),
      };
    } finally {
      this.runs.delete(req.runId);
    }
  }

  // ─── Lot ③: APQ, trusted documents, uploads, the trace, subscriptions ───────────────────

  /** Whether the API does APQ: learnt at the first run. */
  private apq: 'unknown' | 'yes' | 'no' = 'unknown';
  /** Files picked for uploads, by id: their path stays here. */
  private readonly files = new Map<string, { filePath: string; name: string; type: string; bytes: number }>();
  /** The manifest, read once per tab (and again when asked). */
  private trustedRead: { file: string; at: number; manifest: TrustedManifest | { error: string } } | null = null;
  private liveHub: LiveHub | null = null;
  /** Lot ⑤: reads the registry's published clients, for a manifest named `registry:…` (set by ipc and the assistants' pool). */
  private registryLoader: (() => Promise<TrustedManifest>) | null = null;

  setRegistryLoader(load: (() => Promise<TrustedManifest>) | null): void {
    this.registryLoader = load;
  }

  /** The registry's clients read again now (Use the registry's clients). */
  forgetManifest(): void {
    this.trustedRead = null;
  }

  private untrusted(trusted: TrustedManifest | { error: string } | null): BrokerError {
    if (trusted && 'error' in trusted) return new BrokerError(`This API takes only its trusted documents, and the manifest couldn’t be read: ${trusted.error}`, 'refused');
    return new BrokerError(`This API takes only its trusted documents: this text isn’t one of the manifest’s ${trusted && 'operations' in trusted ? trusted.operations.length.toLocaleString('en-US') : ''} operations. Pick one in Trusted documents; free text is refused before it goes.`.replace('  ', ' '), 'refused');
  }

  /** The manifest of the settings, read again when its file changed or when asked. */
  async manifest(settings: GraphqlConnectionSettings, again = false): Promise<TrustedManifest | { error: string } | null> {
    const file = settings.trusted?.file;
    if (!file) return null;
    if (!again && this.trustedRead?.file === file) return this.trustedRead.manifest;
    let manifest: TrustedManifest | { error: string };
    // Lot ⑤ (22A): the published clients of the connection's registry, read there (again at each opening).
    if (file.startsWith(REGISTRY_MANIFEST)) {
      try {
        manifest = this.registryLoader ? await this.registryLoader() : { error: 'The registry isn’t reachable from here.' };
      } catch (err) {
        manifest = { error: `${file.slice(REGISTRY_MANIFEST.length)}: ${(err as Error).message}` };
      }
      this.trustedRead = { file, at: Date.now(), manifest };
      return manifest;
    }
    try {
      const info = await stat(file);
      if (info.size > MAX_MANIFEST) throw new Error('over 20 MB');
      manifest = readManifest(await readFile(file, 'utf8'));
    } catch (err) {
      manifest = { error: `${path.basename(file)}: ${(err as NodeJS.ErrnoException).code === 'ENOENT' ? 'the file is gone' : (err as Error).message}` };
    }
    this.trustedRead = { file, at: Date.now(), manifest };
    return manifest;
  }

  trustedView(settings: GraphqlConnectionSettings, manifest: TrustedManifest | { error: string } | null): GraphqlTrustedView | null {
    const t = settings.trusted;
    if (!t || !manifest) return null;
    return {
      file: t.file.startsWith(REGISTRY_MANIFEST) ? t.file.slice(REGISTRY_MANIFEST.length) : path.basename(t.file),
      ...('format' in manifest ? { format: manifest.format } : {}),
      operations: 'operations' in manifest ? manifest.operations : [],
      required: t.required,
      send: t.send,
      readAt: this.trustedRead?.at ?? Date.now(),
      ...('error' in manifest ? { error: manifest.error } : {}),
    };
  }

  /** A manifest picked in main's dialog: read now, its format deciding how its operations go. */
  async pickManifest(sender: Electron.WebContents): Promise<{ file: string; send: GraphqlTrustedSend } | null> {
    const win = BrowserWindow.fromWebContents(sender) ?? BrowserWindow.getFocusedWindow() ?? undefined;
    const opts: Electron.OpenDialogOptions = { title: 'Trusted documents: a manifest', properties: ['openFile'], filters: [{ name: 'Persisted operations manifest', extensions: ['json'] }] };
    const picked = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    const file = picked.canceled ? undefined : picked.filePaths[0];
    if (!file) return null;
    const info = await stat(file);
    if (info.size > MAX_MANIFEST) throw new BrokerError('This manifest is over 20 MB.', 'refused');
    const manifest = readManifest(await readFile(file, 'utf8'));
    if ('error' in manifest) throw new BrokerError(manifest.error, 'refused');
    this.trustedRead = { file, at: Date.now(), manifest };
    return { file, send: defaultSend(manifest.format) };
  }

  /** A file for an upload, picked in main's dialog: the window gets its name and size, never its path. */
  async pickFile(sender: Electron.WebContents): Promise<GraphqlFilePick | null> {
    const win = BrowserWindow.fromWebContents(sender) ?? BrowserWindow.getFocusedWindow() ?? undefined;
    const opts: Electron.OpenDialogOptions = { title: 'A file to upload', properties: ['openFile'] };
    const picked = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    const file = picked.canceled ? undefined : picked.filePaths[0];
    if (!file) return null;
    const info = await stat(file);
    if (!info.isFile()) throw new BrokerError('This isn’t a file.', 'refused');
    if (info.size > MAX_UPLOAD) throw new BrokerError('This file is over 100 MB.', 'refused');
    const fileId = randomUUID();
    const name = path.basename(file);
    const entry = { filePath: file, name, type: mimeOf(name), bytes: info.size };
    this.files.set(fileId, entry);
    return { fileId, name, bytes: info.size, type: entry.type };
  }

  /** Opens a trace in the connection's tool: only the template's own http(s) address. */
  async openTrace(settings: GraphqlConnectionSettings, ids: unknown): Promise<void> {
    const t = ids as { traceId?: unknown; spanId?: unknown } | null;
    if (typeof t?.traceId !== 'string' || !/^[0-9a-f]{32}$/.test(t.traceId) || typeof t.spanId !== 'string' || !/^[0-9a-f]{16}$/.test(t.spanId)) throw new BrokerError('Not a trace id.', 'bug');
    const url = traceUrlOf(settings.traceUrl, { traceId: t.traceId, spanId: t.spanId });
    if (!url) throw new BrokerError('No trace tool is declared for this connection: give its address in Live and trace settings.', 'refused');
    await shell.openExternal(url);
  }

  private hub(): LiveHub {
    this.liveHub ??= new LiveHub({
      url: this.secret.url,
      timeoutS: this.timeoutS,
      remember: (e) => this.remember(e),
      credential: async () => {
        const cred = await credentialOf(this.secret);
        refuseBlocked(cred.pass);
        return { ...cred, renewable: ['entra', 'oauth-client', 'oauth-browser'].includes(this.secret.auth) };
      },
    });
    return this.liveHub;
  }

  livePlan(settings: GraphqlConnectionSettings): Promise<GraphqlLivePlan> {
    return this.hub().plan(settings);
  }

  /** A subscription, its kind read by graphql-js; `allow` is the rules' word, the variables filled. */
  liveStart(req: GraphqlLiveRequest, settings: GraphqlConnectionSettings, push: (u: GraphqlLiveUpdate) => void, onEnd: (events: number) => void): void {
    if (!req || typeof req.liveId !== 'string' || typeof req.query !== 'string') throw new BrokerError('No subscription given.', 'bug');
    const variables = variablesOf(req.variables);
    this.hub().start(req.liveId, { query: req.query, ...(variables ? { variables: variables as Record<string, unknown> } : {}), ...(req.operationName ? { operationName: req.operationName } : {}) }, settings, push, onEnd);
  }

  liveStop(liveId: unknown): void {
    this.liveHub?.stop(liveId);
  }

  cancel(runId: unknown): void {
    if (typeof runId === 'string') this.runs.get(runId)?.abort();
  }

  exchanges(): GraphqlExchange[] {
    return [...this.log];
  }

  clearExchanges(): void {
    this.log.length = 0;
  }

  async dispose(): Promise<void> {
    this.liveHub?.dispose();
    this.files.clear();
    this.closed.abort();
    for (const c of this.runs.values()) c.abort();
    this.runs.clear();
    this.closed = new AbortController();
  }
}

/** The variables' JSON text as an object (empty: none). */
function variablesOf(text: string | undefined): Record<string, unknown> | undefined {
  if (!text?.trim()) return undefined;
  let v: unknown;
  try {
    v = JSON.parse(text) as unknown;
  } catch (err) {
    throw new BrokerError(`The variables aren’t JSON: ${(err as Error).message}`, 'refused');
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new BrokerError('The variables are an object.', 'refused');
  return v as Record<string, unknown>;
}

function schemaReadOf(text: string, source: 'sdl-url' | 'sdl-file', origin: string, ms: number): GraphqlSchemaRead {
  const trimmed = text.trim();
  if (!trimmed) throw new BrokerError('The schema is empty.', 'refused');
  if (trimmed.startsWith('{')) {
    const json = jsonOf(trimmed);
    if (!json) throw new BrokerError('This JSON doesn’t parse.', 'refused');
    return { source, introspection: json.data ?? json, origin, ms: Math.round(ms), readAt: Date.now() };
  }
  if (/^\s*<!doctype html|<html/i.test(trimmed)) throw new BrokerError('This is a web page, not a schema.', 'refused');
  return { source, sdl: text, origin, ms: Math.round(ms), readAt: Date.now() };
}
