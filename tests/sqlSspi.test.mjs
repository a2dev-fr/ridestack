// Windows Authentication leans on tedious's NTLM states (src/main/sql/sspi.ts): what it
// overrides and swaps must still be there after a tedious upgrade.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const { Connection } = require('tedious');
const ntlm = require('tedious/lib/ntlm');
const { TYPE } = require('tedious/lib/packet');
const { Login7TokenHandler } = require('tedious/lib/token/handler');

describe('tedious internals SSPI relies on', () => {
  it('has the login methods SspiConnection overrides', () => {
    assert.equal(typeof Connection.prototype.sendLogin7Packet, 'function');
    assert.equal(typeof Connection.prototype.performSentLogin7WithNTLMLogin, 'function');
    assert.equal(typeof Connection.prototype.createTokenStreamParser, 'function');
    assert.equal(typeof Connection.prototype.wrapSocketError, 'function');
  });

  it('reads createNTLMRequest from its module at each call, and lets it be swapped', () => {
    const source = Connection.prototype.sendLogin7Packet.toString();
    assert.match(source, /\(0, _ntlm\.createNTLMRequest\)/);
    const original = ntlm.createNTLMRequest;
    ntlm.createNTLMRequest = () => Buffer.from('x');
    assert.deepEqual(ntlm.createNTLMRequest(), Buffer.from('x'));
    ntlm.createNTLMRequest = original;
  });

  it('keeps the server’s SSPI token raw and sends SSPI messages', () => {
    assert.equal(TYPE.NTLMAUTH_PKT, 0x11);
    const conn = {};
    new Login7TokenHandler(conn).onSSPI({ ntlmpacket: {}, ntlmpacketBuffer: Buffer.from([1, 2]) });
    assert.deepEqual(conn.ntlmpacketBuffer, Buffer.from([1, 2]));
  });
});
