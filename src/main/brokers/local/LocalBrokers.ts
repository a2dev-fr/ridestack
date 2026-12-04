// The emulators of local brokers: one process per broker, started on demand
// (Connect, Start) or with Ridestack, stopped by the user or when Ridestack
// closes (unless kept running). Each is started with --detach: a process of
// its own, not a child of Ridestack (on Windows a child inherits Electron's
// handles and would keep its sockets open), followed by its pid. A process
// kept running is found again at the next start through its pid file and its
// /health answer. A stop writes emulator.stop in its data folder: it saves and
// exits (it has no console for Ctrl-C and, on Windows, no signal it can catch);
// it is killed only when it doesn't in time, and then loses its last second.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { connectionsStore, type LocalBroker, type LocalKey } from '../../services/ConnectionsStore';
import { emulatorAvailable, emulatorPath } from './paths';
import { LOCAL_FIRST_PORT } from '../../../shared/local';
import type { LocalBrokerStatus } from '../../../shared/types';

const LOG_FILE = 'emulator.log';
const PREVIOUS_LOG_FILE = 'emulator.previous.log';
const PID_FILE = 'emulator.pid';
/** Written to ask the emulator to save and stop. */
const STOP_FILE = 'emulator.stop';
const START_TIMEOUT_MS = 15_000;
/** How long a stop waits for the emulator to save and exit before killing it. */
const CLEAN_STOP_MS = 3_000;
/** The same while Ridestack closes: the wait blocks the quit. */
const QUIT_STOP_MS = 2_000;
const STOP_TIMEOUT_MS = 5_000;
/** How often running emulators are checked, to tell a crash. */
const WATCH_MS = 1_500;

interface PidFile {
  pid: number;
  port: number;
  startedAt: number;
}

interface Running {
  pid: number;
  since: number;
}

function readPid(dataDir: string): PidFile | null {
  try {
    const v = JSON.parse(readFileSync(path.join(dataDir, PID_FILE), 'utf8')) as Partial<PidFile>;
    return typeof v.pid === 'number' && typeof v.port === 'number' && typeof v.startedAt === 'number'
      ? (v as PidFile)
      : null;
  } catch {
    return null;
  }
}

function removePid(dataDir: string): void {
  rmSync(path.join(dataDir, PID_FILE), { force: true });
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits without returning to the event loop: while Ridestack quits, nothing else may run. */
function block(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function kill(pid: number): void {
  try {
    process.kill(pid);
  } catch {
    // Already gone.
  }
}

/** Asks the emulator of a data folder to save and stop; false when the file can't be written. */
function requestStop(dataDir: string): boolean {
  try {
    writeFileSync(path.join(dataDir, STOP_FILE), '');
    return true;
  } catch {
    return false;
  }
}

/** A stop file nobody read (an emulator killed first) would stop the next one at once. */
function removeStopFile(dataDir: string): void {
  rmSync(path.join(dataDir, STOP_FILE), { force: true });
}

/** Whether a process is gone within `ms`. */
async function exitsWithin(pid: number, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (alive(pid) && Date.now() < deadline) await sleep(50);
  return !alive(pid);
}

/** Whether the emulator on a port answers. */
async function healthy(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1000) });
    return res.ok;
  } catch {
    return false;
  }
}

/** Whether a port can be listened on at that address. */
function canListen(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen({ port, host, exclusive: true }, () => server.close(() => resolve(true)));
  });
}

