// GraphQL lot ③: the live view's protocols (shared/gqlLive.ts), @defer and @stream
// (shared/gqlIncremental.ts), uploads (shared/gqlUpload.ts), APQ and trusted documents
// (shared/gqlPersisted.ts), the trace and the resolvers' cascade (shared/gqlTrace.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildSchema, parse } from 'graphql';
import {
  SseParser,
  closeCodeText,
  eventObject,
  gapNote,
  initPayload,
  initPreview,
  jsonLines,
  liveCell,
  liveColumns,
  matchesLive,
  pickedProtocol,
  readSseEvent,
  readWsMessage,
  renewAt,
  subscriptionUrlOf,
  wsComplete,
  wsSubprotocols,
  wsSubscribe,
} from '../src/shared/gqlLive.ts';
import { MultipartReader, arrivalText, boundaryOf, deferredLabels, mergeIncremental, wantsIncremental } from '../src/shared/gqlIncremental.ts';
import { isUploadPath, mimeOf, multipartBody, uploadOperations, uploadPath, uploadSlots } from '../src/shared/gqlUpload.ts';
import { apqExtension, defaultSend, findTrusted, persistedNotFound, persistedNotSupported, persistedOnly, readManifest, squeeze, trustedBody } from '../src/shared/gqlPersisted.ts';
import { cascadeSummary, isTraceparent, resolverCascade, shortTraceId, traceTemplateProblem, traceUrlOf, traceparentOf } from '../src/shared/gqlTrace.ts';

