// Storage Explorer's channels (feature storageExplorer): each takes the tab's session id first and
// goes to that tab's StorageService. Writes go through the tab's environment rules (writableStorage),
// a SAS too: on a read-only connection it can only read and list, for an hour at most. The window
// never names a local file: uploads are picked in main's own dialog or sent as bytes.
import { BrowserWindow, dialog } from 'electron';
import path from 'node:path';
import { handle, listen } from './handle';
import { sessionOf } from '../brokers/session';
import { BrokerError, toMainError } from '../brokers/engine/errors';
import { connectionsStore } from '../services/ConnectionsStore';
import { allows, lockedMessage, type WriteAction } from '../../shared/environmentRules';
import type {
  StorageContentSearchRequest,
  StorageEntityInput,
  StorageSasRequest,
  StorageSaveBlobInput,
  StorageSearchFilter,
  StorageUploadFile,
} from '../../shared/types';
import type { StorageService } from '../storage/StorageService';

function storageOf(sessionId: string): StorageService {
  return sessionOf(sessionId).requireStorage();
}

function writableStorage(sessionId: string, action: WriteAction): StorageService {
  const session = sessionOf(sessionId);
  const service = session.requireStorage();
  const { rules, environment } = connectionsStore.rulesFor(session.savedId);
  if (!allows(rules.allow, action)) throw new BrokerError(lockedMessage(environment?.name), 'refused');
  return service;
}

function windowOf(sender: Electron.WebContents): BrowserWindow | undefined {
  return BrowserWindow.fromWebContents(sender) ?? BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
}

function text(v: unknown, what: string): string {
  if (typeof v !== 'string' || !v) throw new BrokerError(`${what} is missing.`, 'bug');
  return v;
}

