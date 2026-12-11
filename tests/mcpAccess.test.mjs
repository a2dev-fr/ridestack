import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { choicesFor, decideAccess, defaultPolicy, policyChoices, policyOf } from '../src/main/mcp/decide.ts';

const env = (over = {}) => ({ prod: false, untagged: false, looksProd: false, ...over });
const facts = (over = {}) => ({ environment: env(), prodNamespace: false, namedProd: false, choice: 'auto', unlocked: false, ...over });

describe('An environment’s policy for AI assistants', () => {
  it('locks PROD and production-looking environments by default, reads the others', () => {
    assert.equal(defaultPolicy(env({ prod: true })), 'locked');
    assert.equal(defaultPolicy(env({ looksProd: true })), 'locked');
    assert.equal(defaultPolicy(env()), 'read');
    assert.equal(defaultPolicy(env({ untagged: true })), 'read');
  });

  it('never lets PROD read or change, nor connections without an environment change', () => {
    assert.deepEqual(policyChoices(env({ prod: true })), ['locked', 'none']);
    assert.deepEqual(policyChoices(env({ untagged: true })), ['locked', 'read', 'none']);
    assert.deepEqual(policyChoices(env()), ['locked', 'read', 'change', 'none']);
    // A choice it can't take falls back to the default.
    assert.equal(policyOf(env({ prod: true, chosen: 'change' })), 'locked');
    assert.equal(policyOf(env({ untagged: true, chosen: 'change' })), 'read');
    assert.equal(policyOf(env({ chosen: 'change' })), 'change');
  });
});

describe('AI assistants’ access to a connection', () => {
  it('follows its environment by default', () => {
    assert.deepEqual(decideAccess(facts()), { access: 'read', reason: 'shared' });
    assert.deepEqual(decideAccess(facts({ environment: env({ chosen: 'change' }) })), { access: 'change', reason: 'shared' });
    assert.deepEqual(decideAccess(facts({ environment: env({ chosen: 'none' }) })), { access: 'none', reason: 'notShared' });
    assert.deepEqual(decideAccess(facts({ environment: env({ chosen: 'locked' }) })), { access: 'locked', reason: 'environment' });
  });

  it('lets a connection differ from its environment', () => {
    const dev = env({ chosen: 'change' });
    assert.deepEqual(decideAccess(facts({ environment: dev, choice: 'read' })), { access: 'read', reason: 'shared' });
    assert.deepEqual(decideAccess(facts({ environment: dev, choice: 'none' })), { access: 'none', reason: 'notShared' });
    assert.deepEqual(decideAccess(facts({ environment: env({ chosen: 'none' }), choice: 'change' })), { access: 'change', reason: 'shared' });
  });

  it('never changes a connection without an environment', () => {
    const untagged = env({ untagged: true });
    assert.deepEqual(decideAccess(facts({ environment: untagged, choice: 'change' })), { access: 'read', reason: 'shared' });
    assert.deepEqual(decideAccess(facts({ environment: env({ untagged: true, chosen: 'change' }) })), { access: 'read', reason: 'shared' });
    assert.deepEqual(choicesFor({ prod: false, prodNamespace: false, untagged: true }), ['auto', 'read', 'none']);
  });

  it('keeps PROD and its namespace locked, and read-only once unlocked', () => {
    const prod = env({ prod: true });
    assert.deepEqual(decideAccess(facts({ environment: prod })), { access: 'locked', reason: 'prod' });
    assert.deepEqual(decideAccess(facts({ environment: prod, unlocked: true })), { access: 'read', reason: 'prod' });
    assert.deepEqual(decideAccess(facts({ environment: prod, choice: 'change', unlocked: true })), { access: 'read', reason: 'prod' });
    assert.deepEqual(decideAccess(facts({ environment: env({ prod: true, chosen: 'none' }) })), { access: 'none', reason: 'notShared' });
    assert.deepEqual(decideAccess(facts({ prodNamespace: true, choice: 'read' })), { access: 'locked', reason: 'prodNamespace' });
    assert.deepEqual(decideAccess(facts({ prodNamespace: true, unlocked: true })), { access: 'read', reason: 'prodNamespace' });
    assert.deepEqual(choicesFor({ prod: true, prodNamespace: false }), ['auto', 'none']);
  });

  it('locks what looks like production until the user allows or unlocks it', () => {
    assert.deepEqual(decideAccess(facts({ namedProd: true })), { access: 'locked', reason: 'looksProd', looksProd: 'name' });
    assert.deepEqual(decideAccess(facts({ namedProd: true, unlocked: true })), { access: 'read', reason: 'looksProd', looksProd: 'name' });
    assert.deepEqual(decideAccess(facts({ namedProd: true, choice: 'read' })), { access: 'read', reason: 'shared' });
    const preprod = env({ looksProd: true });
    assert.deepEqual(decideAccess(facts({ environment: preprod })), { access: 'locked', reason: 'looksProd', looksProd: 'environment' });
    // Its environment allowed by the user: no longer locked for it.
    assert.deepEqual(decideAccess(facts({ environment: env({ looksProd: true, chosen: 'read' }) })), { access: 'read', reason: 'shared' });
  });
});
