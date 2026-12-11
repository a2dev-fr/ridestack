// Stand-in for ConnectionForm.tsx in a build without RabbitMQ (build/featureModules.ts): never shown there.
type Form = typeof import('./ConnectionForm');

export const RabbitMqFields: Form['RabbitMqFields'] = () => <></>;
export const RabbitMqDetails: Form['RabbitMqDetails'] = () => <></>;
export const rabbitMqUsable: Form['rabbitMqUsable'] = () => false;
