import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type {
  SqlAssistantEvent,
  GraphqlEvent,
  GraphqlAssistantEvent,
  AccountState,
  CrashRecord,
  EntityNode,
  EntraState,
  IElectronAPI,
  LocalBrokerStatus,
  LocalSetupProgress,
  PurgeProgress,
  TrayCommand,
  MessageStreamBatch,
  MessageStreamCounts,
  MessageStreamEnd,
  McpActivityEntry,
  McpStatus,
  StorageBlobItem,
  StorageContentMatch,
  StorageContentSearchProgress,
  StorageSearchEnd,
  StorageSearchProgress,
  UpdateStatus,
} from '../shared/types';
import { decodeIpcError, stripIpcPrefix, type AppErrorDto } from '../shared/errors';

/** A failed invoke as the text to show and, when main classified it, the error itself. */
function invokeFailure(err: unknown): { error: string; failure?: AppErrorDto } {
  const message = (err as Error)?.message ?? String(err);
  const failure = decodeIpcError(message) ?? undefined;
  return { error: failure?.message ?? stripIpcPrefix(message), failure };
}

/**
 * Subscribes to a listing streamed as `<channel>:batch` events, ended by
 * `<channel>:end`. Returns a function that stops listening.
 */
function subscribeToListing<T>(
  invokeChannel: string,
  channel: string,
  args: unknown[],
  requestId: string,
  onBatch: (items: T[]) => void,
  onEnd: (error?: string, failure?: AppErrorDto) => void,
): () => void {
  const batchChannel = `${channel}:batch`;
  const endChannel = `${channel}:end`;
  const onBatchEvent = (_: IpcRendererEvent, payload: { requestId: string; items: T[] }): void => {
    if (payload.requestId === requestId) onBatch(payload.items);
  };
  let ended = false;
  const finish = (error?: string, failure?: AppErrorDto): void => {
    if (ended) return;
    ended = true;
    cleanup();
    onEnd(error, failure);
  };
  const cleanup = (): void => {
    ipcRenderer.off(batchChannel, onBatchEvent);
    ipcRenderer.off(endChannel, wrappedEnd);
  };
  const wrappedEnd = (_: IpcRendererEvent, payload: { requestId: string; error?: string; failure?: AppErrorDto }): void => {
    if (payload.requestId !== requestId) return;
    finish(payload.error, payload.failure);
  };
  ipcRenderer.on(batchChannel, onBatchEvent);
  ipcRenderer.on(endChannel, wrappedEnd);
  ipcRenderer.invoke(invokeChannel, ...args).catch((err: unknown) => {
    const { error, failure } = invokeFailure(err);
    finish(error, failure);
  });
  return () => finish();
}

