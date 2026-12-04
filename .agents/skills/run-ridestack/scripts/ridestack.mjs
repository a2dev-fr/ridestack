#!/usr/bin/env node
// Starts and stops a test instance of Ridestack: the Ridestack emulator filled with test messages, and the
// dev app (electron-forge start) on its own data folder with a remote-debugging port. Node 22+, the same
// from Bash, PowerShell or cmd, run from the repository root:
//
//   node .agents/skills/run-ridestack/scripts/ridestack.mjs <command> [options]
//
//   up [options]          start everything in the background and return once the window is ready
//   down                  stop everything up started (by PID, local brokers included), check the ports are closed
//   status                what is running: ports, folders, logs
//   restart               restart main and preload (after changing them) and wait for the new window
//   connect               open the emulator in the window (start page › paste › Connect without saving)
//   seed [count=40]       send more test messages to the emulator
//   logs [app|emulator|runner] [lines=40]   the end of a log
//
// up options:
//   --features none|all|ai,localBrokers…   build features (default: npm run dev's, all but Team)
//   --account signedOut|signingIn|free|trial|pro|ended   simulated account (default: pro)
//   --update soon|required[:data|:compatibility]         required-update banner and gate
//   --fresh               empty the app's and the emulator's data first
//   --no-emulator         no emulator
//   --seed <n>            messages sent to a new emulator (default 40; 0: none)
//   --cdp-port <p>        a fixed port for the window (default: a free one, read from its data folder)
//   --emulator-port <p>   default 5300 (the next free one if taken)
//   --scale <factor>      the window drawn at that display scale, e.g. 1.25 (Store screenshots: larger text)
//   --visible             the window on screen, in front, with DevTools (default: off screen, never
//                         activated, no taskbar button or tray icon: the user's desktop doesn't change)
//   --motion              keep the animations (default: reduced motion, so a screenshot never catches one)
//
// One instance per checkout (forge deletes and rebuilds .vite when it starts). Instances of different
// worktrees run side by side, each with its own ports, data folder and MCP pipe.
//   --env NAME=value      any other environment variable for the app (repeatable)
//
// Logs, state and screenshots go to .ridestack-run/ (ignored by git). The app's and the emulator's data go
// to the system's temporary folder, kept from one run to the next unless --fresh.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync, closeSync, cpSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync,
  rmSync, statSync, writeFileSync,
} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const HERE = path.dirname(SELF);
const ROOT = path.resolve(HERE, '../../../..');
const RUN = path.join(ROOT, '.ridestack-run');
const FILES = {
  state: path.join(RUN, 'state.json'),
  config: path.join(RUN, 'config.json'),
  control: path.join(RUN, 'control'),
  app: path.join(RUN, 'app.log'),
  emulator: path.join(RUN, 'emulator.log'),
  runner: path.join(RUN, 'runner.log'),
};
const DATA = path.join(os.tmpdir(), `ridestack-run-${createHash('sha256').update(ROOT.toLowerCase()).digest('hex').slice(0, 8)}`);
const WIN = process.platform === 'win32';
const EMULATOR_EXE = WIN ? 'busrider-emulator.exe' : 'busrider-emulator';
const FORGE_START = path.join(ROOT, 'node_modules/@electron-forge/cli/dist/electron-forge-start.js');
const CDP = path.join(HERE, 'cdp.mjs');
const SEED = path.join(HERE, 'seed-emulator.mjs');
const FORGE_STDIN = path.join(HERE, 'forge-stdin.cjs');
const SHOW = `node ${path.relative(ROOT, SELF).replaceAll('\\', '/')}`;
const SHOW_CDP = `node ${path.relative(ROOT, CDP).replaceAll('\\', '/')}`;
// Keep a window that is hidden or behind others rendering, so screenshots and timers stay live.
const CHROMIUM_ARGS = [
  '--disable-features=CalculateNativeWinOcclusion',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
];
const STATS_OFF = `(() => {
  const s = JSON.parse(localStorage.getItem('ridestack.settings') ?? '{}');
  if (s.usageStatistics === false && s.errorStatistics === false && s.statisticsAsked === true) return 'kept';
  s.usageStatistics = false; s.errorStatistics = false; s.statisticsAsked = true;
  localStorage.setItem('ridestack.settings', JSON.stringify(s));
  return 'changed';
})()`;

