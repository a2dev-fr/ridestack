// Stand-in for mcp/graphqlTools.ts in a build without GraphQL APIs (build/featureModules.ts):
// no graphql_* tool is registered, and graphql-js stays out of the build.
type Real = typeof import('./graphqlTools');

export const GRAPHQL_INSTRUCTIONS: string = '';
void (null as unknown as Real['GRAPHQL_INSTRUCTIONS']);
export const registerGraphqlTools: Real['registerGraphqlTools'] = () => undefined;
