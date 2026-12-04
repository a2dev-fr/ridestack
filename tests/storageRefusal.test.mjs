// What Ridestack says when Azure Storage refuses to list or read a container's blobs
// (src/shared/storageRefusal.ts). `npm test`.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { blobRefusalText } from '../src/shared/storageRefusal.ts';

describe('blobRefusalText', () => {
  it('names the data role an Azure account lacks', () => {
    const text = blobRefusalText('AuthorizationPermissionMismatch', 'entra', 'vmdiag', 'list');
    assert.match(text, /Storage Blob Data Reader on vmdiag/);
    assert.match(text, /list its blobs/);
  });

  it('names the SAS permission or resource type missing, by operation', () => {
    assert.match(blobRefusalText('AuthorizationPermissionMismatch', 'sas', 'a', 'list'), /sp=l/);
    assert.match(blobRefusalText('AuthorizationPermissionMismatch', 'sas', 'a', 'read'), /sp=r/);
    assert.match(blobRefusalText('AuthorizationResourceTypeMismatch', 'sas', 'a', 'list'), /srt=c/);
    assert.match(blobRefusalText('AuthorizationResourceTypeMismatch', 'sas', 'a', 'read'), /srt=o/);
  });

  it('points at the firewall and at keys turned off', () => {
    assert.match(blobRefusalText('AuthorizationFailure', 'entra', 'acct', 'list'), /firewall of acct/);
    assert.match(blobRefusalText('KeyBasedAuthenticationNotPermitted', 'key', 'acct', 'list'), /Azure account/);
  });

  it('keeps Azure’s own words where it has nothing better to say', () => {
    assert.equal(blobRefusalText('AuthorizationPermissionMismatch', 'key', 'a', 'list'), undefined);
    assert.equal(blobRefusalText('AuthenticationFailed', 'entra', 'a', 'list'), undefined);
    assert.equal(blobRefusalText('ContainerNotFound', 'entra', 'a', 'list'), undefined);
    assert.equal(blobRefusalText(undefined, 'entra', 'a', 'list'), undefined);
  });
});
