// Service Bus subscription rules as typed in a form: the correlation filter's
// fields, its application properties and a SQL rule's parameters, as
// "key=value" lines. Shared by the Rules tab and the create dialog; pure, so
// npm test covers it.

export type RuleValue = string | number | boolean;

/** The system fields a correlation filter can match, with their labels. */
export const CORRELATION_FIELDS = [
  ['subject', 'Subject (label)'],
  ['correlationId', 'Correlation ID'],
  ['messageId', 'Message ID'],
  ['to', 'To'],
  ['replyTo', 'Reply to'],
  ['sessionId', 'Session ID'],
  ['replyToSessionId', 'Reply-to session ID'],
  ['contentType', 'Content type'],
] as const;

export type CorrelationKey = (typeof CORRELATION_FIELDS)[number][0];

/** A typed value: true / false and numbers keep their type, the rest is text. */
function typed(raw: string): RuleValue {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return raw !== '' && !Number.isNaN(Number(raw)) ? Number(raw) : raw;
}

/** "key=value" lines → properties; numbers and booleans keep their type. A string says what is wrong. */
export function parseProps(text: string): Record<string, RuleValue> | string {
  const out: Record<string, RuleValue> = {};
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const eq = line.indexOf('=');
    if (eq <= 0) return `Expected key=value, got "${line}"`;
    out[line.slice(0, eq).trim()] = typed(line.slice(eq + 1).trim());
  }
  return out;
}

/** Properties back to "key=value" lines. */
export function propsToText(props: Record<string, RuleValue> | undefined): string {
  return Object.entries(props ?? {})
    .map(([k, v]) => `${k}=${String(v)}`)
    .join('\n');
}

const PARAM_NAME = /^@?[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * A SQL rule's parameters, "@min = 1000" or "min=1000" per line, keyed as the
 * service names them ("@min"). A string says what is wrong.
 */
export function parseParameters(text: string): Record<string, RuleValue> | string {
  const props = parseProps(text);
  if (typeof props === 'string') return props.replace('key=value', '@name = value');
  const out: Record<string, RuleValue> = {};
  for (const [key, value] of Object.entries(props)) {
    if (!PARAM_NAME.test(key)) return `“${key}” isn’t a parameter name: a letter, then letters, digits or _.`;
    out[key.startsWith('@') ? key : `@${key}`] = value;
  }
  return out;
}

/** Parameters back to "@name = value" lines. */
export function parametersToText(params: Record<string, RuleValue> | undefined): string {
  return Object.entries(params ?? {})
    .map(([k, v]) => `${k.startsWith('@') ? k : `@${k}`} = ${String(v)}`)
    .join('\n');
}

/** The parameters an expression names (each "@name" not followed by more of a name). */
export function usedParameters(expression: string, params: Record<string, RuleValue>): Record<string, RuleValue> | undefined {
  const used = Object.entries(params).filter(([key]) =>
    new RegExp(`${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_])`).test(expression),
  );
  return used.length > 0 ? Object.fromEntries(used) : undefined;
}