/** Whether something already accepts connections on a port of this computer. */
function answers(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    const done = (result: boolean): void => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(500, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

async function portFree(port: number, host: string): Promise<boolean> {
  return !(await answers(port)) && (await canListen(port, host)) && (host === '0.0.0.0' || (await canListen(port, '0.0.0.0')));
}

/** The last lines of a broker's log. */
function tailLog(dataDir: string, count: number): string[] {
  try {
    const text = readFileSync(path.join(dataDir, LOG_FILE), 'utf8');
    // eslint-disable-next-line no-control-regex
    const lines = text.replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/).filter((l) => l.trim() !== '');
    return lines.slice(-count);
  } catch {
    return [];
  }
}

/**
 * Starts the emulator with --detach and resolves with the pid of the
 * process it started (the launcher itself exits at once).
 */
function launch(b: LocalBroker, keys: LocalKey[], logPath: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const launcher = spawn(emulatorPath(), ['--detach'], {
      cwd: b.dataDir,
      env: { ...emulatorEnv(b, keys), BUSRIDER_EMULATOR_LOG_FILE: logPath },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let out = '';
    let err = '';
    launcher.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString()));
    launcher.stderr?.on('data', (chunk: Buffer) => (err += chunk.toString()));
    launcher.once('error', reject);
    launcher.once('exit', (code) => {
      const pid = Number(out.trim());
      if (code === 0 && Number.isInteger(pid) && pid > 0) resolve(pid);
      else reject(new Error(err.trim() || `The emulator did not start (exit code ${code}).`));
    });
  });
}

/**
 * What the emulator reads at start: its address, folder, keys and rules. Its variables keep the
 * names the emulator gave them (BUSRIDER_EMULATOR_*): it is a repository of its own, a2dev-fr/ridestack-emulator
 * (the emulator/ submodule), and renaming them takes both sides, the emulator first.
 */
function emulatorEnv(b: LocalBroker, keys: LocalKey[]): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    // The emulator's own variables are set below; the app's (RIDESTACK_EMULATOR_ADMIN_PORT, a dev build's) are not its business.
    const name = k.toUpperCase();
    if (!name.startsWith('BUSRIDER_EMULATOR_') && !name.startsWith('RIDESTACK_EMULATOR_')) env[k] = v;
  }
  env.BUSRIDER_EMULATOR_HOST = b.network === 'all' ? '0.0.0.0' : '127.0.0.1';
  env.BUSRIDER_EMULATOR_PORT = String(b.port);
  env.BUSRIDER_EMULATOR_DATA_DIR = b.dataDir;
  env.BUSRIDER_EMULATOR_AUTO_CREATE = String(b.autoCreate);
  env.BUSRIDER_EMULATOR_AUTH = b.checkKeys ? 'sas' : 'none';
  if (keys.length > 0) {
    env.BUSRIDER_EMULATOR_POLICIES = keys.map((k) => `${k.name}=${k.key}:${k.rights.join(',')}`).join(';');
  }
  if (b.tls) env.BUSRIDER_EMULATOR_TLS_PORT = String(b.tlsPort);
  return env;
}

class LocalBrokers {
  private running = new Map<string, Running>();
  private states = new Map<string, LocalBrokerStatus>();
  private starting = new Map<string, Promise<void>>();
  /** Stops asked for: their exit isn't a crash. */
  private stopping = new Set<string>();
  private listeners = new Set<(status: LocalBrokerStatus) => void>();
  private watch: NodeJS.Timeout | null = null;

  onStatus(listener: (status: LocalBrokerStatus) => void): void {
    this.listeners.add(listener);
  }

  status(id: string): LocalBrokerStatus {
    return this.states.get(id) ?? { id, state: 'stopped' };
  }

  statuses(): LocalBrokerStatus[] {
    return connectionsStore.localBrokers().map((b) => this.status(b.id));
  }

  private set(status: LocalBrokerStatus): void {
    this.states.set(status.id, status);
    for (const listener of this.listeners) listener(status);
  }

  isRunning(id: string): boolean {
    return this.running.has(id) && this.status(id).state === 'running';
  }

  /** Keeps an eye on the running processes: one that is gone stopped (or crashed). */
  private watchProcesses(): void {
    if (this.watch) return;
    this.watch = setInterval(() => {
      for (const [id, run] of this.running) {
        if (alive(run.pid)) continue;
        const b = connectionsStore.localBroker(id);
        this.exited(id, run, b?.dataDir);
      }
      if (this.running.size === 0 && this.watch) {
        clearInterval(this.watch);
        this.watch = null;
      }
    }, WATCH_MS);
    this.watch.unref();
  }

