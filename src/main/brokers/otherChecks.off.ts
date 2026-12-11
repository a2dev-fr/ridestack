// Stand-in for otherChecks.ts in a build without RabbitMQ, ActiveMQ and Artemis
// (build/featureModules.ts). Nothing calls these there: such a connection is refused before
// it is checked (requireBrokerAvailable).
type Checks = typeof import('./otherChecks');

const LATER = 'RabbitMQ, ActiveMQ and Artemis come in a later version of Ridestack.';

export const checkRabbitMq: Checks['checkRabbitMq'] = (step) =>
  Promise.resolve({ step, state: 'fail', title: 'Not checked', detail: LATER });
export const checkActiveMq: Checks['checkActiveMq'] = (step) =>
  Promise.resolve({ step, state: 'fail', title: 'Not checked', detail: LATER });
