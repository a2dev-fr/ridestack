// Stand-in for ipc/graphql.ts in a build without GraphQL APIs (build/featureModules.ts): the gate,
// the journal, the library and graphql-js stay out of the build. main registers no gql:* channel.
type Real = typeof import('./graphql');

export const confirmationName: Real['confirmationName'] = (operationName, host) => operationName || host;
export const registerGraphqlIpc: Real['registerGraphqlIpc'] = () => undefined;
