// Windows Authentication for tedious: SQL Server's integrated security (Kerberos, or NTLM when
// Kerberos can't) with this Windows session's account. tedious only speaks NTLM itself, from a
// user name and a password; TDS carries any SSPI token the same way, so this connection walks
// tedious's NTLM states with Windows' own tokens (ridestack-winauth, `winauth.ts`):
// - the login packet's SSPI field is the handshake's first token (tedious asks createNTLMRequest
//   for it, which is swapped for the time of that call: tedious reads it from its module's
//   exports at each call);
// - each SSPI token the server sends back (kept raw by tedious as `ntlmpacketBuffer`) gets
//   Windows' answer, sent in an SSPI message, until the server says LOGINACK.
// It leans on tedious's internals (20.x): tests/sqlSspi.test.mjs checks they are still there.
import { Connection, ConnectionError, type ConnectionConfiguration } from 'tedious';
import * as ntlmModule from 'tedious/lib/ntlm';
import { TYPE } from 'tedious/lib/packet';
import { Login7TokenHandler } from 'tedious/lib/token/handler';
import StreamParser from 'tedious/lib/token/stream-parser';
import sspiTokenParser from 'tedious/lib/token/sspi-token-parser';
import { SSPIToken } from 'tedious/lib/token/token';
import { SspiHandshake } from './winauth';

/**
 * tedious reads every SSPI token as an NTLM challenge, whose fields a Kerberos or SPNEGO token
 * doesn't have: a short one throws RangeError. Read such a token whole instead (the handshake
 * needs only its bytes, `ntlmpacketBuffer`). Installed once, for SSPI tokens only.
 */
let tolerant = false;
function readAnySspiToken(): void {
  if (tolerant) return;
  tolerant = true;
  type P = { buffer: Buffer; position: number; parseToken(parser: unknown): unknown };
  const proto = (StreamParser as unknown as { prototype: P }).prototype;
  const original = proto.parseToken;
  proto.parseToken = function (this: P, parser: unknown) {
    if (parser !== sspiTokenParser) return original.call(this, parser);
    try {
      return original.call(this, parser);
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
      // The length was there (else NotEnoughDataError came first): the token is whole.
      const at = this.position + 1;
      const length = this.buffer.readUInt16LE(at);
      const data = this.buffer.subarray(at + 2, at + 2 + length);
      this.position = at + 2 + length;
      return new SSPIToken({} as never, Buffer.from(data));
    }
  };
}

/** The module object tedious reads createNTLMRequest from (CommonJS exports, writable). */
const ntlm = ((ntlmModule as unknown as { default?: unknown }).default ?? ntlmModule) as { createNTLMRequest: (o: unknown) => Buffer };

/** The server's principal name SSPI asks Kerberos a ticket for: MSSQLSvc/<host>:<port>, or /<host>:<instance>. */
export function defaultSpn(server: string, port: number | undefined, instance: string | undefined): string {
  return `MSSQLSvc/${server}${port ? `:${port}` : instance ? `:${instance}` : ''}`;
}

interface Internals {
  messageIo: { readMessage(): Promise<unknown>; sendMessage(type: number, data: Buffer): void };
  createTokenStreamParser(message: unknown, handler: Login7TokenHandler): NodeJS.EventEmitter;
  wrapSocketError(e: Error): Error;
  ntlmpacket: unknown;
  ntlmpacketBuffer: Buffer | undefined;
}

export class SspiConnection extends Connection {
  constructor(
    config: ConnectionConfiguration,
    private readonly handshake: SspiHandshake,
    private readonly first: Buffer,
  ) {
    // tedious's NTLM states, with nothing of NTLM's own: Windows gives the tokens.
    super({ ...config, authentication: { type: 'ntlm', options: { userName: '', password: '', domain: '' } } });
  }

  override sendLogin7Packet(): void {
    const original = ntlm.createNTLMRequest;
    ntlm.createNTLMRequest = () => this.first;
    try {
      super.sendLogin7Packet();
    } finally {
      ntlm.createNTLMRequest = original;
    }
  }

  override async performSentLogin7WithNTLMLogin(signal: AbortSignal): ReturnType<Connection['performSentLogin7WithNTLMLogin']> {
    const self = this as unknown as Internals;
    signal.throwIfAborted();
    const aborted = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    aborted.catch(() => undefined);
    try {
      for (;;) {
        const message = await Promise.race([
          self.messageIo.readMessage().catch((e: Error) => {
            throw self.wrapSocketError(e);
          }),
          aborted,
        ]);
        const handler = new Login7TokenHandler(this);
        const parser = self.createTokenStreamParser(message, handler);
        const end = new Promise<void>((resolve, reject) => {
          parser.once('end', () => resolve());
          parser.once('error', reject);
        });
        end.catch(() => undefined);
        await Promise.race([end, aborted]);
        if (handler.loginAckReceived) return handler.routingData;
        const serverToken = self.ntlmpacketBuffer;
        self.ntlmpacket = undefined;
        self.ntlmpacketBuffer = undefined;
        if (serverToken) {
          const answer = await Promise.race([this.handshake.next(serverToken), aborted]);
          if (answer) self.messageIo.sendMessage(TYPE.NTLMAUTH_PKT, answer);
          continue;
        }
        if (handler.loginError) throw handler.loginError;
        throw new ConnectionError('Login failed.', 'ELOGIN');
      }
    } finally {
      this.handshake.close();
    }
  }
}

/** Opens tedious's connection with Windows Authentication: the handshake started before, its first token ready. */
export async function sspiConnection(config: ConnectionConfiguration, spn: string): Promise<Connection> {
  readAnySspiToken();
  const handshake = new SspiHandshake(spn);
  try {
    const first = await handshake.first();
    return new SspiConnection(config, handshake, first);
  } catch (e) {
    handshake.close();
    throw e;
  }
}
