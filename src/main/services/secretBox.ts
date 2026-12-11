// Secrets at rest (connection secrets, local brokers' keys, the device token, the
// installation secret) go through Electron's safeStorage, in its asynchronous form:
// the synchronous calls are deprecated in Electron 45 and removed in 46. Both forms
// read what the other wrote, so nothing saved before has to be converted.
import { safeStorage } from 'electron';

let available: boolean | null = null;
let checking: Promise<boolean> | null = null;

/**
 * Whether the OS can encrypt (DPAPI on Windows, Keychain on macOS, a keyring on
 * Linux). Asked once, after the app is ready; later calls get the same answer.
 */
export function initSecretBox(): Promise<boolean> {
  checking ??= safeStorage.isAsyncEncryptionAvailable().then(
    (yes) => (available = yes),
    () => (available = false),
  );
  return checking;
}

/** The answer of initSecretBox(); false until it is known. */
export function canEncrypt(): boolean {
  return available === true;
}

/** The text encrypted with the OS keystore, as base64. */
export async function encryptText(text: string): Promise<string> {
  return (await safeStorage.encryptStringAsync(text)).toString('base64');
}

/**
 * The text of a base64 value encryptText() made. Throws when another account or
 * computer encrypted it. `reEncrypt`: the OS asks for it to be encrypted again
 * (its key changed), which the caller does when it saves.
 */
export async function decryptText(base64: string): Promise<{ text: string; reEncrypt: boolean }> {
  const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(base64, 'base64'));
  return { text: result, reEncrypt: shouldReEncrypt };
}