describe('live: addresses and protocols', () => {
  it('deduces ws(s):// from the API, keeps an override, goes back to http for SSE', () => {
    assert.equal(subscriptionUrlOf('https://api.contoso.com/graphql', 'graphql-transport-ws'), 'wss://api.contoso.com/graphql');
    assert.equal(subscriptionUrlOf('http://localhost:4100/graphql', 'graphql-ws'), 'ws://localhost:4100/graphql');
    assert.equal(subscriptionUrlOf('https://api.contoso.com/graphql', 'sse'), 'https://api.contoso.com/graphql');
    assert.equal(subscriptionUrlOf('https://api.contoso.com/graphql', 'sse', 'wss://live.contoso.com/stream'), 'https://live.contoso.com/stream');
    assert.equal(subscriptionUrlOf('https://api.contoso.com/graphql', 'graphql-transport-ws', 'wss://live.contoso.com/ws'), 'wss://live.contoso.com/ws');
  });
  it('asks for both subprotocols in Auto and reads the one picked', () => {
    assert.deepEqual(wsSubprotocols('auto'), ['graphql-transport-ws', 'graphql-ws']);
    assert.deepEqual(wsSubprotocols('graphql-ws'), ['graphql-ws']);
    assert.equal(pickedProtocol('graphql-transport-ws', 'auto'), 'graphql-transport-ws');
    assert.equal(pickedProtocol('', 'auto'), 'graphql-ws');
    assert.equal(pickedProtocol('', 'graphql-transport-ws'), 'graphql-transport-ws');
  });
  it('places the credential in connection_init by template, and masks it in the preview', () => {
    const h = { authorization: 'Bearer abc.def.ghi', 'x-api-key': 'k123' };
    assert.deepEqual(initPayload('authorization', h), { Authorization: 'Bearer abc.def.ghi', 'x-api-key': 'k123' });
    assert.deepEqual(initPayload('headers', h), { headers: { Authorization: 'Bearer abc.def.ghi', 'x-api-key': 'k123' } });
    assert.deepEqual(initPayload('authToken', h), { authToken: 'abc.def.ghi', headers: { 'x-api-key': 'k123' } });
    assert.deepEqual(initPayload('none', h), {});
    const preview = initPreview('headers', h);
    assert.ok(!preview.includes('abc.def.ghi') && !preview.includes('k123'));
    assert.match(preview, /Bearer •••• \(11 characters\)/);
    assert.match(preview, /"type": "connection_init"/);
  });
  it('writes and reads both WebSocket protocols', () => {
    assert.deepEqual(JSON.parse(wsSubscribe('graphql-transport-ws', '1', { query: 'subscription{a}' })), { id: '1', type: 'subscribe', payload: { query: 'subscription{a}' } });
    assert.equal(JSON.parse(wsSubscribe('graphql-ws', '1', { query: 'x' })).type, 'start');
    assert.equal(JSON.parse(wsComplete('graphql-ws', '1')).type, 'stop');
    assert.equal(JSON.parse(wsComplete('graphql-transport-ws', '1')).type, 'complete');
    assert.deepEqual(readWsMessage('graphql-transport-ws', '{"type":"connection_ack"}'), { type: 'ack' });
    assert.deepEqual(readWsMessage('graphql-transport-ws', '{"id":"1","type":"next","payload":{"data":{"a":1}}}'), { type: 'next', id: '1', payload: { data: { a: 1 } } });
    assert.deepEqual(readWsMessage('graphql-ws', '{"id":1,"type":"data","payload":{"data":{"a":1}}}'), { type: 'next', id: '1', payload: { data: { a: 1 } } });
    assert.deepEqual(readWsMessage('graphql-ws', '{"type":"ka"}'), { type: 'keepAlive' });
    assert.equal(readWsMessage('graphql-transport-ws', '{"type":"ka"}').type, 'unknown');
    assert.deepEqual(readWsMessage('graphql-transport-ws', '{"id":"1","type":"error","payload":[{"message":"no"}]}'), { type: 'error', id: '1', errors: [{ message: 'no' }] });
    assert.deepEqual(readWsMessage('graphql-ws', '{"id":"1","type":"error","payload":{"message":"no"}}'), { type: 'error', id: '1', errors: [{ message: 'no' }] });
    assert.equal(readWsMessage('graphql-ws', '{"type":"connection_error","payload":{"message":"bad"}}').type, 'connectionError');
    assert.equal(readWsMessage('graphql-ws', 'not json').type, 'unknown');
  });
  it('explains close codes, and says when a new token may help', () => {
    const c = closeCodeText(4401, 'Unauthorized');
    assert.equal(c.title, 'Closed 4401 Unauthorized');
    assert.ok(c.renew);
    assert.match(c.detail, /5 minutes/);
    assert.ok(closeCodeText(1006).retry);
    assert.match(closeCodeText(1006).detail, /graphql-sse/);
    assert.equal(closeCodeText(4429).title, 'Closed 4429 Too many initialisation requests');
    assert.equal(closeCodeText(4999).title, 'Closed 4999');
  });
  it('words the gap of a reconnection, and renews 5 minutes before the end', () => {
    assert.equal(gapNote(400), '0.4 s without a connection: events may have passed');
    assert.equal(gapNote(12_400), '12 s without a connection: events may have passed');
    assert.equal(renewAt(1_000_000, 0), 1_000_000 - 300_000);
    assert.equal(renewAt(100_000, 0), 10_000);
    assert.equal(renewAt(undefined, 0), null);
  });
});

describe('live: server-sent events', () => {
  it('reads events split anywhere across chunks', () => {
    const p = new SseParser();
    assert.deepEqual(p.push('event: next\nda'), []);
    const a = p.push('ta: {"data":{"a":1}}\n\n: ping\n\nevent: complete\r\ndata:\r\n\r\n');
    assert.equal(a.length, 2);
    assert.deepEqual(readSseEvent(a[0]), { type: 'next', id: '1', payload: { data: { a: 1 } } });
    assert.equal(readSseEvent(a[1]).type, 'complete');
    const b = p.push('data: line1\ndata: line2\n\n');
    assert.equal(b[0].data, 'line1\nline2');
    assert.equal(b[0].event, 'message');
  });
});

