// The checks of a RabbitMQ, ActiveMQ Classic or Artemis connection being added or edited
// (checks.ts runs them). A build without these brokers gets otherChecks.off.ts in place of
// this module (build/featureModules.ts): their clients are then not bundled.
import amqp from 'amqplib';
import type { ConnectionCheck, ConnectionCheckStep, ConnectionSecret } from '../../shared/types';
import { AmqpClient } from './amqp10/client';
import { Jolokia, JolokiaError } from './activemq/jolokia';
import { ManagementApi, ManagementError } from './rabbitmq/managementApi';
import { errorMessage } from './engine/util';
import { codeOf, inventory, plural } from './checkHelpers';

const AMQP_TIMEOUT_MS = 8000;

/** "host:port" of a URL. */
function where(url: string, defaultPort: number): string {
  try {
    const u = new URL(url);
    return `${u.hostname}:${u.port || defaultPort}`;
  } catch {
    return url;
  }
}

/** For an amqp:// address that nothing answers: the TLS port is worth a try. */
function tlsFix(amqpUrl: string): ConnectionCheck['fix'] {
  try {
    const u = new URL(amqpUrl);
    if (u.protocol !== 'amqp:') return undefined;
    const value = `amqps://${u.hostname}:5671`;
    return { label: `Try ${value}`, field: 'amqpUrl', value };
  } catch {
    return undefined;
  }
}

export async function checkRabbitMq(step: ConnectionCheckStep, secret: Extract<ConnectionSecret, { broker: 'rabbitmq' }>): Promise<ConnectionCheck> {
  if (step === 'login') {
    const api = new ManagementApi(secret.managementUrl, secret.username, secret.password, secret.vhost || '/');
    try {
      const [overview, me] = await Promise.all([api.overview(), api.whoami()]);
      const tags = Array.isArray(me.tags) ? me.tags.join(', ') : me.tags;
      return {
        step,
        state: 'ok',
        title: `Signed in as ${me.name ?? secret.username}`,
        detail: `RabbitMQ ${overview.rabbitmq_version ?? ''}${tags ? ` · tags: ${tags}` : ''}`.trim(),
      };
    } catch (err) {
      if (err instanceof ManagementError && err.cause401 === 'tags') {
        return {
          step,
          state: 'fail',
          title: `${secret.username} can’t use the management API`,
          detail: 'The password is right: the user needs the management or monitoring tag to list queues and counts.',
          command: `rabbitmqctl set_user_tags ${secret.username} management`,
        };
      }
      if (err instanceof ManagementError && err.status === 401) {
        return { step, state: 'fail', title: 'RabbitMQ refused the user name or password', detail: 'Check them; they are the same for the management API and AMQP.' };
      }
      return { step, state: 'fail', title: 'The management API didn’t answer', detail: errorMessage(err) };
    }
  }
  if (step === 'messages') {
    const u = new URL(secret.amqpUrl);
    const tls = u.protocol === 'amqps:';
    const port = Number(u.port) || (tls ? 5671 : 5672);
    try {
      const conn = await amqp.connect(
        {
          protocol: tls ? 'amqps' : 'amqp',
          hostname: u.hostname,
          port,
          username: secret.username,
          password: secret.password,
          vhost: secret.vhost || '/',
        },
        { clientProperties: { connection_name: 'Ridestack (check)' }, timeout: AMQP_TIMEOUT_MS },
      );
      conn.on('error', () => undefined);
      await conn.close().catch(() => undefined);
      return { step, state: 'ok', title: 'AMQP port open', detail: `AMQP 0-9-1 on ${u.hostname}:${port}` };
    } catch (err) {
      const text = errorMessage(err);
      const code = codeOf(err);
      if (code === 'ECONNREFUSED' || code === 'ETIMEDOUT') {
        return { step, state: 'fail', title: 'The AMQP port didn’t answer', detail: `Nothing answers on ${u.hostname}:${port}.`, fix: tlsFix(secret.amqpUrl) };
      }
      if (/ACCESS_REFUSED|403/i.test(text)) {
        return {
          step,
          state: 'fail',
          title: 'RabbitMQ refused the login over AMQP',
          detail: secret.username === 'guest' ? 'The guest user may only connect from the broker’s own machine: use another user.' : 'Check the user and its permissions.',
        };
      }
      if (/NOT_ALLOWED|vhost/i.test(text)) {
        return { step, state: 'fail', title: `No access to the virtual host ${secret.vhost || '/'}`, detail: 'Check its name, and the user’s permissions on it.' };
      }
      return { step, state: 'fail', title: 'The AMQP connection failed', detail: text };
    }
  }
  // Inventory: queues and exchanges, the built-in ones counted apart.
  const api = new ManagementApi(secret.managementUrl, secret.username, secret.password, secret.vhost || '/');
  try {
    let queues = 0;
    let deadLettering = 0;
    let exchanges = 0;
    let builtIn = 0;
    for await (const page of api.queues()) {
      queues += page.length;
      deadLettering += page.filter((q) => q.arguments?.['x-dead-letter-exchange'] !== undefined).length;
    }
    for await (const page of api.exchanges()) {
      for (const e of page) {
        if (e.name === '' || e.name.startsWith('amq.')) builtIn++;
        else exchanges++;
      }
    }
    return {
      step,
      state: 'ok',
      title: `Found ${plural(queues, 'queue')} and ${plural(exchanges, 'exchange')}`,
      detail: `Plus ${plural(builtIn, 'built-in exchange')}${deadLettering ? ` · ${plural(deadLettering, 'queue')} send their dead letters to an exchange` : ''}`,
    };
  } catch (err) {
    return { step, state: 'fail', title: 'Couldn’t list the queues', detail: errorMessage(err) };
  }
}

