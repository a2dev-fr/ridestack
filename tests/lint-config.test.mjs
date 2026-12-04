import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';

const eslint = new ESLint({ cwd: fileURLToPath(new URL('..', import.meta.url)) });

test('flat config keeps the renderer and IPC registration boundaries', async () => {
  for (const [filePath, code, expected] of [
    ['src/renderer/components/BoundaryProbe.ts', 'window.electronAPI.connect();', 1],
    ['src/main/ipc/boundaryProbe.ts', 'ipcMain.handle("probe", () => {}); ipcMain.on("probe", () => {});', 2],
    ['src/renderer/electronApi.ts', 'window.electronAPI.connect();', 0],
    ['src/main/ipc/handle.ts', 'ipcMain.handle("probe", () => {}); ipcMain.on("probe", () => {});', 0],
  ]) {
    const [result] = await eslint.lintText(code, { filePath });
    assert.equal(result.messages.filter((m) => m.ruleId === 'no-restricted-properties').length, expected, filePath);
  }
});

test('flat config keeps established Hook rules and surfaces compiler diagnostics', async () => {
  const config = await eslint.calculateConfigForFile('src/renderer/components/BoundaryProbe.tsx');
  assert.equal(config.rules['react-hooks/rules-of-hooks'][0], 2);
  assert.equal(config.rules['react-hooks/exhaustive-deps'][0], 1);
  assert.equal(config.rules['react-hooks/refs'][0], 1);
  assert.equal(config.rules['import-x/no-unresolved'][0], 2);
});
