import { BrokerError } from '../brokers/engine/errors';
import { SIGN_IN_NEEDED } from '../../shared/entra';

/**
 * An account whose sign-in Microsoft no longer accepts without the user (expired, MFA asked
 * again, password changed). Classified `auth`; the window offers "Sign in again" (needsSignIn).
 */
export class EntraSignInNeeded extends BrokerError {
  constructor(
    message: string,
    readonly accountId: string,
    options?: ErrorOptions,
  ) {
    super(message, 'auth', options);
    this.name = SIGN_IN_NEEDED;
  }
}
