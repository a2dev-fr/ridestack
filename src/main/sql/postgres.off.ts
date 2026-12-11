// Stand-in for postgres.ts in a build without the SQL explorer (build/featureModules.ts):
// pg stays out of the build. Nothing constructs it there: a SQL connection is refused before.
type Real = typeof import('./postgres');

export const PostgresDriver = class {
  constructor() {
    throw new Error('PostgreSQL connections come in a later version of Ridestack.');
  }
} as unknown as Real['PostgresDriver'];
