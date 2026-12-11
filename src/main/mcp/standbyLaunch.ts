// The assistant on standby's one command (17A): Open in Windows Terminal starts it, visible, in
// the folder the user chose, detached from Ridestack (Ridestack never drives it); Add to Claude
// Code registers Ridestack in Claude Code's user settings, as "ridestack", with the relay's
// --channel (its stand-in answer then declares Claude Code's channels).
import { execFile, spawn } from 'node:child_process';
import { lstatSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { StandbyAddResult, StandbyClient } from '../../shared/types';
import { standbyOptions } from './settings';
import { standbyCommands } from './standby';

/** The folder the assistant starts in: the one chosen, or the user's own. */
export function standbyFolder(): string {
  return standbyOptions().folder ?? homedir();
}

/** A folder Ridestack may start a terminal in: it exists, and its path quotes cleanly. */
export function checkFolder(folder: string): string {
  if (!folder || folder.includes('"') || /[\r\n]/.test(folder)) throw new Error('This folder can’t be used.');
  let dir = false;
  try {
    dir = statSync(folder).isDirectory();
  } catch {
    dir = false;
  }
  if (!dir) throw new Error('This folder doesn’t exist any more: choose another.');
  return folder;
}

/**
 * The PATH a new terminal would have (machine, then user, then what this process added), so a
 * program installed after Ridestack started (Claude Code, Codex…) is found: a terminal Ridestack
 * opens would otherwise keep Ridestack's own, older PATH.
 */
const REFRESH_PATH =
  "$seen = @{}; $dirs = foreach ($d in (@([Environment]::GetEnvironmentVariable('Path', 'Machine'), [Environment]::GetEnvironmentVariable('Path', 'User'), $env:Path) -join ';') -split ';') { if ($d -and -not $seen.ContainsKey($d)) { $seen[$d] = $true; $d } }; $env:Path = $dirs -join ';'";

/** PowerShell shows the command, then runs it; base64 so no quote of it is read twice. */
function encoded(command: string): string {
  const script = `${REFRESH_PATH}; Write-Host '> ${command.replace(/'/g, "''")}' -ForegroundColor DarkGray; ${command}`;
  return Buffer.from(script, 'utf16le').toString('base64');
}

/** Is there a file (or an app execution alias, which can be seen but not opened) at that path? */
function isThere(file: string): boolean {
  try {
    lstatSync(file);
    return true;
  } catch {
    return false;
  }
}

/** PowerShell 7 (pwsh.exe) when it is installed, else Windows PowerShell 5.1 (powershell.exe, always there). */
async function powershellExe(): Promise<string> {
  const found = await run('where.exe', ['pwsh.exe']);
  const onPath = found.ok ? found.out.split(/\r?\n/)[0]?.trim() : '';
  if (onPath) return onPath;
  // Not on this process's PATH (installed since Ridestack started): where it installs.
  const programs = process.env.ProgramFiles ?? 'C:\\Program Files';
  const local = process.env.LOCALAPPDATA ?? path.join(homedir(), 'AppData', 'Local');
  const known = [path.join(programs, 'PowerShell', '7', 'pwsh.exe'), path.join(local, 'Microsoft', 'WindowsApps', 'pwsh.exe')];
  return known.find(isThere) ?? 'powershell.exe';
}

/** Opens Windows Terminal (else a console) in the folder, running the client's one command. */
export async function openStandbyTerminal(client: StandbyClient): Promise<void> {
  if (process.platform !== 'win32') throw new Error('Open in Windows Terminal is for Windows: copy the command into your terminal.');
  const folder = checkFolder(standbyFolder());
  const b64 = encoded(standbyCommands()[client]);
  const shell = await powershellExe();
  const started = await new Promise<boolean>((resolve) => {
    const child = spawn('wt.exe', ['-w', 'new', '-d', folder, '--title', 'Ridestack standby', shell, '-NoExit', '-NoLogo', '-EncodedCommand', b64], {
      detached: true,
      stdio: 'ignore',
    });
    child.once('error', () => resolve(false));
    child.once('spawn', () => {
      child.unref();
      resolve(true);
    });
  });
  if (started) return;
  // No Windows Terminal: a console window of its own.
  await new Promise<void>((resolve, reject) => {
    const child = spawn('cmd.exe', ['/d', '/s', '/c', `start "Ridestack standby" /D "${folder}" "${shell}" -NoExit -NoLogo -EncodedCommand ${b64}`], {
      detached: true,
      stdio: 'ignore',
      windowsVerbatimArguments: true,
    });
    child.once('error', (err) => reject(new Error(`Ridestack couldn’t open a terminal: ${err.message}`)));
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

function run(file: string, args: string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: 30_000, windowsHide: true }, (err, stdout, stderr) => resolve({ ok: !err, out: `${stdout}${stderr}`.trim() }));
  });
}

/** Claude Code's own executable (its native install), never a script a shell would run. */
async function claudeExe(): Promise<string | null> {
  if (process.platform !== 'win32') {
    const r = await run('which', ['claude']);
    return r.ok && r.out ? r.out.split(/\r?\n/)[0] : null;
  }
  const r = await run('where.exe', ['claude']);
  const onPath = r.ok ? r.out.split(/\r?\n/).find((line) => /\.exe$/i.test(line.trim()))?.trim() : undefined;
  if (onPath) return onPath;
  // Not on this process's PATH (installed since Ridestack started): where its installers put it.
  const local = process.env.LOCALAPPDATA ?? path.join(homedir(), 'AppData', 'Local');
  const known = [path.join(homedir(), '.local', 'bin', 'claude.exe'), path.join(local, 'Microsoft', 'WinGet', 'Links', 'claude.exe')];
  return known.find(isThere) ?? null;
}

const quote = (s: string): string => (/[\s"]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s);

/** Registers Ridestack in Claude Code (user scope), replacing an entry named ridestack. */
export async function addToClaudeCode(relay: { path: string; args: string[] }): Promise<StandbyAddResult> {
  const args = ['mcp', 'add', '-s', 'user', 'ridestack', '--', relay.path, ...relay.args, '--channel'];
  const command = ['claude', ...args].map(quote).join(' ');
  const exe = await claudeExe();
  if (!exe) {
    return { added: false, command, message: 'Ridestack didn’t find Claude Code’s program (claude.exe): run this command in a terminal.' };
  }
  await run(exe, ['mcp', 'remove', 'ridestack', '-s', 'user']);
  const r = await run(exe, args);
  if (!r.ok) return { added: false, command, message: `Claude Code refused: ${r.out.slice(0, 300) || 'no reason given'}. Run this command in a terminal.` };
  return { added: true, command, message: 'Ridestack is in Claude Code’s user settings, as "ridestack".' };
}
