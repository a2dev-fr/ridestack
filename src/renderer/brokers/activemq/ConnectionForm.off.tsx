// Stand-in for ConnectionForm.tsx in a build without ActiveMQ and Artemis (build/featureModules.ts): never shown there.
type Form = typeof import('./ConnectionForm');

export const ActiveMqClassicFields: Form['ActiveMqClassicFields'] = () => <></>;
export const ArtemisFields: Form['ArtemisFields'] = () => <></>;
export const ActiveMqDetails: Form['ActiveMqDetails'] = () => <></>;
export const activeMqUsable: Form['activeMqUsable'] = () => false;
