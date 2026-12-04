// Leaves the modules of a feature that is off out of a build (features.config.ts).
//
// Testing a feature's constant drops the code only it reaches, but not always the modules
// that code imports: a bundler keeps a module for what loading it may do (a CommonJS package
// such as amqplib whole, a module of ours with code at its top level). The modules listed
// here have a stand-in beside them, `<name>.off.ts(x)`: the same exports with nothing behind
// (typed from the real module, so they can't drift apart). In a build without the feature,
// every import of the module gets the stand-in, and the module is not in the build at all,
// nor anything only it imports.
import path from 'node:path';
import type { Plugin } from 'vite';
import type { Feature } from '../features.config';

/** The modules with a stand-in, by the feature they belong to (paths from the repository's root). */
const FEATURE_MODULES: Partial<Record<Feature, readonly string[]>> = {
  otherBrokers: [
    'src/main/brokers/otherBrokers.ts',
    'src/main/brokers/otherChecks.ts',
    'src/main/brokers/probe.ts',
    'src/renderer/brokers/rabbitmq/BindingsSection.tsx',
    'src/renderer/brokers/rabbitmq/ConnectionForm.tsx',
    'src/renderer/brokers/rabbitmq/EntityEditor.tsx',
    'src/renderer/brokers/activemq/ConnectionForm.tsx',
    'src/renderer/brokers/activemq/EntityEditor.tsx',
  ],
  entra: ['src/main/azure/entra.ts'],
  storageExplorer: ['src/main/storage/StorageService.ts'],
  sql: ['src/main/sql/sqlServer.ts', 'src/main/sql/postgres.ts', 'src/main/sql/credentials.ts'],
  graphql: ['src/main/graphql/GraphqlService.ts', 'src/main/ipc/graphql.ts', 'src/main/mcp/graphqlTools.ts'],
};

const normalize = (file: string): string => path.resolve(file).split(path.sep).join('/').toLowerCase();

/** `src/a/b.tsx` → `src/a/b.off.tsx`. */
export function standInOf(file: string): string {
  return file.replace(/(\.tsx?)$/, '.off$1');
}

/** The stand-ins a build uses, by the module each replaces (absolute paths). */
export function standIns(enabled: Record<Feature, boolean>, root = process.cwd()): Map<string, string> {
  const swapped = new Map<string, string>();
  for (const [feature, modules] of Object.entries(FEATURE_MODULES) as [Feature, readonly string[]][]) {
    if (enabled[feature]) continue;
    for (const file of modules) swapped.set(normalize(path.join(root, file)), path.join(root, standInOf(file)));
  }
  return swapped;
}

/** Every listed module, with its stand-in (for the test that checks each one exists). */
export function featureModules(): { feature: Feature; module: string; standIn: string }[] {
  return (Object.entries(FEATURE_MODULES) as [Feature, readonly string[]][]).flatMap(([feature, modules]) =>
    modules.map((module) => ({ feature, module, standIn: standInOf(module) })),
  );
}

/** Vite plugin: resolves the modules of the features a build lacks to their stand-ins. */
export function leaveOutFeatures(enabled: Record<Feature, boolean>): Plugin {
  const swapped = standIns(enabled);
  // Only imports that end with one of these names can be a listed module.
  const names = new Set([...swapped.keys()].map((file) => path.basename(file).replace(/\.tsx?$/, '')));
  return {
    name: 'ridestack-feature-modules',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer || !names.has(path.basename(source).replace(/\.tsx?$/, '').toLowerCase())) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!resolved || resolved.external) return null;
      return swapped.get(normalize(resolved.id.split('?')[0])) ?? null;
    },
  };
}