  /** At start: brokers kept running are found again; those set to start with Ridestack start. */
  async init(): Promise<void> {
    for (const b of connectionsStore.localBrokers()) {
      if (await this.adopt(b)) continue;
      if (b.startWithApp) void this.start(b.id).catch(() => undefined);
    }
  }

  private async adopt(b: LocalBroker): Promise<boolean> {
    const pid = readPid(b.dataDir);
    if (!pid || pid.port !== b.port || !alive(pid.pid) || !(await healthy(b.port))) {
      if (pid) removePid(b.dataDir);
      return false;
    }
    this.running.set(b.id, { pid: pid.pid, since: pid.startedAt });
    this.set({ id: b.id, state: 'running', since: pid.startedAt, adopted: true });
    this.watchProcesses();
    return true;
  }

  /**
   * Starts a broker's emulator and waits until it answers; nothing to do when it runs.
   * Local brokers are free: no account or Pro needed.
   */
  start(id: string): Promise<void> {
    if (this.isRunning(id)) return Promise.resolve();
    const pending = this.starting.get(id);
    if (pending) return pending;
    const run = this.doStart(id).finally(() => this.starting.delete(id));
    this.starting.set(id, run);
    return run;
  }

  /** The first free port from `from`, none of another local broker's. */
  async freePort(from = LOCAL_FIRST_PORT, host = '127.0.0.1'): Promise<number> {
    const taken = new Set(connectionsStore.localBrokers().map((b) => b.port));
    for (let port = Math.max(1024, from); port < 55535; port++) {
      if (!taken.has(port) && (await portFree(port, host))) return port;
    }
    throw new Error('No free port was found.');
  }

  private async doStart(id: string): Promise<void> {
    const b = connectionsStore.localBroker(id);
    if (!b) throw new Error('This local broker no longer exists.');
    if (!emulatorAvailable()) {
      this.set({ id, state: 'failed', problem: { kind: 'missing' } });
      throw new Error('This build of Ridestack has no emulator.');
    }
    this.set({ id, state: 'starting' });
    const host = b.network === 'all' ? '0.0.0.0' : '127.0.0.1';
    for (const port of b.tls ? [b.port, b.tlsPort] : [b.port]) {
      if (await portFree(port, host)) continue;
      const suggestion = port === b.port ? await this.freePort(b.port + 1, host).catch(() => undefined) : undefined;
      this.set({ id, state: 'failed', problem: { kind: 'portInUse', port, suggestion } });
      throw new Error(`Port ${port} is used by another program.`);
    }

    mkdirSync(b.dataDir, { recursive: true });
    removeStopFile(b.dataDir);
    const logPath = path.join(b.dataDir, LOG_FILE);
    if (existsSync(logPath)) {
      try {
        renameSync(logPath, path.join(b.dataDir, PREVIOUS_LOG_FILE));
      } catch {
        // Still open somewhere: it is overwritten instead.
      }
    }
    // The emulator writes its log itself: it has no console.
    let pid: number;
    try {
      pid = await launch(b, await connectionsStore.localKeys(b.id), logPath);
    } catch (err) {
      const message = (err as Error).message;
      this.set({ id, state: 'failed', problem: { kind: 'other', message } });
      throw err;
    }
    const since = Date.now();
    const run: Running = { pid, since };
    this.running.set(id, run);
    writeFileSync(path.join(b.dataDir, PID_FILE), JSON.stringify({ pid, port: b.port, startedAt: since }));

    const deadline = Date.now() + START_TIMEOUT_MS;
    while (alive(pid) && Date.now() < deadline) {
      if (await healthy(b.port)) {
        this.set({ id, state: 'running', since });
        this.watchProcesses();
        return;
      }
      await sleep(150);
    }
    try {
      if (alive(pid)) process.kill(pid);
    } catch {
      // Already gone.
    }
    this.running.delete(id);
    removePid(b.dataDir);
    this.set({ id, state: 'failed', problem: { kind: 'crashed', at: Date.now(), lines: tailLog(b.dataDir, 12) } });
    throw new Error('The emulator stopped while starting: see its log.');
  }

