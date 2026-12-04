// The statistics events and their property names, shared by the window (renderer/telemetry.ts,
// which sends them) and main (main/telemetry.ts, which forwards only these). A new event or
// property goes here, and in docs/PRIVACY.md's "Usage statistics" section.

/** Usage statistics (Settings › Privacy › Usage statistics). */
export const USAGE_EVENTS = [
  'app_started',
  'connected',
  'connect_failed',
  'tab_opened',
  'messages_streamed',
  'purge',
  'message_action',
  'message_sent',
  'messages_sent',
  'messages_resent',
  'entity_saved',
  'entity_deleted',
  'rule_created',
  'rule_updated',
  'rule_deleted',
  'binding_created',
  'binding_deleted',
  'namespace_exported',
  'namespace_imported',
  'feedback_opened',
  'rating_saved',
  'rating_ask_dismissed',
  'rating_store_opened',
  'ai_access_changed',
  'ai_tool_called',
  'local_broker_created',
  'local_broker_action',
  'local_broker_failed',
  'update_blocked',
  'update_store_opened',
  'account_sign_in',
  'account_signed_out',
  'pro_trial_started',
  'pro_dialog_shown',
  'entra_signed_in',
  'entra_signed_out',
  'where_to_used',
  'gql_run',
] as const;

/** Error statistics (Settings › Privacy › Error statistics). */
export const ERROR_EVENTS = ['error_shown', 'error_reported'] as const;

export type UsageEvent = (typeof USAGE_EVENTS)[number];
export type ErrorEvent = (typeof ERROR_EVENTS)[number];

/**
 * Every property an event may carry: what kind of thing happened, never a name, a content or an
 * error's text. `channel` and `broker` are also added by main.
 */
export const PROPERTY_KEYS = [
  'action',
  'again',
  'auth',
  'body_edits',
  'broker',
  'channel',
  'code',
  'count',
  'created',
  'edited',
  'edits',
  'enabled',
  'failed',
  'feature',
  'filter',
  'filtered',
  'fp',
  'from',
  'kind',
  'layout',
  'local',
  'messages',
  'mode',
  'new_ids',
  'op',
  'part',
  'problem',
  'queues',
  'reason',
  'removed',
  'result',
  'scheduled',
  'source',
  'subqueue',
  'surface',
  'tab',
  'theme',
  'to',
  'tool',
  'topics',
  'trial',
  'variables',
  'via',
  'where',
] as const;

export type TelemetryKey = (typeof PROPERTY_KEYS)[number];

export type TelemetryProps = Partial<Record<TelemetryKey, string | number>>;

/**
 * Props with no other key than those listed, even when they come in a variable (TypeScript checks
 * extra keys only on an object written in the call): main would drop the others without a word.
 */
export type ExactTelemetryProps<P> = P & Record<Exclude<keyof P, TelemetryKey>, never>;
