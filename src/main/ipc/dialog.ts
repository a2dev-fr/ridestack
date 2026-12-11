import { dialog, BrowserWindow } from 'electron';
import { handle } from './handle';
import { readFile, writeFile } from 'node:fs/promises';

export function registerDialogIpc(): void {
  handle('dialog:open', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const result = await dialog.showOpenDialog(win, {
      filters: [{ name: 'JSON Files', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths[0]) {
      return { canceled: true };
    }
    const content = await readFile(result.filePaths[0], 'utf-8');
    return { canceled: false, filePath: result.filePaths[0], content };
  });

  handle('dialog:save', async (_e, defaultName: string, content: string) => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const result = await dialog.showSaveDialog(win, {
      defaultPath: defaultName,
      // The file's kind from the name asked (the SQL explorer exports CSV and SQL too).
      filters: /\.csv$/i.test(defaultName)
        ? [{ name: 'CSV Files', extensions: ['csv'] }]
        : /\.sql$/i.test(defaultName)
          ? [{ name: 'SQL Files', extensions: ['sql'] }]
          : [{ name: 'JSON Files', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) {
      return { canceled: true };
    }
    await writeFile(result.filePath, content, 'utf-8');
    return { canceled: false, filePath: result.filePath };
  });
}
