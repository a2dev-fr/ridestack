import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inspectConfig, stripJsonComments, withRidestack } from '../src/main/mcp/clientConfigFile.ts';

const relay = { command: 'C:\\Users\\me\\AppData\\Local\\ridestack\\ridestack-mcp.exe', args: ['--endpoint', 'ridestack-mcp-installer-me', '--key-file', 'C:\\key'] };

describe('Add to Claude Desktop', () => {
  it('writes a file Claude Desktop never created', () => {
    const text = withRidestack(undefined, relay);
    assert.deepEqual(JSON.parse(text), { mcpServers: { ridestack: { command: relay.command, args: relay.args } } });
    assert.deepEqual(inspectConfig(text, relay), { added: true });
  });

  it('keeps everything else in the file', () => {
    const before = JSON.stringify({ globalShortcut: 'Ctrl+Space', mcpServers: { files: { command: 'npx', args: ['fs'] } } });
    const after = JSON.parse(withRidestack(before, relay));
    assert.equal(after.globalShortcut, 'Ctrl+Space');
    assert.deepEqual(after.mcpServers.files, { command: 'npx', args: ['fs'] });
    assert.deepEqual(after.mcpServers.ridestack.args, relay.args);
  });

  it('tells an entry of another build apart, and replaces it', () => {
    const old = JSON.stringify({ mcpServers: { ridestack: { command: 'C:\\old\\ridestack-mcp.exe', args: [] } } });
    assert.deepEqual(inspectConfig(old, relay), { added: false, otherCommand: true });
    assert.deepEqual(inspectConfig(withRidestack(old, relay), relay), { added: true });
  });

  it('reads a file saved with a byte order mark', () => {
    assert.deepEqual(inspectConfig(`\uFEFF${withRidestack('{}', relay)}`, relay), { added: true });
  });

  it('leaves a broken file as it is', () => {
    assert.throws(() => withRidestack('{ "mcpServers": ', relay));
    assert.throws(() => withRidestack('[1, 2]', relay));
    const state = inspectConfig('{ nope', relay);
    assert.equal(state.added, false);
    assert.ok(state.unreadable);
  });

  it('counts an entry turned off as not added (Cursor, Antigravity)', () => {
    const off = JSON.stringify({ mcpServers: { ridestack: { command: relay.command, args: relay.args, disabled: true } } });
    assert.deepEqual(inspectConfig(off, relay), { added: false, otherCommand: true });
    assert.equal(JSON.parse(withRidestack(off, relay)).mcpServers.ridestack.disabled, undefined);
  });
});

describe('Add to OpenCode', () => {
  const full = [relay.command, ...relay.args];

  it('writes V2’s shape in a new file, with the schema', () => {
    const config = JSON.parse(withRidestack(undefined, relay, 'opencode'));
    assert.equal(config.$schema, 'https://opencode.ai/config.json');
    assert.deepEqual(config.mcp, { servers: { ridestack: { type: 'local', command: full } } });
    assert.deepEqual(inspectConfig(JSON.stringify(config), relay, 'opencode'), { added: true });
  });

  it('keeps V2’s other servers and settings', () => {
    const before = JSON.stringify({ $schema: 'x', model: 'm', mcp: { servers: { docs: { type: 'remote', url: 'https://d' } }, timeout: 5 } });
    const after = JSON.parse(withRidestack(before, relay, 'opencode'));
    assert.equal(after.$schema, 'x');
    assert.equal(after.model, 'm');
    assert.equal(after.mcp.timeout, 5);
    assert.deepEqual(after.mcp.servers.docs, { type: 'remote', url: 'https://d' });
    assert.deepEqual(after.mcp.servers.ridestack.command, full);
  });

  it('writes V1’s shape in a V1 file', () => {
    const v1 = JSON.stringify({ mcp: { docs: { type: 'remote', url: 'https://d', enabled: true } } });
    const after = JSON.parse(withRidestack(v1, relay, 'opencode'));
    assert.deepEqual(after.mcp.ridestack, { type: 'local', command: full, enabled: true });
    assert.equal(after.mcp.servers, undefined);
    assert.deepEqual(inspectConfig(JSON.stringify(after), relay, 'opencode'), { added: true });
    const off = JSON.stringify({ mcp: { ridestack: { type: 'local', command: full, enabled: false } } });
    assert.deepEqual(inspectConfig(off, relay, 'opencode'), { added: false, otherCommand: true });
  });

  it('reads JSONC, but leaves a file with comments as it is', () => {
    const jsonc = `{
  // my servers
  "mcp": { "servers": { "ridestack": { "type": "local", "command": ${JSON.stringify(full)}, }, }, },
  "url": "https://a//b", /* end */
}`;
    assert.deepEqual(inspectConfig(jsonc, relay, 'opencode'), { added: true });
    assert.throws(() => withRidestack(jsonc, relay, 'opencode'), /comments/);
    // Trailing commas alone are fine, and strings keep their slashes and commas.
    const commas = '{ "url": "https://a//b,}", "mcp": { "servers": {}, }, }';
    assert.equal(JSON.parse(withRidestack(commas, relay, 'opencode')).url, 'https://a//b,}');
    assert.deepEqual(JSON.parse(stripJsonComments('{"a": "\\"//x"} // c').json), { a: '"//x' });
  });
});

describe('The entry the app wrote under its former name', () => {
  const former = { command: 'C:\\Users\\me\\AppData\\Local\\busrider\\busrider-mcp.exe', args: ['--endpoint', 'busrider-mcp-installer-me', '--key-file', 'C:\\key'] };

  it('goes when Ridestack’s entry is written, and the others keep their order', () => {
    const before = JSON.stringify({ mcpServers: { files: { command: 'npx', args: ['fs'] }, busrider: former, docs: { command: 'npx', args: ['d'] } } });
    const after = JSON.parse(withRidestack(before, relay));
    assert.deepEqual(Object.keys(after.mcpServers), ['files', 'docs', 'ridestack']);
  });

  it('is recognised by the Store’s alias too', () => {
    const alias = JSON.stringify({ mcpServers: { busrider: { command: 'busrider-mcp.exe', args: [] } } });
    assert.deepEqual(Object.keys(JSON.parse(withRidestack(alias, relay)).mcpServers), ['ridestack']);
  });

  it('stays when it is somebody else’s', () => {
    const other = JSON.stringify({ mcpServers: { busrider: { command: 'node', args: ['my-server.js'] } } });
    assert.deepEqual(Object.keys(JSON.parse(withRidestack(other, relay)).mcpServers), ['busrider', 'ridestack']);
  });

  it('goes from OpenCode’s files too', () => {
    const v2 = JSON.stringify({ mcp: { servers: { busrider: { type: 'local', command: ['C:\\x\\busrider-mcp.exe'] } } } });
    assert.deepEqual(Object.keys(JSON.parse(withRidestack(v2, relay, 'opencode')).mcp.servers), ['ridestack']);
    const v1 = JSON.stringify({ mcp: { busrider: { type: 'local', command: ['/usr/bin/busrider-mcp'], enabled: true } } });
    assert.deepEqual(Object.keys(JSON.parse(withRidestack(v1, relay, 'opencode')).mcp), ['ridestack']);
  });
});
