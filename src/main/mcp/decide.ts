// What AI assistants may do with a saved connection, from its facts, its
// environment's policy and the user's choice for it. Pure
// (tests/mcpAccess.test.mjs); access.ts feeds it.
import type {
  McpAccess,
  McpAccessChoice,
  McpAccessReason,
  McpEnvironmentAccess,
  McpProductionHint,
} from '../../shared/types';

/** Where an environment's policy comes from: the user, or its default. */
export interface EnvironmentFacts {
  /** The PROD environment. */
  prod: boolean;
  /** Connections without an environment. */
  untagged: boolean;
  /** It looks like production (asks to type names, or a production-like name): locked by default. */
  looksProd: boolean;
  /** The user's policy for it, if any. */
  chosen?: McpEnvironmentAccess;
}

/** An environment's default: PROD and production-looking ones locked, the others read. */
export function defaultPolicy(env: Omit<EnvironmentFacts, 'chosen'>): McpEnvironmentAccess {
  return env.prod || env.looksProd ? 'locked' : 'read';
}

/** What an environment can be set to: PROD locked or not shared; no environment, never changes. */
export function policyChoices(env: Pick<EnvironmentFacts, 'prod' | 'untagged'>): McpEnvironmentAccess[] {
  if (env.prod) return ['locked', 'none'];
  if (env.untagged) return ['locked', 'read', 'none'];
  return ['locked', 'read', 'change', 'none'];
}

/** The policy in force (a choice it can't take falls back to the default). */
export function policyOf(env: EnvironmentFacts): McpEnvironmentAccess {
  return env.chosen && policyChoices(env).includes(env.chosen) ? env.chosen : defaultPolicy(env);
}

export interface AccessFacts {
  /** Its environment, or the connections without one. */
  environment: EnvironmentFacts;
  /** Same namespace or broker as a PROD connection. */
  prodNamespace: boolean;
  /** Its own label or namespace looks like production. */
  namedProd: boolean;
  choice: McpAccessChoice;
  /** Unlocked for a while by the user (read-only). */
  unlocked: boolean;
}

export interface AccessDecision {
  access: McpAccess | 'none';
  reason: McpAccessReason;
  /** Why it looks like production, when that locks it. */
  looksProd?: McpProductionHint;
}

const locked = (unlocked: boolean, reason: McpAccessReason, looksProd?: McpProductionHint): AccessDecision => ({
  access: unlocked ? 'read' : 'locked',
  reason,
  ...(looksProd ? { looksProd } : {}),
});

/**
 * - "Not shared", for the connection or by its environment, hides it.
 * - PROD, and its namespace under another connection, are locked; an unlock
 *   opens them read-only, never for changes.
 * - A connection's own choice wins over its environment's policy, except
 *   that PROD stays locked and "Read & change" needs an environment.
 * - "Read & change" is never a default.
 * - A production-looking name locks a connection that follows its
 *   environment; an environment that looks like production is locked by
 *   default. An unlock opens either for a while, read-only.
 */
export function decideAccess(f: AccessFacts): AccessDecision {
  const env = f.environment;
  const policy = policyOf(env);
  if (f.choice === 'none') return { access: 'none', reason: 'notShared' };
  if (env.prod) return f.choice === 'auto' && policy === 'none' ? { access: 'none', reason: 'notShared' } : locked(f.unlocked, 'prod');
  if (f.prodNamespace) return locked(f.unlocked, 'prodNamespace');
  if (f.choice === 'change') return { access: env.untagged ? 'read' : 'change', reason: 'shared' };
  if (f.choice === 'read') return { access: 'read', reason: 'shared' };
  // The connection follows its environment.
  if (policy === 'none') return { access: 'none', reason: 'notShared' };
  if (policy === 'locked') {
    return env.chosen === 'locked' ? locked(f.unlocked, 'environment') : locked(f.unlocked, 'looksProd', 'environment');
  }
  if (f.namedProd) return locked(f.unlocked, 'looksProd', 'name');
  return { access: policy === 'change' && !env.untagged ? 'change' : 'read', reason: 'shared' };
}

/** The choices the user can make for a connection: never "change" on PROD, its namespace, or without an environment. */
export function choicesFor(f: { prod: boolean; prodNamespace: boolean; untagged?: boolean }): McpAccessChoice[] {
  if (f.prod || f.prodNamespace) return ['auto', 'none'];
  return f.untagged ? ['auto', 'read', 'none'] : ['auto', 'read', 'change', 'none'];
}
