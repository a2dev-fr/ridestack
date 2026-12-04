import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';
import { RELAY_ALIAS, withRelayAlias } from '../build/relayAlias.ts';

// The template the MSIX maker fills (electron-windows-msix).
const require = createRequire(import.meta.url);
const template = readFileSync(
  path.join(path.dirname(require.resolve('electron-windows-msix/package.json')), 'static', 'templates', 'AppxManifest.xml.in'),
  'utf8',
);

describe('The relay’s alias in the Store package', () => {
  const xml = withRelayAlias(template);

  it('puts the alias on the app itself, starting the relay as a console program', () => {
    const app = xml.match(/<Application\b[\s\S]*?<\/Application>/)?.[0] ?? '';
    assert.match(app, /<uap5:Extension Category="windows\.appExecutionAlias" Executable="app\\resources\\ridestack-mcp\.exe" EntryPoint="Windows\.FullTrustApplication">/);
    assert.match(app, new RegExp(`<uap5:ExecutionAlias Alias="${RELAY_ALIAS.replace('.', '\\.')}" />`));
    assert.match(app, /<uap5:AppExecutionAlias desktop4:Subsystem="console">/);
    assert.match(app, /^<Application Id="App"[^>]* desktop4:SupportsMultipleInstances="true">/);
  });

  it('adds no application: the Store refuses one listed nowhere (headless) without a waiver', () => {
    assert.equal((xml.match(/<Application\b/g) ?? []).length, 1);
    assert.doesNotMatch(xml, /AppListEntry="none"/);
  });

  it('keeps the app\'s own executable, so the package is still named after it', () => {
    assert.match(xml.match(/<Application\b[^>]*Executable="([^"]+)"/)?.[1] ?? '', /^app\\\{\{AppExecutable\}\}$/);
  });

  it('adds the alias to the app\'s extensions when it has some', () => {
    const withExtensions = template.replace('</Application>', '  <Extensions>\n        <uap:Extension Category="windows.protocol" />\n      </Extensions>\n    </Application>');
    const out = withRelayAlias(withExtensions);
    assert.equal((out.match(/<Extensions>/g) ?? []).length, 1);
    assert.match(out, /<Extensions>\s*<uap5:Extension Category="windows\.appExecutionAlias"[\s\S]*<uap:Extension Category="windows\.protocol" \/>/);
  });

  it('declares the namespaces it uses, as ignorable', () => {
    assert.match(xml, /xmlns:uap5="http:\/\/schemas\.microsoft\.com\/appx\/manifest\/uap\/windows10\/5"/);
    assert.match(xml, /xmlns:desktop4="http:\/\/schemas\.microsoft\.com\/appx\/manifest\/desktop\/windows10\/4"/);
    const ignorable = xml.match(/IgnorableNamespaces="([^"]*)"/)?.[1].split(' ') ?? [];
    for (const ns of ['uap', 'uap3', 'desktop2', 'uap5', 'desktop4']) assert.ok(ignorable.includes(ns), ns);
  });

  it('is added once', () => {
    assert.equal(withRelayAlias(xml), xml);
  });

  it('refuses what isn’t a manifest', () => {
    assert.throws(() => withRelayAlias('<html></html>'));
  });
});
