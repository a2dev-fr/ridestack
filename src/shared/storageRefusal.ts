// Why Azure Storage refused to list or read a container's blobs, in words the user can act on.
// Pure (no imports): tested by tests/storageRefusal.test.mjs.

export type StorageAuthKind = 'entra' | 'key' | 'sas';

/** What was asked of the container: its blobs listed, or one blob read. */
export type BlobOperation = 'list' | 'read';

/**
 * The words for Azure's error code (`x-ms-error-code`) on a blob read, or undefined to keep
 * Azure's own. The container list worked with the same credential, so the account itself is
 * reachable: what's missing is a data role, a SAS's right or resource type, or a network rule.
 */
export function blobRefusalText(code: unknown, auth: StorageAuthKind | undefined, account: string, op: BlobOperation): string | undefined {
  if (typeof code !== 'string') return undefined;
  const what = op === 'list' ? 'list its blobs' : 'read this blob';
  switch (code) {
    case 'AuthorizationPermissionMismatch':
      if (auth === 'entra') {
        return `Your Azure account can see the containers but not ${what}: Owner, Contributor and Reader don’t give access to the data. Ask for Storage Blob Data Reader on ${account} or on this container.`;
      }
      if (auth === 'sas') {
        return `This SAS can’t ${what}: it needs the ${op === 'list' ? 'List (sp=l)' : 'Read (sp=r)'} permission.`;
      }
      return undefined;
    case 'AuthorizationResourceTypeMismatch':
      return `This SAS can’t ${what}: it needs the ${op === 'list' ? 'Container (srt=c)' : 'Object (srt=o)'} resource type.`;
    case 'AuthorizationServiceMismatch':
      return `This SAS doesn’t cover the Blob service: it needs ss=b.`;
    case 'AuthorizationSourceIPMismatch':
      return `This SAS is limited to other IP addresses than this computer’s.`;
    case 'AuthorizationProtocolMismatch':
      return `This SAS is limited to another protocol (HTTPS only).`;
    case 'AuthorizationFailure':
      return `The firewall of ${account} may refuse this computer’s address (Networking: selected networks or private endpoints only), or a condition on your role excludes this container.`;
    case 'KeyBasedAuthenticationNotPermitted':
      return `Key and SAS access is turned off on ${account}: open it with an Azure account.`;
    case 'AuthenticationFailed':
      if (auth === 'sas') return `This SAS was refused: it may have expired, or its key was rotated.`;
      if (auth === 'key') return `The account key was refused: it may have been rotated. Copy the connection string again from the account’s Access keys.`;
      return undefined;
    default:
      return undefined;
  }
}
