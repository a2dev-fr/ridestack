// Signing in to Service Bus with Microsoft Entra ID: what a namespace's address, a directory
// and Microsoft's answers say. Shared by main and the renderer, and tested on its own
// (tests/entra.test.mjs): keep it free of imports.

/** The token scope of Service Bus (AMQP and its admin API), in every Azure cloud. */
export const SERVICE_BUS_SCOPE = 'https://servicebus.azure.net/.default';
export const AZURE_SQL_SCOPE = 'https://database.windows.net/.default';

/** Where Ridestack signs users in: any organization's directory (work or school accounts). */
export const SIGN_IN_AUTHORITY = 'https://login.microsoftonline.com/organizations';

/** The public Azure cloud's namespaces. US Gov and China would need their own app registration. */
export const SERVICE_BUS_SUFFIX = '.servicebus.windows.net';

/** The name of the error main throws when an account has to sign in again (EntraSignInNeeded). */
export const SIGN_IN_NEEDED = 'EntraSignInNeeded';

/** Longest sign-in wait in the browser before Ridestack gives up on it. */
export const SIGN_IN_TIMEOUT_MS = 5 * 60_000;

/** A namespace, as typed, pasted or read from the Azure portal. */
export interface NamespaceAddress {
  /** "contoso.servicebus.windows.net" */
  fqdn: string;
  /** "contoso" */
  name: string;
  /** The directory a portal address names ("contoso.onmicrosoft.com" or its ID). */
  tenant?: string;
  /** "/subscriptions/…/resourceGroups/…/providers/Microsoft.ServiceBus/namespaces/contoso", from a portal address. */
  resourceId?: string;
}

/** A namespace name: 6 to 50 letters, digits and hyphens, starting with a letter, not ending with a hyphen. */
const NAME = /^[a-z][a-z0-9-]{4,48}[a-z0-9]$/;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DOMAIN = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function fromName(name: string): NamespaceAddress | null {
  const n = name.toLowerCase();
  return NAME.test(n) ? { fqdn: `${n}${SERVICE_BUS_SUFFIX}`, name: n } : null;
}

/** A host of the public cloud's Service Bus ("contoso.servicebus.windows.net"), else null. */
function fromHost(host: string): NamespaceAddress | null {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (!h.endsWith(SERVICE_BUS_SUFFIX)) return null;
  return fromName(h.slice(0, -SERVICE_BUS_SUFFIX.length));
}

/**
 * The namespace an Azure portal address names: ".../#@contoso.onmicrosoft.com/resource
 * /subscriptions/…/resourceGroups/…/providers/Microsoft.ServiceBus/namespaces/contoso/overview".
 */
function fromPortal(text: string): NamespaceAddress | null {
  if (!/^https:\/\/portal\.azure\.com\//i.test(text)) return null;
  const m = /(\/subscriptions\/[^/]+\/resourceGroups\/[^/]+\/providers\/Microsoft\.ServiceBus\/namespaces\/([^/?#]+))/i.exec(text);
  if (!m) return null;
  const address = fromName(decodeURIComponent(m[2]));
  if (!address) return null;
  const tenant = cleanTenant(decodeURIComponent(/#@([^/]+)\//.exec(text)?.[1] ?? ''));
  return { ...address, resourceId: m[1], ...(tenant ? { tenant } : {}) };
}

/**
 * A namespace from what the user typed or pasted: its host ("contoso.servicebus.windows.net"),
 * an address ("sb://…", "https://…/"), its page in the Azure portal, and, with `bareName`, its
 * name alone ("contoso"). Null for anything else (a connection string holds a key: not this).
 */
export function parseNamespaceAddress(raw: string, options: { bareName?: boolean } = {}): NamespaceAddress | null {
  const text = raw.trim();
  if (!text || /\s/.test(text) || /^endpoint\s*=/i.test(text)) return null;
  const portal = fromPortal(text);
  if (portal) return portal;
  const url = /^(sb|amqps|https):\/\/([^/:?#]+)(?::\d+)?(?:[/?#].*)?$/i.exec(text);
  if (url) return fromHost(url[2]);
  if (text.includes('.')) return fromHost(text.replace(/\/+$/, ''));
  return options.bareName ? fromName(text) : null;
}

/** A directory as Microsoft names it: its ID (a GUID) or one of its domains. Null otherwise. */
export function cleanTenant(raw: string): string | null {
  const t = raw.trim().toLowerCase();
  if (!t) return null;
  if (GUID.test(t) || DOMAIN.test(t)) return t;
  return null;
}

/** The sign-in address of one directory: tokens for a namespace come from its own directory (guests). */
export function tenantAuthority(tenant: string): string {
  return `https://login.microsoftonline.com/${encodeURIComponent(tenant)}`;
}

/**
 * The scope MSAL is asked for. The Service Bus SDK asks its credential for
 * "https://servicebus.azure.net//.default" (two slashes): one is enough.
 */
export function normalizeScope(scope: string): string {
  return scope.replace(/^(https:\/\/[^/]+)\/{2,}/, '$1/');
}

/** The AADSTS code of a message from Microsoft's sign-in service ("AADSTS50076: …"), or null. */
export function aadstsCode(message: string): number | null {
  const m = /\bAADSTS(\d{4,6})\b/.exec(message);
  return m ? Number(m[1]) : null;
}

/** What the user can do about a refusal from Microsoft. */
export type EntraAdvice = 'signIn' | 'admin' | 'otherAccount' | 'role';

/** The sentence that leads a refusal, and what to do about it. */
export interface EntraCause {
  lead: string;
  advice: EntraAdvice;
}

/**
 * Why Microsoft refused, in a few words, from the AADSTS code in its message:
 * MFA asked again, Conditional Access, consent, an account from another directory.
 * Null when the message has no code Ridestack knows.
 */
export function entraCause(message: string, directory = 'Your organization'): EntraCause | null {
  const code = aadstsCode(message);
  if (code === null) return null;
  if (code === 50076 || code === 50079 || code === 50074) {
    return { lead: `${directory} asks you to confirm with MFA again.`, advice: 'signIn' };
  }
  if (code === 53003 || code === 53000 || code === 53001 || code === 530003 || code === 530002) {
    return { lead: `${directory}’s access rules block this sign-in (device, place or app). Its admins decide.`, advice: 'admin' };
  }
  if (code === 65001) {
    // Consent missing for this service (Azure SQL after Service Bus): signing in asks for it,
    // unless the directory lets only its admins approve apps.
    return { lead: `Ridestack needs your approval for this Azure service in ${directory}: sign in to give it, or ask an admin to approve it for everyone.`, advice: 'signIn' };
  }
  if (code === 65004 || code === 90094 || code === 90095) {
    return { lead: `Ridestack isn’t approved in ${directory} yet. An admin can approve it once for everyone.`, advice: 'admin' };
  }
  if (code === 50020 || code === 50034 || code === 90072) {
    return { lead: 'This account isn’t in the namespace’s directory.', advice: 'otherAccount' };
  }
  if (code === 700016) {
    return { lead: `Ridestack isn’t available in ${directory}.`, advice: 'admin' };
  }
  if (code === 50173 || code === 50133 || code === 50132 || code === 700082 || code === 70043 || code === 50078) {
    return { lead: 'Your sign-in has expired.', advice: 'signIn' };
  }
  return null;
}

/** Whether an error (an AppErrorDto) says an account has to sign in again. */
export function needsSignIn(error: { causes?: readonly { name: string }[] } | null | undefined): boolean {
  return !!error?.causes?.some((c) => c.name === SIGN_IN_NEEDED);
}
