// Build-time feature switches (features.config.ts at the root of the repository). A feature
// that is off is never started, and the bundler drops the code only it reaches: test these
// constants directly (`if (FEATURE_AI)`), never through a variable or a setting. AI assistants,
// local brokers and the other brokers are marked Soon where they will be (SoonButton,
// SoonChip, hidden with ui.showUpcoming off); accounts and Team are hidden.

declare const __FEATURE_AI__: boolean;
declare const __FEATURE_LOCAL_BROKERS__: boolean;
declare const __FEATURE_OTHER_BROKERS__: boolean;
declare const __FEATURE_ACCOUNTS__: boolean;
declare const __FEATURE_TEAM__: boolean;
declare const __FEATURE_ENTRA__: boolean;
declare const __FEATURE_QUEUE_STORAGE__: boolean;
declare const __FEATURE_STORAGE_EXPLORER__: boolean;
declare const __FEATURE_SQL__: boolean;
declare const __FEATURE_STANDBY__: boolean;
declare const __FEATURE_GRAPHQL__: boolean;
declare const __STORE_ID__: string;
declare const __ENTRA_CLIENT_ID__: string;

/** AI assistants (MCP): Settings › AI assistants, the MCP server and its relay. */
export const FEATURE_AI: boolean = __FEATURE_AI__;

/** Local brokers: the Service Bus emulator run by Ridestack, its tray icon and MCP tools. */
export const FEATURE_LOCAL_BROKERS: boolean = __FEATURE_LOCAL_BROKERS__;

/** RabbitMQ, ActiveMQ Classic and Artemis. Without them, Ridestack connects to Azure Service Bus (and Azure Queue Storage, its own feature). */
export const FEATURE_OTHER_BROKERS: boolean = __FEATURE_OTHER_BROKERS__;

/** Ridestack accounts and the Pro plan: the account button, Settings › Account, Pro features gated. */
export const FEATURE_ACCOUNTS: boolean = __FEATURE_ACCOUNTS__;

/** The Team plan (shared environments, roles). Not planned for now: off in every build. */
export const FEATURE_TEAM: boolean = __FEATURE_TEAM__;

/**
 * Signing in to Service Bus with Microsoft Entra ID (no key): Settings › Azure accounts, the
 * start page's sign-in, Entra ID in the Service Bus connection form.
 */
export const FEATURE_ENTRA: boolean = __FEATURE_ENTRA__;

/**
 * Azure Queue Storage: the queues of a storage account, Azure Functions' dead letters beside
 * them (design canvas « Ridestack — Azure Queue Storage », decided all A). Free, in its own flag.
 */
export const FEATURE_QUEUE_STORAGE: boolean = __FEATURE_QUEUE_STORAGE__;

/**
 * Azure Storage Explorer (developer / debug): browsing containers & blobs, global exhaustive
 * streaming search across an entire storage account, preview/edit/SAS, and Azure Tables.
 */
export const FEATURE_STORAGE_EXPLORER: boolean = __FEATURE_STORAGE_EXPLORER__;

/**
 * The SQL Server and PostgreSQL explorer (design canvas « Ridestack — Explorateur SQL Server et
 * PostgreSQL », decided all A): connections, the tree, tables read by key, the console.
 */
export const FEATURE_SQL: boolean = __FEATURE_SQL__;

/**
 * The assistant on standby (« Optimiser une requête SQL avec l’assistant », decisions 15A–18A): an
 * agent started with one command waits and acts only on a request Ridestack sends it after a
 * click (Claude Code channels, or wait_for_request), its permission prompts relayed to Ridestack.
 */
export const FEATURE_STANDBY: boolean = __FEATURE_STANDBY__;

/**
 * GraphQL APIs (design canvas « Ridestack — Module GraphQL », decided all A, built by lots): the gate
 * (an address or a cURL, the token's source and its boarding pass), the schema read, the counter
 * (Ticket · Text), the verdict and the results.
 */
export const FEATURE_GRAPHQL: boolean = __FEATURE_GRAPHQL__;

/**
 * The application ID of Ridestack's app registration in Entra ID (features.config.ts, or
 * RIDESTACK_ENTRA_CLIENT_ID). Empty: Entra ID isn't set up in this build, and signing in says so.
 */
export const ENTRA_CLIENT_ID: string = __ENTRA_CLIENT_ID__;

/**
 * Ridestack's Store ID (features.config.ts, or RIDESTACK_STORE_ID). Empty in 1.0: Feedback &
 * roadmap offers no link to the Store's review page after a rating. Test it directly too.
 */
export const STORE_ID: string = __STORE_ID__;
