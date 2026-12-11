// Seed realistic blobs, metadata, and tables into local Azurite (UseDevelopmentStorage=true)
// for testing Ridestack's Storage Explorer.
import { BlobServiceClient } from '@azure/storage-blob';
import { TableClient, TableServiceClient } from '@azure/data-tables';

const CONNECTION_STRING = 'UseDevelopmentStorage=true';

const blobService = BlobServiceClient.fromConnectionString(CONNECTION_STRING);
const tableService = TableServiceClient.fromConnectionString(CONNECTION_STRING);

async function putBlob(containerName, blobName, content, contentType, metadata = {}) {
  const container = blobService.getContainerClient(containerName);
  await container.createIfNotExists();
  const client = container.getBlockBlobClient(blobName);
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  await client.upload(buf, buf.length, {
    blobHTTPHeaders: { blobContentType: contentType },
    metadata,
  });
}

async function main() {
  console.log('Seeding Azurite containers and blobs...');

  await putBlob(
    'app-configs',
    'prod/checkout-service.json',
    JSON.stringify({ service: 'checkout', env: 'prod', retries: 3, timeoutMs: 4500, endpoint: 'https://checkout.internal' }, null, 2),
    'application/json',
    { env: 'prod', owner: 'payments-team' },
  );
  await putBlob(
    'app-configs',
    'prod/feature-flags.json',
    JSON.stringify({ storageExplorer: true, fastSearch: true, darkModeDefault: false }, null, 2),
    'application/json',
    { env: 'prod', owner: 'platform' },
  );
  await putBlob(
    'app-configs',
    'staging/routes.yaml',
    'routes:\n  - path: /api/orders\n    upstream: checkout-service\n  - path: /api/health\n    upstream: health\n',
    'text/yaml',
    { env: 'staging' },
  );
  await putBlob('app-configs', 'README.md', '# Storage Configs\n\nContains environment configuration files.\n', 'text/markdown');

  await putBlob(
    'orders-archive',
    '2026/01/order-10421.json',
    JSON.stringify({ orderId: 10421, status: 'SHIPPED', total: 149.9, currency: 'EUR', traceId: 'tr-10421' }, null, 2),
    'application/json',
    { year: '2026', month: '01' },
  );
  await putBlob(
    'orders-archive',
    '2026/02/order-10999-failed.json',
    JSON.stringify({ orderId: 10999, status: 'FAILED', error: 'PAYMENT_TIMEOUT', traceId: 'tr-99812', total: 89.5 }, null, 2),
    'application/json',
    { year: '2026', month: '02', status: 'failed' },
  );
  await putBlob(
    'orders-archive',
    '2026/02/export-summary.csv',
    'orderId,status,amount\n10421,SHIPPED,149.90\n10999,FAILED,89.50\n',
    'text/csv',
  );

  // Larger log blob (> 15 KB) to test size:>10kb and content search
  const fillerLines = Array.from({ length: 220 }, (_, i) => `2026-11-15T10:${String(i % 60).padStart(2, '0')}:00Z INFO Worker processed batch #${i + 1}`);
  fillerLines.splice(42, 0, '2026-11-15T10:12:33Z ERROR FAILED to charge card traceId=tr-99812 orderId=10999');
  await putBlob(
    'diagnostics-logs',
    'worker/2026-11-15-errors.log',
    fillerLines.join('\n'),
    'text/plain',
    { service: 'worker', severity: 'error' },
  );
  await putBlob(
    'diagnostics-logs',
    'api/2026-11-14-access.log',
    '2026-11-14T22:01:10Z INFO GET /health 200 2ms\n2026-11-14T22:01:15Z WARN POST /checkout 504 4501ms traceId=tr-99812\n',
    'text/plain',
    { service: 'api' },
  );

  await putBlob(
    'media-assets',
    'icons/ridestack-badge.svg',
    '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" rx="18" fill="#0078D4"/><text x="48" y="56" font-family="sans-serif" font-size="28" fill="#fff" text-anchor="middle">BR</text></svg>',
    'image/svg+xml',
  );
  await putBlob(
    'media-assets',
    'binary/header.bin',
    Buffer.from([0x42, 0x52, 0x00, 0xff, 0x10, 0x20, 0xde, 0xad, 0xbe, 0xef, 0x01, 0x02, 0x03, 0x04]),
    'application/octet-stream',
  );

  console.log('Seeding Azurite tables...');
  for (const tableName of ['AuditEvents', 'FeatureFlags']) {
    await tableService.createTable(tableName).catch((err) => {
      if (err?.statusCode !== 409) throw err;
    });
  }

  const auditClient = TableClient.fromConnectionString(CONNECTION_STRING, 'AuditEvents');
  await auditClient.upsertEntity({
    partitionKey: 'checkout',
    rowKey: 'evt-10999',
    status: 'FAILED',
    traceId: 'tr-99812',
    retries: 3,
  });
  await auditClient.upsertEntity({
    partitionKey: 'checkout',
    rowKey: 'evt-10421',
    status: 'SHIPPED',
    traceId: 'tr-10421',
    retries: 0,
  });
  await auditClient.upsertEntity({
    partitionKey: 'worker',
    rowKey: 'evt-20001',
    status: 'OK',
    durationMs: 142,
  });

  const flagsClient = TableClient.fromConnectionString(CONNECTION_STRING, 'FeatureFlags');
  await flagsClient.upsertEntity({ partitionKey: 'prod', rowKey: 'storage-explorer', enabled: true, rolloutPct: 100 });
  await flagsClient.upsertEntity({ partitionKey: 'staging', rowKey: 'vector-search', enabled: false, rolloutPct: 10 });

  console.log('Seed complete!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
