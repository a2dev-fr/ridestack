// Stand-in for entra.ts in a build without Microsoft Entra ID (build/featureModules.ts):
// no account, no sign-in, and none of MSAL. Nothing calls these in such a build (the feature's
// IPC isn't registered, a connection that signs in with Entra ID is refused before).
type Entra = typeof import('./entra');

export const NOT_CONFIGURED: Entra['NOT_CONFIGURED'] = 'Microsoft Entra ID isn’t set up in this build of Ridestack yet.';

const absent = (): never => {
  throw new Error(NOT_CONFIGURED);
};

export const entraState: Entra['entraState'] = () => Promise.resolve({ configured: false, accounts: [], signingIn: false });
export const signIn: Entra['signIn'] = () => Promise.reject(new Error(NOT_CONFIGURED));
export const cancelSignIn: Entra['cancelSignIn'] = () => undefined;
export const signOut: Entra['signOut'] = () => Promise.resolve();
export const entraCredential: Entra['entraCredential'] = absent;