describe('live: the board', () => {
  const p1 = { data: { orderStatusChanged: { number: 'SO-1', from: 'OPEN', to: 'SHIPPED', by: { name: 'bot' }, lines: [1] } } };
  it('finds the root field’s object and its columns', () => {
    assert.deepEqual(eventObject(p1), p1.data.orderStatusChanged);
    const cols = liveColumns([p1]);
    assert.deepEqual(cols.map((c) => c.name), ['number', 'from', 'to', 'by.name']);
    assert.equal(liveCell(p1, cols[3]), 'bot');
    assert.equal(liveCell({ data: { x: 1 } }, { name: 'value', path: [] }), '1');
  });
  it('filters on this computer and exports JSON Lines', () => {
    assert.ok(matchesLive('{"to":"SHIPPED"}', 'shipped'));
    assert.ok(!matchesLive('{"to":"OPEN"}', 'shipped'));
    assert.ok(matchesLive('x', '  '));
    const lines = jsonLines([{ seq: 1, at: Date.UTC(2026, 10, 23), text: '{"data":\n{"a":1}}', bytes: 12, errors: 0 }]).trim().split('\n');
    assert.equal(lines.length, 1);
    assert.deepEqual(JSON.parse(lines[0]), { arrived: '2026-11-23T00:00:00.000Z', seq: 1, payload: { data: { a: 1 } } });
    assert.equal(jsonLines([]), '');
  });
});

describe('incremental: @defer and @stream', () => {
  it('sees @defer and @stream in a document and names their labels', () => {
    const doc = parse('query { order(id: 1) { id ... @defer(label: "lines") { lines { sku } } } orders @stream(initialCount: 2) { id } }');
    assert.ok(wantsIncremental(doc));
    assert.deepEqual(deferredLabels(doc), ['lines']);
    assert.ok(!wantsIncremental(parse('{ a }')));
  });
  it('reads multipart/mixed parts across chunks', () => {
    assert.equal(boundaryOf('multipart/mixed; boundary="graphql"; deferSpec=20220824'), 'graphql');
    assert.equal(boundaryOf('multipart/mixed;boundary=-'), '-');
    assert.equal(boundaryOf('application/json'), null);
    const r = new MultipartReader('graphql');
    const all = '\r\n--graphql\r\nContent-Type: application/json; charset=utf-8\r\n\r\n{"data":{"a":1},"hasNext":true}\r\n--graphql\r\nContent-Type: application/json\r\n\r\n{"incremental":[{"data":{"b":2},"path":[]}],"hasNext":false}\r\n--graphql--\r\n';
    const out = [];
    for (let i = 0; i < all.length; i += 7) out.push(...r.push(all.slice(i, i + 7)));
    assert.deepEqual(out, ['{"data":{"a":1},"hasNext":true}', '{"incremental":[{"data":{"b":2},"path":[]}],"hasNext":false}']);
    assert.ok(r.ended);
    // Apollo's boundary "-": "---" inside a part's JSON doesn't end it.
    const apollo = new MultipartReader('-');
    const parts = apollo.push('\r\n---\r\ncontent-type: application/json\r\n\r\n{"data":{"note":"a --- b"},"hasNext":true}\r\n---\r\ncontent-type: application/json\r\n\r\n{"hasNext":false}\r\n-----\r\n');
    assert.deepEqual(parts, ['{"data":{"note":"a --- b"},"hasNext":true}', '{"hasNext":false}']);
    assert.ok(apollo.ended);
  });
  it('merges deferSpec 20220824 parts: defer at a path, stream items appended', () => {
    const parts = [
      { ms: 10, bytes: 50, text: '{"data":{"order":{"id":"O1"},"orders":[{"id":"O1"},{"id":"O2"}]},"hasNext":true}' },
      { ms: 120, bytes: 60, text: '{"incremental":[{"data":{"lines":[{"sku":"A"}]},"path":["order"],"label":"lines"}],"hasNext":true}' },
      { ms: 200, bytes: 40, text: '{"incremental":[{"items":[{"id":"O3"}],"path":["orders",2]}],"hasNext":true}' },
      { ms: 220, bytes: 20, text: '{"hasNext":false}' },
    ];
    const m = mergeIncremental(parts);
    assert.deepEqual(m.answer.data, { order: { id: 'O1', lines: [{ sku: 'A' }] }, orders: [{ id: 'O1' }, { id: 'O2' }, { id: 'O3' }] });
    assert.deepEqual(
      m.arrivals.map((a) => [a.kind, a.path ?? '', a.label ?? '', a.items ?? 0]),
      [
        ['initial', '', '', 0],
        ['defer', 'order', 'lines', 0],
        ['stream', 'orders', '', 1],
        ['end', '', '', 0],
      ],
    );
    assert.ok(m.done);
    assert.equal(arrivalText(m.arrivals[1]), '@defer “lines” at order');
  });
  it('merges graphql-js 17’s parts: pending ids, subPath, completed errors', () => {
    const parts = [
      { ms: 1, bytes: 1, text: '{"data":{"order":{"id":"O1"}},"pending":[{"id":"0","path":["order"],"label":"more"},{"id":"1","path":["order","lines"]}],"hasNext":true}' },
      { ms: 2, bytes: 1, text: '{"incremental":[{"id":"0","data":{"total":3}},{"id":"0","subPath":["customer"],"data":{"name":"Ann"}}],"completed":[{"id":"0"}],"hasNext":true}' },
      { ms: 3, bytes: 1, text: '{"incremental":[{"id":"1","items":[{"sku":"A"},{"sku":"B"}]}],"completed":[{"id":"1","errors":[{"message":"late"}]}],"hasNext":false}' },
    ];
    const m = mergeIncremental(parts);
    assert.deepEqual(m.answer.data, { order: { id: 'O1', total: 3, customer: { name: 'Ann' }, lines: [{ sku: 'A' }, { sku: 'B' }] } });
    assert.equal(m.answer.errors.length, 1);
    assert.equal(m.arrivals[1].label, 'more');
    assert.equal(m.arrivals[1].path, 'order');
    assert.equal(m.arrivals.filter((a) => a.kind === 'stream')[0].items, 2);
  });
  it('merges the 2020 format and marks a part that isn’t JSON', () => {
    const m = mergeIncremental([
      { ms: 1, bytes: 1, text: '{"data":{"a":{"x":1}},"hasNext":true}' },
      { ms: 2, bytes: 1, text: '{"data":{"y":2},"path":["a"],"label":"y","hasNext":true}' },
      { ms: 3, bytes: 1, text: 'oops' },
    ]);
    assert.deepEqual(m.answer.data, { a: { x: 1, y: 2 } });
    assert.equal(m.arrivals[2].kind, 'unreadable');
    assert.ok(!m.done);
  });
});

