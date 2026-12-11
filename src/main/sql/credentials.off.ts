// Stand-in for credentials.ts in a build without the SQL explorer (build/featureModules.ts):
// @azure/identity stays out of the build. Nothing asks it for a token there: a SQL connection is refused before.
type Real = typeof import('./credentials');

export const tokenIdentity: Real['tokenIdentity'] = () => null;

export const sqlTokenSource: Real['sqlTokenSource'] = () => undefined;