export async function checkActiveMq(step: ConnectionCheckStep, secret: Extract<ConnectionSecret, { broker: 'activemq' | 'artemis' }>): Promise<ConnectionCheck> {
  const product = secret.broker === 'artemis' ? 'Artemis' : 'ActiveMQ';
  if (step === 'messages') {
    const client = new AmqpClient({ url: secret.amqpUrl, username: secret.username, password: secret.password }, product);
    try {
      await client.connection();
      const p = client.serverProperties;
      const name = typeof p.product === 'string' ? p.product : product;
      const other = secret.broker === 'artemis' ? !/artemis/i.test(name) && /activemq/i.test(name) : /artemis/i.test(name);
      if (other) {
        return {
          step,
          state: 'fail',
          title: `This is ${/artemis/i.test(name) ? 'Apache Artemis' : 'ActiveMQ Classic'}`,
          detail: `Add it as ${/artemis/i.test(name) ? 'Apache Artemis' : 'ActiveMQ Classic'} instead.`,
        };
      }
      const version = typeof p.version === 'string' ? ` ${p.version}` : '';
      const shown = /artemis/i.test(name) ? 'Apache Artemis' : /activemq/i.test(name) ? 'ActiveMQ Classic' : name;
      return { step, state: 'ok', title: 'Signed in over AMQP', detail: `${shown}${version} on ${where(secret.amqpUrl, 5672)}` };
    } catch (err) {
      const text = errorMessage(err);
      const code = codeOf(err);
      if (/:61616\b/.test(secret.amqpUrl)) {
        return {
          step,
          state: 'fail',
          title: 'That is the OpenWire port',
          detail: 'Ridestack reads over AMQP, usually on port 5672.',
          fix: { label: 'Use port 5672', field: 'amqpUrl', value: secret.amqpUrl.replace(/:61616\b/, ':5672') },
        };
      }
      if (code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || /no answer/i.test(text)) {
        return { step, state: 'fail', title: 'The AMQP port didn’t answer', detail: `Nothing answers on ${where(secret.amqpUrl, 5672)}. Is the AMQP acceptor enabled?`, fix: tlsFix(secret.amqpUrl) };
      }
      if (/password was refused|unauthori[sz]ed/i.test(text)) {
        return { step, state: 'fail', title: `${product} refused the user name or password`, detail: 'Check them: they are the broker’s users, not the console’s.' };
      }
      return { step, state: 'fail', title: 'The AMQP connection failed', detail: text };
    } finally {
      await client.dispose().catch(() => undefined);
    }
  }
  if (!secret.jolokiaUrl) {
    if (step === 'console') {
      return {
        step,
        state: 'warn',
        title: 'No console: AMQP only',
        detail: 'Ridestack reads, sends and purges the queues you name, but can’t list them, count messages or tell where dead letters come from.',
      };
    }
    const queues = (secret.queues ?? '').split('\n').filter(Boolean).length;
    return { step, state: 'warn', title: `${plural(queues, 'queue')} named`, detail: 'Without the console, these are the queues the sidebar shows.' };
  }
  if (step === 'console') {
    const user = secret.jolokiaUsername || secret.username;
    const pass = secret.jolokiaUsername ? (secret.jolokiaPassword ?? '') : secret.password;
    const jolokia = new Jolokia(secret.jolokiaUrl, user, pass, product);
    try {
      const own = await jolokia.search(secret.broker === 'artemis' ? 'org.apache.activemq.artemis:broker=*' : 'org.apache.activemq:type=Broker,brokerName=*');
      if (own.length === 0) {
        return { step, state: 'fail', title: `No ${product} broker in this console`, detail: `Check the URL: it should end with ${secret.broker === 'artemis' ? '/console/jolokia' : '/api/jolokia'}.` };
      }
      return { step, state: 'ok', title: 'Console answered', detail: `Jolokia at ${where(secret.jolokiaUrl, 8161)}, signed in as ${user}` };
    } catch (err) {
      // The client's own words already say what to open (origin, admin role…).
      const status = err instanceof JolokiaError ? err.status : 0;
      return {
        step,
        state: 'fail',
        title: status === 401 ? 'The console refused the user name or password' : status === 403 ? 'The console refused Ridestack' : 'The console didn’t answer',
        detail: errorMessage(err),
      };
    }
  }
  try {
    const found = await inventory(secret);
    return { step, state: 'ok', title: `Found ${found.map((f) => plural(f.count, f.kind)).join(' and ')}` };
  } catch (err) {
    return { step, state: 'fail', title: 'Couldn’t list the queues', detail: errorMessage(err) };
  }
}

