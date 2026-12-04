// Stand-in for StorageService.ts in a build without Storage Explorer (build/featureModules.ts):
// the Blob and Table SDKs stay out of the build. Nothing constructs it there: the session and the
// connection checks refuse a storage connection before.
export const StorageService = class {
  constructor() {
    throw new Error('Azure Storage Explorer comes in a later version of Ridestack.');
  }
} as unknown as typeof import('./StorageService').StorageService;
