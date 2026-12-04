// Windows' own sign-ins for SQL Server, through ridestack-winauth (winauth/, Rust), a small
// program Ridestack starts for each one: Windows Authentication (Kerberos, or NTLM when
// Kerberos can't, with this Windows session's account: SSPI's Negotiate package, its tokens
// carried in TDS's SSPI messages by sqlServer.ts) and Entra Integrated (a token for the work
// account Windows is signed in with, from its Web Account Manager, silently). Neither needs a
// password, and neither is possible without Windows: elsewhere they say so.
//
// The program reads one JSON request per line on stdin and answers one line on stdout; an SSPI
// handshake keeps its context in that process until its last token, so each one has its own.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { ENTRA_CLIENT_ID } from '../../shared/features';
import { BrokerError } from '../brokers/engine/errors';

const FILE = 'ridestack-winauth.exe';

/** The program as built (dev: cargo's output) or packaged (resources). */
export function winauthPath(): string {
  return app.isPackaged ? path.join(process.resourcesPath, FILE) : path.join(app.getAppPath(), 'winauth', 'target', 'release', FILE);
}

/** Why Windows' own sign-ins can't run here, or null. */
export function winauthUnavailable(): string | null {
  if (process.platform !== 'win32') return 'Windows’ own sign-ins need Windows.';
  if (!existsSync(winauthPath())) return app.isPackaged ? 'This build of Ridestack lacks ridestack-winauth.exe.' : 'Build ridestack-winauth first: npm run winauth.';
  return null;
}

interface Answer {
  ok: boolean;
  error?: string;
  code?: string;
  token?: string;
  done?: boolean;
  expiresIn?: number;
  account?: string;
}

/** One ridestack-winauth process: requests in turn, each answered by one line. */
class WinAuthProcess {
  private readonly child: ChildProcessWithoutNullStreams;
  private buffer = '';
  private waiting: { resolve: (a: Answer) => void; reject: (e: Error) => void } | null = null;
  private failure: Error | null = null;

  constructor() {
    const problem = winauthUnavailable();
    if (problem) throw new BrokerError(problem, 'refused');
    this.child = spawn(winauthPath(), [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      let nl: number;
      while ((nl = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, nl).trim();
        this.buffer = this.buffer.slice(nl + 1);
        if (!line) continue;
        const w = this.waiting;
        this.waiting = null;
        try {
          w?.resolve(JSON.parse(line) as Answer);
        } catch {
          w?.reject(new BrokerError('ridestack-winauth answered something unreadable.', 'bug'));
        }
      }
    });
    const fail = (e: Error): void => {
      this.failure = e;
      this.waiting?.reject(e);
      this.waiting = null;
    };
    this.child.on('error', (e) => fail(new BrokerError(`ridestack-winauth didn’t start: ${e.message}`, 'refused', { cause: e })));
    this.child.on('exit', () => fail(new BrokerError('ridestack-winauth stopped.', 'bug')));
  }

  ask(request: Record<string, unknown>, timeoutMs = 60_000): Promise<Answer> {
    if (this.failure) return Promise.reject(this.failure);
    if (this.waiting) return Promise.reject(new BrokerError('ridestack-winauth is already answering.', 'bug'));
    return new Promise<Answer>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting = null;
        reject(new BrokerError('Windows didn’t answer in time.', 'timeout'));
        this.close();
      }, timeoutMs);
      this.waiting = {
        resolve: (a) => {
          clearTimeout(timer);
          resolve(a);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      };
      this.child.stdin.write(`${JSON.stringify(request)}\n`);
    });
  }

  close(): void {
    this.child.stdin.end();
    if (this.child.exitCode === null) this.child.kill();
  }
}

/**
 * An SSPI (Negotiate) handshake with SQL Server: the first token goes in the login packet, each
 * of the server's answers gives the next until SSPI says it is done. `spn` is the server's
 * principal name, MSSQLSvc/<host>:<port> unless the connection names another.
 */
export class SspiHandshake {
  private readonly process = new WinAuthProcess();
  done = false;

  constructor(private readonly spn: string) {}

  async first(): Promise<Buffer> {
    return this.step({ op: 'sspi', spn: this.spn });
  }

  /** The answer to the server's token, or null when there is nothing more to send. */
  async next(serverToken: Buffer): Promise<Buffer | null> {
    if (this.done) return null;
    const token = await this.step({ op: 'sspi', token: serverToken.toString('base64') });
    return token.length > 0 ? token : null;
  }

  private async step(request: Record<string, unknown>): Promise<Buffer> {
    const a = await this.process.ask(request, 30_000);
    if (!a.ok) throw new BrokerError(`Windows Authentication failed: ${a.error ?? 'refused'}`, 'auth');
    this.done = !!a.done;
    if (this.done) this.process.close();
    return Buffer.from(a.token ?? '', 'base64');
  }

  close(): void {
    this.process.close();
  }
}

/** A token for `scope` from the account Windows is signed in with (Web Account Manager, silently). */
export async function integratedToken(scope: string, hint: { tenantId?: string; username?: string }): Promise<{ token: string; expiresOnTimestamp: number; account?: string }> {
  if (!ENTRA_CLIENT_ID) throw new BrokerError('Microsoft Entra ID isn’t set up in this build of Ridestack.', 'auth');
  const p = new WinAuthProcess();
  try {
    const a = await p.ask({ op: 'wam', clientId: ENTRA_CLIENT_ID, scope, ...(hint.tenantId ? { tenant: hint.tenantId } : {}), ...(hint.username ? { username: hint.username } : {}) });
    if (!a.ok || !a.token) {
      const text = a.error ?? 'Windows gave no token.';
      if (a.code === 'no-account') throw new BrokerError(`${text} Add your work account in Windows Settings › Accounts › Access work or school, or sign in with Microsoft Entra MFA.`, 'auth');
      if (/AADSTS7000218/.test(text)) throw new BrokerError('Ridestack’s app registration in Entra ID doesn’t allow public client flows yet, which Windows’ sign-in needs: sign in with Microsoft Entra MFA meanwhile.', 'auth');
      if (a.code === 'interaction') throw new BrokerError(`${text} Sign in with Microsoft Entra MFA once, or open Windows Settings › Accounts › Access work or school.`, 'auth');
      throw new BrokerError(text, 'auth');
    }
    return { token: a.token, expiresOnTimestamp: expiryOf(a.token), ...(a.account ? { account: a.account } : {}) };
  } finally {
    p.close();
  }
}

/** A JWT's end (its exp claim), or 50 minutes from now. */
function expiryOf(token: string): number {
  try {
    const claims = JSON.parse(Buffer.from((token.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')) as { exp?: unknown };
    if (typeof claims.exp === 'number') return claims.exp * 1000;
  } catch {
    // Not a JWT: the default below.
  }
  return Date.now() + 50 * 60_000;
}

/** The work accounts Windows knows (Settings › Accounts › Access work or school): the Integrated sign-in's choices. */
export async function windowsWorkAccounts(): Promise<string[]> {
  if (winauthUnavailable() || !ENTRA_CLIENT_ID) return [];
  const p = new WinAuthProcess();
  try {
    const a = (await p.ask({ op: 'accounts', clientId: ENTRA_CLIENT_ID }, 20_000)) as Answer & { accounts?: unknown };
    return a.ok && Array.isArray(a.accounts) ? a.accounts.filter((x): x is string => typeof x === 'string') : [];
  } finally {
    p.close();
  }
}
