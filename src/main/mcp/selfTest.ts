// "Test the connection": the relay started as an assistant's configuration
// starts it, then an MCP initialize. Ridestack answers it itself (its version,
// its prompts); the relay alone answers when it can't reach Ridestack.
import { app } from 'electron';
import { spawn } from 'node:child_process';
import type { McpTestResult } from '../../shared/types';

const TIMEOUT_MS = 8_000;

export function testRelay(command: { path: string; args: string[] }, missing: boolean): Promise<McpTestResult> {
  if (missing) return Promise.resolve({ ok: false, message: `The relay isn’t at ${command.path}.` });
  return new Promise((resolve) => {
    let done = false;
    let out = '';
    const child = spawn(command.path, command.args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    const finish = (result: McpTestResult): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill();
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, message: 'The relay didn’t answer within 8 s.' }), TIMEOUT_MS);
    child.on('error', (err) => finish({ ok: false, message: `The relay couldn’t start: ${err.message}` }));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      out += chunk;
      const end = out.indexOf('\n');
      if (end < 0) return;
      try {
        const reply = JSON.parse(out.slice(0, end)) as { result?: { serverInfo?: { name?: string; version?: string }; capabilities?: Record<string, unknown> } };
        const info = reply.result?.serverInfo;
        // Ridestack's own answer carries its version; the relay's stand-in, the relay's.
        if (info?.name === 'ridestack' && info.version === app.getVersion() && reply.result?.capabilities?.prompts) {
          finish({ ok: true, message: `Ridestack ${info.version} answered through the relay.` });
        } else {
          finish({ ok: false, message: 'The relay started, but it can’t reach this Ridestack: turn AI access on, or close another Ridestack using the same name.' });
        }
      } catch {
        finish({ ok: false, message: 'The relay answered something that isn’t MCP.' });
      }
    });
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Ridestack test', version: app.getVersion() } },
      })}\n`,
    );
  });
}