const connectionString = (port) =>
  `Endpoint=sb://127.0.0.1:${port};SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fail(message) {
  console.error(message);
  process.exit(1);
}

function readState() {
  try {
    return JSON.parse(readFileSync(FILES.state, 'utf8'));
  } catch {
    return null;
  }
}

function patchState(patch) {
  const next = { ...readState(), ...patch };
  writeFileSync(FILES.state, JSON.stringify(next, null, 2));
  return next;
}

function alive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

/** The program a PID runs, to never kill a process that took the PID of one of ours. */
function imageOf(pid) {
  const r = WIN
    ? spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true })
    : spawnSync('ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8' });
  const out = (r.stdout ?? '').trim();
  return WIN ? (out.match(/^"([^"]+)"/)?.[1] ?? '') : path.basename(out);
}

function killTree(pid, images) {
  if (!alive(pid)) return false;
  const image = imageOf(pid).toLowerCase();
  if (!images.some((i) => image.startsWith(i))) return false;
  if (WIN) spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore', windowsHide: true });
  else {
    try {
      process.kill(-pid, 'SIGTERM'); // the runner leads its own process group
    } catch {
      try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ }
    }
  }
  return true;
}

function listening(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = (v) => { socket.destroy(); resolve(v); };
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.setTimeout(500, () => done(false));
  });
}

function canListen(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

async function freePort(from, taken = []) {
  for (let port = from; port < from + 50; port++) {
    if (!taken.includes(port) && !(await listening(port)) && (await canListen(port))) return port;
  }
  fail(`No free port from ${from} to ${from + 49}.`);
}

function tail(file, lines = 40) {
  try {
    return readFileSync(file, 'utf8').split(/\r?\n/).slice(-lines - 1).join('\n');
  } catch {
    return '(no log)';
  }
}

function cdp(args, capture = false) {
  const r = spawnSync(process.execPath, [CDP, ...args], {
    cwd: ROOT, encoding: 'utf8', stdio: capture ? 'pipe' : 'inherit', windowsHide: true,
  });
  if (r.status !== 0) throw new Error(capture ? (r.stderr || r.stdout).trim() : `cdp.mjs ${args[2] ?? ''} failed`);
  return r.stdout ?? '';
}

/** The emulator built for local brokers; a worktree without one gets the main checkout's copy. */
function findEmulator() {
  const own = path.join(ROOT, 'resources/emulator', EMULATOR_EXE);
  if (existsSync(own)) return own;
  const common = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd: ROOT, encoding: 'utf8', windowsHide: true,
  }).stdout?.trim();
  const main = common ? path.join(path.dirname(common), 'resources/emulator') : null;
  if (main && path.resolve(main) !== path.resolve(ROOT, 'resources/emulator') && existsSync(path.join(main, EMULATOR_EXE))) {
    cpSync(main, path.join(ROOT, 'resources/emulator'), { recursive: true });
    console.log(`Copied the emulator from ${main} (local brokers use it too).`);
    return own;
  }
  fail('No emulator in resources/emulator: run npm run emulator (needs the emulator submodule and cargo), or start with --no-emulator.');
}

/** The port the window's Chromium listens on: it writes it in its data folder (asked for port 0, it picks a free one). */
function activePort(appData) {
  try {
    const port = Number(readFileSync(path.join(appData, 'DevToolsActivePort'), 'utf8').split(/\r?\n/)[0]);
    return port > 0 ? port : null;
  } catch {
    return null;
  }
}

/**
 * Ports are chosen one `up` at a time on this computer, until the emulator listens: two worktrees started at
 * the same moment must not pick the same one (the window's port needs no lock: Chromium picks it).
 */
async function withPortLock(fn) {
  const lock = path.join(os.tmpdir(), 'ridestack-run-ports.lock');
  const deadline = Date.now() + 90_000;
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try {
        if (Date.now() - statSync(lock).mtimeMs > 60_000) rmSync(lock, { recursive: true, force: true }); // left by a crash
      } catch { /* just released */ }
      if (Date.now() > deadline) throw new Error(`Another up holds ${lock}.`);
      await sleep(200);
    }
  }
  try {
    return await fn();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

async function appPage(port) {
  if (!port) return null;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) });
    const targets = await res.json();
    return targets.find((t) => t.type === 'page' && /^(http:\/\/localhost|http:\/\/127\.0\.0\.1|file:)/.test(t.url)) ?? null;
  } catch {
    return null;
  }
}

/** Waits for a condition while the runner lives; the reason it gave up otherwise. */
async function waitFor(what, test, ms) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await test()) return;
    const state = readState();
    if (!state?.running || !alive(state.runnerPid)) throw new Error(`The app stopped while waiting for ${what}.`);
    await sleep(500);
  }
  throw new Error(`Timed out waiting for ${what}.`);
}

// ─── up ──────────────────────────────────────────────────────────────────────

function parseUp(args) {
  const o = { account: 'pro', seed: 40, emulator: true, fresh: false, visible: false, motion: false, env: {} };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const value = () => {
      const v = args[++i];
      if (v === undefined) fail(`${a} needs a value.`);
      return v;
    };
    if (a === '--features') o.features = value();
    else if (a === '--account') o.account = value();
    else if (a === '--update') o.update = value();
    else if (a === '--fresh') o.fresh = true;
    else if (a === '--no-emulator') o.emulator = false;
    else if (a === '--visible') o.visible = true;
    else if (a === '--motion') o.motion = true;
    else if (a === '--seed') o.seed = Number(value());
    else if (a === '--cdp-port') o.cdpPort = Number(value());
    else if (a === '--emulator-port') o.emulatorPort = Number(value());
    else if (a === '--scale') {
      o.scale = Number(value());
      if (!(o.scale >= 0.5 && o.scale <= 4)) fail('--scale takes a factor between 0.5 and 4, e.g. 1.25.');
    } else if (a === '--env') {
      const [name, ...rest] = value().split('=');
      if (!name || rest.length === 0) fail('--env takes NAME=value.');
      o.env[name] = rest.join('=');
    } else fail(`Unknown option ${a}. Read the header of this file for the list.`);
  }
  return o;
}

async function up(args) {
  const o = parseUp(args);
  const before = readState();
  if (before?.running && alive(before.runnerPid)) {
    fail(`Already running (window on CDP port ${before.cdpPort}). Stop it first: ${SHOW} down`);
  }
  if (!existsSync(FORGE_START)) fail('node_modules is missing or incomplete: run npm ci first.');
  mkdirSync(RUN, { recursive: true });
  if (o.fresh) rmSync(DATA, { recursive: true, force: true });
  const appData = path.join(DATA, 'appdata');
  const emulatorData = path.join(DATA, 'emulator');
  const emulator = o.emulator ? findEmulator() : null;
  const newEmulator = emulator !== null && !existsSync(emulatorData);
  mkdirSync(appData, { recursive: true });
  if (emulator) mkdirSync(emulatorData, { recursive: true });

  // 0: Chromium takes a free port and writes it in the data folder (activePort).
  if (o.cdpPort && !(await canListen(o.cdpPort))) fail(`Port ${o.cdpPort} is taken: leave --cdp-port out to get a free one.`);
  rmSync(path.join(appData, 'DevToolsActivePort'), { force: true });
  const env = { ...o.env, RIDESTACK_DATA_DIR: appData };
  if (!o.visible) env.RIDESTACK_WINDOW = 'offscreen';
  if (o.features) env.RIDESTACK_FEATURES = o.features;
  if (o.account) env.RIDESTACK_ACCOUNT_TEST = o.account;
  if (o.update) env.RIDESTACK_UPDATE_TEST = o.update;
  for (const file of [FILES.app, FILES.emulator, FILES.runner, FILES.control]) writeFileSync(file, '');

  let emulatorPort = null;
  let cdpPort = null;
  const start = async () => {
    // A pasted UseDevelopmentEmulator=true string sends its management calls to this port (5300 otherwise).
    if (emulatorPort) env.RIDESTACK_EMULATOR_ADMIN_PORT = String(emulatorPort);
    writeFileSync(FILES.config, JSON.stringify({ cdpPort: o.cdpPort ?? 0, scale: o.scale ?? null, motion: o.motion, emulatorPort, emulator, emulatorData, env }, null, 2));
    writeFileSync(FILES.state, JSON.stringify({
      running: true, startedAt: new Date().toISOString(), cdpPort: null, emulatorPort, appData, emulatorData,
      options: {
        features: o.features ?? 'dev default', account: o.account, update: o.update ?? null,
        window: o.visible ? 'visible' : 'offscreen', motion: o.motion,
      },
    }, null, 2));
    // The runner holds forge's stdin open (forge quits when it closes) and outlives this command.
    spawn(process.execPath, [SELF, 'run'], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
    const deadline = Date.now() + 15_000;
    while (!readState()?.runnerPid) {
      if (Date.now() > deadline) throw new Error('The runner did not start.');
      await sleep(200);
    }
    if (emulator) {
      await waitFor('the emulator', async () => {
        try {
          return (await fetch(`http://127.0.0.1:${emulatorPort}/health`, { signal: AbortSignal.timeout(1000) })).ok;
        } catch {
          return false;
        }
      }, 30_000);
    }
  };

  try {
    if (emulator) {
      await withPortLock(async () => {
        emulatorPort = await freePort(o.emulatorPort ?? 5300);
        await start();
      });
      if (newEmulator && o.seed > 0) {
        const r = spawnSync(process.execPath, [SEED, String(emulatorPort), String(o.seed)], { cwd: ROOT, stdio: 'inherit', windowsHide: true });
        if (r.status !== 0) throw new Error('Seeding the emulator failed.');
      }
    } else await start();
    // A fresh worktree's first start builds main and preload and optimizes the renderer's dependencies.
    await waitFor('the window', async () => {
      cdpPort = activePort(appData);
      return (await appPage(cdpPort)) !== null;
    }, 180_000);
    patchState({ cdpPort });
    cdp(['--port', String(cdpPort), 'ready']);
    // A new data folder asks about statistics: answered no before anything is clicked.
    if (cdp(['--port', String(cdpPort), 'eval', STATS_OFF], true).includes('changed')) cdp(['--port', String(cdpPort), 'reload']);
  } catch (e) {
    console.error(`${e.message}\n\nEnd of ${path.relative(ROOT, FILES.app)}:\n${tail(FILES.app, 30)}\n`);
    await down({ quiet: true });
    console.error('Everything was stopped.');
    process.exit(1);
  }

  const state = patchState({ ready: true });
  const where = o.visible ? 'on screen' : 'off screen, only cdp.mjs sees it';
  console.log(`
Ridestack is running (features: ${state.options.features}, account: ${state.options.account}${o.update ? `, update: ${o.update}` : ''}).
  Window      ${where}, CDP port ${cdpPort}: ${SHOW_CDP} <command>… (statistics off${o.motion ? '' : ', reduced motion'})
  Emulator    ${emulator ? `port ${emulatorPort}${newEmulator && o.seed > 0 ? ', filled' : ''}: ${SHOW} connect opens it in the window\n              ${connectionString(emulatorPort)}` : 'none'}
  Logs        .ridestack-run/app.log (main, Vite), .ridestack-run/emulator.log; or ${SHOW} logs
  Data        ${appData}
  Stop        ${SHOW} down`);
}

