// Azure Storage Explorer service (Blobs & Tables) for Ridestack.
// Wraps @azure/storage-blob and @azure/data-tables in main so account keys and
// SAS secrets stay out of the renderer.
import { stat } from 'node:fs/promises';
import path from 'node:path';
import {
  BlobSASPermissions,
  BlobClient,
  BlobServiceClient,
  ContainerClient,
  ContainerSASPermissions,
  SASProtocol,
  StorageSharedKeyCredential,
  generateBlobSASQueryParameters,
} from '@azure/storage-blob';
import {
  AzureNamedKeyCredential,
  AzureSASCredential,
  TableClient,
  TableServiceClient,
  type TableEntity,
} from '@azure/data-tables';
import type {
  BrokerInfo,
  StorageAccountInfo,
  StorageBlobHierarchyPage,
  StorageBlobItem,
  StorageBlobPreview,
  StorageBlobVersion,
  StorageDeleteResult,
  StorageEdmType,
  StorageEntityInput,
  StorageSaveBlobInput,
  StorageSaveBlobResult,
  StorageTableValue,
  StorageUploadFile,
  StorageUploadResult,
  StorageContainer,
  StorageContentMatch,
  StorageContentSearchProgress,
  StorageContentSearchRequest,
  StorageRoleAccess,
  StorageSasRequest,
  StorageSasResult,
  StorageSearchFilter,
  StorageSearchProgress,
  StorageSecret,
  StorageTableEntity,
  StorageTableInfo,
  StorageTablePage,
} from '../../shared/types';
import { FEATURE_ENTRA } from '../../shared/features';
import { ENTRA_LATER } from '../../shared/connections';
import { parseBlobStorageConnection } from '../../shared/storageConnection';
import { classifyBlobKind, isPdfBlob, matchesStorageBlob, parseStorageSearchQuery, regexLiteral, regexProblem } from '../../shared/storageSearch';
import { blobRefusalText, type BlobOperation } from '../../shared/storageRefusal';
import { BrokerError } from '../brokers/engine/errors';
import { findText, RegexLineSearcher } from './lineSearch';
import { BlobListing } from './blobListing';
import { storageKey, storageRoles, type StorageRoles } from '../azure/arm';
import { entraCredential } from '../azure/entra';

const AZURITE_KEY =
  'Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==';

const PREVIEW_MAX_BYTES = 512 * 1024;
const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** A PDF is shown up to this size (read whole, then drawn in the window). */
const PDF_MAX_BYTES = 20 * 1024 * 1024;
const HEX_PREVIEW_BYTES = 4 * 1024;
const SEARCH_CONCURRENCY = 4;
/** Blobs read at once for text: small reads, latency-bound. */
const CONTENT_CONCURRENCY = 8;
const DELETE_CONCURRENCY = 6;
/** Blobs listed by one search, unless asked for fewer; never more than SEARCH_BUDGET_MAX. */
const SEARCH_BUDGET_DEFAULT = 200_000;
const SEARCH_BUDGET_MAX = 1_000_000;
/** Content search: blobs read, and bytes per blob. */
const CONTENT_BLOBS_MAX = 1000;
const CONTENT_BYTES_DEFAULT = 2 * 1024 * 1024;
const CONTENT_BYTES_MAX = 4 * 1024 * 1024;
/** Files dropped on the window, uploaded at once. */
const DROP_BYTES_MAX = 256 * 1024 * 1024;
/** Versions listed for one blob. */
const VERSIONS_MAX = 200;
/** A snapshot restored by download and upload up to this size, by a server copy above it. */
const RESTORE_IN_MEMORY_MAX = 32 * 1024 * 1024;
/** The longest SAS Ridestack makes. */
const SAS_HOURS_MAX = 24 * 7;

const MIME_BY_EXT: Record<string, string> = {
  json: 'application/json',
  jsonl: 'application/x-ndjson',
  ndjson: 'application/x-ndjson',
  txt: 'text/plain; charset=utf-8',
  log: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  tsv: 'text/tab-separated-values; charset=utf-8',
  xml: 'application/xml',
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'application/javascript',
  ts: 'text/typescript',
  md: 'text/markdown; charset=utf-8',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  pdf: 'application/pdf',
  zip: 'application/zip',
};

