import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBlobListXml } from '../src/main/storage/blobListXml.ts';

const document = (blobs, marker = '<NextMarker />') =>
  `<?xml version="1.0" encoding="UTF-8"?><EnumerationResults ServiceEndpoint="https://sample.example/" ContainerName="test">
    <MaxResults>5000</MaxResults>
    <Blobs>${blobs}</Blobs>
    ${marker}
  </EnumerationResults>`;

test('reads a List Blobs page with hierarchy, metadata and an opaque marker', () => {
  const page = parseBlobListXml('test', document(`
    <BlobPrefix><Name>rép &amp; dir/</Name><Properties><ResourceType>directory</ResourceType></Properties></BlobPrefix>
    <Blob>
      <Name Encoded="true">x%EF%BF%BE%2By</Name>
      <Properties>
        <Content-Length>42</Content-Length><Creation-Time>Wed, 12 Jun 2024 09:34:25 GMT</Creation-Time>
        <Last-Modified>Wed, 12 Jun 2024 10:34:25 GMT</Last-Modified>
        <Content-Type>text/plain</Content-Type><Etag>&quot;etag&quot;</Etag>
        <BlobType>BlockBlob</BlobType><AccessTier>Hot</AccessTier><LeaseState>available</LeaseState>
        <Content-Encoding>gzip</Content-Encoding>
      </Properties>
      <Metadata>
        <clé> &lt;n&gt; &amp; &#x1F600; &#33; </clé><Empty />
      </Metadata>
    </Blob>
    <Blob><Name>unencoded%2F &apos;name&apos;</Name><Properties><Content-Length>0</Content-Length></Properties></Blob>
  `, '<NextMarker>tok+%2F&amp;=</NextMarker>'));
  assert.deepEqual(page.prefixes, ['rép & dir/']);
  assert.equal(page.continuationToken, 'tok+%2F&=');
  assert.deepEqual(page.items[0], {
    container: 'test', name: 'x\ufffe+y', size: 42, contentType: 'text/plain',
    etag: '"etag"', blobType: 'BlockBlob', accessTier: 'Hot', leaseState: 'available',
    createdOn: '2024-06-12T09:34:25.000Z', lastModified: '2024-06-12T10:34:25.000Z',
    metadata: { clé: ' <n> & 😀 ! ', Empty: '' },
  });
  assert.equal(page.items[1].name, "unencoded%2F 'name'");
  assert.equal(page.items[1].metadata, undefined);
});

test('accepts both empty list encodings and defers unexpected replies to the SDK', () => {
  const empty = { items: [], prefixes: [], continuationToken: undefined };
  assert.deepEqual(parseBlobListXml('test', document('\n  ')), empty);
  assert.deepEqual(parseBlobListXml('test', document('').replace('<Blobs></Blobs>', '<Blobs />')), empty);
  assert.equal(parseBlobListXml('test', document('<Blob><Name>x</Name></Blob>')), undefined);
  assert.equal(parseBlobListXml('test', document('<Blob>')), undefined);
  assert.equal(parseBlobListXml('test', '<Error><Code>Unexpected</Code></Error>'), undefined);
});
