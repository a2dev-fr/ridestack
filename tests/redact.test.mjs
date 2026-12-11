// What an error report or a crash record may keep (src/shared/redact.ts). `npm test`: Node runs
// the TypeScript module as it is (type stripping, Node 22.18 or later).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createMasker, removeSecrets, removeSecretsDeep } from '../src/shared/redact.ts';

/** Every case: the text, then what must not survive (or null: the text stays as it is). */
const removed = (text, ...secrets) => {
  const out = removeSecrets(text);
  for (const s of secrets) assert.ok(!out.includes(s), `"${s}" survived in: ${out}`);
  assert.ok(out.includes('[removed]'), `nothing removed in: ${out}`);
  return out;
};

describe('removeSecrets', () => {
  it('removes JSON secrets, whatever the key', () => {
    assert.equal(removeSecrets('{"password":"hunter2"}'), '{"password":"[removed]"}');
    assert.equal(removeSecrets('{"SharedAccessKey": "abc+def/="}'), '{"SharedAccessKey": "[removed]"}');
    removed('{"client_secret":"s3cr3t","x":1}', 's3cr3t');
    removed('{"apiKey":"k-123"}', 'k-123');
    removed(String.raw`{"password":"x\"yz w"}`, 'x', 'yz w');
  });

  it('removes a GraphQL API’s token and secret headers', () => {
    removed("curl 'https://api.test/graphql' -H 'authorization: Bearer ghp_abcdefghijklmnop1234'", 'ghp_abcdefghijklmnop1234');
    removed('sent Bearer opaque-token-0123456789abcdef to the API', 'opaque-token-0123456789abcdef');
    removed('Ocp-Apim-Subscription-Key: 0123456789abcdef', '0123456789abcdef');
    removed('x-hasura-admin-secret: myadminsecret', 'myadminsecret');
    removed('x-api-key: da2-abcdefghijkl', 'da2-abcdefghijkl');
  });

  it('removes quoted values with spaces', () => {
    assert.equal(removeSecrets(`password = "quoted secret"`), `password = "[removed]"`);
    assert.equal(removeSecrets(`token: 'a b c'`), `token: '[removed]'`);
  });

  it('removes connection string values up to the next ";", spaces included', () => {
    assert.equal(
      removeSecrets('Endpoint=sb://x.servicebus.windows.net/;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=abc+de/f=='),
      'Endpoint=sb://x.servicebus.windows.net/;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=[removed]',
    );
    removed('Host=h;Username=bob;Password=my pass;Port=5672', 'my pass', ' pass');
    removed('Host=h;Password=my pass', 'my pass', ' pass');
    removed('DefaultEndpointsProtocol=https;AccountName=a;AccountKey=xyz/123==;EndpointSuffix=core.windows.net', 'xyz/123==');
  });

  it('removes secrets in plain text', () => {
    assert.equal(removeSecrets('password: hunter2 was refused'), 'password: [removed] was refused');
    removed('Authorization: Bearer abc.def.ghi', 'abc.def.ghi');
    removed('Authorization: Basic Ym9iOnNlY3JldA==', 'Ym9iOnNlY3JldA==');
    removed('x-api-key: k_live_123', 'k_live_123');
    removed('SharedAccessSignature sr=https%3A%2F%2Fx&sig=abc%2Bdef&se=1&skn=k', 'abc%2Bdef');
    removed('https://x.blob.core.windows.net/c?sv=1&sig=abc123&se=2', 'abc123');
  });

  it('removes the password of an address, "/" included', () => {
    assert.equal(removeSecrets('amqp://bob:pa/ss@host:5672'), 'amqp://bob:[removed]@host:5672');
    assert.equal(removeSecrets('amqps://bob:secret@host'), 'amqps://bob:[removed]@host');
  });

  it('removes tokens whatever names them', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
    assert.equal(removeSecrets(`refused ${jwt} (expired)`), 'refused [removed] (expired)');
    assert.equal(removeSecrets('key sb_secret_AbC-123_xyz'), 'key [removed]');
  });

  it('shortens home folders', () => {
    assert.equal(removeSecrets(String.raw`C:\Users\alex\AppData\x.json`), String.raw`%USERPROFILE%\AppData\x.json`);
    assert.equal(removeSecrets('file:///C:/Users/alex/app.asar/main.js:1:2'), 'file:///C:~/app.asar/main.js:1:2');
  });

  it('leaves the rest as it is', () => {
    for (const text of [
      'The queue orders was not found.',
      'at peek (file:///C:/Program%20Files/Ridestack/resources/app.asar/.vite/build/main.js:23544:31)',
      'at http://localhost:5173/@fs/C:/code/busrider/node_modules/.vite/deps/react.js:10:5',
      'SharedAccessKeyName=RootManageSharedAccessKey',
      'amqp://host:5672/vhost',
      'Token expired',
    ]) {
      assert.equal(removeSecrets(text), text);
    }
  });
});