function guessMimeType(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

function formatHexDump(buf: Buffer): string {
  const slice = buf.subarray(0, HEX_PREVIEW_BYTES);
  const lines: string[] = [];
  for (let offset = 0; offset < slice.length; offset += 16) {
    const chunk = slice.subarray(offset, offset + 16);
    const hex = Array.from(chunk, (b) => b.toString(16).padStart(2, '0')).join(' ').padEnd(47, ' ');
    const ascii = Array.from(chunk, (b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.')).join('');
    lines.push(`${offset.toString(16).padStart(8, '0')}  ${hex}  |${ascii}|`);
  }
  return lines.join('\n');
}

function hasNullBytes(buf: Buffer): boolean {
  const len = Math.min(buf.length, 4096);
  for (let i = 0; i < len; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

/** Runs `worker` on the items, `concurrency` at a time; the first failure stops the others from starting more. */
async function runPool<T>(items: readonly T[], concurrency: number, signal: AbortSignal, worker: (item: T) => Promise<void>): Promise<void> {
  let idx = 0;
  let failed = false;
  const run = async (): Promise<void> => {
    while (!signal.aborted && !failed && idx < items.length) {
      const i = idx++;
      try {
        await worker(items[i]);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, run));
}

function encodeBlobPath(name: string): string {
  return name.split('/').map(encodeURIComponent).join('/');
}

/**
 * Manages one connected Azure Storage account tab (Blobs + Tables).
 * Supports key/SAS connection strings, Azurite, SAS URLs, and Entra ID.
 */
export class StorageService {
  readonly kind = 'storage' as const;
  private blobService: BlobServiceClient | null = null;
  private scopedContainerClient: ContainerClient | null = null;
  private tableService: TableServiceClient | null = null;
  private sharedKey: StorageSharedKeyCredential | null = null;
  private tableNamedKey: AzureNamedKeyCredential | null = null;
  private tableSas: AzureSASCredential | null = null;
  private tableTokenCred: ReturnType<typeof entraCredential> | null = null;
  private accountInfo: Omit<StorageAccountInfo, 'queues'> | null = null;
  private resourceId: string | undefined;
  /** An Entra ID connection opened with the account's key: that key, for its queues (memory only). */
  private entraKey: string | null = null;
  private readonly activeSearches = new Map<string, AbortController>();

  /** The account's key read for an Entra ID connection (`viaKey`), which its queues open with too. */
  accountKey(): string | null {
    return this.entraKey;
  }

  async connect(secret: StorageSecret): Promise<void> {
    if (secret.auth === 'entra') {
      if (!FEATURE_ENTRA) throw new Error(ENTRA_LATER);
      const cred = entraCredential(secret.accountId, secret.tenantId);
      let roles: StorageRoles | undefined;
      if (secret.resourceId) {
        try {
          roles = await storageRoles(secret.accountId, secret.tenantId, secret.resourceId);
        } catch {
          // RBAC metadata is best-effort.
        }
      }
      // No data role covers the account, but the roles give its key: opened with it, as the Azure
      // portal does. Should the key be refused after all, the account's token, as before.
      if (roles?.viaKey && secret.resourceId && (await this.connectWithKey(secret, secret.resourceId))) return;
      const access: StorageRoleAccess | undefined = roles?.blobs;
      const blobService = new BlobServiceClient(secret.blobEndpoint, cred);
      const tableService = secret.tableEndpoint ? new TableServiceClient(secret.tableEndpoint, cred) : null;
      // Verify connectivity by fetching the first page of containers.
      const iter = blobService.listContainers().byPage({ maxPageSize: 1 });
      await iter.next();

      this.blobService = blobService;
      this.tableService = tableService;
      this.tableTokenCred = cred;
      this.resourceId = secret.resourceId;
      this.accountInfo = {
        accountName: secret.account,
        blobEndpoint: secret.blobEndpoint,
        tableEndpoint: secret.tableEndpoint,
        isEmulator: false,
        auth: 'entra',
        canGenerateSas: false,
        access,
      };
      return;
    }

    const parsed = parseBlobStorageConnection(secret.connectionString);
    if (!parsed) throw new Error('Invalid Azure Storage connection string or SAS URL.');
    if (parsed.kind === 'noBlob') throw new Error(`This connection of ${parsed.accountName} has no blob endpoint.`);
    if (parsed.kind === 'host') throw new Error('This names a storage account without a key or SAS token.');

    if (parsed.kind === 'connectionString') {
      if (parsed.auth === 'key') {
        const key = parsed.emulator && !parsed.accountKey ? AZURITE_KEY : parsed.accountKey!;
        const accountName = parsed.accountName;
        const sharedKey = new StorageSharedKeyCredential(accountName, key);
        const blobService = new BlobServiceClient(parsed.blobEndpoint, sharedKey);
        await blobService.listContainers().byPage({ maxPageSize: 1 }).next();

        let tableService: TableServiceClient | null = null;
        let namedKey: AzureNamedKeyCredential | null = null;
        if (parsed.tableEndpoint) {
          namedKey = new AzureNamedKeyCredential(accountName, key);
          tableService = new TableServiceClient(parsed.tableEndpoint, namedKey, {
            allowInsecureConnection: parsed.tableEndpoint.startsWith('http://'),
          });
        }
        this.sharedKey = sharedKey;
        this.blobService = blobService;
        this.tableNamedKey = namedKey;
        this.tableService = tableService;
        this.accountInfo = {
          accountName,
          blobEndpoint: parsed.blobEndpoint,
          tableEndpoint: parsed.tableEndpoint,
          isEmulator: parsed.emulator,
          auth: 'key',
          canGenerateSas: true,
        };
        return;
      }

      // Connection string with SharedAccessSignature
      const sas = parsed.sasToken!;
      const blobService = new BlobServiceClient(`${parsed.blobEndpoint}?${sas}`);
      await blobService.listContainers().byPage({ maxPageSize: 1 }).next();
      let tableService: TableServiceClient | null = null;
      let tableSas: AzureSASCredential | null = null;
      if (parsed.tableEndpoint) {
        tableSas = new AzureSASCredential(sas);
        tableService = new TableServiceClient(parsed.tableEndpoint, tableSas, {
          allowInsecureConnection: parsed.tableEndpoint.startsWith('http://'),
        });
      }
      this.blobService = blobService;
      this.tableSas = tableSas;
      this.tableService = tableService;
      this.accountInfo = {
        accountName: parsed.accountName,
        blobEndpoint: parsed.blobEndpoint,
        tableEndpoint: parsed.tableEndpoint,
        isEmulator: parsed.emulator,
        auth: 'sas',
        canGenerateSas: false,
      };
      return;
    }

    // SAS URL (account or container)
    if (parsed.containerName) {
      const containerClient = new ContainerClient(`${parsed.blobEndpoint}/${encodeURIComponent(parsed.containerName)}?${parsed.sasToken}`);
      await containerClient.listBlobsFlat().byPage({ maxPageSize: 1 }).next();
      this.scopedContainerClient = containerClient;
      this.accountInfo = {
        accountName: parsed.accountName,
        blobEndpoint: parsed.blobEndpoint,
        isEmulator: Boolean(parsed.emulator),
        auth: 'sas',
        canGenerateSas: false,
        scopedContainer: parsed.containerName,
      };
      return;
    }

    const blobService = new BlobServiceClient(`${parsed.blobEndpoint}?${parsed.sasToken}`);
    await blobService.listContainers().byPage({ maxPageSize: 1 }).next();
    this.blobService = blobService;
    this.accountInfo = {
      accountName: parsed.accountName,
      blobEndpoint: parsed.blobEndpoint,
      isEmulator: Boolean(parsed.emulator),
      auth: 'sas',
      canGenerateSas: false,
    };
  }

  /**
   * An Entra ID connection opened with the account's key, read through Resource Manager as the
   * account. False when the key can't be read or is refused: the account's token then.
   */
  private async connectWithKey(secret: Extract<StorageSecret, { auth: 'entra' }>, resourceId: string): Promise<boolean> {
    let key: string;
    try {
      key = await storageKey(secret.accountId, secret.tenantId, resourceId);
    } catch {
      return false;
    }
    const accountName = secret.account.toLowerCase();
    const sharedKey = new StorageSharedKeyCredential(accountName, key);
    const blobService = new BlobServiceClient(secret.blobEndpoint, sharedKey);
    try {
      await blobService.listContainers().byPage({ maxPageSize: 1 }).next();
    } catch {
      return false;
    }
    const namedKey = secret.tableEndpoint ? new AzureNamedKeyCredential(accountName, key) : null;
    this.sharedKey = sharedKey;
    this.blobService = blobService;
    this.tableNamedKey = namedKey;
    this.tableService = secret.tableEndpoint && namedKey ? new TableServiceClient(secret.tableEndpoint, namedKey) : null;
    this.entraKey = key;
    this.resourceId = resourceId;
    this.accountInfo = {
      accountName: secret.account,
      blobEndpoint: secret.blobEndpoint,
      tableEndpoint: secret.tableEndpoint,
      isEmulator: false,
      auth: 'entra',
      viaKey: true,
      canGenerateSas: true,
    };
    return true;
  }

  displayName(): string | null {
    return this.accountInfo?.accountName ?? null;
  }

  info(): BrokerInfo {
    const acct = this.accountInfo;
    const endpoints: { label: string; value: string }[] = [];
    if (acct?.blobEndpoint) endpoints.push({ label: 'Blob endpoint', value: acct.blobEndpoint });
    if (acct?.tableEndpoint) endpoints.push({ label: 'Table endpoint', value: acct.tableEndpoint });
    const portalUrl = this.resourceId
      ? `https://portal.azure.com/#resource${this.resourceId}/storagebrowser`
      : undefined;
    return {
      broker: 'storage',
      sections: [],
      capabilities: {
        browse: 'peek',
        paging: false,
        liveTail: false,
        positions: false,
        enqueuedTime: 'none',
        deadLetter: 'none',
        scheduledMessages: false,
        sessions: false,
        deliveryCount: false,
        actions: { delete: false, deadLetter: false, resubmit: false, cancelScheduled: false },
        manage: { create: [], edit: [], delete: [] },
        routing: null,
        purge: { full: false, byDate: false },
        configExport: false,
        sendFields: [],
        typedProperties: false,
      },
      about: {
        endpoints,
        ...(portalUrl ? { console: { label: 'Azure portal', url: portalUrl } } : {}),
      },
    };
  }

  getAccountInfo(): StorageAccountInfo {
    if (!this.accountInfo) throw new Error('Not connected to Azure Storage.');
    return { ...this.accountInfo, queues: this.queues };
  }

  /** Set by the tab's session once it tried the account's queues. */
  queues: StorageAccountInfo['queues'] = 'none';

  private containerClient(container: string): ContainerClient {
    if (this.scopedContainerClient) {
      if (this.scopedContainerClient.containerName !== container) {
        throw new BrokerError(`This SAS URL is scoped to container "${this.scopedContainerClient.containerName}" only.`, 'refused');
      }
      return this.scopedContainerClient;
    }
    if (!this.blobService) throw new Error('Not connected to Azure Storage.');
    return this.blobService.getContainerClient(container);
  }

  private blobClient(container: string, name: string, snapshot?: string): BlobClient {
    const client = this.containerClient(container).getBlobClient(name);
    return snapshot ? client.withSnapshot(snapshot) : client;
  }

  async listContainers(): Promise<StorageContainer[]> {
    if (this.scopedContainerClient) {
      return [{ name: this.scopedContainerClient.containerName }];
    }
    if (!this.blobService) throw new Error('Not connected to Azure Storage.');
    const list: StorageContainer[] = [];
    for await (const c of this.blobService.listContainers({ includeMetadata: true })) {
      list.push({
        name: c.name,
        lastModified: c.properties.lastModified?.toISOString(),
        etag: c.properties.etag,
        publicAccess: (c.properties.publicAccess as 'container' | 'blob' | undefined) ?? 'none',
        leaseState: c.properties.leaseState,
        ...(c.metadata ? { metadata: { ...c.metadata } } : {}),
      });
    }
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }

  async createContainer(name: string, publicAccess: 'none' | 'blob' | 'container' = 'none'): Promise<StorageContainer> {
    if (!this.blobService) throw new BrokerError('Creating containers needs access to the whole account.', 'refused');
    const clean = name.trim().toLowerCase();
    if (!/^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])?$/.test(clean) || clean.includes('--')) {
      throw new BrokerError('Container names are 3 to 63 lowercase letters, digits or single hyphens.', 'refused');
    }
    const client = this.blobService.getContainerClient(clean);
    await client.create({ access: publicAccess === 'none' ? undefined : publicAccess });
    return { name: clean, publicAccess };
  }

  async deleteContainer(name: string): Promise<void> {
    if (!this.blobService) throw new BrokerError('Deleting containers needs access to the whole account.', 'refused');
    await this.blobService.deleteContainer(name);
  }

  async listBlobsHierarchy(
    container: string,
    prefix: string,
    continuationToken?: string,
    maxResults = 250,
  ): Promise<StorageBlobHierarchyPage> {
    return this.explained(new BlobListing(this.containerClient(container)).listPage({
      prefix, delimiter: '/', includeMetadata: true, maxPageSize: clamp(maxResults, 1, 5000), continuationToken,
    }), 'list');
  }

  /** A blob read Azure refused, rethrown with what to do about it (the SDK's error kept as its cause). */
  private async explained<T>(work: Promise<T>, op: BlobOperation): Promise<T> {
    try {
      return await work;
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      const text = blobRefusalText(code, this.accountInfo?.auth, this.accountInfo?.accountName ?? 'this account', op);
      if (!text) throw err;
      throw new BrokerError(text, 'auth', { cause: err });
    }
  }

  startSearch(requestId: string): AbortSignal {
    this.cancelSearch(requestId);
    const ac = new AbortController();
    this.activeSearches.set(requestId, ac);
    return ac.signal;
  }

  cancelSearch(requestId: string): void {
    const ac = this.activeSearches.get(requestId);
    if (ac) {
      ac.abort();
      this.activeSearches.delete(requestId);
    }
  }

  endSearch(requestId: string): void {
    this.activeSearches.delete(requestId);
  }

  /**
   * Lists the blobs of the containers asked (all by default), four at a time, and streams those
   * that match. Stops at the budget (at most SEARCH_BUDGET_MAX blobs listed) or when cancelled;
   * a container that fails stops the search.
   */
  async searchBlobs(
    requestId: string,
    filter: StorageSearchFilter,
    onBatch: (items: StorageBlobItem[]) => void,
    onProgress: (progress: StorageSearchProgress) => void,
  ): Promise<{ cancelled: boolean; truncated: boolean }> {
    const signal = this.startSearch(requestId);
    const budget = clamp(filter.budget ?? SEARCH_BUDGET_DEFAULT, 1, SEARCH_BUDGET_MAX);
    try {
      const parsed = parseStorageSearchQuery(filter);
      if (parsed.regexError) throw new BrokerError(parsed.regexError, 'refused');
      const allContainers = await this.listContainers();
      const targetNames =
        filter.containers && filter.containers.length > 0
          ? allContainers.map((c) => c.name).filter((n) => filter.containers!.includes(n))
          : allContainers.map((c) => c.name);

      let scannedBlobs = 0;
      let scannedContainers = 0;
      let matchedBlobs = 0;
      let truncated = false;
      let lastEmit = 0;
      const stop = new AbortController();
      const onAbort = (): void => stop.abort();
      signal.addEventListener('abort', onAbort);
      if (signal.aborted) onAbort();

      const emitProgress = (currentContainer?: string, force = false): void => {
        const now = Date.now();
        if (!force && now - lastEmit < 120) return;
        lastEmit = now;
        onProgress({ requestId, scannedBlobs, scannedContainers, totalContainers: targetNames.length, currentContainer, matchedBlobs, done: false });
      };

      emitProgress(targetNames[0], true);
      try {
        await runPool(targetNames, SEARCH_CONCURRENCY, stop.signal, async (containerName) => {
          const client = new BlobListing(this.containerClient(containerName));
          let continuationToken: string | undefined;
          do {
            const page = await this.explained(client.listPage({
              prefix: filter.prefix || parsed.listPrefix,
              includeMetadata: filter.includeMetadata,
              maxPageSize: Math.min(5000, budget - scannedBlobs),
              continuationToken,
              abortSignal: stop.signal,
            }), 'list').catch((err: unknown) => {
              if (!stop.signal.aborted) throw err;
            });
            if (!page || stop.signal.aborted) return;
            continuationToken = page.continuationToken;
            const items = page.items;
            const room = budget - scannedBlobs;
            const taken = items.length > room ? items.slice(0, Math.max(0, room)) : items;
            scannedBlobs += taken.length;
            const matched: StorageBlobItem[] = [];
            for (const item of taken) {
              if (matchesStorageBlob(item, filter, parsed)) matched.push(item);
            }
            if (matched.length > 0) {
              matchedBlobs += matched.length;
              for (let i = 0; i < matched.length; i += 500) onBatch(matched.slice(i, i + 500));
            }
            emitProgress(containerName);
            if (scannedBlobs >= budget) {
              truncated = true;
              stop.abort();
              return;
            }
          } while (continuationToken);
          scannedContainers++;
          emitProgress(containerName, true);
        });
      } finally {
        signal.removeEventListener('abort', onAbort);
      }

      onProgress({ requestId, scannedBlobs, scannedContainers, totalContainers: targetNames.length, matchedBlobs, done: true, cancelled: signal.aborted, truncated });
      return { cancelled: signal.aborted, truncated };
    } finally {
      this.endSearch(requestId);
    }
  }

  /**
   * Searches inside the text of the blobs given (at most CONTENT_BLOBS_MAX, each read up to
   * CONTENT_BYTES_MAX). Plain text is looked for here; a regular expression runs in a worker with a
   * time limit per blob (lineSearch.ts). A blob that can't be read says so instead of vanishing.
   */
  async searchContent(
    requestId: string,
    req: StorageContentSearchRequest,
    onBatch: (items: StorageContentMatch[]) => void,
    onProgress: (progress: StorageContentSearchProgress) => void,
  ): Promise<{ cancelled: boolean; truncated: boolean }> {
    const signal = this.startSearch(requestId);
    const maxBytes = clamp(req.maxBlobBytes ?? CONTENT_BYTES_DEFAULT, 1, CONTENT_BYTES_MAX);
    const blobs = req.blobs.slice(0, CONTENT_BLOBS_MAX);
    const truncated = req.blobs.length > blobs.length;
    const rawQuery = req.query.trim();
    if (!rawQuery) {
      onProgress({ requestId, checkedBlobs: 0, totalBlobs: 0, matchedBlobs: 0, done: true });
      return { cancelled: false, truncated: false };
    }
    const literal = req.isRegex ? { pattern: rawQuery, flags: 'i' } : regexLiteral(rawQuery);
    if (literal) {
      const problem = regexProblem(literal.pattern, literal.flags);
      if (problem) throw new BrokerError(problem, 'refused');
    }
    const regex = literal ? new RegexLineSearcher(literal.pattern, literal.flags) : null;

    let checkedBlobs = 0;
    let matchedBlobs = 0;
    let readBytes = 0;
    try {
      await runPool(blobs, CONTENT_CONCURRENCY, signal, async (target) => {
        let result: StorageContentMatch | null = null;
        try {
          if (target.size <= 0) {
            // An empty blob has no lines.
          } else if (target.size > maxBytes) {
            result = { container: target.container, name: target.name, matches: [], skippedReason: 'too_large' };
          } else if (classifyBlobKind(target.name, target.contentType) === 'image') {
            result = { container: target.container, name: target.name, matches: [], skippedReason: 'binary' };
          } else {
            const buf = await this.blobClient(target.container, target.name).downloadToBuffer(0, target.size, { abortSignal: signal });
            readBytes += buf.byteLength;
            if (hasNullBytes(buf)) {
              result = { container: target.container, name: target.name, matches: [], skippedReason: 'binary' };
            } else {
              const text = buf.toString('utf8');
              const found = regex ? await regex.search(text) : { matches: findText(text, rawQuery), slow: false };
              if (found.slow) {
                result = { container: target.container, name: target.name, matches: [], skippedReason: 'slow_regex' };
              } else if (found.matches.length > 0) {
                matchedBlobs++;
                result = { container: target.container, name: target.name, matches: found.matches };
              }
            }
          }
        } catch {
          if (!signal.aborted) result = { container: target.container, name: target.name, matches: [], skippedReason: 'unreadable' };
        }
        checkedBlobs++;
        if (result) onBatch([result]);
        onProgress({ requestId, checkedBlobs, totalBlobs: blobs.length, matchedBlobs, readBytes, done: false });
      });
      onProgress({ requestId, checkedBlobs, totalBlobs: blobs.length, matchedBlobs, readBytes, done: true, cancelled: signal.aborted });
      return { cancelled: signal.aborted, truncated };
    } finally {
      regex?.dispose();
      this.endSearch(requestId);
    }
  }

  async previewBlob(container: string, name: string, snapshot?: string): Promise<StorageBlobPreview> {
    return this.explained(this.readPreview(container, name, snapshot), 'read');
  }

  private async readPreview(container: string, name: string, snapshot?: string): Promise<StorageBlobPreview> {
    const client = this.blobClient(container, name, snapshot);
    const props = await client.getProperties();
    const size = props.contentLength ?? 0;
    const contentType = props.contentType;
    let kind = classifyBlobKind(name, contentType);
    const archived = props.accessTier === 'Archive';

    const base: Omit<StorageBlobPreview, 'kind' | 'truncated' | 'editable'> = {
      container,
      name,
      size,
      contentType,
      etag: props.etag,
      lastModified: props.lastModified?.toISOString(),
      createdOn: props.createdOn?.toISOString(),
      blobType: props.blobType,
      accessTier: props.accessTier,
      leaseState: props.leaseState,
      metadata: props.metadata ? { ...props.metadata } : {},
      ...(snapshot ? { snapshot } : {}),
    };
    const readOnly = (reason: string): { editable: false; readOnlyReason: string } => ({ editable: false, readOnlyReason: reason });
    const editableHere = (): { editable: true } | { editable: false; readOnlyReason: string } =>
      snapshot
        ? readOnly('A snapshot is read-only.')
        : props.blobType !== 'BlockBlob'
          ? readOnly(`${props.blobType ?? 'This blob'} isn’t edited here: only block blobs are.`)
          : props.contentEncoding
            ? readOnly(`Stored ${props.contentEncoding}-encoded: Ridestack shows it, it doesn’t rewrite it.`)
            : { editable: true };

    if (archived) {
      return { ...base, kind: 'binary', truncated: true, hexPreview: 'This blob is in the Archive tier: rehydrate it before reading it.', ...readOnly('Archived.') };
    }
    if (size === 0) {
      return { ...base, kind: kind === 'binary' ? 'text' : kind, truncated: false, text: '', ...editableHere() };
    }

    if (kind === 'image') {
      if (size <= IMAGE_MAX_BYTES) {
        const buf = await client.downloadToBuffer(0, size);
        const mime = contentType || guessMimeType(name);
        if (mime === 'image/svg+xml') {
          return {
            ...base,
            kind: 'image',
            truncated: false,
            dataUrl: `data:${mime};utf8,${encodeURIComponent(buf.toString('utf8'))}`,
            text: buf.toString('utf8'),
            ...readOnly('An image.'),
          };
        }
        return { ...base, kind: 'image', truncated: false, dataUrl: `data:${mime};base64,${buf.toString('base64')}`, ...readOnly('An image.') };
      }
      return { ...base, kind: 'binary', truncated: true, hexPreview: 'Image exceeds 5 MB inline preview limit. Download to inspect.', ...readOnly('Too large to show.') };
    }

    // A PDF is sent whole and drawn in the window; stored compressed (Content-Encoding), its bytes
    // aren't a PDF's, so it shows as bytes like any other blob.
    if (isPdfBlob(name, contentType) && !props.contentEncoding) {
      if (size <= PDF_MAX_BYTES) {
        const buf = await client.downloadToBuffer(0, size);
        return { ...base, kind: 'pdf', truncated: false, bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), ...readOnly('A PDF.') };
      }
      return {
        ...base,
        kind: 'binary',
        truncated: true,
        hexPreview: `This PDF is larger than ${Math.round(PDF_MAX_BYTES / 1024 / 1024)} MB: download it to read it.`,
        ...readOnly('Too large to show.'),
      };
    }

    const toRead = Math.min(size, PREVIEW_MAX_BYTES);
    const buf = await client.downloadToBuffer(0, toRead);
    const truncated = size > PREVIEW_MAX_BYTES;

    if (hasNullBytes(buf)) {
      return { ...base, kind: 'binary', truncated, hexPreview: formatHexDump(buf), ...readOnly('Not text.') };
    }
    const exact = decodeUtf8Exact(buf);
    const text = exact ?? buf.toString('latin1');
    if (kind === 'binary') kind = 'text';
    const editable = truncated
      ? readOnly(`Larger than ${Math.round(PREVIEW_MAX_BYTES / 1024)} KB: only its start is shown.`)
      : exact === null
        ? readOnly('Not UTF-8 text: saving it back would change its bytes.')
        : editableHere();
    return { ...base, kind, truncated, text, ...editable };
  }

  /**
   * Writes a blob from the editor. An existing blob is replaced only if it still has the ETag it was
   * read with, keeping its content type, other headers, metadata and tier; with keepVersion, a
   * snapshot of the version replaced is taken first. A new blob is refused if one has its name.
   */
  async saveBlob(input: StorageSaveBlobInput): Promise<StorageSaveBlobResult> {
    const client = this.containerClient(input.container).getBlockBlobClient(input.name);
    const buf = Buffer.from(input.content, 'utf8');
    try {
      if (!input.etag) {
        const contentType = input.contentType || guessMimeType(input.name);
        const res = await client.upload(buf, buf.byteLength, {
          blobHTTPHeaders: { blobContentType: contentType },
          conditions: { ifNoneMatch: '*' },
        });
        return { item: { container: input.container, name: input.name, size: buf.byteLength, contentType, etag: res.etag, lastModified: res.lastModified?.toISOString(), blobType: 'BlockBlob' } };
      }
      const conditions = { ifMatch: input.etag };
      const props = await client.getProperties({ conditions });
      const snapshot = input.keepVersion ? (await client.createSnapshot({ conditions })).snapshot : undefined;
      const res = await client.upload(buf, buf.byteLength, {
        blobHTTPHeaders: headersOf(props),
        metadata: props.metadata,
        ...(props.accessTier && !props.accessTierInferred ? { tier: props.accessTier } : {}),
        conditions,
      });
      return {
        item: { container: input.container, name: input.name, size: buf.byteLength, contentType: props.contentType, etag: res.etag, lastModified: res.lastModified?.toISOString(), blobType: 'BlockBlob' },
        ...(snapshot ? { snapshot } : {}),
      };
    } catch (err) {
      throw conflictError(err, input.etag ? 'This blob changed since it was read: read it again, then save.' : `A blob named ${input.name} exists already.`);
    }
  }

  async setBlobMetadata(container: string, name: string, metadata: Record<string, string>, etag?: string): Promise<{ etag?: string }> {
    try {
      const res = await this.blobClient(container, name).setMetadata(metadata, etag ? { conditions: { ifMatch: etag } } : undefined);
      return { etag: res.etag };
    } catch (err) {
      throw conflictError(err, 'This blob changed since it was read: read it again, then save its metadata.');
    }
  }

  /** Uploads files picked in main's own dialog, streamed in blocks; names that exist are kept unless overwrite. */
  async uploadPaths(container: string, prefix: string, filePaths: string[], overwrite: boolean): Promise<StorageUploadResult> {
    const result: StorageUploadResult = { uploaded: [], canceled: false, existing: [] };
    for (const filePath of filePaths) {
      const blobName = `${cleanPrefix(prefix)}${path.basename(filePath)}`;
      const contentType = guessMimeType(blobName);
      try {
        const info = await stat(filePath);
        const res = await this.containerClient(container).getBlockBlobClient(blobName).uploadFile(filePath, {
          blobHTTPHeaders: { blobContentType: contentType },
          ...(overwrite ? {} : { conditions: { ifNoneMatch: '*' } }),
        });
        result.uploaded.push({ container, name: blobName, size: info.size, contentType, etag: res.etag, lastModified: res.lastModified?.toISOString(), blobType: 'BlockBlob' });
      } catch (err) {
        if (isConflict(err)) result.existing.push(blobName);
        else throw err;
      }
    }
    return result;
  }

  /** Uploads files dropped on the window (their bytes, read there): names only, no folders from the window. */
  async uploadData(container: string, prefix: string, files: StorageUploadFile[], overwrite: boolean): Promise<StorageUploadResult> {
    const result: StorageUploadResult = { uploaded: [], canceled: false, existing: [] };
    let total = 0;
    for (const f of files) total += f.data?.byteLength ?? 0;
    if (total > DROP_BYTES_MAX) throw new BrokerError(`Dropped files are uploaded up to ${Math.round(DROP_BYTES_MAX / 1048576)} MB at once: use Upload files… for more.`, 'refused');
    for (const f of files) {
      const base = safeFileName(f.name);
      if (!base) throw new BrokerError(`“${f.name}” isn’t a file name.`, 'refused');
      const blobName = `${cleanPrefix(prefix)}${base}`;
      const data = Buffer.from(f.data);
      const contentType = guessMimeType(base);
      try {
        const res = await this.containerClient(container).getBlockBlobClient(blobName).uploadData(data, {
          blobHTTPHeaders: { blobContentType: contentType },
          ...(overwrite ? {} : { conditions: { ifNoneMatch: '*' } }),
        });
        result.uploaded.push({ container, name: blobName, size: data.byteLength, contentType, etag: res.etag, lastModified: res.lastModified?.toISOString(), blobType: 'BlockBlob' });
      } catch (err) {
        if (isConflict(err)) result.existing.push(blobName);
        else throw err;
      }
    }
    return result;
  }

  async downloadBlobToFile(container: string, name: string, targetPath: string, snapshot?: string): Promise<void> {
    await this.explained(this.blobClient(container, name, snapshot).downloadToFile(targetPath), 'read');
  }

  /** Deletes blobs (with their snapshots), six at a time; each failure is named, the others go on. */
  async deleteBlobs(container: string, names: string[]): Promise<StorageDeleteResult> {
    const client = this.containerClient(container);
    const result: StorageDeleteResult = { deleted: 0, failed: [] };
    await runPool([...new Set(names)], DELETE_CONCURRENCY, new AbortController().signal, async (name) => {
      try {
        await client.deleteBlob(name, { deleteSnapshots: 'include' });
        result.deleted++;
      } catch (err) {
        result.failed.push({ name, message: errorText(err) });
      }
    });
    return result;
  }

  /** The current version, then its snapshots and versions, newest first. */
  async listVersions(container: string, name: string): Promise<StorageBlobVersion[]> {
    const client = this.containerClient(container);
    const out: StorageBlobVersion[] = [];
    for await (const item of client.listBlobsFlat({ prefix: name, includeSnapshots: true, includeVersions: true })) {
      if (item.name !== name) continue;
      const current = !item.snapshot && item.isCurrentVersion !== false;
      out.push({
        current,
        ...(item.snapshot ? { snapshot: item.snapshot } : {}),
        ...(item.versionId && !current ? { versionId: item.versionId } : {}),
        lastModified: item.properties.lastModified?.toISOString(),
        size: item.properties.contentLength ?? 0,
        etag: item.properties.etag,
      });
      if (out.length >= VERSIONS_MAX) break;
    }
    const time = (v: StorageBlobVersion): string => v.snapshot ?? v.lastModified ?? '';
    return out.sort((a, b) => Number(b.current) - Number(a.current) || time(b).localeCompare(time(a)));
  }

  /** Puts a snapshot's content back as the current version, keeping that one as a snapshot first. */
  async restoreVersion(container: string, name: string, snapshot: string, etag: string): Promise<StorageSaveBlobResult> {
    const client = this.containerClient(container).getBlockBlobClient(name);
    const conditions = { ifMatch: etag };
    try {
      const kept = (await client.createSnapshot({ conditions })).snapshot;
      const source = client.withSnapshot(snapshot);
      const props = await source.getProperties();
      const size = props.contentLength ?? 0;
      let newEtag: string | undefined;
      if (size <= RESTORE_IN_MEMORY_MAX) {
        const buf = await source.downloadToBuffer(0, size);
        const res = await client.upload(buf, buf.byteLength, { blobHTTPHeaders: headersOf(props), metadata: props.metadata, conditions: { ifMatch: (await client.getProperties()).etag } });
        newEtag = res.etag;
      } else {
        const poller = await client.beginCopyFromURL(source.url);
        const res = await poller.pollUntilDone();
        newEtag = res.etag;
      }
      return {
        item: { container, name, size, contentType: props.contentType, etag: newEtag, lastModified: new Date().toISOString(), blobType: 'BlockBlob' },
        ...(kept ? { snapshot: kept } : {}),
      };
    } catch (err) {
      throw conflictError(err, 'This blob changed since it was read: read it again, then restore.');
    }
  }

  /**
   * A SAS for a container or a blob, signed with the account key (it never leaves main). `limit`
   * is what the tab's environment allows: read-only there, the SAS can only read and list, for an
   * hour at most. Any SAS lasts 7 days at most.
   */
  generateSasUrl(req: StorageSasRequest, limit: { readOnly: boolean; environment?: string }): StorageSasResult {
    if (!this.sharedKey || !this.accountInfo) {
      throw new BrokerError('A SAS can be made only on a connection that has the account key.', 'refused');
    }
    let permissions = req.permissions.replace(/[^racwdlxt]/g, '');
    let hours = clamp(req.expiresInHours, 0.25, SAS_HOURS_MAX);
    let restricted: string | undefined;
    if (limit.readOnly) {
      const readOnly = permissions.replace(/[^rl]/g, '') || 'r';
      if (readOnly !== permissions || hours > 1) {
        restricted = `${limit.environment ?? 'This connection'} is read-only: read and list only, 1 hour at most.`;
      }
      permissions = readOnly;
      hours = Math.min(hours, 1);
    }
    if (!permissions) throw new BrokerError('Pick at least one right for the SAS.', 'refused');
    const expiresOn = new Date(Date.now() + hours * 3600_000);
    const protocol = this.accountInfo.blobEndpoint.startsWith('http://') ? SASProtocol.HttpsAndHttp : SASProtocol.Https;
    const query = req.blobName
      ? generateBlobSASQueryParameters(
          { containerName: req.container, blobName: req.blobName, permissions: BlobSASPermissions.parse(permissions.replace(/l/g, '')), expiresOn, protocol },
          this.sharedKey,
        )
      : generateBlobSASQueryParameters(
          { containerName: req.container, permissions: ContainerSASPermissions.parse(permissions), expiresOn, protocol },
          this.sharedKey,
        );
    const pathPart = req.blobName ? `${encodeURIComponent(req.container)}/${encodeBlobPath(req.blobName)}` : encodeURIComponent(req.container);
    return {
      url: `${this.accountInfo.blobEndpoint}/${pathPart}?${query.toString()}`,
      expiresOn: expiresOn.toISOString(),
      ...(restricted ? { restricted } : {}),
    };
  }

  // --- Tables ---

  private tableClient(tableName: string): TableClient {
    const endpoint = this.accountInfo?.tableEndpoint;
    if (!endpoint) throw new BrokerError('This connection has no Table Storage endpoint.', 'refused');
    const allowInsecure = endpoint.startsWith('http://');
    if (this.tableNamedKey) return new TableClient(endpoint, tableName, this.tableNamedKey, { allowInsecureConnection: allowInsecure });
    if (this.tableSas) return new TableClient(endpoint, tableName, this.tableSas, { allowInsecureConnection: allowInsecure });
    if (this.tableTokenCred) return new TableClient(endpoint, tableName, this.tableTokenCred, { allowInsecureConnection: allowInsecure });
    throw new Error('Table client credentials unavailable.');
  }

  async listTables(): Promise<{ tables: StorageTableInfo[]; error?: string }> {
    if (!this.tableService) return { tables: [] };
    try {
      const tables: StorageTableInfo[] = [];
      for await (const t of this.tableService.listTables()) {
        if (t.name) tables.push({ name: t.name });
      }
      return { tables: tables.sort((a, b) => a.name.localeCompare(b.name)) };
    } catch (err) {
      return { tables: [], error: errorText(err) };
    }
  }

  async createTable(name: string): Promise<void> {
    if (!this.tableService) throw new BrokerError('This connection has no Table Storage endpoint.', 'refused');
    const clean = name.trim();
    if (!/^[A-Za-z][A-Za-z0-9]{2,62}$/.test(clean)) {
      throw new BrokerError('Table names start with a letter and have 3 to 63 letters or digits.', 'refused');
    }
    await this.tableService.createTable(clean);
  }

  async deleteTable(name: string): Promise<void> {
    if (!this.tableService) throw new BrokerError('This connection has no Table Storage endpoint.', 'refused');
    await this.tableService.deleteTable(name);
  }

  /** One page of entities, each property with its Edm type and its value as text (Int64 exact). */
  async queryTable(table: string, filter?: string, continuationToken?: string, pageSize = 100): Promise<StorageTablePage> {
    const client = this.tableClient(table);
    const iter = client
      .listEntities<Record<string, unknown>>({
        ...(filter?.trim() ? { queryOptions: { filter: filter.trim() } } : {}),
        disableTypeConversion: true,
      })
      .byPage({ maxPageSize: clamp(pageSize, 1, 1000), continuationToken });
    const step = await iter.next();
    if (step.done || !step.value) return { items: [] };
    const items: StorageTableEntity[] = [];
    for (const raw of step.value) {
      const { partitionKey, rowKey, timestamp, etag, ...rest } = raw as Record<string, unknown>;
      const properties: Record<string, StorageTableValue> = {};
      for (const [key, v] of Object.entries(rest)) {
        const typed = toTableValue(v);
        if (typed) properties[key] = typed;
      }
      items.push({
        partitionKey: String(partitionKey ?? ''),
        rowKey: String(rowKey ?? ''),
        ...(typeof timestamp === 'string' ? { timestamp } : (timestamp as { value?: string } | undefined)?.value ? { timestamp: (timestamp as { value: string }).value } : {}),
        ...(typeof etag === 'string' ? { etag } : {}),
        properties,
      });
    }
    return { items, continuationToken: step.value.continuationToken || undefined };
  }

  /** A new entity: refused when one has its PartitionKey and RowKey. */
  async createTableEntity(table: string, entity: StorageEntityInput): Promise<{ etag?: string }> {
    try {
      const res = await this.tableClient(table).createEntity(toSdkEntity(entity));
      return { etag: res.etag };
    } catch (err) {
      throw conflictError(err, `An entity with these keys exists already in ${table}.`);
    }
  }

  /** Replaces the entity read with `etag`; refused when it changed since. */
  async updateTableEntity(table: string, entity: StorageEntityInput, etag: string): Promise<{ etag?: string }> {
    try {
      const res = await this.tableClient(table).updateEntity(toSdkEntity(entity), 'Replace', { etag });
      return { etag: res.etag };
    } catch (err) {
      throw conflictError(err, 'This entity changed since it was read: read it again, then save.');
    }
  }

  async deleteTableEntity(table: string, partitionKey: string, rowKey: string, etag?: string): Promise<void> {
    try {
      await this.tableClient(table).deleteEntity(partitionKey, rowKey, etag ? { etag } : undefined);
    } catch (err) {
      throw conflictError(err, 'This entity changed since it was read: read it again, then delete it.');
    }
  }

  async dispose(): Promise<void> {
    for (const ac of this.activeSearches.values()) ac.abort();
    this.activeSearches.clear();
    this.blobService = null;
    this.scopedContainerClient = null;
    this.tableService = null;
    this.sharedKey = null;
    this.tableNamedKey = null;
    this.tableSas = null;
    this.tableTokenCred = null;
    this.entraKey = null;
    this.accountInfo = null;
  }
}

// --- Helpers ---

function clamp(n: number, min: number, max: number): number {
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min;
}

function cleanPrefix(prefix: string): string {
  return prefix ? (prefix.endsWith('/') ? prefix : `${prefix}/`) : '';
}

/** A file's name alone: no folder, no "..", no characters Azure or Windows refuse. */
function safeFileName(name: string): string | null {
  const base = name.split(/[\\/]/).pop()?.trim() ?? '';
  if (!base || base === '.' || base === '..' || [...base].some((ch) => ch.charCodeAt(0) < 0x20)) return null;
  return base;
}

/** The text of a buffer when it is valid UTF-8 (a byte-order mark kept), else null. */
function decodeUtf8Exact(buf: Buffer): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf);
  } catch {
    return null;
  }
}

