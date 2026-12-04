// Stand-in for otherBrokers.ts in a build without RabbitMQ, ActiveMQ and Artemis
// (build/featureModules.ts): no provider, and none of their code.
export const createOtherProvider: typeof import('./otherBrokers').createOtherProvider = () => null;
