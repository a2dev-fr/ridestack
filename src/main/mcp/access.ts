// What AI assistants may see and change: each environment has a policy
// (Settings › AI assistants › Access by environment), and a connection can
// differ (decide.ts). Locked:
// - PROD connections, and any connection to the same namespace as one;
// - connections that look like production: "prod", "prd" or "production" in
//   their label or namespace, or an environment that asks to type the name
//   before destructive actions (or is named so), until the user allows them;
// - an environment the user locked.
// The user can unlock a locked connection for a while, read-only (unlocks.ts),
// with or without message content. Changes need "Read & change" (never PROD,
// never without an environment), then the connection's environment rules,
// then an approval in Ridestack for each one (changes.ts).
// The user can also leave any connection or environment out ("Not shared"):
// assistants then don't see it at all.
import { connectionsStore } from '../services/ConnectionsStore';
import {
  MCP_UNTAGGED,
  PROD_ENVIRONMENT_ID,
  isSqlEngine,
  type BrokerKind,
  type ConnectionEnvironment,
  type McpAccessChoice,
  type McpAccessReason,
  type McpConnectionAccess,
  type McpEnvironmentAccess,
  type McpEnvironmentPolicy,
  type McpProductionHint,
  type McpUnlock,
} from '../../shared/types';
import { allows, type WriteAction } from '../../shared/environmentRules';
import { namesProduction, namespaceName } from './production';
import { accessChoice, environmentPolicy, setAccessChoice, setEnvironmentPolicy } from './settings';
import { choicesFor, decideAccess, policyChoices, policyOf, type EnvironmentFacts } from './decide';
import { unlockOf } from './unlocks';
import { FEATURE_GRAPHQL, FEATURE_SQL } from '../../shared/features';

export interface McpConnection {
  id: string;
  label: string;
  broker: BrokerKind;
  environment?: ConnectionEnvironment;
  access: McpConnectionAccess['access'];
  reason: McpAccessReason;
  choice: McpAccessChoice;
  looksProd?: McpProductionHint;
  /** Where it connects (a namespace's host, a broker's host and port); only for connections the assistant may read. */
  endpoint?: string;
  /** Locked, but unlocked for a while (read-only). */
  unlocked?: McpUnlock;
  /** Message bodies and application properties may be sent (not on an unlock without content). */
  content: boolean;
}

/** A request the rules refuse: logged as "locked", told to the assistant as is. */
export class AccessRefused extends Error {}

/** A locked connection was asked for: Ridestack can show the user the request. */
export class LockedConnection extends AccessRefused {
  constructor(
    message: string,
    readonly connection: McpConnection,
  ) {
    super(message);
  }
}

/** An environment that looks like production: it asks to type names, or is named so. */
function environmentLooksProd(environment: ConnectionEnvironment): boolean {
  return environment.confirm || namesProduction(environment.name);
}

/** An environment's facts for decide.ts (undefined: the connections without one). */
function environmentFacts(environment: ConnectionEnvironment | undefined): EnvironmentFacts {
  if (!environment) return { prod: false, untagged: true, looksProd: false, chosen: environmentPolicy(MCP_UNTAGGED) };
  return {
    prod: environment.id === PROD_ENVIRONMENT_ID,
    untagged: false,
    looksProd: environment.id !== PROD_ENVIRONMENT_ID && environmentLooksProd(environment),
    chosen: environmentPolicy(environment.id),
  };
}

/** Why a connection looks like production, if it does (Settings shows it, and Tag as PROD). */
function productionHint(
  label: string,
  endpoint: string | undefined,
  environment: ConnectionEnvironment | undefined,
): McpProductionHint | undefined {
  if (namesProduction(label) || namesProduction(namespaceName(endpoint))) return 'name';
  if (environment && environmentLooksProd(environment)) return 'environment';
  return undefined;
}