/** The headers to keep when a blob is written again. */
function headersOf(props: {
  contentType?: string;
  contentEncoding?: string;
  contentLanguage?: string;
  cacheControl?: string;
  contentDisposition?: string;
}): {
  blobContentType?: string;
  blobContentEncoding?: string;
  blobContentLanguage?: string;
  blobCacheControl?: string;
  blobContentDisposition?: string;
} {
  return {
    ...(props.contentType ? { blobContentType: props.contentType } : {}),
    ...(props.contentEncoding ? { blobContentEncoding: props.contentEncoding } : {}),
    ...(props.contentLanguage ? { blobContentLanguage: props.contentLanguage } : {}),
    ...(props.cacheControl ? { blobCacheControl: props.cacheControl } : {}),
    ...(props.contentDisposition ? { blobContentDisposition: props.contentDisposition } : {}),
  };
}

function statusOf(err: unknown): number | undefined {
  const e = err as { statusCode?: number; status?: number };
  return e?.statusCode ?? e?.status;
}

function isConflict(err: unknown): boolean {
  const status = statusOf(err);
  return status === 409 || status === 412;
}

/** A 409 or 412 as a refusal that says what happened; any other error as it is. */
function conflictError(err: unknown, message: string): unknown {
  return isConflict(err) ? new BrokerError(message, 'refused', { cause: err }) : err;
}

