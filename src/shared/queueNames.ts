// Azure Queue Storage queue names: their rules, the failed-message queues Azure
// Functions pairs with them, and Azure Functions' own queues. Shared by main and the
// renderer, and tested on its own (tests/queueNames.test.mjs): keep it free of imports.

/**
 * The suffix of the queue Azure Functions moves a message to after its last failed try
 * ("orders" → "orders-poison"): Queue Storage has no dead-letter queue of its own, this
 * is the convention. The word is Azure Functions', never Ridestack's: it appears only in
 * this constant, and the interface says dead letters / failed messages.
 */
export const QUEUE_DEAD_LETTER_SUFFIX = '-poison';

/**
 * The queues of a listing with their dead-letter queues paired: deadLetterOf["orders"] is
 * "orders" + QUEUE_DEAD_LETTER_SUFFIX when both are listed, and `queues` lists every other
 * name, in the given order. A dead-letter queue whose queue isn't listed stays a queue; one
 * of a queue that is itself paired ("orders-poison-poison") stays a queue too.
 */
export function pairDeadLetterQueues(names: readonly string[]): { queues: string[]; deadLetterOf: Record<string, string> } {
  const listed = new Set(names);
  const paired = new Map<string, boolean>();
  // Whether a name is the dead-letter queue of a listed queue that isn't one itself.
  const isDeadLetter = (name: string): boolean => {
    const known = paired.get(name);
    if (known !== undefined) return known;
    const source = name.endsWith(QUEUE_DEAD_LETTER_SUFFIX) ? name.slice(0, -QUEUE_DEAD_LETTER_SUFFIX.length) : '';
    const result = !!source && listed.has(source) && !isDeadLetter(source);
    paired.set(name, result);
    return result;
  };
  const queues: string[] = [];
  const deadLetterOf: Record<string, string> = {};
  for (const name of names) {
    if (isDeadLetter(name)) deadLetterOf[name.slice(0, -QUEUE_DEAD_LETTER_SUFFIX.length)] = name;
    else queues.push(name);
  }
  return { queues, deadLetterOf };
}

/**
 * Null when a queue name is valid, else why not, in a sentence. Azure's rules: 3 to 63
 * characters, lowercase letters, digits and hyphens, starting and ending with a letter
 * or a digit, never two hyphens in a row.
 */
export function checkQueueName(name: string): string | null {
  if (!name) return 'Type a name: 3 to 63 lowercase letters, digits and hyphens.';
  if (/[A-Z]/.test(name)) return 'Use lowercase letters: queue names have no capitals.';
  const bad = /[^a-z0-9-]/.exec(name);
  if (bad) {
    const shown = bad[0] === ' ' ? 'A space' : `“${bad[0]}”`;
    return `${shown} isn’t allowed: use lowercase letters, digits and hyphens.`;
  }
  if (name.length < 3) return 'At least 3 characters.';
  if (name.length > 63) return 'At most 63 characters.';
  if (name.startsWith('-') || name.endsWith('-')) return 'Start and end with a letter or a digit.';
  if (name.includes('--')) return 'No two hyphens in a row.';
  return null;
}

/** Whether a queue is one of Azure Functions' own (its host's "azure-webjobs-…" and "webjobs-…" queues), listed last. */
export function isHostQueue(name: string): boolean {
  return name.startsWith('azure-webjobs-') || name.startsWith('webjobs-');
}
