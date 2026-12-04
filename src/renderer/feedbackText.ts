// Checks shared by the texts sent to the Ridestack service (Send feedback, a rating's note).
// The service makes the same ones (app_send_feedback, app_rate): these only say it sooner.

/** Same limits as the service. */
export const FEEDBACK_LIMITS = { summary: 120, details: 4000, email: 254, note: 280 } as const;

/**
 * Same check as the service (private.has_secret, supabase/migrations/20261028200000): secrets
 * must never be sent. Service Bus and Azure keys, SAS signatures, an address with its password
 * (not a dev server's "host:port/@fs/…"), JSON Web Tokens, Supabase secret keys, private keys,
 * a connection string's password.
 */
export const SECRET_PATTERN = new RegExp(
  [
    String.raw`SharedAccessKey\s*=`,
    'SharedAccessSignature',
    String.raw`Endpoint\s*=\s*sb://`,
    String.raw`AccountKey\s*=`,
    String.raw`[?&;]sig=[A-Za-z0-9%+/=]{16}`,
    String.raw`[a-z][a-z0-9+.-]*://[^\s/:@]+:(?!\d+/@)[^\s@]+@`,
    String.raw`eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}`,
    'sb_secret_',
    '-----BEGIN [A-Z ]*PRIVATE KEY-----',
    String.raw`(?:^|[;\s])(?:password|pwd)\s*=[^;\s]`,
  ].join('|'),
  'i',
);
export const SECRET_MESSAGE = 'Remove the connection string or key before sending.';