// ─── run (the background runner) ────────────────────────────────────────────

async function run() {
  const cfg = JSON.parse(readFileSync(FILES.config, 'utf8'));
  const log = (m) => appendFileSync(FILES.runner, `${new Date().toISOString()} ${m}\n`);
  let emulator = null;
  if (cfg.emulator) {
    const out = openSync(FILES.emulator, 'a');
    emulator = spawn(cfg.emulator, [], {
      cwd: path.dirname(cfg.emulator),
      env: {
        ...process.env,
        BUSRIDER_EMULATOR_PORT: String(cfg.emulatorPort),
        BUSRIDER_EMULATOR_AUTO_CREATE: 'true',
        BUSRIDER_EMULATOR_AUTH: 'none',
        BUSRIDER_EMULATOR_DATA_DIR: cfg.emulatorData,
      },
      stdio: ['ignore', out, out],
      windowsHide: true,
    });
    emulator.on('exit', (code) => { log(`emulator ended (${code})`); patchState({ emulatorPid: null }); });
    log(`emulator ${emulator.pid} on port ${cfg.emulatorPort}`);
  }
  const out = openSync(FILES.app, 'a');
  const extra = [
    ...(cfg.scale ? [`--force-device-scale-factor=${cfg.scale}`] : []),
    // Fluent's transitions and the app's motion end at once: a screenshot right after a click is final.
    ...(cfg.motion ? [] : ['--force-prefers-reduced-motion']),
  ];
  const forge = spawn(process.execPath, ['--require', FORGE_STDIN, FORGE_START, '--', `--remote-debugging-port=${cfg.cdpPort}`, ...CHROMIUM_ARGS, ...extra], {
    cwd: ROOT,
    env: { ...process.env, FORCE_COLOR: '0', ...cfg.env }, // a log without colour codes
    stdio: ['pipe', out, out],
    windowsHide: true,
  });
  log(`forge ${forge.pid}, CDP port ${cfg.cdpPort || 'chosen by Chromium'}`);
  patchState({ runnerPid: process.pid, forgePid: forge.pid, emulatorPid: emulator?.pid ?? null });

  // restart writes "rs" to the control file; forge restarts Electron when it reads it on stdin.
  let offset = 0;
  const watch = setInterval(() => {
    let size;
    try { size = statSync(FILES.control).size; } catch { return; }
    if (size < offset) offset = 0;
    if (size === offset) return;
    const fd = openSync(FILES.control, 'r');
    const buf = Buffer.alloc(size - offset);
    readSync(fd, buf, 0, buf.length, offset);
    closeSync(fd);
    offset = size;
    for (const line of buf.toString('utf8').split(/\r?\n/)) {
      if (line.trim() === 'rs') { log('restart'); forge.stdin.write('rs\n'); }
    }
  }, 300);

  forge.on('exit', (code) => {
    clearInterval(watch);
    log(`forge ended (${code})`);
    if (emulator && emulator.exitCode === null) emulator.kill();
    patchState({ running: false, ready: false, endedAt: new Date().toISOString(), forgePid: null });
    process.exit(0);
  });
}