export function registerStorageIpc(): void {
  handle('storage:accountInfo', (_e, sessionId: string) => storageOf(sessionId).getAccountInfo());
  handle('storage:listContainers', (_e, sessionId: string) => storageOf(sessionId).listContainers());
  handle('storage:createContainer', (_e, sessionId: string, name: string, publicAccess?: 'none' | 'blob' | 'container') =>
    writableStorage(sessionId, 'manage').createContainer(text(name, 'The name'), publicAccess),
  );
  handle('storage:deleteContainer', (_e, sessionId: string, name: string) =>
    writableStorage(sessionId, 'manage').deleteContainer(text(name, 'The name')),
  );
  handle(
    'storage:listBlobsHierarchy',
    (_e, sessionId: string, container: string, prefix: string, continuationToken?: string, maxResults?: number) =>
      storageOf(sessionId).listBlobsHierarchy(text(container, 'The container'), typeof prefix === 'string' ? prefix : '', continuationToken, maxResults),
  );

  handle('storage:searchBlobs', async (e, sessionId: string, requestId: string, filter: StorageSearchFilter) => {
    const wc = e.sender;
    const service = storageOf(sessionId);
    try {
      const { cancelled, truncated } = await service.searchBlobs(
        requestId,
        filter,
        (items) => {
          if (!wc.isDestroyed()) wc.send('storage:search:batch', { requestId, items });
        },
        (progress) => {
          if (!wc.isDestroyed()) wc.send('storage:search:progress', progress);
        },
      );
      if (!wc.isDestroyed()) wc.send('storage:search:end', { requestId, cancelled, truncated });
    } catch (err) {
      const failure = toMainError(err, 'storage:searchBlobs', 'storage').toDto();
      if (!wc.isDestroyed()) wc.send('storage:search:end', { requestId, failure });
    }
  });

  listen('storage:search:cancel', (_e, sessionId: string, requestId: string) => {
    try {
      storageOf(sessionId).cancelSearch(requestId);
    } catch {
      // Tab already disconnected.
    }
  });

  handle('storage:searchContent', async (e, sessionId: string, requestId: string, req: StorageContentSearchRequest) => {
    const wc = e.sender;
    const service = storageOf(sessionId);
    try {
      const { cancelled, truncated } = await service.searchContent(
        requestId,
        req,
        (items) => {
          if (!wc.isDestroyed()) wc.send('storage:contentSearch:batch', { requestId, items });
        },
        (progress) => {
          if (!wc.isDestroyed()) wc.send('storage:contentSearch:progress', progress);
        },
      );
      if (!wc.isDestroyed()) wc.send('storage:contentSearch:end', { requestId, cancelled, truncated });
    } catch (err) {
      const failure = toMainError(err, 'storage:searchContent', 'storage').toDto();
      if (!wc.isDestroyed()) wc.send('storage:contentSearch:end', { requestId, failure });
    }
  });

  listen('storage:contentSearch:cancel', (_e, sessionId: string, requestId: string) => {
    try {
      storageOf(sessionId).cancelSearch(requestId);
    } catch {
      // Tab already disconnected.
    }
  });

  handle('storage:previewBlob', (_e, sessionId: string, container: string, name: string, snapshot?: string) =>
    storageOf(sessionId).previewBlob(text(container, 'The container'), text(name, 'The blob'), typeof snapshot === 'string' && snapshot ? snapshot : undefined),
  );

  handle('storage:saveBlob', (_e, sessionId: string, input: StorageSaveBlobInput) =>
    writableStorage(sessionId, 'send').saveBlob(input),
  );

  handle('storage:setBlobMetadata', (_e, sessionId: string, container: string, name: string, metadata: Record<string, string>, etag?: string) =>
    writableStorage(sessionId, 'send').setBlobMetadata(text(container, 'The container'), text(name, 'The blob'), metadata, etag),
  );

  handle('storage:pickAndUpload', async (e, sessionId: string, container: string, prefix: string, overwrite: boolean) => {
    const service = writableStorage(sessionId, 'send');
    const win = windowOf(e.sender);
    const res = win
      ? await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] })
      : await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'] });
    if (res.canceled || res.filePaths.length === 0) return { uploaded: [], canceled: true, existing: [] };
    return service.uploadPaths(text(container, 'The container'), typeof prefix === 'string' ? prefix : '', res.filePaths, overwrite === true);
  });

  handle('storage:uploadData', (_e, sessionId: string, container: string, prefix: string, files: StorageUploadFile[], overwrite: boolean) => {
    if (!Array.isArray(files)) throw new BrokerError('No files to upload.', 'bug');
    return writableStorage(sessionId, 'send').uploadData(text(container, 'The container'), typeof prefix === 'string' ? prefix : '', files, overwrite === true);
  });

  handle('storage:downloadBlob', async (e, sessionId: string, container: string, name: string, snapshot?: string) => {
    const service = storageOf(sessionId);
    const win = windowOf(e.sender);
    const baseName = path.posix.basename(text(name, 'The blob'));
    const res = win ? await dialog.showSaveDialog(win, { defaultPath: baseName }) : await dialog.showSaveDialog({ defaultPath: baseName });
    if (res.canceled || !res.filePath) return { canceled: true };
    await service.downloadBlobToFile(text(container, 'The container'), name, res.filePath, typeof snapshot === 'string' && snapshot ? snapshot : undefined);
    return { canceled: false, filePath: res.filePath };
  });

  handle('storage:deleteBlobs', (_e, sessionId: string, container: string, names: string[]) => {
    if (!Array.isArray(names)) throw new BrokerError('No blobs to delete.', 'bug');
    return writableStorage(sessionId, 'change').deleteBlobs(text(container, 'The container'), names.filter((n) => typeof n === 'string'));
  });

  handle('storage:listVersions', (_e, sessionId: string, container: string, name: string) =>
    storageOf(sessionId).listVersions(text(container, 'The container'), text(name, 'The blob')),
  );

  handle('storage:restoreVersion', (_e, sessionId: string, container: string, name: string, snapshot: string, etag: string) =>
    writableStorage(sessionId, 'change').restoreVersion(text(container, 'The container'), text(name, 'The blob'), text(snapshot, 'The snapshot'), text(etag, 'The ETag')),
  );

  // A SAS is a credential: on a read-only connection it may only read and list, for an hour.
  handle('storage:generateSas', (_e, sessionId: string, req: StorageSasRequest) => {
    const session = sessionOf(sessionId);
    const { rules, environment } = connectionsStore.rulesFor(session.savedId);
    return session.requireStorage().generateSasUrl(req, { readOnly: !allows(rules.allow, 'send'), environment: environment?.name });
  });

  handle('storage:listTables', (_e, sessionId: string) => storageOf(sessionId).listTables());
  handle('storage:createTable', (_e, sessionId: string, name: string) =>
    writableStorage(sessionId, 'manage').createTable(text(name, 'The name')),
  );
  handle('storage:deleteTable', (_e, sessionId: string, name: string) =>
    writableStorage(sessionId, 'manage').deleteTable(text(name, 'The name')),
  );
  handle(
    'storage:queryTable',
    (_e, sessionId: string, table: string, filter?: string, continuationToken?: string, pageSize?: number) =>
      storageOf(sessionId).queryTable(text(table, 'The table'), filter, continuationToken, pageSize),
  );
  handle('storage:createTableEntity', (_e, sessionId: string, table: string, entity: StorageEntityInput) =>
    writableStorage(sessionId, 'send').createTableEntity(text(table, 'The table'), entity),
  );
  handle('storage:updateTableEntity', (_e, sessionId: string, table: string, entity: StorageEntityInput, etag: string) =>
    writableStorage(sessionId, 'change').updateTableEntity(text(table, 'The table'), entity, text(etag, 'The ETag')),
  );
  handle('storage:deleteTableEntity', (_e, sessionId: string, table: string, partitionKey: string, rowKey: string, etag?: string) =>
    writableStorage(sessionId, 'change').deleteTableEntity(text(table, 'The table'), String(partitionKey), String(rowKey), etag),
  );
}
