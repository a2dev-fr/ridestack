// Queue Storage message bodies (src/shared/queueBody.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  QUEUE_MESSAGE_MAX_BYTES,
  decodeQueueText,
  encodeQueueText,
  fitsQueueMessage,
  guessQueueEncoding,
  storedSize,
} from '../src/shared/queueBody.ts';

const base64 = (text) => Buffer.from(text, 'utf8').toString('base64');

describe('decodeQueueText', () => {
  it('reads what Azure Functions writes: Base64 of UTF-8 text', () => {
    for (const body of [
      '{"orderId":42,"status":"shipped"}',
      'Hello',
      'Hello!',
      'hello\n',
      'ping',
      'Café',
      'naïve façade €5',
      '🎉 done',
      '✅ ok',
      'こんにちは',
      'Привет мир',
      '你好世界',
      '{"a":1}',
      '[1,2]',
      '1234567',
      'col1\tcol2\r\nval1\tval2',
      '{"en":"Hello","ru":"Привет","ja":"こんにちは","el":"Γεια"}',
    ]) {
      const stored = base64(body);
      assert.deepEqual(decodeQueueText(stored), { body, encoding: 'base64' }, `${JSON.stringify(body)} as ${stored}`);
    }
  });

  it('gives back the same stored text once written again', () => {
    for (const body of ['{"id":"Zoë"}', '\uFEFF{"bom":true}', '🎉'.repeat(40), 'x'.repeat(5000)]) {
      const stored = base64(body);
      const read = decodeQueueText(stored);
      assert.equal(read.encoding, 'base64');
      assert.equal(read.body, body);
      assert.equal(encodeQueueText(read.body, read.encoding), stored);
    }
  });

  it('keeps short texts and words as they are', () => {
    for (const stored of ['test', 'abcd', '1234', '', 'QUJD', 'Hello123', 'Shipping', 'Complete', 'Testword', 'OrderCreated']) {
      assert.deepEqual(decodeQueueText(stored), { body: stored, encoding: 'text' }, stored);
    }
  });

  it('keeps numbers and hexadecimal digits as they are', () => {
    // Each of these is valid Base64 of valid UTF-8: an order number or a hash is not.
    for (const stored of ['17892411', '26586768', '756ec0dc', '36d6572a', '3b1ea8a8e346d925', '0123456789ABCDEF']) {
      assert.deepEqual(decodeQueueText(stored), { body: stored, encoding: 'text' }, stored);
    }
  });

  it('keeps a short code whose letters decode to junk', () => {
    // "ZU1HISkn" decodes to "eMG!)'", "0JRRZ3JT" to "ДQgrS", "DSV2PglX" to "\r%v>\tW".
    for (const stored of ['ZU1HISkn', '0JRRZ3JT', 'DSV2PglX', 'bSQs37Rw', 'KX7XmlFZ']) {
      assert.equal(decodeQueueText(stored).encoding, 'text', stored);
    }
  });

  it('keeps text that is not strict, canonical Base64', () => {
    for (const stored of [
      'SGVsbG8gd29ybGQ', // padding missing
      'SGVsbG8g d29ybGQ=', // a space
      'SGVsbG8gd29ybGQ=\n', // a line break
      'SGVsbG9=', // the last character's unused bits aren't zero ("SGVsbG8=" is Hello)
      'SGVsbG8===', // too much padding
      'eyJhIjoiYj8_In0=', // URL-safe alphabet
      'Hello, world!',
    ]) {
      assert.deepEqual(decodeQueueText(stored), { body: stored, encoding: 'text' }, stored);
    }
  });

  it('keeps Base64 of bytes that are not UTF-8 text', () => {
    const binary = Buffer.from([0xff, 0xfe, 0xfd, 0xfc, 0xfb, 0xfa, 0x00, 0x01, 0x02]).toString('base64');
    assert.equal(decodeQueueText(binary).encoding, 'text');
    // Valid UTF-8 with control characters.
    assert.equal(decodeQueueText(base64('\u0000\u0001 some header bytes')).encoding, 'text');
    assert.equal(decodeQueueText(base64('a long enough line\u001b[31m')).encoding, 'text');
    assert.equal(decodeQueueText(base64('C1 control \u0085 inside')).encoding, 'text');
  });
});

describe('encodeQueueText', () => {
  it('writes Base64 of UTF-8, or the text itself', () => {
    assert.equal(encodeQueueText('Hello', 'base64'), 'SGVsbG8=');
    assert.equal(encodeQueueText('Café 🎉', 'base64'), base64('Café 🎉'));
    assert.equal(encodeQueueText('Café 🎉', 'text'), 'Café 🎉');
    assert.equal(encodeQueueText('', 'base64'), '');
  });
});

describe('guessQueueEncoding', () => {
  it('takes what most messages use, Base64 on a tie, nothing when none was read', () => {
    assert.equal(guessQueueEncoding([]), undefined);
    assert.equal(guessQueueEncoding(['text']), 'text');
    assert.equal(guessQueueEncoding(['base64']), 'base64');
    assert.equal(guessQueueEncoding(['text', 'base64']), 'base64');
    assert.equal(guessQueueEncoding(['text', 'text', 'base64']), 'text');
    assert.equal(guessQueueEncoding(['base64', 'base64', 'text']), 'base64');
  });
});

describe('storedSize and fitsQueueMessage', () => {
  it('counts the stored text’s UTF-8 bytes', () => {
    assert.equal(storedSize('abc', 'text'), 3);
    assert.equal(storedSize('é', 'text'), 2);
    assert.equal(storedSize('🎉', 'text'), 4);
    assert.equal(storedSize('', 'base64'), 0);
    assert.equal(storedSize('abc', 'base64'), 4);
    assert.equal(storedSize('abcd', 'base64'), 8);
    assert.equal(storedSize('é', 'base64'), 4);
    for (const body of ['Hello', 'Café 🎉', '{"a":1}', 'x'.repeat(1001)]) {
      assert.equal(storedSize(body, 'base64'), encodeQueueText(body, 'base64').length, body);
    }
  });

  it('allows 64 KiB of stored text', () => {
    assert.equal(QUEUE_MESSAGE_MAX_BYTES, 65536);
    assert.equal(fitsQueueMessage('a'.repeat(65536), 'text'), true);
    assert.equal(fitsQueueMessage('a'.repeat(65537), 'text'), false);
    assert.equal(fitsQueueMessage('é'.repeat(32768), 'text'), true);
    assert.equal(fitsQueueMessage('é'.repeat(32769), 'text'), false);
    // Base64 takes 4 characters for every 3 bytes: 49,152 bytes make 65,536.
    assert.equal(fitsQueueMessage('a'.repeat(49152), 'base64'), true);
    assert.equal(fitsQueueMessage('a'.repeat(49153), 'base64'), false);
  });
});