const api: IElectronAPI = {
  connectSaved: (id, sessionId) => ipcRenderer.invoke('conn:connect', id, sessionId),
  connectOnce: (secret, sessionId) => ipcRenderer.invoke('conn:connectOnce', secret, sessionId),
  probeConnection: (amqpUrl) => ipcRenderer.invoke('conn:probe', amqpUrl),
  openBrokerConsole: (sessionId) => ipcRenderer.invoke('conn:openConsole', sessionId),
  checkConnection: (step, secret, savedId) => ipcRenderer.invoke('conn:check', step, secret, savedId),
  // Broker calls: the connection tab's session id comes first.
  disconnect: (sid) => ipcRenderer.invoke('broker:disconnect', sid),
  streamEntities: (sid, requestId, section, onBatch, onEnd) =>
    subscribeToListing<EntityNode>(
      'broker:streamEntities',
      'broker:entities',
      [sid, requestId, section],
      requestId,
      onBatch,
      onEnd,
    ),
  listChildren: (sid, parent) => ipcRenderer.invoke('broker:listChildren', sid, parent),
  getEntity: (sid, id) => ipcRenderer.invoke('broker:getEntity', sid, id),
  resolveEntity: (sid, kind, name) => ipcRenderer.invoke('broker:resolveEntity', sid, kind, name),
  getEntityProperties: (sid, id) => ipcRenderer.invoke('broker:getEntityProperties', sid, id),
  peekMessages: (sid, target, count, opts) => ipcRenderer.invoke('broker:peekMessages', sid, target, count, opts),
  warmEntity: (sid, id) => ipcRenderer.invoke('broker:warmEntity', sid, id),
  streamMessages: (sid, requestId, target, opts, handlers) => {
    let ended = false;
    const onBatchEvent = (_: IpcRendererEvent, payload: MessageStreamBatch): void => {
      if (payload.requestId === requestId)
        handlers.onBatch({ items: payload.items, phase: payload.phase, next: payload.next });
    };
    const onCountsEvent = (_: IpcRendererEvent, payload: MessageStreamCounts): void => {
      if (payload.requestId === requestId) handlers.onCounts(payload.entity);
    };
    const onEndEvent = (_: IpcRendererEvent, payload: MessageStreamEnd): void => {
      if (payload.requestId !== requestId) return;
      finish({
        error: payload.error,
        failure: payload.failure,
        cancelled: payload.cancelled,
        drained: payload.drained,
      });
    };
    const cleanup = (): void => {
      ipcRenderer.off('broker:messages:batch', onBatchEvent);
      ipcRenderer.off('broker:messages:counts', onCountsEvent);
      ipcRenderer.off('broker:messages:end', onEndEvent);
    };
    const finish = (end: { error?: string; failure?: AppErrorDto; cancelled?: boolean; drained?: boolean }): void => {
      if (ended) return;
      ended = true;
      cleanup();
      handlers.onEnd(end);
    };
    ipcRenderer.on('broker:messages:batch', onBatchEvent);
    ipcRenderer.on('broker:messages:counts', onCountsEvent);
    ipcRenderer.on('broker:messages:end', onEndEvent);
    ipcRenderer.invoke('broker:streamMessages', sid, requestId, target, opts).catch((err: unknown) => {
      finish(invokeFailure(err));
    });
    return () => {
      // Cancel the main-side stream, then detach listeners synchronously so
      // batches already in flight are dropped at the preload boundary.
      ipcRenderer.send('broker:messages:cancel', sid, requestId);
      finish({ cancelled: true });
    };
  },
  sendMessage: (sid, req) => ipcRenderer.invoke('broker:sendMessage', sid, req),
  sendMessages: (sid, destination, messages) => ipcRenderer.invoke('broker:sendMessages', sid, destination, messages),
  scheduleMessage: (sid, req, at) => ipcRenderer.invoke('broker:scheduleMessage', sid, req, at),
  composerLibrary: (sid) => ipcRenderer.invoke('composer:library', sid),
  composerRecordSent: (sid, entry) => ipcRenderer.invoke('composer:recordSent', sid, entry),
  composerSaveTemplate: (sid, entry) => ipcRenderer.invoke('composer:saveTemplate', sid, entry),
  composerDeleteTemplate: (sid, id) => ipcRenderer.invoke('composer:deleteTemplate', sid, id),
  clearComposerLibrary: () => ipcRenderer.invoke('composer:clear'),
  messageAction: (sid, req) => ipcRenderer.invoke('broker:messageAction', sid, req),
  getEntityConfig: (sid, id) => ipcRenderer.invoke('broker:getEntityConfig', sid, id),
  createEntity: (sid, config) => ipcRenderer.invoke('broker:createEntity', sid, config),
  updateEntity: (sid, config) => ipcRenderer.invoke('broker:updateEntity', sid, config),
  deleteEntity: (sid, id) => ipcRenderer.invoke('broker:deleteEntity', sid, id),
  changePinnedQueues: (sid, change, savedId) => ipcRenderer.invoke('broker:changePinnedQueues', sid, change, savedId),
  getRates: (sid, id, periodSeconds) => ipcRenderer.invoke('broker:getRates', sid, id, periodSeconds),
  listRules: (sid, subscription) => ipcRenderer.invoke('broker:listRules', sid, subscription),
  createRule: (sid, subscription, rule) => ipcRenderer.invoke('broker:createRule', sid, subscription, rule),
  updateRule: (sid, subscription, rule) => ipcRenderer.invoke('broker:updateRule', sid, subscription, rule),
  deleteRule: (sid, subscription, ruleName) => ipcRenderer.invoke('broker:deleteRule', sid, subscription, ruleName),
  listBindings: (sid, entity) => ipcRenderer.invoke('broker:listBindings', sid, entity),
  createBinding: (sid, binding) => ipcRenderer.invoke('broker:createBinding', sid, binding),
  deleteBinding: (sid, binding) => ipcRenderer.invoke('broker:deleteBinding', sid, binding),
  exportNamespace: (sid) => ipcRenderer.invoke('broker:exportNamespace', sid),
  importNamespace: (sid, data) => ipcRenderer.invoke('broker:importNamespace', sid, data),
  purge: (sid, target, deadLetter, range, transfer) =>
    ipcRenderer.invoke('broker:purge', sid, target, deadLetter, range, transfer),
  onPurgeProgress: (sid, callback: (progress: PurgeProgress) => void) => {
    // Every tab's progress comes on one channel: keep this tab's.
    const handler = (_: IpcRendererEvent, payload: { sessionId: string; progress: PurgeProgress }): void => {
      if (payload.sessionId === sid) callback(payload.progress);
    };
    ipcRenderer.on('broker:operation:progress', handler);
    return () => {
      ipcRenderer.off('broker:operation:progress', handler);
    };
  },
  cancelPurge: (sid) => {
    ipcRenderer.send('broker:operation:cancel', sid);
  },
  showOpenDialog: () => ipcRenderer.invoke('dialog:open'),
  showSaveDialog: (defaultName, content) => ipcRenderer.invoke('dialog:save', defaultName, content),
  gqlDraft: (input) => ipcRenderer.invoke('gql:draft', input),
  gqlDraftUpdate: (draftId, patch) => ipcRenderer.invoke('gql:draftUpdate', draftId, patch),
  gqlProbe: (draftId) => ipcRenderer.invoke('gql:probe', draftId),
  gqlDraftDrop: (draftId) => ipcRenderer.invoke('gql:draftDrop', draftId),
  gqlConnectDraft: (draftId, sessionId) => ipcRenderer.invoke('gql:connectDraft', draftId, sessionId),
  gqlInfo: (sid) => ipcRenderer.invoke('gql:info', sid),
  gqlSchema: (sid) => ipcRenderer.invoke('gql:schema', sid),
  gqlSchemaFromFile: (sid) => ipcRenderer.invoke('gql:schemaFromFile', sid),
  gqlSchemaFromUrl: (sid, url) => ipcRenderer.invoke('gql:schemaFromUrl', sid, url),
  gqlRun: (sid, req) => ipcRenderer.invoke('gql:run', sid, req),
  gqlCancel: (sid, runId) => ipcRenderer.invoke('gql:cancel', sid, runId),
  gqlExchanges: (sid) => ipcRenderer.invoke('gql:exchanges', sid),
  gqlClearExchanges: (sid) => ipcRenderer.invoke('gql:clearExchanges', sid),
  gqlTabRules: (sid) => ipcRenderer.invoke('gql:tabRules', sid),
  gqlRunOn: (sid, twinId, req) => ipcRenderer.invoke('gql:runOn', sid, twinId, req),
  gqlSetTwins: (sid, twinIds) => ipcRenderer.invoke('gql:setTwins', sid, twinIds),
  gqlJournal: (sid) => ipcRenderer.invoke('gql:journal', sid),
  gqlLibrary: (sid) => ipcRenderer.invoke('gql:library', sid),
  gqlSaveOperation: (sid, op) => ipcRenderer.invoke('gql:saveOperation', sid, op),
  gqlDeleteOperation: (sid, id) => ipcRenderer.invoke('gql:deleteOperation', sid, id),
  gqlClearHistory: (sid) => ipcRenderer.invoke('gql:clearHistory', sid),
  gqlKeepAnswers: (sid, on) => ipcRenderer.invoke('gql:keepAnswers', sid, on),
  gqlSetValues: (sid, values) => ipcRenderer.invoke('gql:setValues', sid, values),
  gqlOAuthSignIn: (sid) => ipcRenderer.invoke('gql:oauthSignIn', sid),
  gqlDraftOAuthSignIn: (draftId) => ipcRenderer.invoke('gql:draftOAuthSignIn', draftId),
  gqlRules: () => ipcRenderer.invoke('gql:rules'),
  gqlSaveRules: (environmentId, rules) => ipcRenderer.invoke('gql:saveRules', environmentId, rules),
  gqlLiveStart: (sid, req) => ipcRenderer.invoke('gql:liveStart', sid, req),
  gqlLiveStop: (sid, liveId) => ipcRenderer.invoke('gql:liveStop', sid, liveId),
  gqlLivePlan: (sid) => ipcRenderer.invoke('gql:livePlan', sid),
  gqlSettings: (sid) => ipcRenderer.invoke('gql:settings', sid),
  gqlSaveSettings: (sid, settings) => ipcRenderer.invoke('gql:saveSettings', sid, settings),
  gqlPickFile: (sid) => ipcRenderer.invoke('gql:pickFile', sid),
  gqlTrusted: (sid) => ipcRenderer.invoke('gql:trusted', sid),
  gqlLoadManifest: (sid) => ipcRenderer.invoke('gql:loadManifest', sid),
  gqlSetTrusted: (sid, patch) => ipcRenderer.invoke('gql:setTrusted', sid, patch),
  gqlOpenTrace: (sid, trace) => ipcRenderer.invoke('gql:openTrace', sid, trace),
  gqlCoverage: (sid) => ipcRenderer.invoke('gql:coverage', sid),
  gqlResetCoverage: (sid) => ipcRenderer.invoke('gql:resetCoverage', sid),
  gqlHideTour: (sid, hidden) => ipcRenderer.invoke('gql:hideTour', sid, hidden),
  gqlSchemaChanges: (sid) => ipcRenderer.invoke('gql:schemaChanges', sid),
  gqlCompareTwin: (sid, twinId) => ipcRenderer.invoke('gql:compareTwin', sid, twinId),
  gqlBorrowSchema: (sid, twinId) => ipcRenderer.invoke('gql:borrowSchema', sid, twinId),
  gqlRegistry: (sid) => ipcRenderer.invoke('gql:registry', sid),
  gqlSetRegistry: (sid, input) => ipcRenderer.invoke('gql:setRegistry', sid, input),
  gqlDropRegistry: (sid) => ipcRenderer.invoke('gql:dropRegistry', sid),
  gqlSchemaFromRegistry: (sid) => ipcRenderer.invoke('gql:schemaFromRegistry', sid),
  gqlRegistryChanges: (sid) => ipcRenderer.invoke('gql:registryChanges', sid),
  gqlRegistryUsage: (sid, type, fields) => ipcRenderer.invoke('gql:registryUsage', sid, type, fields),
  gqlUseRegistryClients: (sid) => ipcRenderer.invoke('gql:useRegistryClients', sid),
  gqlTableFor: (sid, type) => ipcRenderer.invoke('gql:tableFor', sid, type),
  gqlAssistantTake: (sid) => ipcRenderer.invoke('gql:assistantTake', sid),
  gqlSendToStandby: (sid, req) => ipcRenderer.invoke('gql:sendToStandby', sid, req),
  gqlBridgeDestinations: (connectionId) => ipcRenderer.invoke('gql:bridgeDestinations', connectionId),
  gqlTripSend: (connectionId, kind, name, body, confirmName) => ipcRenderer.invoke('gql:tripSend', connectionId, kind, name, body, confirmName),
  onGqlAssistant: (callback) => {
    const handler = (_e: IpcRendererEvent, event: GraphqlAssistantEvent): void => callback(event);
    ipcRenderer.on('gql:assistant', handler);
    return () => {
      ipcRenderer.off('gql:assistant', handler);
    };
  },
  onGqlEvent: (callback) => {
    const handler = (_e: IpcRendererEvent, event: GraphqlEvent): void => callback(event);
    ipcRenderer.on('gql:event', handler);
    return () => {
      ipcRenderer.off('gql:event', handler);
    };
  },
  sqlCheck: (secret, savedId) => ipcRenderer.invoke('sql:check', secret, savedId),
  sqlDiscoverDatabases: (secret) => ipcRenderer.invoke('sql:discoverDatabases', secret),
  sqlWindowsAccounts: () => ipcRenderer.invoke('sql:windowsAccounts'),
  sqlInfo: (sid) => ipcRenderer.invoke('sql:info', sid),
  sqlDatabases: (sid) => ipcRenderer.invoke('sql:databases', sid),
  sqlObjects: (sid, database) => ipcRenderer.invoke('sql:objects', sid, database),
  sqlTable: (sid, database, schema, name) => ipcRenderer.invoke('sql:table', sid, database, schema, name),
  sqlDdl: (sid, database, schema, name, kind) => ipcRenderer.invoke('sql:ddl', sid, database, schema, name, kind),
  sqlPage: (sid, req) => ipcRenderer.invoke('sql:page', sid, req),
  sqlRow: (sid, req, cursor) => ipcRenderer.invoke('sql:row', sid, req, cursor),
  sqlPlan: (sid, req) => ipcRenderer.invoke('sql:plan', sid, req),
  sqlCount: (sid, req) => ipcRenderer.invoke('sql:count', sid, req),
  sqlSearch: (sid, database, text) => ipcRenderer.invoke('sql:search', sid, database, text),
  sqlRun: (sid, req) => ipcRenderer.invoke('sql:run', sid, req),
  sqlRunningSession: (sid, runId) => ipcRenderer.invoke('sql:runningSession', sid, runId),
  sqlCancel: (sid, runId) => ipcRenderer.invoke('sql:cancel', sid, runId),
  sqlOp: (sid, opId, method, args) => ipcRenderer.invoke('sql:op', sid, opId, method, args),
  sqlCatalog: (sid, database) => ipcRenderer.invoke('sql:catalog', sid, database),
  sqlDescribe: (sid, database, text) => ipcRenderer.invoke('sql:describe', sid, database, text),
  sqlQueryDrafts: (savedId) => ipcRenderer.invoke('sql:queryDrafts', savedId),
  sqlSaveQueryDrafts: (savedId, drafts) => ipcRenderer.invoke('sql:saveQueryDrafts', savedId, drafts),
  sqlTune: (sid, req) => ipcRenderer.invoke('sql:tune', sid, req),
  sqlTuneMute: (sid, fingerprint, rule, table, muted) => ipcRenderer.invoke('sql:tuneMute', sid, fingerprint, rule, table, muted),
  sqlValueMaps: (sid, database) => ipcRenderer.invoke('sql:valueMaps', sid, database),
  sqlSaveValueMap: (sid, target, map) => ipcRenderer.invoke('sql:saveValueMap', sid, target, map),
  sqlDeleteValueMap: (sid, target) => ipcRenderer.invoke('sql:deleteValueMap', sid, target),
  sqlJoinLabels: (sid, database, join, values) => ipcRenderer.invoke('sql:joinLabels', sid, database, join, values),
  sqlMappingToStandby: (sid, target, type) => ipcRenderer.invoke('sql:mappingToStandby', sid, target, type),
  sqlApplyTicket: (sid, ticket, dryRun, consent) => ipcRenderer.invoke('sql:applyTicket', sid, ticket, dryRun, consent),
  sqlRowsByKey: (sid, database, schema, table, keys) => ipcRenderer.invoke('sql:rowsByKey', sid, database, schema, table, keys),
  sqlVersions: (sid, database, schema, name) => ipcRenderer.invoke('sql:versions', sid, database, schema, name),
  sqlKeepVersion: (sid, database, schema, name, kind) => ipcRenderer.invoke('sql:keepVersion', sid, database, schema, name, kind),
  sqlApplyDefinition: (sid, change) => ipcRenderer.invoke('sql:applyDefinition', sid, change),
  sqlAssess: (sid, req, consent) => ipcRenderer.invoke('sql:assess', sid, req, consent),
  sqlAsk: (sid) => ipcRenderer.invoke('sql:ask', sid),
  sqlWriteLogin: (sid, user, password) => ipcRenderer.invoke('sql:writeLogin', sid, user, password),
  sqlBreakGlass: (sid, minutes, reason) => ipcRenderer.invoke('sql:breakGlass', sid, minutes, reason),
  sqlEndGlass: (sid) => ipcRenderer.invoke('sql:endGlass', sid),
  sqlJournal: (sid) => ipcRenderer.invoke('sql:journal', sid),
  sqlActivity: (sid, database) => ipcRenderer.invoke('sql:activity', sid, database),
  sqlKillPreview: (sid, id, action) => ipcRenderer.invoke('sql:killPreview', sid, id, action),
  sqlKill: (sid, id, action, consent) => ipcRenderer.invoke('sql:kill', sid, id, action, consent),
  sqlHealth: (sid, database) => ipcRenderer.invoke('sql:health', sid, database),
  sqlMessageTables: (sid, database, generation) => ipcRenderer.invoke('sql:messageTables', sid, database, generation),
  sqlRestoreTicket: (sid, journalId) => ipcRenderer.invoke('sql:restoreTicket', sid, journalId),
  sqlAssistantTake: (sid) => ipcRenderer.invoke('sql:assistantTake', sid),
  sqlAskAssistant: (sid, req) => ipcRenderer.invoke('sql:askAssistant', sid, req),
  sqlSendToStandby: (sid, req) => ipcRenderer.invoke('sql:sendToStandby', sid, req),
  sqlBoard: (sid) => ipcRenderer.invoke('sql:board', sid),
  sqlPin: (sid, chart) => ipcRenderer.invoke('sql:pin', sid, chart),
  sqlUnpin: (sid, id) => ipcRenderer.invoke('sql:unpin', sid, id),
  sqlModel: (sid, database) => ipcRenderer.invoke('sql:model', sid, database),
  sqlMigrationFacts: (sid, database, changes) => ipcRenderer.invoke('sql:migrationFacts', sid, database, changes),
  sqlMigrationHistory: (sid, database) => ipcRenderer.invoke('sql:migrationHistory', sid, database),
  sqlApplyMigration: (sid, req) => ipcRenderer.invoke('sql:applyMigration', sid, req),
  sqlCompare: (sid, savedId, database) => ipcRenderer.invoke('sql:compare', sid, savedId, database),
  sqlOpenSqlFile: () => ipcRenderer.invoke('sql:openSqlFile'),
  wsState: () => ipcRenderer.invoke('ws:state'),
  wsOpenFolder: () => ipcRenderer.invoke('ws:openFolder'),
  wsOpen: (path) => ipcRenderer.invoke('ws:open', path),
  wsClose: (id) => ipcRenderer.invoke('ws:close', id),
  wsPin: (path, pinned) => ipcRenderer.invoke('ws:pin', path, pinned),
  wsForget: (path) => ipcRenderer.invoke('ws:forget', path),
  wsView: (id) => ipcRenderer.invoke('ws:view', id),
  wsReadFile: (id, path) => ipcRenderer.invoke('ws:readFile', id, path),
  wsSaveFile: (id, path, text) => ipcRenderer.invoke('ws:saveFile', id, path, text),
  wsCreateFiles: (save) => ipcRenderer.invoke('ws:createFiles', save),
  wsSaveConfig: (id, config) => ipcRenderer.invoke('ws:saveConfig', id, config),
  wsMigrations: (id) => ipcRenderer.invoke('ws:migrations', id),
  wsMoveSecret: (id, path, index, label) => ipcRenderer.invoke('ws:moveSecret', id, path, index, label),
  wsSetLastFile: (id, path) => ipcRenderer.invoke('ws:setLastFile', id, path),
  sqlRules: () => ipcRenderer.invoke('sql:rules'),
  sqlSaveRules: (environmentId, rules) => ipcRenderer.invoke('sql:saveRules', environmentId, rules),
  storageAccountInfo: (sid) => ipcRenderer.invoke('storage:accountInfo', sid),
  storageListContainers: (sid) => ipcRenderer.invoke('storage:listContainers', sid),
  storageCreateContainer: (sid, name, publicAccess) => ipcRenderer.invoke('storage:createContainer', sid, name, publicAccess),
  storageDeleteContainer: (sid, name) => ipcRenderer.invoke('storage:deleteContainer', sid, name),
  storageListBlobsHierarchy: (sid, container, prefix, continuationToken, maxResults) =>
    ipcRenderer.invoke('storage:listBlobsHierarchy', sid, container, prefix, continuationToken, maxResults),
  storageSearchBlobs: (sid, requestId, filter, handlers) => {
    let ended = false;
    const onBatch = (_: IpcRendererEvent, payload: { requestId: string; items: StorageBlobItem[] }): void => {
      if (payload.requestId === requestId) handlers.onBatch(payload.items);
    };
    const onProgress = (_: IpcRendererEvent, progress: StorageSearchProgress): void => {
      if (progress.requestId === requestId) handlers.onProgress(progress);
    };
    const onEnd = (_: IpcRendererEvent, payload: { requestId: string } & StorageSearchEnd): void => {
      if (payload.requestId !== requestId) return;
      finish({ cancelled: payload.cancelled, truncated: payload.truncated, failure: payload.failure });
    };
    const cleanup = (): void => {
      ipcRenderer.off('storage:search:batch', onBatch);
      ipcRenderer.off('storage:search:progress', onProgress);
      ipcRenderer.off('storage:search:end', onEnd);
    };
    const finish = (end: StorageSearchEnd): void => {
      if (ended) return;
      ended = true;
      cleanup();
      handlers.onEnd(end);
    };
    ipcRenderer.on('storage:search:batch', onBatch);
    ipcRenderer.on('storage:search:progress', onProgress);
    ipcRenderer.on('storage:search:end', onEnd);
    ipcRenderer.invoke('storage:searchBlobs', sid, requestId, filter).catch((err: unknown) => {
      finish({ failure: invokeFailure(err).failure });
    });
    return () => {
      ipcRenderer.send('storage:search:cancel', sid, requestId);
      finish({ cancelled: true });
    };
  },
  storageSearchContent: (sid, requestId, req, handlers) => {
    let ended = false;
    const onBatch = (_: IpcRendererEvent, payload: { requestId: string; items: StorageContentMatch[] }): void => {
      if (payload.requestId === requestId) handlers.onBatch(payload.items);
    };
    const onProgress = (_: IpcRendererEvent, progress: StorageContentSearchProgress): void => {
      if (progress.requestId === requestId) handlers.onProgress(progress);
    };
    const onEnd = (_: IpcRendererEvent, payload: { requestId: string } & StorageSearchEnd): void => {
      if (payload.requestId !== requestId) return;
      finish({ cancelled: payload.cancelled, truncated: payload.truncated, failure: payload.failure });
    };
    const cleanup = (): void => {
      ipcRenderer.off('storage:contentSearch:batch', onBatch);
      ipcRenderer.off('storage:contentSearch:progress', onProgress);
      ipcRenderer.off('storage:contentSearch:end', onEnd);
    };
    const finish = (end: StorageSearchEnd): void => {
      if (ended) return;
      ended = true;
      cleanup();
      handlers.onEnd(end);
    };
    ipcRenderer.on('storage:contentSearch:batch', onBatch);
    ipcRenderer.on('storage:contentSearch:progress', onProgress);
    ipcRenderer.on('storage:contentSearch:end', onEnd);
    ipcRenderer.invoke('storage:searchContent', sid, requestId, req).catch((err: unknown) => {
      finish({ failure: invokeFailure(err).failure });
    });
    return () => {
      ipcRenderer.send('storage:contentSearch:cancel', sid, requestId);
      finish({ cancelled: true });
    };
  },
  storagePreviewBlob: (sid, container, name, snapshot) => ipcRenderer.invoke('storage:previewBlob', sid, container, name, snapshot),
  storageSaveBlob: (sid, input) => ipcRenderer.invoke('storage:saveBlob', sid, input),
  storageSetBlobMetadata: (sid, container, name, metadata, etag) => ipcRenderer.invoke('storage:setBlobMetadata', sid, container, name, metadata, etag),
  storagePickAndUpload: (sid, container, prefix, overwrite) => ipcRenderer.invoke('storage:pickAndUpload', sid, container, prefix, overwrite),
  storageUploadData: (sid, container, prefix, files, overwrite) => ipcRenderer.invoke('storage:uploadData', sid, container, prefix, files, overwrite),
  storageDownloadBlob: (sid, container, name, snapshot) => ipcRenderer.invoke('storage:downloadBlob', sid, container, name, snapshot),
  storageDeleteBlobs: (sid, container, names) => ipcRenderer.invoke('storage:deleteBlobs', sid, container, names),
  storageListVersions: (sid, container, name) => ipcRenderer.invoke('storage:listVersions', sid, container, name),
  storageRestoreVersion: (sid, container, name, snapshot, etag) => ipcRenderer.invoke('storage:restoreVersion', sid, container, name, snapshot, etag),
  storageGenerateSas: (sid, req) => ipcRenderer.invoke('storage:generateSas', sid, req),
  storageListTables: (sid) => ipcRenderer.invoke('storage:listTables', sid),
  storageCreateTable: (sid, name) => ipcRenderer.invoke('storage:createTable', sid, name),
  storageDeleteTable: (sid, name) => ipcRenderer.invoke('storage:deleteTable', sid, name),
  storageQueryTable: (sid, table, filter, continuationToken, pageSize) =>
    ipcRenderer.invoke('storage:queryTable', sid, table, filter, continuationToken, pageSize),
  storageCreateTableEntity: (sid, table, entity) => ipcRenderer.invoke('storage:createTableEntity', sid, table, entity),
  storageUpdateTableEntity: (sid, table, entity, etag) => ipcRenderer.invoke('storage:updateTableEntity', sid, table, entity, etag),
  storageDeleteTableEntity: (sid, table, partitionKey, rowKey, etag) =>
    ipcRenderer.invoke('storage:deleteTableEntity', sid, table, partitionKey, rowKey, etag),
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  getNotices: () => ipcRenderer.invoke('app:notices'),
  openChromiumNotices: () => ipcRenderer.invoke('app:openChromiumNotices'),
  emailSupport: (subject, body) => ipcRenderer.invoke('app:emailSupport', subject, body),
  copyText: (text) => ipcRenderer.invoke('app:copyText', text),
  takeCrashes: () => ipcRenderer.invoke('app:crashes:take'),
  recordCrash: (error) => ipcRenderer.invoke('app:crashes:record', error),
  onCrash: (callback) => {
    const handler = (_: IpcRendererEvent, record: CrashRecord): void => callback(record);
    ipcRenderer.on('app:crash', handler);
    return () => {
      ipcRenderer.off('app:crash', handler);
    };
  },
  getUpdateStatus: () => ipcRenderer.invoke('app:update:get'),
  checkForUpdate: () => ipcRenderer.invoke('app:update:check'),
  onUpdateStatus: (callback) => {
    const handler = (_: IpcRendererEvent, status: UpdateStatus): void => callback(status);
    ipcRenderer.on('app:update:status', handler);
    return () => {
      ipcRenderer.off('app:update:status', handler);
    };
  },
  openStoreUpdate: () => ipcRenderer.invoke('app:update:openStore'),
  getEntraState: () => ipcRenderer.invoke('entra:state'),
  onEntraState: (callback) => {
    const handler = (_: IpcRendererEvent, state: EntraState): void => callback(state);
    ipcRenderer.on('entra:state', handler);
    return () => {
      ipcRenderer.off('entra:state', handler);
    };
  },
  entraSignIn: (loginHint, tenantId, resource) => ipcRenderer.invoke('entra:signIn', loginHint, tenantId, resource),
  cancelEntraSignIn: () => ipcRenderer.invoke('entra:cancelSignIn'),
  entraSignOut: (accountId) => ipcRenderer.invoke('entra:signOut', accountId),
  entraDirectories: (accountId) => ipcRenderer.invoke('entra:directories', accountId),
  entraDirectory: (accountId, tenantId) => ipcRenderer.invoke('entra:directory', accountId, tenantId),
  entraAccess: (accountId, tenantId, resourceId) => ipcRenderer.invoke('entra:access', accountId, tenantId, resourceId),
  getFeedbackState: () => ipcRenderer.invoke('feedback:state'),
  voteFeature: (pollId, option) => ipcRenderer.invoke('feedback:vote', pollId, option),
  sendFeedback: (input) => ipcRenderer.invoke('feedback:send', input),
  getRating: () => ipcRenderer.invoke('feedback:rating'),
  rateVersion: (stars, note) => ipcRenderer.invoke('feedback:rate', stars, note),
  ratingDone: (kind) => ipcRenderer.invoke('feedback:ratingDone', kind),
  openStoreReview: () => ipcRenderer.invoke('feedback:openStoreReview'),
  openWebsite: (path) => ipcRenderer.invoke('app:openWebsite', path),
  getAccount: () => ipcRenderer.invoke('account:get'),
  onAccountState: (callback) => {
    const handler = (_: IpcRendererEvent, state: AccountState): void => callback(state);
    ipcRenderer.on('account:state', handler);
    return () => {
      ipcRenderer.off('account:state', handler);
    };
  },
  signIn: (thenStartTrial) => ipcRenderer.invoke('account:signIn', thenStartTrial),
  cancelSignIn: () => ipcRenderer.invoke('account:cancelSignIn'),
  signOut: () => ipcRenderer.invoke('account:signOut'),
  refreshAccount: () => ipcRenderer.invoke('account:refresh'),
  startTrial: () => ipcRenderer.invoke('account:startTrial'),
  openAccountPage: (page) => ipcRenderer.invoke('account:open', page),
  trackEvent: (name, props) => ipcRenderer.send('telemetry:track', name, props),
  setTelemetryEnabled: (usage, errors) => ipcRenderer.send('telemetry:setEnabled', usage, errors),
  listConnections: () => ipcRenderer.invoke('conn:list'),
  listOtherDestinations: (id) => ipcRenderer.invoke('resend:destinations', id),
  sendToConnection: (id, kind, name, messages) => ipcRenderer.invoke('resend:send', id, kind, name, messages),
  getConnectionDetails: (id) => ipcRenderer.invoke('conn:details', id),
  isConnectionStorageEncrypted: () => ipcRenderer.invoke('conn:isEncrypted'),
  saveConnection: (input) => ipcRenderer.invoke('conn:save', input),
  updateConnectionMeta: (id, patch) => ipcRenderer.invoke('conn:updateMeta', id, patch),
  listEnvironments: () => ipcRenderer.invoke('conn:listEnvironments'),
  saveEnvironment: (input) => ipcRenderer.invoke('conn:saveEnvironment', input),
  deleteEnvironment: (id) => ipcRenderer.invoke('conn:deleteEnvironment', id),
  getUntaggedRules: () => ipcRenderer.invoke('conn:untaggedRules'),
  saveUntaggedRules: (rules) => ipcRenderer.invoke('conn:saveUntaggedRules', rules),
  migrateLegacySafety: (level) => ipcRenderer.invoke('conn:migrateLegacySafety', level),
  deleteConnection: (id) => ipcRenderer.invoke('conn:delete', id),
  getLocalEmulator: () => ipcRenderer.invoke('local:emulator'),
  listLocalStatuses: () => ipcRenderer.invoke('local:statuses'),
  onLocalStatus: (callback) => {
    const handler = (_: IpcRendererEvent, status: LocalBrokerStatus): void => callback(status);
    ipcRenderer.on('local:status', handler);
    return () => {
      ipcRenderer.off('local:status', handler);
    };
  },
  suggestLocalPort: (after) => ipcRenderer.invoke('local:suggestPort', after),
  createLocalBroker: (input) => ipcRenderer.invoke('local:create', input),
  setUpLocalBroker: (id, sessionId) => ipcRenderer.invoke('local:setUp', id, sessionId),
  onLocalSetup: (callback) => {
    const handler = (_: IpcRendererEvent, progress: LocalSetupProgress): void => callback(progress);
    ipcRenderer.on('local:setup', handler);
    return () => {
      ipcRenderer.off('local:setup', handler);
    };
  },
  startLocalBroker: (id) => ipcRenderer.invoke('local:start', id),
  stopLocalBroker: (id) => ipcRenderer.invoke('local:stop', id),
  restartLocalBroker: (id) => ipcRenderer.invoke('local:restart', id),
  updateLocalBroker: (id, patch) => ipcRenderer.invoke('local:update', id, patch),
  emptyLocalBroker: (id) => ipcRenderer.invoke('local:empty', id),
  recopyLocalBroker: (id) => ipcRenderer.invoke('local:recopy', id),
  exportLocalBroker: (id) => ipcRenderer.invoke('local:export', id),
  addLocalKey: (id, name, rights) => ipcRenderer.invoke('local:addKey', id, name, rights),
  removeLocalKey: (id, name) => ipcRenderer.invoke('local:removeKey', id, name),
  copyLocalConnectionString: (id, keyName) => ipcRenderer.invoke('local:copyConnectionString', id, keyName),
  getLocalLog: (id) => ipcRenderer.invoke('local:log', id),
  openLocalFolder: (id) => ipcRenderer.invoke('local:openFolder', id),
  recordLocalCounts: (id, counts) => ipcRenderer.invoke('local:recordCounts', id, counts),
  getLocalDataSize: (id) => ipcRenderer.invoke('local:dataSize', id),
  onConnectionsChanged: (callback) => {
    const handler = (_e: IpcRendererEvent, change: { reconnect?: string } | null): void =>
      callback({ reconnect: typeof change?.reconnect === 'string' ? change.reconnect : undefined });
    ipcRenderer.on('conn:changed', handler);
    return () => {
      ipcRenderer.off('conn:changed', handler);
    };
  },
  onSqlValueMaps: (callback) => {
    const handler = (_e: IpcRendererEvent, event: { database?: unknown } | null): void => callback({ database: typeof event?.database === 'string' ? event.database : '' });
    ipcRenderer.on('sql:valueMaps', handler);
    return () => {
      ipcRenderer.off('sql:valueMaps', handler);
    };
  },
  onSqlAssistant: (callback) => {
    const handler = (_e: IpcRendererEvent, event: SqlAssistantEvent): void => callback(event);
    ipcRenderer.on('sql:assistant', handler);
    return () => {
      ipcRenderer.off('sql:assistant', handler);
    };
  },
  setTrayIcon: (enabled) => ipcRenderer.send('app:trayIcon', enabled),
  onTrayCommand: (callback) => {
    const handler = (_: IpcRendererEvent, command: TrayCommand): void => callback(command);
    ipcRenderer.on('tray:command', handler);
    return () => {
      ipcRenderer.off('tray:command', handler);
    };
  },
  getAccentColor: () => ipcRenderer.invoke('app:accentColor'),
  setTitleBarSymbolColor: (color) => ipcRenderer.send('app:titleBarSymbolColor', color),
  onAccentColorChanged: (callback) => {
    const handler = (_: IpcRendererEvent, color: string | null): void => callback(color);
    ipcRenderer.on('app:accentColorChanged', handler);
    return () => {
      ipcRenderer.off('app:accentColorChanged', handler);
    };
  },
  getMcpStatus: () => ipcRenderer.invoke('mcp:status'),
  setMcpEnabled: (enabled) => ipcRenderer.invoke('mcp:setEnabled', enabled),
  listMcpAccess: () => ipcRenderer.invoke('mcp:access'),
  setMcpAccess: (connectionId, choice) => ipcRenderer.invoke('mcp:setAccess', connectionId, choice),
  onMcpStatus: (callback) => {
    const handler = (_: IpcRendererEvent, status: McpStatus): void => callback(status);
    ipcRenderer.on('mcp:status', handler);
    return () => {
      ipcRenderer.off('mcp:status', handler);
    };
  },
  listMcpActivity: () => ipcRenderer.invoke('mcp:activity'),
  clearMcpActivity: () => ipcRenderer.invoke('mcp:clearActivity'),
  onMcpActivity: (callback) => {
    const handler = (_: IpcRendererEvent, entry: McpActivityEntry): void => callback(entry);
    ipcRenderer.on('mcp:activity', handler);
    return () => {
      ipcRenderer.off('mcp:activity', handler);
    };
  },
  unlockMcp: (connectionId, minutes, content) => ipcRenderer.invoke('mcp:unlock', connectionId, minutes, content),
  lockMcp: (connectionId) => ipcRenderer.invoke('mcp:lock', connectionId),
  dismissMcpRequest: (requestId) => ipcRenderer.invoke('mcp:dismissRequest', requestId),
  answerMcpChange: (changeId, answer) => ipcRenderer.invoke('mcp:answerChange', changeId, answer),
  pauseMcp: (minutes) => ipcRenderer.invoke('mcp:pause', minutes),
  stopMcp: () => ipcRenderer.invoke('mcp:stop'),
  listMcpEnvironmentAccess: () => ipcRenderer.invoke('mcp:environmentAccess'),
  setMcpEnvironmentAccess: (environmentId, access) => ipcRenderer.invoke('mcp:setEnvironmentAccess', environmentId, access),
  setMcpOptions: (options) => ipcRenderer.invoke('mcp:setOptions', options),
  testMcp: () => ipcRenderer.invoke('mcp:test'),
  mcpClientConfig: (client) => ipcRenderer.invoke('mcp:clientConfig', client),
  addToMcpClient: (client) => ipcRenderer.invoke('mcp:addToClient', client),
  cancelStandbyRequest: (id) => ipcRenderer.invoke('mcp:standbyCancel', id),
  sendStandbyRequestAgain: (id) => ipcRenderer.invoke('mcp:standbyAgain', id),
  stopStandby: () => ipcRenderer.invoke('mcp:standbyStop'),
  startStandby: () => ipcRenderer.invoke('mcp:standbyStart'),
  answerStandbyPermission: (id, allow) => ipcRenderer.invoke('mcp:standbyPermission', id, allow),
  setStandbyOptions: (options) => ipcRenderer.invoke('mcp:standbyOptions', options),
  pickStandbyFolder: () => ipcRenderer.invoke('mcp:standbyPickFolder'),
  openStandbyTerminal: (client) => ipcRenderer.invoke('mcp:standbyOpenTerminal', client),
  addToClaudeCode: () => ipcRenderer.invoke('mcp:standbyAddToClaudeCode'),
};

contextBridge.exposeInMainWorld('electronAPI', api);