// ─── down, status and the rest ───────────────────────────────────────────────

async function down({ quiet = false } = {}) {
  const state = readState();
  if (!state) {
    if (!quiet) console.log('Nothing was started here.');
    return;
  }
  const stopped = [];
  if (killTree(state.runnerPid, ['node'])) stopped.push(`runner ${state.runnerPid} and its tree (forge, Vite, Electron, emulator)`);
  if (killTree(state.forgePid, ['node'])) stopped.push(`forge ${state.forgePid}`);
  if (killTree(state.emulatorPid, ['busrider-emulator'])) stopped.push(`emulator ${state.emulatorPid}`);
  // Local brokers created in the window run detached: their pid files are in its data folder.
  const local = state.appData ? path.join(state.appData, 'local') : null;
  if (local && existsSync(local)) {
    for (const folder of readdirSync(local)) {
      try {
        const { pid } = JSON.parse(readFileSync(path.join(local, folder, 'emulator.pid'), 'utf8'));
        if (killTree(pid, ['busrider-emulator'])) stopped.push(`local broker ${folder} (${pid})`);
      } catch { /* no pid file: not running */ }
    }
  }
  patchState({ running: false, ready: false, stoppedAt: new Date().toISOString() });
  const ports = [state.cdpPort, state.emulatorPort].filter(Boolean);
  const deadline = Date.now() + 10_000;
  let open = ports;
  while (open.length && Date.now() < deadline) {
    open = (await Promise.all(ports.map(async (p) => ((await listening(p)) ? p : null)))).filter(Boolean);
    if (open.length) await sleep(300);
  }
  if (quiet) return;
  console.log(stopped.length ? `Stopped ${stopped.join(', ')}.` : 'Nothing was running.');
  console.log(open.length ? `Still listening: port ${open.join(', ')} (another program?).` : `Ports ${ports.join(', ')} closed.`);
}