describe('uploads: the multipart request specification', () => {
  const schema = buildSchema('scalar Upload type Query { a: Int } type Mutation { up(file: Upload!, files: [Upload!]): Int }');
  it('finds the variables that take a file', () => {
    const doc = parse('mutation Up($file: Upload!, $files: [Upload!], $n: Int) { up(file: $file, files: $files) }');
    assert.deepEqual(uploadSlots(schema, doc, 'Up'), [
      { variable: 'file', list: false, required: true, typeText: 'Upload!' },
      { variable: 'files', list: true, required: false, typeText: '[Upload!]' },
    ]);
    assert.equal(uploadPath({ variable: 'files', list: true, required: false, typeText: '' }, 1), 'variables.files.1');
  });
  it('writes the operations with null where each file goes, and the map', () => {
    const { operations, map } = uploadOperations({ query: 'mutation', variables: { n: 1 } }, [
      { path: 'variables.file', name: 'a.png' },
      { path: 'variables.files.1', name: 'b.txt' },
    ]);
    assert.deepEqual(JSON.parse(operations), { query: 'mutation', variables: { n: 1, file: null, files: [undefined, null].map((x) => x ?? null) } });
    assert.deepEqual(JSON.parse(map), { 0: ['variables.file'], 1: ['variables.files.1'] });
    assert.throws(() => uploadOperations({ query: 'x' }, [{ path: '__proto__.x', name: 'a' }]));
    assert.ok(isUploadPath('variables.input.attachment'));
    assert.ok(!isUploadPath('query'));
  });
  it('builds the body’s bytes in the spec’s order', () => {
    const body = new TextDecoder().decode(
      multipartBody('b1', [
        { name: 'operations', value: '{}' },
        { name: 'map', value: '{"0":["variables.file"]}' },
        { name: '0', filename: 'a"b.txt', type: 'text/plain', bytes: new TextEncoder().encode('hello') },
      ]),
    );
    assert.equal(
      body,
      '--b1\r\nContent-Disposition: form-data; name="operations"\r\n\r\n{}\r\n--b1\r\nContent-Disposition: form-data; name="map"\r\n\r\n{"0":["variables.file"]}\r\n--b1\r\nContent-Disposition: form-data; name="0"; filename="a%22b.txt"\r\nContent-Type: text/plain\r\n\r\nhello\r\n--b1--\r\n',
    );
    assert.equal(mimeOf('x.PNG'), 'image/png');
    assert.equal(mimeOf('x.bin'), 'application/octet-stream');
  });
});

