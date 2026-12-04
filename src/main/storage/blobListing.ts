import { ContainerClient, newPipeline, type BlobItem } from '@azure/storage-blob';
import { createHttpHeaders, createPipelineRequest, RestError } from '@azure/core-rest-pipeline';
import type { StorageBlobHierarchyPage, StorageBlobItem } from '../../shared/types';
import { parseBlobListXml, xmlText } from './blobListXml';

interface ListOptions {
  prefix?: string;
  delimiter?: string;
  includeMetadata?: boolean;
  maxPageSize: number;
  continuationToken?: string;
  abortSignal?: AbortSignal;
}

export function toBlobItem(container: string, item: BlobItem): StorageBlobItem {
  return {
    container,
    name: item.name,
    size: item.properties.contentLength ?? 0,
    lastModified: item.properties.lastModified?.toISOString(),
    createdOn: item.properties.createdOn?.toISOString(),
    contentType: item.properties.contentType,
    etag: item.properties.etag,
    blobType: item.properties.blobType,
    accessTier: item.properties.accessTier,
    leaseState: item.properties.leaseState,
    ...(item.metadata ? { metadata: { ...item.metadata } } : {}),
  };
}

/** Uses the ContainerClient's authenticated, retrying SDK transport for an untyped List Blobs response. */
export class BlobListing extends ContainerClient {
  constructor(client: ContainerClient) {
    super(client.url, newPipeline(client.credential));
  }

  async listPage(options: ListOptions): Promise<StorageBlobHierarchyPage> {
    const url = new URL(this.url);
    // Preserve the raw SAS query when appending the operation parameters.
    const params = new URLSearchParams({
      comp: 'list',
      restype: 'container',
      maxresults: String(options.maxPageSize),
    });
    if (options.prefix) params.set('prefix', options.prefix);
    if (options.delimiter) params.set('delimiter', options.delimiter);
    if (options.includeMetadata) params.set('include', 'metadata');
    if (options.continuationToken) params.set('marker', options.continuationToken);
    url.search += (url.search ? '&' : '?') + params.toString().replace(/\+/g, '%20');

    const result = await this.storageClientContext.sendRequest(createPipelineRequest({
      url: url.href,
      method: 'GET',
      headers: createHttpHeaders({
        'x-ms-version': this.storageClientContext.version,
        accept: 'application/xml',
      }),
      allowInsecureConnection: true, // The SDK also allows HTTP storage emulators.
      abortSignal: options.abortSignal,
    }));
    if (result.status !== 200) {
      const body = result.bodyAsText ?? '';
      const code = result.headers.get('x-ms-error-code') ?? /<Code>([^<]*)<\/Code>/.exec(body)?.[1];
      const message = /<Message>([^<]*)<\/Message>/.exec(body)?.[1];
      throw new RestError(message ? xmlText(message) : `Couldn’t list blobs (HTTP ${result.status}).`, {
        statusCode: result.status,
        code,
        request: result.request,
        response: result,
      });
    }

    return parseBlobListXml(this.containerName, result.bodyAsText ?? '') ?? this.listWithSdk(options);
  }

  private async listWithSdk({ delimiter, maxPageSize, continuationToken, ...options }: ListOptions): Promise<StorageBlobHierarchyPage> {
    const pages = delimiter ? this.listBlobsByHierarchy(delimiter, options) : this.listBlobsFlat(options);
    const { value } = await pages.byPage({ maxPageSize, continuationToken }).next();
    const prefixes: { name: string }[] = value?.segment.blobPrefixes ?? [];
    return {
      prefixes: prefixes.map((prefix) => prefix.name),
      items: (value?.segment.blobItems ?? []).map((item: BlobItem) => toBlobItem(this.containerName, item)),
      continuationToken: value?.continuationToken || undefined,
    };
  }
}