  /** A process ended: asked for, while starting (doStart says), or a crash. */
  private exited(id: string, run: Running, dataDir: string | undefined): void {
    if (this.running.get(id) !== run) return;
    this.running.delete(id);
    if (dataDir) removePid(dataDir);
    if (this.stopping.delete(id)) {
      this.set({ id, state: 'stopped' });
      return;
    }
    if (this.status(id).state === 'starting') return;
    this.set({ id, state: 'failed', problem: { kind: 'crashed', at: Date.now(), lines: dataDir ? tailLog(dataDir, 12) : [] } });
  }

  async stop(id: string): Promise<void> {
    await this.starting.get(id)?.catch(() => undefined);
    const run = this.running.get(id);
    if (!run) {
      this.set({ id, state: 'stopped' });
      return;
    }
    this.stopping.add(id);
    this.set({ id, state: 'stopping', since: run.since });
    const dataDir = connectionsStore.localBroker(id)?.dataDir;
    // It saves and exits; killed only when it doesn't in time (an older emulator).
    if (!(dataDir && requestStop(dataDir) && (await exitsWithin(run.pid, CLEAN_STOP_MS)))) kill(run.pid);
    if (dataDir) removeStopFile(dataDir);
    const deadline = Date.now() + STOP_TIMEOUT_MS;
    while (alive(run.pid) && Date.now() < deadline) await sleep(100);
    if (this.running.get(id) === run) {
      this.running.delete(id);
      this.stopping.delete(id);
      const b = connectionsStore.localBroker(id);
      if (b) removePid(b.dataDir);
      this.set({ id, state: 'stopped' });
    }
  }

  async restart(id: string): Promise<void> {
    await this.stop(id);
    await this.start(id);
  }

  /**
   * When Ridestack closes: every broker stops but those kept running. Each is asked to save
   * and stop, then Ridestack waits a moment for them all (blocking: it is quitting) and kills
   * those still there.
   */
  stopForQuit(): void {
    const leaving: { run: Running; dataDir?: string }[] = [];
    for (const [id, run] of this.running) {
      const b = connectionsStore.localBroker(id);
      if (b?.onQuit === 'keep') continue;
      if (!b || !requestStop(b.dataDir)) kill(run.pid);
      leaving.push({ run, dataDir: b?.dataDir });
    }
    const deadline = Date.now() + QUIT_STOP_MS;
    while (Date.now() < deadline && leaving.some(({ run }) => alive(run.pid))) block(50);
    for (const { run, dataDir } of leaving) {
      if (alive(run.pid)) kill(run.pid);
      if (dataDir) {
        removePid(dataDir);
        removeStopFile(dataDir);
      }
    }
    this.running.clear();
  }

  /** Stops it and deletes its folder: messages, log, certificate. */
  async remove(id: string): Promise<void> {
    const b = connectionsStore.localBroker(id);
    await this.stop(id);
    this.states.delete(id);
    if (!b) return;
    // Windows may hold the folder a moment after the emulator stopped (its working directory).
    try {
      rmSync(b.dataDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    } catch {
      throw new Error(`The folder of ${b.label} is in use by another program (${b.dataDir}). Close it and delete again.`);
    }
  }

  /** Deletes the saved state (entities and messages) of a stopped broker. */
  wipe(id: string): void {
    if (this.running.has(id)) throw new Error('Stop the emulator first.');
    const b = connectionsStore.localBroker(id);
    if (!b || !existsSync(b.dataDir)) return;
    for (const name of readdirSync(b.dataDir)) {
      if (name.startsWith('emulator-state')) rmSync(path.join(b.dataDir, name), { force: true });
    }
  }

  log(id: string): string[] {
    const b = connectionsStore.localBroker(id);
    return b ? tailLog(b.dataDir, 300) : [];
  }
}

export const localBrokers = new LocalBrokers();
