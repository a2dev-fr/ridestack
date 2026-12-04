// The Ridestack service: the SQL functions of the Supabase project (supabase/ at the
// root of this repository), called through PostgREST with the publishable key, and its
// Edge Functions. Used by Feedback & roadmap (feedback.ts), required updates (updates.ts)
// and accounts (account/account.ts). Nothing else of the app talks to it.
import { app, net } from 'electron';

/** Supabase project. A development build can use a local stack: RIDESTACK_SUPABASE_URL and RIDESTACK_SUPABASE_KEY. */
const SUPABASE_URL =
  (!app.isPackaged && process.env.RIDESTACK_SUPABASE_URL) || 'https://eduxfskhyyrunldlvzlu.supabase.co';
/** Publishable key: public by design; the functions check what they need (an installation secret, nothing). */
const SUPABASE_KEY =
  (!app.isPackaged && process.env.RIDESTACK_SUPABASE_KEY) || 'sb_publishable_Cyle_Nx_i2f0cXz0c6s07A_9Pckdm-R';

/** The service didn't answer: offline, blocked by a proxy, timed out, or a server error. */
export class ServiceUnreachableError extends Error {}

/** The service refused (4xx): the message is for the user, the status says why (401, 409, 429…). */
export class ServiceError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * Calls a SQL function. Refusals (already voted, limits, blocked…) come back as
 * 4xx with a user-facing message, which is what the error carries.
 */
export function rpc<T>(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  return post<T>(`${SUPABASE_URL}/rest/v1/rpc/${name}`, args, signal);
}

/** Calls an Edge Function (supabase/functions/<name>); errors as for rpc. */
export function invokeFunction<T>(name: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  return post<T>(`${SUPABASE_URL}/functions/v1/${name}`, body, signal);
}

async function post<T>(url: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  let response: Response;
  let text: string;
  try {
    response = await net.fetch(url, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, 'content-type': 'application/json' },
      body: JSON.stringify(args),
      credentials: 'omit',
      cache: 'no-store',
      signal,
    });
    text = await response.text();
  } catch {
    throw new ServiceUnreachableError("Can't reach the Ridestack service. Check your connection and try again.");
  }
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (response.status >= 500) {
    throw new ServiceUnreachableError(`The Ridestack service answered ${response.status}. Try again later.`);
  }
  if (!response.ok) {
    const message = (body as { message?: unknown } | null)?.message;
    throw new ServiceError(
      typeof message === 'string' && message ? message : `The Ridestack service answered ${response.status}.`,
      response.status,
    );
  }
  return body as T;
}