/** Every saved connection this account can decrypt, with its access (Settings shows them all). */
export function allConnections(): McpConnection[] {
  const environments = connectionsStore.environments();
  // SQL Server and PostgreSQL connections are shared from lot 3 (list_tables, chart, profile),
  // GraphQL APIs from lot 5 of their module (graphql_schema, graphql_query…: graphqlTools.ts).
  const saved = connectionsStore.list().filter((c) => !c.unreadable && (FEATURE_GRAPHQL || c.broker !== 'graphql') && (FEATURE_SQL || !isSqlEngine(c.broker)));
  // A second saved connection to a PROD namespace (another key, another label) is PROD too.
  const prodEndpoints = new Set(
    saved.flatMap((c) => (c.environment === PROD_ENVIRONMENT_ID && c.endpoint ? [c.endpoint.toLowerCase()] : [])),
  );
  return saved.map((c) => {
    const environment = environments.find((e) => e.id === c.environment);
    const choice = accessChoice(c.id);
    const prod = environment?.id === PROD_ENVIRONMENT_ID;
    const looksProd = prod ? undefined : productionHint(c.label, c.endpoint, environment);
    const unlocked = unlockOf(c.id);
    const decided = decideAccess({
      environment: environmentFacts(environment),
      prodNamespace: !prod && !!c.endpoint && prodEndpoints.has(c.endpoint.toLowerCase()),
      namedProd: looksProd === 'name',
      choice,
      unlocked: !!unlocked,
    });
    // An unlock only counts while the connection would be locked without it.
    const opened = unlocked && decided.reason !== 'shared' && decided.access !== 'none' ? unlocked : undefined;
    return {
      id: c.id,
      label: c.label,
      broker: c.broker,
      environment,
      choice,
      looksProd,
      access: decided.access,
      reason: decided.reason,
      endpoint: decided.access === 'read' || decided.access === 'change' ? c.endpoint : undefined,
      unlocked: opened,
      content: opened ? opened.content : true,
    };
  });
}

/** Each environment's policy, then the connections without one (Settings › Access by environment). */
export function environmentPolicies(): McpEnvironmentPolicy[] {
  const saved = connectionsStore.list().filter((c) => !c.unreadable);
  const rows: { id: string; environment?: ConnectionEnvironment }[] = [
    ...connectionsStore.environments().map((e) => ({ id: e.id, environment: e })),
    { id: MCP_UNTAGGED },
  ];
  return rows.map(({ id, environment }) => {
    const facts = environmentFacts(environment);
    return {
      id,
      access: policyOf(facts),
      set: facts.chosen !== undefined && policyChoices(facts).includes(facts.chosen),
      choices: policyChoices(facts),
      connections: saved.filter((c) => (environment ? c.environment === environment.id : !c.environment)).length,
    };
  });
}

export function setEnvironmentAccess(id: unknown, access: unknown): McpEnvironmentPolicy[] {
  const environments = connectionsStore.environments();
  const known = [...environments.map((e) => e.id), MCP_UNTAGGED];
  if (typeof id !== 'string' || !known.includes(id)) throw new Error('This environment no longer exists.');
  if (access !== 'default') {
    const facts = environmentFacts(environments.find((e) => e.id === id));
    if (!policyChoices(facts).includes(access as McpEnvironmentAccess)) {
      throw new Error(facts.prod ? 'PROD stays locked for AI assistants.' : 'Connections without an environment can’t be changed by assistants: tag them first.');
    }
  }
  setEnvironmentPolicy(id, access === 'default' ? undefined : (access as McpEnvironmentAccess), known);
  return environmentPolicies();
}

/** The connections assistants see: readable or locked, never the ones left out. */
export function mcpConnections(): McpConnection[] {
  return allConnections().filter((c) => c.access !== 'none');
}

/** What Settings › AI assistants shows. */
export function connectionAccessList(): McpConnectionAccess[] {
  return allConnections().map((c) => ({
    id: c.id,
    access: c.access,
    reason: c.reason,
    choice: c.choice,
    looksProd: c.looksProd,
    unlocked: c.unlocked,
  }));
}

