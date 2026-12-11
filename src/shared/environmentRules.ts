// What an environment lets Ridestack change (Settings › Environments). Main
// refuses a locked write (ipc/broker.ts); the window greys its command with
// the same words. No Node or Electron imports: the renderer bundles it too.
import type { AllowLevel, EnvironmentRules } from './types';

/** The kinds of change a level allows or locks. Browsing is never locked. */
export type WriteAction =
  /** New message, send from a file, resend. */
  | 'send'
  /** Resubmit, move to dead-letter, delete or cancel selected messages. */
  | 'change'
  | 'purge'
  /** Create, edit and delete entities, rules and bindings; import a namespace. */
  | 'manage';

export const ALLOW_LEVELS: readonly AllowLevel[] = ['read', 'messages', 'all'];

/** Connections without an environment, and a new environment: everything, no name to type. */
export const DEFAULT_RULES: EnvironmentRules = { allow: 'all', confirm: false };

/** How the Environments page and the tabs name the connections without one. */
export const NO_ENVIRONMENT_NAME = 'No environment';

export function isAllowLevel(value: unknown): value is AllowLevel {
  return ALLOW_LEVELS.includes(value as AllowLevel);
}

export function allows(level: AllowLevel, action: WriteAction): boolean {
  if (level === 'all') return true;
  if (level === 'messages') return action !== 'manage';
  return false;
}

/** The stricter of two levels. */
export function lowerLevel(a: AllowLevel, b: AllowLevel): AllowLevel {
  return ALLOW_LEVELS.indexOf(a) <= ALLOW_LEVELS.indexOf(b) ? a : b;
}

/** Where a locked change is refused: "on PROD", "on connections without an environment". */
export function lockedWhere(environmentName: string | undefined): string {
  return environmentName ? `on ${environmentName}` : 'on connections without an environment';
}

/** Whose connections a rule is about: "on PROD connections", "on connections without an environment". */
export function onConnectionsOf(environmentName: string | undefined): string {
  return environmentName ? `on ${environmentName} connections` : 'on connections without an environment';
}

/** Main's refusal of a locked change. */
export function lockedMessage(environmentName: string | undefined): string {
  return `Locked ${lockedWhere(environmentName)}. Change it in Settings › Environments.`;
}
