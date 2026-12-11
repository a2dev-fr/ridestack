// Where the time went (feature graphql, design canvas « Ridestack — Module GraphQL », decision
// 21A, lot ③): a request, then its trace. Pure. Each request leaves with a W3C traceparent (unless
// the connection refuses it), the answer shows its trace id, "Open the trace" fills the address
// template declared for the connection (Application Insights, Nitro, Grafana Tempo, Jaeger), and
// when the server tells the time of its resolvers (Apollo's tracing extension, which Hot Chocolate
// writes too, or Server-Timing) Timing draws them as a cascade, the slowest first. No APM: fleet
// dashboards stay with Nitro or the team's own tools.
import type { GraphqlServerTiming } from './types';

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** A traceparent from 24 random bytes: version 00, a trace id, a span id, sampled. Never all zeros. */
export function traceparentOf(random: Uint8Array): { traceparent: string; traceId: string; spanId: string } {
  if (random.length < 24) throw new Error('A traceparent needs 24 random bytes.');
  const t = random.slice(0, 16);
  const s = random.slice(16, 24);
  if (t.every((b) => b === 0)) t[15] = 1;
  if (s.every((b) => b === 0)) s[7] = 1;
  const traceId = hex(t);
  const spanId = hex(s);
  return { traceparent: `00-${traceId}-${spanId}-01`, traceId, spanId };
}

/** Whether a header is a valid traceparent (version 00). */
export function isTraceparent(v: string): boolean {
  return /^00-(?!0{32})[0-9a-f]{32}-(?!0{16})[0-9a-f]{16}-[0-9a-f]{2}$/.test(v.trim());
}

/** The trace's short form for the answer's header: "4bf92f35…4736". */
export function shortTraceId(traceId: string): string {
  return traceId.length > 12 ? `${traceId.slice(0, 8)}…${traceId.slice(-4)}` : traceId;
}

/**
 * The address of the trace from the connection's template: {traceId} and {spanId} filled; only an
 * http(s) address (never another scheme: the template is typed, but a link opens the browser).
 */
export function traceUrlOf(template: string | undefined, ids: { traceId: string; spanId: string }, now = Date.now()): string | null {
  const t = template?.trim();
  if (!t || !/\{traceId\}/.test(t)) return null;
  const filled = t
    .replace(/\{traceId\}/g, ids.traceId)
    .replace(/\{spanId\}/g, ids.spanId)
    .replace(/\{from\}/g, String(now - 15 * 60_000))
    .replace(/\{to\}/g, String(now + 15 * 60_000));
  try {
    const u = new URL(filled);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/** What's wrong with a template, for its field (null: fine, or empty). */
export function traceTemplateProblem(template: string): string | null {
  const t = template.trim();
  if (!t) return null;
  if (!/\{traceId\}/.test(t)) return 'Put {traceId} where the trace’s id goes.';
  return traceUrlOf(t, { traceId: '0'.repeat(31) + '1', spanId: '0'.repeat(15) + '1' }) ? null : 'An https:// address, with {traceId} in it.';
}

/** Templates offered, the tool's own address to complete. */
export const TRACE_TOOLS: { id: string; label: string; example: string }[] = [
  { id: 'jaeger', label: 'Jaeger', example: 'http://localhost:16686/trace/{traceId}' },
  { id: 'tempo', label: 'Grafana Tempo', example: 'https://grafana.contoso.com/explore?left=%7B%22queries%22:%5B%7B%22query%22:%22{traceId}%22,%22queryType%22:%22traceql%22%7D%5D%7D' },
  { id: 'appinsights', label: 'Application Insights', example: 'https://portal.azure.com/#view/AppInsightsExtension/DetailsV2Blade/DataModel~/%7B%22eventId%22:%22{spanId}%22,%22operationId%22:%22{traceId}%22%7D' },
  { id: 'nitro', label: 'Nitro', example: 'https://nitro.chillicream.com/telemetry/traces/{traceId}' },
];

// ─── The resolvers' cascade ─────────────────────────────────────────────────────────────────

export interface CascadeRow {
  /** "orders.edges.0.node.shipment". */
  path: string;
  /** "Order.shipment". */
  field: string;
  returnType?: string;
  startMs: number;
  durMs: number;
  depth: number;
}

export interface Cascade {
  source: 'apollo-tracing' | 'server-timing';
  /** The server's own total, when it gives one. */
  totalMs?: number;
  rows: CascadeRow[];
  /** Rows left out to keep the drawing readable (the fastest). */
  hidden: number;
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/**
 * The cascade from the answer's extensions: Apollo's tracing format (version 1: nanoseconds, a
 * resolver per field with its path, its start offset and duration), the slowest first, at most
 * `max` rows; else Server-Timing's entries, the slowest first. Null: the server said nothing.
 */
export function resolverCascade(answer: unknown, serverTiming: readonly GraphqlServerTiming[] = [], max = 200): Cascade | null {
  const tracing = (answer as { extensions?: { tracing?: unknown } } | null)?.extensions?.tracing as { duration?: unknown; execution?: { resolvers?: unknown } } | undefined;
  const resolvers = tracing?.execution?.resolvers;
  if (Array.isArray(resolvers) && resolvers.length) {
    const rows: CascadeRow[] = [];
    for (const r of resolvers) {
      if (!r || typeof r !== 'object') continue;
      const o = r as Record<string, unknown>;
      const path = Array.isArray(o.path) ? o.path.map(String) : [];
      const start = num(o.startOffset);
      const dur = num(o.duration);
      if (start === undefined || dur === undefined) continue;
      const fieldName = typeof o.fieldName === 'string' ? o.fieldName : (path[path.length - 1] ?? '?');
      rows.push({
        path: path.join('.'),
        field: typeof o.parentType === 'string' ? `${o.parentType}.${fieldName}` : fieldName,
        ...(typeof o.returnType === 'string' ? { returnType: o.returnType } : {}),
        startMs: start / 1e6,
        durMs: dur / 1e6,
        depth: path.filter((p) => !/^\d+$/.test(p)).length - 1,
      });
    }
    rows.sort((a, b) => b.durMs - a.durMs || a.startMs - b.startMs);
    const total = num(tracing?.duration);
    return { source: 'apollo-tracing', ...(total !== undefined ? { totalMs: total / 1e6 } : {}), rows: rows.slice(0, max), hidden: Math.max(0, rows.length - max) };
  }
  const timed = serverTiming.filter((s) => s.dur !== undefined);
  if (timed.length) {
    const rows = [...timed].sort((a, b) => (b.dur ?? 0) - (a.dur ?? 0)).map((s) => ({ path: s.name, field: s.desc ? `${s.name} · ${s.desc}` : s.name, startMs: 0, durMs: s.dur ?? 0, depth: 0 }));
    return { source: 'server-timing', rows: rows.slice(0, max), hidden: Math.max(0, rows.length - max) };
  }
  return null;
}

/** The cascade in one line: "Slowest first: Order.shipment, 320 ms." */
export function cascadeSummary(c: Cascade): string {
  const top = c.rows[0];
  if (!top) return 'The server told no resolver’s time.';
  const ms = top.durMs < 10 ? top.durMs.toFixed(1) : Math.round(top.durMs).toLocaleString('en-US');
  return `Slowest first: ${top.field}, ${ms} ms.${c.source === 'apollo-tracing' ? ' The rest of the story is in the trace.' : ''}`;
}
