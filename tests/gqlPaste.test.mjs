// The GraphQL gate's paste (shared/gqlPaste.ts) and token (shared/gqlToken.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addressProblem, bashWords, cmdWords, curlOf, envNameOf, looksLikeGraphqlAddress, looksLikeRequest, parsePastedRequest, powershellWords, sortHeaders } from '../src/shared/gqlPaste.ts';
import { boardingPass, decodeJwt, maskToken, parseWwwAuthenticate, probeAdvice, resourceOfScope } from '../src/shared/gqlToken.ts';

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (claims) => `${b64url({ alg: 'RS256', typ: 'JWT' })}.${b64url(claims)}.c2lnbmF0dXJlLXNpZ25hdHVyZQ`;

describe('pasted requests', () => {
  it('reads a cURL copied as bash, with $\'…\' quoting', () => {
    const text = `curl 'https://orders-api.contoso.com/graphql' \\
  -H 'accept: */*' \\
  -H 'authorization: Bearer abc.def.ghi' \\
  -H 'x-tenant: contoso' \\
  -H 'cookie: session=1' \\
  -H 'content-type: application/json' \\
  --data-raw $'{"query":"query Checkout($id: ID!) {\\\\n  order(id: $id) { number }\\\\n}","variables":{"id":"42"},"operationName":"Checkout"}' \\
  --compressed`;
    const req = parsePastedRequest(text);
    assert.equal(req.kind, 'curl');
    assert.equal(req.url, 'https://orders-api.contoso.com/graphql');
    assert.equal(req.method, 'POST');
    assert.equal(req.operation.operationName, 'Checkout');
    assert.match(req.operation.query, /order\(id: \$id\)/);
    assert.match(req.operation.query, /\n/);
    assert.deepEqual(JSON.parse(req.operation.variables), { id: '42' });
    const sorted = sortHeaders(req.headers);
    assert.equal(sorted.bearer, 'abc.def.ghi');
    assert.deepEqual(sorted.simple, [{ name: 'x-tenant', value: 'contoso' }]);
    assert.equal(sorted.cookie, true);
    assert.ok(sorted.dropped.includes('accept') && sorted.dropped.includes('content-type'));
  });

  it('reads a cURL copied for cmd (^ escapes)', () => {
    const text = 'curl ^"https://api.test/graphql^" ^\n  -H ^"x-api-key: s3cr3t^" ^\n  --data-raw ^"^{^\\^"query^\\^":^\\^"^{ me ^{ id ^} ^}^\\^"^}^"';
    const req = parsePastedRequest(text);
    assert.equal(req.url, 'https://api.test/graphql');
    assert.equal(req.operation.query, '{ me { id } }');
    const sorted = sortHeaders(req.headers);
    assert.deepEqual(sorted.secret, [{ name: 'x-api-key', value: 's3cr3t' }]);
  });

  it('reads curl.exe in PowerShell and Invoke-WebRequest', () => {
    const curl = parsePastedRequest("curl.exe 'https://api.test/graphql' `\n -H 'Ocp-Apim-Subscription-Key: k' `\n --data-raw '{\"query\":\"{ a }\"}'");
    assert.equal(curl.url, 'https://api.test/graphql');
    assert.equal(sortHeaders(curl.headers).secret[0].name, 'ocp-apim-subscription-key');
    const iwr = parsePastedRequest(`$session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
Invoke-WebRequest -UseBasicParsing -Uri "https://api.test/graphql" \`
-Method "POST" \`
-WebSession $session \`
-Headers @{
"authorization"="Bearer tok"
  "x-tenant"="t1"
} \`
-ContentType "application/json" \`
-Body "{\`"query\`":\`"{ a }\`"}"`);
    assert.equal(iwr.kind, 'powershell');
    assert.equal(iwr.url, 'https://api.test/graphql');
    assert.equal(iwr.operation.query, '{ a }');
    assert.equal(sortHeaders(iwr.headers).bearer, 'tok');
  });

  it('reads a fetch() copied from DevTools', () => {
    const req = parsePastedRequest(`fetch("https://api.test/graphql", {
  "headers": {
    "accept": "application/graphql-response+json",
    "authorization": "Basic ${Buffer.from('ann:p:w').toString('base64')}",
    "apollographql-client-name": "web",
  },
  "body": "{\\"query\\":\\"{ viewer { login } }\\"}",
  "method": "POST",
  "mode": "cors"
});`);
    assert.equal(req.kind, 'fetch');
    assert.equal(req.operation.query, '{ viewer { login } }');
    const sorted = sortHeaders(req.headers);
    assert.deepEqual(sorted.basic, { user: 'ann', password: 'p:w' });
    assert.deepEqual(sorted.simple, [{ name: 'apollographql-client-name', value: 'web' }]);
  });

  it('reads an address, and a GET with its query', () => {
    assert.deepEqual(parsePastedRequest('https://api.test/graphql'), { kind: 'url', url: 'https://api.test/graphql', method: 'POST', headers: [], operation: undefined });
    const get = parsePastedRequest('https://api.test/graphql?query=%7B%20a%20%7D');
    assert.equal(get.url, 'https://api.test/graphql');
    assert.equal(get.operation.query, '{ a }');
    assert.equal(parsePastedRequest('hello'), null);
  });

  it('turns curl -u into Basic', () => {
    const req = parsePastedRequest("curl -u ann:secret https://api.test/graphql -d '{\"query\":\"{a}\"}'");
    assert.deepEqual(sortHeaders(req.headers).basic, { user: 'ann', password: 'secret' });
  });

  it('splits words as each shell does', () => {
    assert.deepEqual(bashWords(`a 'b c' "d \\"e\\"" f\\ g`), ['a', 'b c', 'd "e"', 'f g']);
    assert.deepEqual(cmdWords('a "b c" "d \\"e\\""'), ['a', 'b c', 'd "e"']);
    assert.deepEqual(powershellWords(`a 'it''s' "x\`"y"`), ['a', "it's", 'x"y']);
  });

  it('tells requests and GraphQL addresses from other text', () => {
    assert.ok(looksLikeRequest('curl https://x'));
    assert.ok(looksLikeRequest('fetch("https://x", {})'));
    assert.ok(!looksLikeRequest('Endpoint=sb://x'));
    assert.ok(looksLikeGraphqlAddress('https://api.github.com/graphql'));
    assert.ok(looksLikeGraphqlAddress('https://x.hasura.app/v1/graphql'));
    assert.ok(!looksLikeGraphqlAddress('https://contoso.servicebus.windows.net'));
  });

  it('says what an address is worth', () => {
    assert.ok('error' in addressProblem('ftp://x'));
    assert.ok('error' in addressProblem('https://u:p@x/graphql'));
    assert.deepEqual(addressProblem('http://localhost:4000/graphql'), { insecure: true, local: true, host: 'localhost:4000' });
    assert.deepEqual(addressProblem('https://api.test/graphql'), { insecure: false, local: true, host: 'api.test' });
    assert.deepEqual(addressProblem('http://api.contoso.com/graphql'), { insecure: true, local: false, host: 'api.contoso.com' });
  });
});