function errorText(err: unknown): string {
  return (err as Error)?.message ?? String(err);
}

const EDM_TYPES = new Set<StorageEdmType>(['String', 'Int32', 'Int64', 'Double', 'Boolean', 'DateTime', 'Guid', 'Binary']);

/** A property as the SDK returns it without conversion ({ value, type }) or a plain value. */
function toTableValue(v: unknown): StorageTableValue | null {
  if (v && typeof v === 'object' && 'type' in v && 'value' in v) {
    const { type, value } = v as { type: string; value: unknown };
    if (EDM_TYPES.has(type as StorageEdmType)) return { type: type as StorageEdmType, value: String(value) };
  }
  if (typeof v === 'string') return { type: 'String', value: v };
  if (typeof v === 'boolean') return { type: 'Boolean', value: String(v) };
  if (typeof v === 'number') return { type: Number.isInteger(v) && Math.abs(v) <= 2147483647 ? 'Int32' : 'Double', value: String(v) };
  return null;
}

/** An entity for the SDK: each property as { value, type }, so nothing is guessed or rounded. */
function toSdkEntity(entity: StorageEntityInput): TableEntity<Record<string, unknown>> {
  const out: Record<string, unknown> = { partitionKey: entity.partitionKey, rowKey: entity.rowKey };
  for (const [key, p] of Object.entries(entity.properties)) {
    if (!EDM_TYPES.has(p.type)) throw new BrokerError(`${key}: unknown type ${p.type}.`, 'refused');
    if (p.type === 'String') out[key] = p.value;
    else if (p.type === 'Boolean') out[key] = { value: p.value === 'true', type: 'Boolean' };
    else if (p.type === 'Int32' || p.type === 'Double') {
      const n = Number(p.value);
      if (!Number.isFinite(n) || (p.type === 'Int32' && !Number.isInteger(n))) throw new BrokerError(`${key}: “${p.value}” isn’t an ${p.type}.`, 'refused');
      out[key] = { value: p.value, type: p.type };
    } else if (p.type === 'Int64') {
      if (!/^-?\d{1,19}$/.test(p.value.trim())) throw new BrokerError(`${key}: “${p.value}” isn’t an Int64.`, 'refused');
      out[key] = { value: p.value.trim(), type: 'Int64' };
    } else if (p.type === 'DateTime') {
      if (Number.isNaN(Date.parse(p.value))) throw new BrokerError(`${key}: “${p.value}” isn’t a date.`, 'refused');
      out[key] = { value: new Date(p.value).toISOString(), type: 'DateTime' };
    } else {
      out[key] = { value: p.value, type: p.type };
    }
  }
  return out as TableEntity<Record<string, unknown>>;
}

