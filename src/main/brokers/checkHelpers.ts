// What the checks of every broker share (checks.ts, otherChecks.ts).
import type { ConnectionSecret, EntityKind } from '../../shared/types';
import { createProvider } from './registry';
import { errorMessage } from './engine/util';

export const plural = (n: number, word: string): string =>
  `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : word.endsWith('s') ? 'es' : 's'}`;

/** The network error code under an error (ECONNREFUSED, ENOTFOUND…). */
export function codeOf(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code ?? e?.cause?.code ?? /\b(E[A-Z]{4,})\b/.exec(errorMessage(err))?.[1];
}

/** Counts the entities a provider lists, per sidebar section. */
export async function inventory(secret: ConnectionSecret): Promise<{ kind: EntityKind; count: number }[]> {
  const provider = createProvider(secret.broker);
  try {
    await provider.connect(secret);
    const out: { kind: EntityKind; count: number }[] = [];
    for (const section of provider.info().sections) {
      let count = 0;
      for await (const batch of provider.streamEntities(section.kind)) count += batch.length;
      out.push({ kind: section.kind, count });
    }
    return out;
  } finally {
    await provider.dispose().catch(() => undefined);
  }
}

