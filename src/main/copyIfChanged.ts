// A copy kept in step with its source (no Electron here: tests import it).
import { readFile, writeFile } from 'node:fs/promises';

/** Makes `target` a copy of `source` unless it already is one; true when it wrote. */
export async function copyIfChanged(source: string, target: string): Promise<boolean> {
  const wanted = await readFile(source);
  const current = await readFile(target).catch(() => null);
  if (current?.equals(wanted)) return false;
  await writeFile(target, wanted);
  return true;
}
