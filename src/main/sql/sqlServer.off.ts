// Stand-in for sqlServer.ts in a build without the SQL explorer (build/featureModules.ts):
// tedious stays out of the build. Nothing constructs it there: a SQL connection is refused before.
type Real = typeof import('./sqlServer');

export const sqlServerType: Real['sqlServerType'] = (type) => type;

export const SqlServerDriver = class {
  constructor() {
    throw new Error('SQL Server connections come in a later version of Ridestack.');
  }
} as unknown as Real['SqlServerDriver'];