describe('the boarding pass', () => {
  const now = Date.UTC(2026, 10, 23, 14, 0, 0);
  const s = now / 1000;
  it('decodes a JWT and checks it', () => {
    const token = jwt({ iss: 'https://login.microsoftonline.com/0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0/v2.0', aud: 'api://orders-api', upn: 'alex@contoso.com', scp: 'Orders.Read Orders.Write', exp: s + 3600, nbf: s - 60 });
    const pass = boardingPass(token, { audience: 'api://orders-api/', now });
    assert.equal(pass.kind, 'jwt');
    assert.equal(pass.issuerHost, 'login.microsoftonline.com');
    assert.equal(pass.entraTenant, '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0');
    assert.equal(pass.passenger, 'alex@contoso.com');
    assert.deepEqual(pass.scopes, ['Orders.Read', 'Orders.Write']);
    assert.deepEqual(pass.checks.map((c) => c.state), ['ok', 'ok', 'ok']);
    assert.equal(pass.blocked, false);
    assert.ok(!pass.mask.includes(token.split('.')[1]));
    assert.match(pass.mask, /characters\)$/);
  });

  it('refuses a token for another API, an expired one, one not valid yet', () => {
    const other = boardingPass(jwt({ aud: 'api://billing-api', exp: s + 3600 }), { audience: 'api://orders-api', now });
    assert.equal(other.blocked, true);
    assert.match(other.checks[0].detail, /billing-api/);
    const expired = boardingPass(jwt({ aud: 'x', exp: s - 7200 }), { now });
    assert.equal(expired.checks.find((c) => c.id === 'expiry').state, 'fail');
    assert.equal(expired.blocked, true);
    const early = boardingPass(jwt({ nbf: s + 3600 }), { now });
    assert.equal(early.checks.find((c) => c.id === 'notBefore').state, 'fail');
    // Without a known audience: said, never refused.
    const unknown = boardingPass(jwt({ aud: 'api://billing-api', exp: s + 3600 }), { now });
    assert.equal(unknown.checks[0].state, 'unknown');
    assert.equal(unknown.blocked, false);
  });

  it('says an opaque token is opaque', () => {
    const pass = boardingPass('ghp_abcdefghijklmnopqrstuvwxyz0123456789', { now });
    assert.equal(pass.kind, 'opaque');
    assert.equal(pass.blocked, false);
    assert.equal(decodeJwt('ghp_x'), null);
    assert.ok(!maskToken('ghp_abcdefghijklmnopqrstuvwxyz0123456789').includes('abcdefghij'));
  });

  it('reads WWW-Authenticate into advice', () => {
    const header = 'Bearer authorization_uri="https://login.microsoftonline.com/contoso/oauth2/v2.0/authorize", resource_id="api://orders-api", error="invalid_token"';
    assert.equal(parseWwwAuthenticate(header)[0].params.resource_id, 'api://orders-api');
    const advice = probeAdvice(401, header);
    assert.equal(advice.source, 'entra');
    assert.equal(advice.tenant, 'contoso');
    assert.equal(advice.scope, 'api://orders-api/.default');
    assert.equal(advice.error, 'invalid_token');
    assert.equal(probeAdvice(401, 'Basic realm="api"').source, 'basic');
    assert.equal(probeAdvice(401, null).source, 'bearer');
    const two = parseWwwAuthenticate('Basic realm="a", Bearer realm="b"');
    assert.deepEqual(two.map((c) => c.scheme), ['Basic', 'Bearer']);
  });

  it('reads a scope’s resource', () => {
    assert.equal(resourceOfScope('api://orders-api/.default'), 'api://orders-api');
    assert.equal(resourceOfScope('api://orders-api/Orders.Read'), 'api://orders-api');
    assert.equal(resourceOfScope('https://graph.microsoft.com/.default'), 'https://graph.microsoft.com');
  });
});

describe('copy as cURL', () => {
  it('never writes a secret, and reads back', () => {
    const text = curlOf({
      url: 'https://api.test/graphql',
      auth: 'bearer',
      headers: [
        { name: 'x-api-key', secret: true },
        { name: 'x-tenant', secret: false, value: "o'neil" },
      ],
      query: '{ a }',
      variables: '{"id": 1}',
    });
    assert.match(text, /\$RIDESTACK_TOKEN/);
    assert.match(text, /\$RIDESTACK_X_API_KEY/);
    assert.equal(envNameOf('Ocp-Apim-Subscription-Key'), 'RIDESTACK_OCP_APIM_SUBSCRIPTION_KEY');
    const back = parsePastedRequest(text);
    assert.equal(back.url, 'https://api.test/graphql');
    assert.equal(back.operation.query, '{ a }');
    assert.deepEqual(JSON.parse(back.operation.variables), { id: 1 });
    assert.ok(back.headers.some((h) => h.name === 'x-tenant' && h.value === "o'neil"));
  });
});
