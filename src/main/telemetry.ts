// Usage and error statistics through Aptabase (EU region), sent only once the user
// agreed (the window's statistics question). The SDK keeps no
// persistent identifier: a random session id lives in memory and rotates
// after an hour of inactivity. Events only ever come from the renderer's
// `track()` wrapper, and main forwards them only while the matching switch of
// Settings › Privacy is on (the window says which, at start and on change).
import { ipcMain, protocol } from 'electron';
import { appFlavor } from './flavor';
import { connectedKinds } from './brokers/session';
import { listen } from './ipc/handle';
import { ERROR_EVENTS, PROPERTY_KEYS, USAGE_EVENTS } from '../shared/telemetry';
import { initialize, trackEvent } from '@aptabase/electron/main';

/** Public by design: it can only submit events to this app's dashboard. */
const APTABASE_APP_KEY = 'A-EU-9667494137';

const USAGE = new Set<string>(USAGE_EVENTS);
const ERRORS = new Set<string>(ERROR_EVENTS);
const KEYS = new Set<string>(PROPERTY_KEYS);
const MAX_PROPS = 10;
const MAX_VALUE_LENGTH = 60;

// Off until the window gives the user's choice.
let usageEnabled = false;
let errorsEnabled = false;

/** Must run before `app.whenReady()`. Nothing is sent until an event is tracked. */
export function initTelemetry(): void {
  void initialize(APTABASE_APP_KEY).then(closeSdkChannels, () => undefined);
}

/**
 * The SDK also takes events from the page by itself, past the checks below: an IPC
 * channel and an `aptabase-ipc:` scheme that bypasses the page's CSP. Ridestack sends
 * through `telemetry:track` only, so both are closed as soon as the SDK opens them.
 */
function closeSdkChannels(): void {
  ipcMain.removeAllListeners('aptabase:trackEvent');
  try {
    if (protocol.isProtocolRegistered('aptabase-ipc')) protocol.unregisterProtocol('aptabase-ipc');
  } catch {
    // Not registered on this version of Electron.
  }
}

/**
 * Renderer → main bridge. Accepts only the events and property names of
 * src/shared/telemetry.ts, with flat string/number values (trimmed), and only
 * while their switch is on, so a mistake in the renderer can't ship arbitrary data.
 */
export function registerTelemetryIpc(): void {
  listen('telemetry:setEnabled', (_e, usage: unknown, errors: unknown) => {
    usageEnabled = usage === true;
    errorsEnabled = errors === true;
  });
  listen('telemetry:track', (_e, name: unknown, props: unknown) => {
    if (typeof name !== 'string') return;
    const allowed = USAGE.has(name) ? usageEnabled : ERRORS.has(name) && errorsEnabled;
    if (!allowed) return;
    // Every event says which build sent it (dev events are also flagged as
    // debug by the SDK, and shown apart in the dashboard's Debug mode).
    const clean: Record<string, string | number> = { channel: appFlavor };
    if (props && typeof props === 'object') {
      for (const [key, value] of Object.entries(props as Record<string, unknown>).slice(0, MAX_PROPS)) {
        if (!KEYS.has(key) || key === 'channel') continue;
        if (typeof value === 'number' && Number.isFinite(value)) clean[key] = value;
        else if (typeof value === 'string') clean[key] = value.slice(0, MAX_VALUE_LENGTH);
      }
    }
    // Events say which kind of broker they come from (never which one): the
    // renderer tells it for a tab's events; otherwise the only kind open, if one.
    if (clean.broker === undefined) {
      const kinds = connectedKinds();
      if (kinds.size === 1) clean.broker = [...kinds][0];
    }
    void trackEvent(name, clean);
  });
}