describe('persisted: APQ and trusted documents', () => {
  it('reads the server’s APQ answers', () => {
    assert.deepEqual(apqExtension('abc'), { persistedQuery: { version: 1, sha256Hash: 'abc' } });
    assert.ok(persistedNotFound({ errors: [{ message: 'PersistedQueryNotFound', extensions: { code: 'PERSISTED_QUERY_NOT_FOUND' } }] }));
    assert.ok(persistedNotFound({ errors: [{ message: 'PersistedQueryNotFound' }] }));
    assert.ok(persistedNotSupported({ errors: [{ message: 'PersistedQueryNotSupported' }] }));
    assert.ok(!persistedNotFound({ errors: [{ message: 'Cannot query field' }] }));
    assert.ok(persistedOnly({ errors: [{ message: 'Only persisted operations are allowed.' }] }));
  });
  it('reads Apollo, Relay and Hasura manifests', () => {
    const apollo = readManifest(JSON.stringify({ format: 'apollo-persisted-query-manifest', version: 1, operations: [{ id: 'h1', name: 'Orders', type: 'query', body: 'query Orders { orders { totalCount } }' }] }));
    assert.equal(apollo.format, 'apollo');
    assert.deepEqual(apollo.operations[0], { id: 'h1', name: 'Orders', kind: 'query', body: 'query Orders { orders { totalCount } }' });
    const relay = readManifest('﻿{"abc":"query Viewer { viewer { id } }","def":"mutation M { x }"}');
    assert.equal(relay.format, 'relay');
    assert.deepEqual(relay.operations.map((o) => [o.id, o.name, o.kind]), [
      ['abc', 'Viewer', 'query'],
      ['def', 'M', 'mutation'],
    ]);
    const hasura = readManifest(JSON.stringify({ query_collections: [{ name: 'allowed-queries', definition: { queries: [{ name: 'getOrders', query: 'query getOrders { orders { id } }' }] } }] }));
    assert.equal(hasura.format, 'hasura');
    assert.equal(hasura.operations[0].name, 'getOrders');
    assert.match(readManifest('nope').error, /isn’t JSON/);
    assert.ok(readManifest('[1,2]').error);
    assert.equal(defaultSend('apollo'), 'hash');
    assert.equal(defaultSend('relay'), 'id');
    assert.equal(defaultSend('hasura'), 'text');
  });
  it('finds the manifest’s operation by hash or by text, never by name alone', () => {
    const m = { format: 'relay', operations: [{ id: 'abc', name: 'Viewer', body: 'query Viewer {\n  viewer { id }\n}' }] };
    assert.equal(findTrusted(m, 'whatever', 'abc')?.id, 'abc');
    assert.equal(findTrusted(m, 'query Viewer { viewer { id } } # mine', 'zzz')?.id, 'abc');
    assert.equal(findTrusted(m, 'query Viewer { viewer { id name } }', 'zzz'), null);
    assert.equal(squeeze('query  A ( $a : Int ) {\n x ,  y }'), 'query A($a:Int){x y}');
  });
  it('sends a trusted operation by its hash, id, documentId or text', () => {
    const op = { id: 'h1', body: 'query A { a }' };
    assert.deepEqual(trustedBody(op, 'hash', { x: 1 }, 'A'), { variables: { x: 1 }, operationName: 'A', extensions: { persistedQuery: { version: 1, sha256Hash: 'h1' } } });
    assert.deepEqual(trustedBody(op, 'id', undefined, undefined), { id: 'h1' });
    assert.deepEqual(trustedBody(op, 'documentId', undefined, 'A'), { operationName: 'A', documentId: 'h1' });
    assert.deepEqual(trustedBody(op, 'text', undefined, undefined), { query: 'query A { a }' });
  });
});

