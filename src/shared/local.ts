// Local brokers (the Ridestack emulator), shared by main and the renderer.
// Keep this file free of Node/Electron imports.

/** The emulator's built-in policy, with the key every emulator connection string uses: public. */
export const LOCAL_ROOT_KEY_NAME = 'RootManageSharedAccessKey';
export const LOCAL_ROOT_KEY = 'SAS_KEY_VALUE';

/** Local brokers take the first free port from here (5672 is RabbitMQ's and Microsoft's emulator's). */
export const LOCAL_FIRST_PORT = 5680;

/** The TLS port of a local broker: its port plus this. */
export const LOCAL_TLS_OFFSET = 10000;

/** What an app connects to a local broker with (UseDevelopmentEmulator: plain AMQP on the port). */
export function localConnectionString(port: number, keyName = LOCAL_ROOT_KEY_NAME, key = LOCAL_ROOT_KEY): string {
  return `Endpoint=sb://localhost:${port};SharedAccessKeyName=${keyName};SharedAccessKey=${key};UseDevelopmentEmulator=true`;
}

/** A port a local broker may listen on. */
export function isLocalPort(port: unknown): port is number {
  return typeof port === 'number' && Number.isInteger(port) && port >= 1024 && port <= 65535 - LOCAL_TLS_OFFSET;
}

/** A key name the emulator takes (letters, digits, . _ -). */
export function isLocalKeyName(name: string): boolean {
  return /^[A-Za-z0-9._-]{1,64}$/.test(name);
}
