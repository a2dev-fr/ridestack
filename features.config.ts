// Features that are built but not released yet, switched at build time.
//
// A packaged build (`npm run package`, `npm run make`) leaves out every feature that is not
// in RELEASED; `npm run dev` has all of them except the ones in NOT_IN_DEV. The environment
// variable RIDESTACK_FEATURES overrides both: "all", "none", or a list ("ai,localBrokers").
//
// Each feature becomes a constant of the three bundles (__FEATURE_<NAME>__, read through
// src/shared/features.ts): a feature that is off is never started, and the bundler drops the
// code only it reaches. forge.config.ts also skips the binaries it needs (the relay, the
// emulator). Where the next version will show them, local brokers and the other brokers (and AI
// assistants and Entra ID, in a build without them) are marked Soon (SoonButton, SoonChip);
// accounts and Team stay hidden.

export type Feature = 'ai' | 'localBrokers' | 'otherBrokers' | 'accounts' | 'team' | 'entra' | 'queueStorage' | 'storageExplorer' | 'sql' | 'standby' | 'graphql';

const FEATURES: readonly Feature[] = ['ai', 'localBrokers', 'otherBrokers', 'accounts', 'team', 'entra', 'queueStorage', 'storageExplorer', 'sql', 'standby', 'graphql'];

/**
 * Released in the current version. Since 1.0.2: AI assistants. Since 1.1: local brokers,
 * Azure Queue Storage, RabbitMQ, ActiveMQ Classic and Artemis (otherBrokers), and signing in
 * to Service Bus with Microsoft Entra ID (decision 7A: free), and Azure Storage Explorer (a
 * storage account's blobs, tables and queues in one tab), all free while accounts are not
 * released. Since 1.2: the SQL Server and PostgreSQL explorer (`sql`) and GraphQL APIs
 * (`graphql`), in Beta, free. Accounts and Team stay out of packaged builds, and so does the
 * assistant on standby (`standby`: an agent started with one command that acts only on requests
 * Ridestack sends it) while it is built.
 */
const RELEASED: readonly Feature[] = ['ai', 'localBrokers', 'queueStorage', 'otherBrokers', 'entra', 'storageExplorer', 'sql', 'graphql'];

/** Off in `npm run dev` too. Team is not planned for now. */
const NOT_IN_DEV: readonly Feature[] = ['team'];

const CONSTANTS: Record<Feature, string> = {
  ai: '__FEATURE_AI__',
  localBrokers: '__FEATURE_LOCAL_BROKERS__',
  otherBrokers: '__FEATURE_OTHER_BROKERS__',
  accounts: '__FEATURE_ACCOUNTS__',
  team: '__FEATURE_TEAM__',
  entra: '__FEATURE_ENTRA__',
  queueStorage: '__FEATURE_QUEUE_STORAGE__',
  storageExplorer: '__FEATURE_STORAGE_EXPLORER__',
  sql: '__FEATURE_SQL__',
  standby: '__FEATURE_STANDBY__',
  graphql: '__FEATURE_GRAPHQL__',
};

/** Which features a build has. `mode` is Vite's: 'development' for `npm run dev`, 'production' when packaging. */
export function enabledFeatures(mode: string): Record<Feature, boolean> {
  const override = process.env.RIDESTACK_FEATURES?.trim();
  let on: (feature: Feature) => boolean;
  if (override === 'all') on = () => true;
  else if (override === 'none') on = () => false;
  else if (override) {
    const listed = override.split(',').map((f) => f.trim());
    const unknown = listed.filter((f) => !FEATURES.includes(f as Feature));
    if (unknown.length > 0) throw new Error(`RIDESTACK_FEATURES: unknown feature ${unknown.join(', ')}.`);
    on = (feature) => listed.includes(feature);
  } else if (mode === 'production') on = (feature) => RELEASED.includes(feature);
  else on = (feature) => !NOT_IN_DEV.includes(feature);
  return Object.fromEntries(FEATURES.map((f) => [f, on(f)])) as Record<Feature, boolean>;
}

/**
 * Ridestack's Store ID in the Microsoft Store (12 capital letters and digits, Partner Center ›
 * Product identity). Enables the link to the Store's review page that Feedback & roadmap
 * offers after a rating. RIDESTACK_STORE_ID overrides it.
 */
const STORE_ID = '9NP026NQZQ2M';

/** The Store ID a build gets: STORE_ID, or RIDESTACK_STORE_ID when set. */
export function storeId(): string {
  const id = (process.env.RIDESTACK_STORE_ID ?? STORE_ID).trim();
  if (id && !/^[0-9A-Z]{12}$/.test(id)) {
    throw new Error('RIDESTACK_STORE_ID: a Store ID is 12 capital letters and digits.');
  }
  return id;
}

/**
 * The application (client) ID of Ridestack's app registration in Microsoft Entra ID, which
 * signs users in to Service Bus (feature `entra`): a public client, for every organization,
 * with the redirect http://localhost. Registered on 2026-11-14 in the a2-dev.fr tenant
 * (docs/ENTRA_ID.md § 3.0); empty, the build would say that Entra ID isn't set up.
 * RIDESTACK_ENTRA_CLIENT_ID overrides it (a test registration).
 */
const ENTRA_CLIENT_ID = '7e00c66c-c89f-4611-a463-b980e5c53eb9';

/** The client ID a build gets: ENTRA_CLIENT_ID, or RIDESTACK_ENTRA_CLIENT_ID when set. */
export function entraClientId(): string {
  const id = (process.env.RIDESTACK_ENTRA_CLIENT_ID ?? ENTRA_CLIENT_ID).trim().toLowerCase();
  if (id && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
    throw new Error('RIDESTACK_ENTRA_CLIENT_ID: an application ID is a GUID.');
  }
  return id;
}

/** Vite's `define` for a build. */
export function featureDefines(mode: string): Record<string, string> {
  const enabled = enabledFeatures(mode);
  return {
    ...Object.fromEntries(FEATURES.map((f) => [CONSTANTS[f], JSON.stringify(enabled[f])])),
    __STORE_ID__: JSON.stringify(storeId()),
    __ENTRA_CLIENT_ID__: JSON.stringify(enabled.entra ? entraClientId() : ''),
  };
}