export function setConnectionAccess(id: unknown, choice: unknown): McpConnectionAccess[] {
  const known = connectionsStore.list().map((c) => c.id);
  if (typeof id !== 'string' || !known.includes(id)) throw new Error('This saved connection no longer exists.');
  if (choice !== 'auto' && choice !== 'read' && choice !== 'change' && choice !== 'none') throw new Error('Unknown access');
  const c = allConnections().find((x) => x.id === id);
  const allowed = choicesFor({ prod: c?.reason === 'prod', prodNamespace: c?.reason === 'prodNamespace', untagged: !c?.environment });
  if (!allowed.includes(choice)) {
    throw new Error(
      c?.environment ? 'PROD stays read-only for AI assistants.' : 'Tag this connection with an environment first: changes need one.',
    );
  }
  setAccessChoice(id, choice, known);
  return connectionAccessList();
}

/** Would this connection be locked without an unlock? Only those can be unlocked. */
export function isLockedByDefault(id: string): boolean {
  const c = allConnections().find((x) => x.id === id);
  return !!c && c.reason !== 'shared' && c.reason !== 'notShared';
}

/** Why a connection is locked, for the assistant (list_connections). */
export function lockedBecause(c: McpConnection): string | undefined {
  if (c.access !== 'locked') return undefined;
  if (c.reason === 'prod') return 'PROD environment';
  if (c.reason === 'prodNamespace') return 'same namespace or broker as a PROD connection';
  if (c.reason === 'environment') return `the user locked ${c.environment ? `the ${c.environment.name} environment` : 'connections without an environment'} for AI assistants`;
  return c.looksProd === 'environment'
    ? 'its environment asks to confirm destructive actions'
    : 'its name looks like production';
}

/** A connection the assistant may read, or why not. */
export function readableConnection(id: string): McpConnection {
  const c = mcpConnections().find((x) => x.id === id);
  if (!c) {
    throw new AccessRefused(`There is no saved connection "${id}". Call list_connections for the ids.`);
  }
  if (c.access === 'locked') {
    throw new LockedConnection(`"${c.label}" is locked for AI assistants (${lockedBecause(c)}). Nothing about it was read.`, c);
  }
  return c;
}

/**
 * A connection the assistant may see, locked or not: the SQL tools serve a locked one
 * aggregates only (decision 2A of lot 3), so it isn't refused here.
 */
export function visibleConnection(id: string): McpConnection {
  const c = mcpConnections().find((x) => x.id === id);
  if (!c) throw new AccessRefused(`There is no saved connection "${id}". Call list_connections for the ids.`);
  return c;
}

/** Words for a refused change, told to the assistant. */
const ASK_FOR_CHANGES =
  'The user can allow changes, each one approved in Ridestack, with "Read & change" in Ridestack › Settings › AI assistants.';

/**
 * A connection the assistant may ask to change, or why not: "Read &
 * change", and the change allowed by its environment (Settings ›
 * Environments). The user still approves each change in Ridestack.
 */
export function changeableConnection(id: string, action: WriteAction): McpConnection {
  const c = readableConnection(id);
  if (c.reason === 'prod' || c.reason === 'prodNamespace') {
    throw new AccessRefused(`"${c.label}" is PROD: it stays read-only for AI assistants, nothing can be changed there.`);
  }
  if (c.unlocked) {
    throw new AccessRefused(`"${c.label}" was unlocked read-only for a while: nothing can be changed there.`);
  }
  if (!c.environment) {
    throw new AccessRefused(
      `"${c.label}" has no environment: assistants never change such a connection. The user can tag it (DEV…) in Ridestack.`,
    );
  }
  if (c.access !== 'change') throw new AccessRefused(`"${c.label}" is read-only for AI assistants. ${ASK_FOR_CHANGES}`);
  const { rules, environment } = connectionsStore.rulesFor(c.id);
  if (!allows(rules.allow, action)) {
    const where = environment ? `on ${environment.name} connections` : 'on connections without an environment';
    throw new AccessRefused(
      `Ridestack locks this kind of change ${where} (Settings › Environments), for the user as for assistants.`,
    );
  }
  return c;
}