async function status() {
  const s = readState();
  if (!s) return console.log(`Nothing started yet: ${SHOW} up`);
  const runner = alive(s.runnerPid) && s.running;
  console.log(`${runner ? (s.ready ? 'Running' : 'Starting') : 'Stopped'} (started ${s.startedAt}; features: ${s.options?.features}, account: ${s.options?.account}).`);
  const port = runner ? (activePort(s.appData) ?? s.cdpPort) : s.cdpPort;
  const where = s.options?.window === 'visible' ? 'on screen' : 'off screen';
  console.log(`  Window    ${where}, CDP port ${port}: ${(await appPage(port)) ? 'ready' : 'not answering'}`);
  if (s.emulatorPort) {
    console.log(`  Emulator  port ${s.emulatorPort}: ${(await listening(s.emulatorPort)) ? 'answering' : 'not answering'}`);
    console.log(`            ${connectionString(s.emulatorPort)}`);
  }
  console.log(`  Logs      .ridestack-run/app.log, emulator.log, runner.log`);
  console.log(`  Data      ${s.appData}`);
}

async function restart() {
  const s = readState();
  if (!s?.running || !alive(s.runnerPid)) fail(`Not running: ${SHOW} up`);
  const old = await appPage(activePort(s.appData) ?? s.cdpPort);
  appendFileSync(FILES.control, 'rs\n');
  let port = null;
  try {
    // The new Electron takes a new port (asked for 0) and writes it in the data folder.
    await waitFor('the new window', async () => {
      port = activePort(s.appData);
      const page = await appPage(port);
      return page !== null && page.id !== old?.id;
    }, 120_000);
    patchState({ cdpPort: port });
    cdp(['--port', String(port), 'ready']);
  } catch (e) {
    fail(`${e.message}\n\nEnd of .ridestack-run/app.log:\n${tail(FILES.app, 30)}`);
  }
  console.log('Main restarted: the window is back on the start page.');
}

