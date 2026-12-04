// The relay as an app execution alias of the Store package: `ridestack-mcp.exe`
// in %LOCALAPPDATA%\Microsoft\WindowsApps. Pure (tests/relayAlias.test.mjs);
// build/msix.ts adds it to the manifest the MSIX maker would write.

/** The command assistants' configurations name (src/main/mcp/endpoint.ts). */
export const RELAY_ALIAS = 'ridestack-mcp.exe';

/** Where the relay sits in the package (forge's extraResource, under the app's folder). */
const RELAY_IN_PACKAGE = 'app\\resources\\ridestack-mcp.exe';

const NAMESPACES: Record<string, string> = {
  uap5: 'http://schemas.microsoft.com/appx/manifest/uap/windows10/5',
  desktop4: 'http://schemas.microsoft.com/appx/manifest/desktop/windows10/4',
};

/**
 * The manifest with the relay's alias on Ridestack's own application: the
 * extension names the relay as its executable, started as a console program,
 * with Ridestack's package identity (it then reads the key the app wrote in its
 * own data folder, which Windows keeps per package).
 *
 * Not a second application: one listed nowhere (AppListEntry none) is a
 * "headless" app, which the Store refuses without a waiver from Microsoft.
 */
export function withRelayAlias(xml: string): string {
  if (!xml.includes('</Applications>') || !/<Package\b/.test(xml)) throw new Error('Not an AppxManifest: no <Applications>.');
  const app = xml.match(/<Application\b[^>]*>[\s\S]*?<\/Application>/);
  if (!app) throw new Error('Not an AppxManifest: no <Application>.');
  if (xml.includes(`Alias="${RELAY_ALIAS}"`)) return xml;

  // A console alias needs SupportsMultipleInstances on its application (makeappx refuses the
  // manifest without it). Ridestack takes no single-instance lock: each start is its own
  // process anyway, and each assistant starts its own relay.
  let application = app[0].replace(/^<Application\b[^>]*?(?=\s*>)/, (open) =>
    open.includes('SupportsMultipleInstances') ? open : `${open} desktop4:SupportsMultipleInstances="true"`,
  );
  const alias = [
    `        <uap5:Extension Category="windows.appExecutionAlias" Executable="${RELAY_IN_PACKAGE}" EntryPoint="Windows.FullTrustApplication">`,
    '          <uap5:AppExecutionAlias desktop4:Subsystem="console">',
    `            <uap5:ExecutionAlias Alias="${RELAY_ALIAS}" />`,
    '          </uap5:AppExecutionAlias>',
    '        </uap5:Extension>',
  ].join('\n');
  application = application.includes('<Extensions>')
    ? application.replace('<Extensions>', `<Extensions>\n${alias}`)
    : application.replace('</Application>', `  <Extensions>\n${alias}\n      </Extensions>\n    </Application>`);

  let out = xml.replace(app[0], application);
  for (const [prefix, uri] of Object.entries(NAMESPACES)) {
    if (!out.includes(`xmlns:${prefix}=`)) out = out.replace(/<Package\b/, `<Package\n  xmlns:${prefix}="${uri}"`);
  }
  return out.replace(/IgnorableNamespaces="([^"]*)"/, (_m, list: string) => {
    const names = new Set(list.split(/\s+/).filter(Boolean));
    for (const prefix of Object.keys(NAMESPACES)) names.add(prefix);
    return `IgnorableNamespaces="${[...names].join(' ')}"`;
  });
}
