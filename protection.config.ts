// How a packaged build protects its JavaScript, switched at build time.
//
// A packaged build (`npm run package`, `npm run make`) has both protections; `npm run dev` has
// neither. The environment variable RIDESTACK_PROTECT overrides both: "all", "none", or a list
// ("obfuscate").
//
// - obfuscate: Ridestack's own code in the window and the preload goes through
//   javascript-obfuscator (build/obfuscate.ts). The libraries the window uses are kept in a chunk
//   of their own and left as they are: they are public, and obfuscating them would slow React.
// - bytecode: the main process is compiled to V8 bytecode with the Electron it ships with
//   (build/bytecode.ts); only a short loader stays as JavaScript.
//
// Neither changes how error reports are read (npm run symbolicate): the source maps go through
// the obfuscation, and the bytecode keeps the lines and columns of main.js.

export type Protection = 'obfuscate' | 'bytecode';

const PROTECTIONS: readonly Protection[] = ['obfuscate', 'bytecode'];

/** Which protections a build has. `mode` is Vite's: 'development' for `npm run dev`, 'production' when packaging. */
export function enabledProtections(mode: string): Record<Protection, boolean> {
  const override = process.env.RIDESTACK_PROTECT?.trim();
  let on: (protection: Protection) => boolean;
  if (override === 'all') on = () => true;
  else if (override === 'none') on = () => false;
  else if (override) {
    const listed = override.split(',').map((p) => p.trim());
    const unknown = listed.filter((p) => !PROTECTIONS.includes(p as Protection));
    if (unknown.length > 0) throw new Error(`RIDESTACK_PROTECT: unknown protection ${unknown.join(', ')}.`);
    on = (protection) => listed.includes(protection);
  } else on = () => mode === 'production';
  return Object.fromEntries(PROTECTIONS.map((p) => [p, on(p)])) as Record<Protection, boolean>;
}