describe('removeSecretsDeep', () => {
  it('cleans every string of a record and keeps its shape', () => {
    const record = {
      kind: 'main',
      quiet: false,
      error: {
        code: 'bug',
        at: 42,
        message: 'connect amqp://bob:secret@host failed',
        causes: [{ name: 'Error', message: '{"password":"hunter2"}' }],
      },
    };
    const clean = removeSecretsDeep(record);
    assert.equal(clean.kind, 'main');
    assert.equal(clean.quiet, false);
    assert.equal(clean.error.at, 42);
    assert.equal(clean.error.message, 'connect amqp://bob:[removed]@host failed');
    assert.equal(clean.error.causes[0].message, '{"password":"[removed]"}');
    assert.equal(record.error.message, 'connect amqp://bob:secret@host failed', 'the record itself is left as it was');
  });
});

describe('createMasker', () => {
  it('masks the user of an address and removes its password', () => {
    const masker = createMasker([]);
    assert.equal(masker.mask('amqp://bob:pa/ss@host'), 'amqp://<user-1>:[removed]@host');
  });

  it('masks known names, the longest first', () => {
    const masker = createMasker([
      { value: 'orders', kind: 'queue' },
      { value: 'orders-archive', kind: 'queue' },
    ]);
    assert.equal(masker.mask('orders-archive is full, orders is not'), '<queue-1> is full, <queue-2> is not');
  });
  it('masks Microsoft Entra ID user names, known or not', () => {
    const masker = createMasker([{ value: 'Sam Taylor', kind: 'user' }]);
    assert.equal(
      masker.mask('AADSTS50076: sam@contoso.com must use MFA. Signed in as Sam Taylor; guest jo.ann+x@fabrikam.co.uk'),
      'AADSTS50076: <user-2> must use MFA. Signed in as <user-1>; guest <user-3>',
    );
    assert.equal(masker.mask('sam@contoso.com again'), '<user-2> again', 'the same user keeps its placeholder');
  });

  it('masks directory IDs, not the other GUIDs', () => {
    const tid = '5f0c2a7e-9b41-4d3c-8e6a-0c1d2e3f4a5b';
    const trace = 'a1b2c3d4-0000-4000-8000-123456789abc';
    const masker = createMasker([]);
    assert.equal(
      masker.mask(`Tenant '${tid}' asks for MFA. Trace ID: ${trace}`),
      `Tenant '<directory-1>' asks for MFA. Trace ID: ${trace}`,
    );
    assert.equal(masker.mask(`https://login.microsoftonline.com/${tid}/oauth2`), 'https://login.microsoftonline.com/<directory-1>/oauth2');
    assert.equal(masker.mask(`{"tenantId": "${tid}"}`), '{"tenantId": "<directory-1>"}');
  });

  it('masks a directory the window knows wherever it shows', () => {
    const tid = '5f0c2a7e-9b41-4d3c-8e6a-0c1d2e3f4a5b';
    const masker = createMasker([{ value: tid, kind: 'directory' }]);
    assert.equal(masker.mask(`token for ${tid} refused`), 'token for <directory-1> refused');
  });
});
