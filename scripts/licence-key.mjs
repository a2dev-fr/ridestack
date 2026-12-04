// Creates a licence key pair (Ed25519). The licence Edge Function signs with the private
// half (secret LICENCE_PRIVATE_KEY); the app checks with the public half
// (src/main/account/licence-key.json, or RIDESTACK_LICENCE_KEY for a development build).
//
//   node scripts/licence-key.mjs <file>
//
// Writes LICENCE_PRIVATE_KEY=… to <file> (dotenv) and prints the public half. For the local
// stack, <file> is supabase/functions/.env (ignored by git). For the Supabase project, write
// it outside the repository, run `supabase secrets set --env-file <file>`, keep the key in a
// password manager and delete the file; then put the public half in licence-key.json.
// Replacing the key signs every device out of Pro until its app gets the new public half.
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('Usage: node scripts/licence-key.mjs <dotenv file for the private key>');
  process.exit(1);
}
if (existsSync(file)) {
  console.error(`${file} already exists: remove it first, or pick another file.`);
  process.exit(1);
}

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const privateDer = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
const publicDer = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');

writeFileSync(file, `LICENCE_PRIVATE_KEY=${privateDer}\n`, { mode: 0o600 });
console.log(`Private key written to ${file}.`);
console.log(`Public key (SPKI, base64): ${publicDer}`);