function connect() {
  const s = readState();
  if (!s?.running || !s.emulatorPort) fail(`No emulator running: ${SHOW} up`);
  try {
    cdp(['--port', String(activePort(s.appData) ?? s.cdpPort), 'fill', 'input', connectionString(s.emulatorPort),
      'click', 'text=Connect without saving', 'wait', '[aria-label=Entities]', '--timeout', '30000', 'wait', 'text*=Counts updated']);
  } catch {
    fail('Could not connect from the start page (is a tab already connected? read the output above).');
  }
}

function seed(args) {
  const s = readState();
  if (!s?.running || !s.emulatorPort) fail(`No emulator running: ${SHOW} up`);
  const r = spawnSync(process.execPath, [SEED, String(s.emulatorPort), args[0] ?? '40'], { cwd: ROOT, stdio: 'inherit', windowsHide: true });
  process.exit(r.status ?? 1);
}

function logs(args) {
  const name = args[0] ?? 'app';
  if (!['app', 'emulator', 'runner'].includes(name)) fail('logs app|emulator|runner [lines]');
  console.log(tail(FILES[name], Number(args[1] ?? 40)));
}

const [command, ...rest] = process.argv.slice(2);
const commands = { up: () => up(rest), run, down: () => down(), status, restart, connect, seed: () => seed(rest), logs: () => logs(rest) };
if (!commands[command]) fail(`Commands: up, down, status, restart, connect, seed, logs. Read the header of ${SHOW.slice(5)}.`);
await commands[command]();
