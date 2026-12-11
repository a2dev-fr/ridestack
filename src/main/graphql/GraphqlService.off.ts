// Stand-in for GraphqlService.ts in a build without GraphQL APIs (build/featureModules.ts): graphql-js
// and the module's code stay out of the build. Nothing reaches it there: main registers no gql:*
// channel, and the session and the store refuse a GraphQL connection before.
type Real = typeof import('./GraphqlService');

const later = (): never => {
  throw new Error('GraphQL APIs come in a later version of Ridestack.');
};

export const GraphqlService = class {
  constructor() {
    later();
  }
} as unknown as Real['GraphqlService'];

export const createDraft: Real['createDraft'] = async () => later();
export const updateDraft: Real['updateDraft'] = () => later();
export const dropDraft: Real['dropDraft'] = () => undefined;
export const draftSecret: Real['draftSecret'] = () => later();
export const probeDraft: Real['probeDraft'] = async () => later();
export const draftOAuthSignIn: Real['draftOAuthSignIn'] = async () => later();
export const REGISTRY_MANIFEST: Real['REGISTRY_MANIFEST'] = 'registry:';
export const forgetGraphqlConnection: Real['forgetGraphqlConnection'] = async () => undefined;
