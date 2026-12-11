// The Store package (npm run make:store) of a build with AI assistants: the
// manifest the MSIX maker would write, plus the relay as an app execution
// alias (relayAlias.ts). Assistants' configurations then name a command that
// survives updates (the package's own folder changes with each version).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MakerMSIX, toMsixArch } from '@electron-forge/maker-msix';
import type { MakerOptions } from '@electron-forge/maker-base';
// The package has no "exports": its manifest writer is reached by its path.
import { manifest } from 'electron-windows-msix/lib/manifestation';
import type { PackagingOptions } from 'electron-windows-msix/lib/types';
import { withRelayAlias } from './relayAlias';

export class MakerMSIXWithRelay extends MakerMSIX {
  async make(options: MakerOptions): Promise<string[]> {
    const { targetArch, packageJSON, appName } = options;
    // What MakerMSIX gives the writer, with this config's variables on top.
    const variables = {
      packageDescription: packageJSON.description as string,
      appExecutable: `${appName}.exe`,
      packageVersion: packageJSON.version as string,
      publisher: '',
      packageIdentity: appName,
      targetArch: toMsixArch(targetArch),
      ...this.config.manifestVariables,
    };
    const xml = await manifest({ manifestVariables: variables } as PackagingOptions);
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ridestack-manifest-'));
    const file = path.join(dir, 'AppxManifest.xml');
    writeFileSync(file, withRelayAlias(xml), 'utf8');
    const config = this.config;
    // Given a manifest, the writer would name the package after its first Executable ("app\Ridestack").
    this.config = { ...config, appManifest: file, packageName: `${appName}_${variables.targetArch}.msix` };
    try {
      return await super.make(options);
    } finally {
      this.config = config;
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
