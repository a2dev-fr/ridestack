// Variables of a message body written in the Composer, filled in at each send:
// {{$uuid}} {{$now}} {{$n}} {{$randomInt}}, as Postman's dynamic variables. The
// $ keeps them apart from a template's own {{name}} (Handlebars in a body is
// common), which is never touched. Pure: tested by tests/messageVariables.test.mjs.

export const VARIABLE_NAMES = ['uuid', 'now', 'n', 'randomInt'] as const;
export type VariableName = (typeof VARIABLE_NAMES)[number];

const PATTERN = /\{\{\$(uuid|now|n|randomInt)\}\}/g;

/** "{{$uuid}}" */
export function variableToken(name: VariableName): string {
  return `{{$${name}}}`;
}

/** The variables a text uses, each once, in the order of VARIABLE_NAMES. */
export function variablesIn(text: string): VariableName[] {
  const found = new Set<string>();
  for (const m of text.matchAll(PATTERN)) found.add(m[1]);
  return VARIABLE_NAMES.filter((n) => found.has(n));
}

export interface VariableValues {
  /** The send's number in this window: 1, 2, 3… */
  n: number;
  now: Date;
  uuid: () => string;
  /** A whole number from 0 to 1,000. */
  randomInt: () => number;
}

/** The text with each variable replaced; every {{$uuid}} and {{$randomInt}} gets its own value. */
export function fillVariables(text: string, values: VariableValues): string {
  return text.replace(PATTERN, (_m, name: VariableName) => {
    switch (name) {
      case 'uuid':
        return values.uuid();
      case 'now':
        return values.now.toISOString();
      case 'n':
        return String(values.n);
      default:
        return String(values.randomInt());
    }
  });
}

/**
 * The text with each variable replaced by digits of the same length, so a JSON
 * check reads it as a value (in a string or as a number) and its positions stay.
 */
export function maskVariables(text: string): string {
  return text.replace(PATTERN, (m) => '1'.repeat(m.length));
}

/**
 * Runs `format` (which rewrites only the spaces outside strings) on the text
 * with its variables kept: each one stands in as a number while it runs.
 */
export function withVariablesKept(text: string, format: (text: string) => string | null): string | null {
  const kept: string[] = [];
  const masked = text.replace(PATTERN, (m) => {
    kept.push(m);
    return `0.9876543210${kept.length - 1}e-999`;
  });
  const formatted = format(masked);
  if (formatted === null) return null;
  return formatted.replace(/0\.9876543210(\d+)e-999/g, (m, i: string) => kept[Number(i)] ?? m);
}
