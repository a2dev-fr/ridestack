import { createContext, useContext, useMemo } from 'react';
import type { AllowLevel, ConnectionEnvironment, EnvironmentRules, RoleAccess } from '../../shared/types';
import { ROLE_FOR } from '../../shared/azure';
import { BrokerInfoContext } from './useBrokerInfo';
import { allows, DEFAULT_RULES, lockedWhere, onConnectionsOf, type WriteAction } from '../../shared/environmentRules';

/** The environment of the connection tab shown, for confirmations and locks. */
export interface TabEnvironment {
  environment?: ConnectionEnvironment;
  /** The saved connection's label (or the namespace). */
  connectionLabel?: string;
  /** Its environment's rules, or those of connections without one (Settings › Environments). */
  rules: EnvironmentRules;
}

/** Provided by each ConnectionWorkspace. */
export const TabEnvironmentContext = createContext<TabEnvironment>({ rules: DEFAULT_RULES });

export function useTabEnvironment(): TabEnvironment {
  return useContext(TabEnvironmentContext);
}

/** Why a change is locked, in the tab's words. */
export interface LockReason {
  /** "Locked on PROD" */
  title: string;
  /** What the level keeps Ridestack from doing, then where to change it. */
  detail: string;
}

/** The sentence under the title: what the level locks. */
export function lockedDetail(level: AllowLevel, environmentName: string | undefined): string {
  const where = onConnectionsOf(environmentName);
  const what =
    level === 'read'
      ? `Ridestack is read only ${where}: it sends, changes and purges nothing.`
      : `Ridestack doesn’t create, edit or delete entities ${where}.`;
  return `${what} Change it in Settings › Environments.`;
}

export interface Allowed {
  level: AllowLevel;
  can: (action: WriteAction) => boolean;
  /** Undefined when allowed. */
  locked: (action: WriteAction) => LockReason | undefined;
}

/**
 * What an Entra ID account's Azure roles keep it from doing (BrokerCapabilities.access), with
 * the role to ask for. Undefined when allowed, or when the roles couldn't be read.
 */
export function roleLock(access: RoleAccess | undefined, action: WriteAction | 'receive'): LockReason | undefined {
  if (!access) return undefined;
  let need: 'send' | 'manage' | 'purge' | 'receive' | null;
  if (action === 'send') need = access.send ? null : 'send';
  else if (action === 'manage') need = access.manage ? null : 'manage';
  // Queue Storage: emptying a queue is a role of its own (Data Contributor).
  else if (action === 'purge' && access.purge !== undefined) need = access.purge ? null : 'purge';
  else need = access.receive ? null : 'receive';
  if (!need) return undefined;
  const role = access.roles ? access.roles[need] : ROLE_FOR[need === 'purge' ? 'receive' : need];
  const on = access.roles?.on ?? 'namespace';
  // A SAS has rights, not an Azure account with roles.
  if (access.roles?.sas) {
    return { title: `Needs ${role}`, detail: `This connection’s SAS doesn’t allow it. Ask for ${role}, or open the ${on} with its key.` };
  }
  return {
    title: `Needs ${role}`,
    detail: `Your Azure account has no ${role} role on this ${on}. Ask an Azure admin for it, or open the ${on} with a key.`,
  };
}

/**
 * What the tab's environment, and an Entra ID account's roles, let Ridestack change; a locked
 * command stays, greyed, with its reason.
 */
export function useAllowed(): Allowed {
  const { environment, rules } = useTabEnvironment();
  const access = useContext(BrokerInfoContext)?.capabilities.access;
  const name = environment?.name;
  const level = rules.allow;
  return useMemo(() => {
    const reason: LockReason = { title: `Locked ${lockedWhere(name)}`, detail: lockedDetail(level, name) };
    return {
      level,
      can: (action) => allows(level, action) && !roleLock(access, action),
      locked: (action) => (allows(level, action) ? roleLock(access, action) : reason),
    };
  }, [level, name, access]);
}