describe('trace: traceparent and the resolvers’ cascade', () => {
  it('builds a W3C traceparent, never all zeros', () => {
    const t = traceparentOf(new Uint8Array(24).fill(0xab));
    assert.equal(t.traceparent, `00-${'ab'.repeat(16)}-${'ab'.repeat(8)}-01`);
    assert.ok(isTraceparent(t.traceparent));
    const z = traceparentOf(new Uint8Array(24));
    assert.ok(isTraceparent(z.traceparent));
    assert.ok(!isTraceparent(`00-${'0'.repeat(32)}-${'1'.repeat(16)}-01`));
    assert.throws(() => traceparentOf(new Uint8Array(3)));
    assert.equal(shortTraceId('4bf92f3577b34da6a3ce929d0e0e4736'), '4bf92f35…4736');
  });
  it('fills the tool’s template, an http(s) address only', () => {
    const ids = { traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) };
    assert.equal(traceUrlOf('http://localhost:16686/trace/{traceId}', ids), `http://localhost:16686/trace/${'a'.repeat(32)}`);
    assert.equal(traceUrlOf('javascript:alert({traceId})', ids), null);
    assert.equal(traceUrlOf('https://x/{spanId}', ids), null);
    assert.equal(traceUrlOf('', ids), null);
    assert.match(traceTemplateProblem('https://x/'), /\{traceId\}/);
    assert.equal(traceTemplateProblem('https://x/{traceId}'), null);
    assert.equal(traceTemplateProblem('file:///{traceId}'), 'An https:// address, with {traceId} in it.');
  });
  it('draws Apollo tracing as a cascade, the slowest first', () => {
    const answer = {
      extensions: {
        tracing: {
          version: 1,
          duration: 412_000_000,
          execution: {
            resolvers: [
              { path: ['orders'], parentType: 'Query', fieldName: 'orders', returnType: 'OrderConnection!', startOffset: 1_000_000, duration: 20_000_000 },
              { path: ['orders', 'edges', 0, 'node', 'shipment'], parentType: 'Order', fieldName: 'shipment', returnType: 'Shipment', startOffset: 25_000_000, duration: 320_000_000 },
              { path: ['bad'], startOffset: 'x' },
            ],
          },
        },
      },
    };
    const c = resolverCascade(answer);
    assert.equal(c.source, 'apollo-tracing');
    assert.equal(c.totalMs, 412);
    assert.deepEqual(c.rows.map((r) => [r.field, r.durMs, r.depth]), [
      ['Order.shipment', 320, 3],
      ['Query.orders', 20, 0],
    ]);
    assert.equal(cascadeSummary(c), 'Slowest first: Order.shipment, 320 ms. The rest of the story is in the trace.');
    const st = resolverCascade({}, [{ name: 'db', dur: 3.2 }, { name: 'resolve', dur: 9, desc: 'Resolvers' }, { name: 'miss' }]);
    assert.equal(st.source, 'server-timing');
    assert.equal(st.rows[0].field, 'resolve · Resolvers');
    assert.equal(resolverCascade({}, []), null);
    assert.equal(resolverCascade(answer, [], 1).hidden, 1);
  });
});
