// The licence of a signed-in copy of Busrider, signed.
//
// The app sends its device token. This asks the database for the device's licence
// (app_device_licence; app_start_trial when it starts the free months) and signs the
// answer, exactly as received, with the licence key: Ed25519, whose private half is the
// secret LICENCE_PRIVATE_KEY (PKCS#8, base64). The app ships the public half and checks
// the signature, its device id and the dates, which lets it work offline for 14 days.
// The database decides everything; this only signs.
//
// POST { deviceToken, appVersion?, channel?, startTrial? }
//   200 { licence: "<payload, base64url>.<signature, base64url>" }
//   otherwise the database's error ({ code, message }) with its status.

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

let signingKey: Promise<CryptoKey> | null = null;

function key(): Promise<CryptoKey> {
  signingKey ??= (async () => {
    const pkcs8 = Deno.env.get('LICENCE_PRIVATE_KEY');
    if (!pkcs8) throw new Error('LICENCE_PRIVATE_KEY is not set.');
    const der = Uint8Array.from(atob(pkcs8.trim()), (c) => c.charCodeAt(0));
    return crypto.subtle.importKey('pkcs8', der, { name: 'Ed25519' }, false, ['sign']);
  })();
  return signingKey;
}

function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ message: 'Use POST.' }, 405);
  let input: Record<string, unknown>;
  try {
    input = await req.json();
  } catch {
    return json({ message: 'Invalid request.' }, 400);
  }
  if (typeof input?.deviceToken !== 'string' || !TOKEN.test(input.deviceToken)) {
    return json({ code: 'PT401', message: 'This device is signed out.' }, 401);
  }
  const startTrial = input.startTrial === true;
  const args = startTrial
    ? { p_device_token: input.deviceToken }
    : {
        p_device_token: input.deviceToken,
        p_app_version: typeof input.appVersion === 'string' ? input.appVersion.slice(0, 32) : null,
        p_channel: typeof input.channel === 'string' ? input.channel : null,
      };
  // The app's own key (the publishable key) when it sent one: the functions it calls are open to it anyway.
  const apikey = req.headers.get('apikey') || ANON_KEY;
  const answer = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${startTrial ? 'app_start_trial' : 'app_device_licence'}`, {
    method: 'POST',
    headers: { apikey, 'content-type': 'application/json' },
    body: JSON.stringify(args),
  });
  const text = await answer.text();
  if (!answer.ok) {
    return new Response(text, { status: answer.status, headers: { 'content-type': 'application/json' } });
  }
  const payload = new TextEncoder().encode(text);
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, await key(), payload));
  return json({ licence: `${base64url(payload)}.${base64url(signature)}` });
});
