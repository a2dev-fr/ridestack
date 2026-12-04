// Stand-in for probe.ts in a build without RabbitMQ, ActiveMQ and Artemis
// (build/featureModules.ts). Nothing calls it there: conn:probe answers before.
export const probeAmqp: typeof import('./probe').probeAmqp = () =>
  Promise.resolve({ error: 'RabbitMQ, ActiveMQ and Artemis come in a later version of Ridestack.' });
