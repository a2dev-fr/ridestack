// The licence of this computer: what the licence Edge Function (supabase/functions/licence)
// returns, "<payload, base64url>.<signature, base64url>", the payload being the JSON of
// app_device_licence (supabase/migrations/…_accounts.sql) signed with the licence key
// (Ed25519). Pure: no Electron, no state.
import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import type { AccountPlan, AccountSubscription, ProSource } from '../../shared/types';

export interface Licence {
  deviceId: string;
  account: { id: string; email: string; name: string | null };
  plan: AccountPlan;
  subscription: AccountSubscription | null;
  trial: { available: boolean; days: number; offerEndsAt: string };
  /** ms since the epoch. */
  issuedAt: number;
  /** Until when it may be used without asking again, ms since the epoch. */
  validUntil: number;
}

const SOURCES: readonly ProSource[] = ['trial', 'paddle', 'manual'];
const STATUSES: readonly AccountSubscription['status'][] = ['active', 'past_due', 'canceled'];
/** A licence issued later than this ahead of the clock means the clock was turned back. */
const CLOCK_SKEW_MS = 24 * 60 * 60 * 1000;

const keys = new Map<string, KeyObject | null>();

/** The public half of the licence key: SPKI, base64. Null when missing or malformed. */
function publicKey(spki: string): KeyObject | null {
  if (!keys.has(spki)) {
    let key: KeyObject | null = null;
    try {
      key = spki ? createPublicKey({ key: Buffer.from(spki, 'base64'), format: 'der', type: 'spki' }) : null;
    } catch {
      key = null;
    }
    keys.set(spki, key);
  }
  return keys.get(spki) ?? null;
}

function isoDate(value: unknown): string | null {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
}

function subscriptionOf(value: unknown): AccountSubscription | null | undefined {
  if (value === null) return null;
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const startsAt = isoDate(v.startsAt);
  const endsAt = v.endsAt === null ? null : isoDate(v.endsAt);
  if (!SOURCES.includes(v.source as ProSource) || !STATUSES.includes(v.status as AccountSubscription['status'])) {
    return undefined;
  }
  if (!startsAt || endsAt === undefined || (v.endsAt !== null && endsAt === null) || typeof v.active !== 'boolean') {
    return undefined;
  }
  return {
    source: v.source as ProSource,
    status: v.status as AccountSubscription['status'],
    startsAt,
    endsAt,
    active: v.active,
  };
}

/** The payload of a licence, or null if anything is missing or of the wrong kind. */
function payloadOf(value: unknown): Licence | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const account = v.account as Record<string, unknown> | undefined;
  const trial = v.trial as Record<string, unknown> | undefined;
  const subscription = subscriptionOf(v.subscription);
  const issuedAt = typeof v.issuedAt === 'string' ? Date.parse(v.issuedAt) : NaN;
  const validUntil = typeof v.validUntil === 'string' ? Date.parse(v.validUntil) : NaN;
  if (v.v !== 1 || typeof v.deviceId !== 'string') return null;
  if (!account || typeof account.id !== 'string' || typeof account.email !== 'string') return null;
  if (account.name !== null && typeof account.name !== 'string') return null;
  if (v.plan !== 'free' && v.plan !== 'pro') return null;
  if (subscription === undefined || !Number.isFinite(issuedAt) || !Number.isFinite(validUntil)) return null;
  if (!trial || typeof trial.available !== 'boolean' || typeof trial.days !== 'number' || !isoDate(trial.offerEndsAt)) {
    return null;
  }
  return {
    deviceId: v.deviceId,
    account: { id: account.id, email: account.email, name: (account.name as string | null) ?? null },
    plan: v.plan,
    subscription,
    trial: { available: trial.available, days: trial.days, offerEndsAt: trial.offerEndsAt as string },
    issuedAt,
    validUntil,
  };
}

/**
 * Checks a signed licence: the signature against `publicKeySpki`, the payload, and that it
 * was issued to `deviceId`. Its dates are checked by licenceGivesPro, so an expired licence
 * still says who is signed in.
 */
export function readLicence(signed: string, publicKeySpki: string, deviceId: string): Licence | null {
  const key = publicKey(publicKeySpki);
  const parts = typeof signed === 'string' ? signed.split('.') : [];
  if (!key || parts.length !== 2) return null;
  const payload = Buffer.from(parts[0], 'base64url');
  const signature = Buffer.from(parts[1], 'base64url');
  try {
    if (!verify(null, payload, key, signature)) return null;
  } catch {
    return null;
  }
  let licence: Licence | null;
  try {
    licence = payloadOf(JSON.parse(payload.toString('utf8')));
  } catch {
    return null;
  }
  return licence && licence.deviceId === deviceId ? licence : null;
}

/** Whether a licence opens Pro at `now`: on the Pro plan, still valid, and its subscription not over. */
export function licenceGivesPro(licence: Licence, now: number): boolean {
  if (licence.plan !== 'pro' || now >= licence.validUntil || now < licence.issuedAt - CLOCK_SKEW_MS) return false;
  const endsAt = licence.subscription?.endsAt;
  return !endsAt || Date.parse(endsAt) > now;
}
