// The counter's Map view (design canvas « Ridestack — Module GraphQL », decisions 2A, 3A revised and
// 20A, lot ④). By default the line plan of the query (shared/gqlLine.ts), as on a line diagram:
// one stop per object field in the order of the answer, the objects each brings and what a list
// multiplies, the scalars read under it, and the object fields not read as grey dotted stubs at
// their place (a click adds one, and it lights where it stands). Left to right, or top to bottom
// below 470 px or on a phone (a ResizeObserver on the pane). Line · Network brings the network: the
// types two stops away from the query's, laid out by the SQL metro's engine (shared/sqlMetro.ts),
// Find a route between two types (shared/gqlNetwork.ts), and a federated gateway's plan as one
// coloured line per subgraph. The map always keeps its station's sheet (2A): what is read there as
// boxes, In the query, the arguments, and Route to (a type added without aiming).
import { memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { Button, Checkbox, Combobox, Option, ToggleButton, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Add12Regular, Directions16Regular, DocumentText16Regular, Delete16Regular, TicketDiagonal16Regular } from '@fluentui/react-icons';
import { isInterfaceType, isObjectType, type GraphQLSchema } from 'graphql';
import type { CostEstimate } from '../../../shared/gqlCost';
import { drawLine, lineBadge, orientationFor, stopAt, stopPath, type LinePlan, type LineStop, type PlacedStop } from '../../../shared/gqlLine';
import { federationOf, findRoute, gatewayPlanText, neighbourhood, networkModel, reachableFrom, routePath, routeWords, type GatewayPlan, type RouteStep } from '../../../shared/gqlNetwork';
import { buildMetro } from '../../../shared/sqlMetro';

/** The lines' colours: Fluent's palette, as the SQL metro's. */
const LINE_COLORS = [
  tokens.colorPaletteBlueBorderActive,
  tokens.colorPaletteGreenBorderActive,
  tokens.colorPaletteMarigoldBorderActive,
  tokens.colorPaletteBerryBorderActive,
  tokens.colorPaletteTealBorderActive,
  tokens.colorPalettePumpkinBorderActive,
  tokens.colorPaletteLavenderBorderActive,
  tokens.colorPaletteCranberryBorderActive,
];
const colorOf = (branch: number): string => (branch < 0 ? tokens.colorNeutralForeground2 : LINE_COLORS[branch % LINE_COLORS.length]);

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column' },
  head: { display: 'flex', alignItems: 'center', gap: '6px', padding: '4px 8px', flexWrap: 'wrap', borderBottom: `1px solid ${tokens.colorNeutralStroke3}` },
  seg: { display: 'inline-flex', gap: '2px', padding: '2px', borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground3 },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  spacer: { flex: 1 },
  body: { flex: 1, minHeight: 0, display: 'flex' },
  bodyCol: { flexDirection: 'column' },
  plan: { flex: 1, minWidth: 0, minHeight: '120px', overflow: 'auto', position: 'relative' },
  sheet: { flexShrink: 0, width: '260px', overflowY: 'auto', borderLeft: `1px solid ${tokens.colorNeutralStroke3}`, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '8px', fontSize: tokens.fontSizeBase200 },
  sheetBelow: { width: 'auto', borderLeft: 'none', borderTop: `1px solid ${tokens.colorNeutralStroke3}`, maxHeight: '40%' },
  sheetTitle: { display: 'flex', alignItems: 'baseline', gap: '6px', fontSize: tokens.fontSizeBase300, fontWeight: tokens.fontWeightSemibold, flexWrap: 'wrap' },
  k: { fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', color: tokens.colorNeutralForeground3 },
  mono: { fontFamily: tokens.fontFamilyMonospace },
  fields: { display: 'flex', flexDirection: 'column' },
  row: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' },
  stop: { cursor: 'pointer', outlineStyle: 'none', ':focus-visible .gq-ring': { strokeWidth: '4px' } },
  label: { fontSize: '12px', fontWeight: tokens.fontWeightSemibold, fill: tokens.colorNeutralForeground1, paintOrder: 'stroke', stroke: tokens.colorNeutralBackground1, strokeWidth: '4px', strokeLinejoin: 'round' },
  sub: { fontSize: '10.5px', fill: tokens.colorNeutralForeground3, paintOrder: 'stroke', stroke: tokens.colorNeutralBackground1, strokeWidth: '4px', strokeLinejoin: 'round' },
  stubLabel: { fontSize: '11.5px', fill: tokens.colorNeutralForeground3, paintOrder: 'stroke', stroke: tokens.colorNeutralBackground1, strokeWidth: '4px' },
  // The stop that just came: its ring rolls once (still where motion is reduced).
  landed: { '@media (prefers-reduced-motion: no-preference)': { animationName: { from: { opacity: 0.2 }, to: { opacity: 1 } }, animationDuration: '400ms' } },
  empty: { padding: '24px', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  board: { display: 'flex', flexDirection: 'column', gap: '2px', fontFamily: tokens.fontFamilyMonospace, fontSize: '12px' },
  find: { display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 8px', flexWrap: 'wrap', borderBottom: `1px solid ${tokens.colorNeutralStroke3}` },
  combo: { minWidth: '140px', width: '160px' },
  gw: { padding: '8px 10px', borderTop: `1px solid ${tokens.colorNeutralStroke3}`, display: 'flex', flexDirection: 'column', gap: '6px' },
  chip: { display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '0 6px', borderRadius: '8px', fontSize: '11px', color: '#fff' },
});

export interface MapHandle {
  topOf: (offset: number) => number | null;
  reveal: (offset: number, screenY?: number) => void;
}

interface Props {
  schema: GraphQLSchema | null;
  /** The query's line plan (the counter builds it once: its tab's badge reads it too). */
  plan: LinePlan | null;
  estimate: CostEstimate | null;
  caret: number;
  /** A phone: top to bottom whatever the width. */
  phone: boolean;
  /** The ticket is on screen (the sheet then doesn't repeat its forms). */
  ticketShown: boolean;
  onToggle: (path: string[], on: boolean) => void;
  onFocusOffset: (offset: number) => void;
  onOpenType: (type: string) => void;
  /** Edit the arguments: the ticket (or the text) at that stop. */
  onEditIn: (view: 'ticket' | 'text', offset: number) => void;
  onStart: () => void;
  /** The last answer's gateway plan (20A). */
  gateway: GatewayPlan | null;
  /** Show it on the map: each new count brings the network (the result's Plan tab). */
  wantNetwork: number;
  handleRef: Ref<MapHandle>;
}

type Mode = 'line' | 'network';
const MODE_KEY = 'ridestack.graphql.mapMode';

export const GraphqlMap = memo(function GraphqlMap({ schema, plan, estimate, caret, phone, ticketShown, onToggle, onFocusOffset, onOpenType, onEditIn, onStart, gateway, wantNetwork, handleRef }: Props) {
  const styles = useStyles();
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem(MODE_KEY) === 'network' ? 'network' : 'line'));
  const [width, setWidth] = useState(800);
  const [boxEl, box] = useState<HTMLDivElement | null>(null);
  const planBox = useRef<HTMLDivElement | null>(null);
  const [landed, setLanded] = useState<string | null>(null);

  useEffect(() => localStorage.setItem(MODE_KEY, mode), [mode]);
  const [asked, setAsked] = useState(wantNetwork);
  if (wantNetwork !== asked) {
    setAsked(wantNetwork);
    setMode('network');
  }
  // The pane's width decides the plan's direction (and where the sheet goes).
  useEffect(() => {
    if (!boxEl || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((es) => {
      const w = es[0]?.contentRect.width;
      if (w) setWidth(Math.round(w));
    });
    ro.observe(boxEl);
    return () => ro.disconnect();
  }, [boxEl]);

  const narrow = width < 640;
  const orientation = orientationFor(narrow ? width : width - 260, phone);
  const drawing = useMemo(() => (plan ? drawLine(plan, orientation) : null), [plan, orientation]);
  const focus = useMemo(() => (plan ? stopAt(plan, caret) : null), [plan, caret]);

  // Going from view to view at the same spot: the focused stop's height on screen.
  const stopEl = useCallback((id: string) => planBox.current?.querySelector<SVGGElement>(`[data-stop="${CSS.escape(id)}"]`) ?? null, []);
  useImperativeHandle(
    handleRef,
    () => ({
      topOf: (offset) => {
        if (!plan) return null;
        const el = stopEl(stopAt(plan, offset).id);
        return el ? el.getBoundingClientRect().top : null;
      },
      reveal: (offset, screenY) => {
        if (!plan || !planBox.current) return;
        const el = stopEl(stopAt(plan, offset).id);
        if (!el) return;
        const r = el.getBoundingClientRect();
        const b = planBox.current.getBoundingClientRect();
        // At the height it was looked at in the other view, else in view; never past the plan's top.
        if (screenY !== undefined) planBox.current.scrollTop += r.top - screenY;
        else if (r.top < b.top + 30 || r.bottom > b.bottom - 10) planBox.current.scrollTop += r.top - b.top - b.height / 2;
        if (r.left < b.left || r.right > b.right) planBox.current.scrollLeft += r.left - b.left - b.width / 3;
      },
    }),
    [plan, stopEl],
  );

  const add = useCallback(
    (s: LineStop) => {
      setLanded(s.id);
      onToggle(s.addPath, true);
    },
    [onToggle],
  );

  if (!schema) return <div className={styles.empty}>The map waits for the schema.</div>;
  if (!plan || !drawing) {
    return (
      <div className={styles.empty}>
        No operation yet: the map draws the query as its line plan.{' '}
        <Button size="small" appearance="transparent" onClick={onStart}>
          Start a query
        </Button>
      </div>
    );
  }

  return (
    <div ref={box} className={styles.root}>
      <div className={styles.head}>
        <div className={styles.seg} role="radiogroup" aria-label="The map">
          <ToggleButton size="small" appearance={mode === 'line' ? 'primary' : 'subtle'} checked={mode === 'line'} role="radio" aria-checked={mode === 'line'} onClick={() => setMode('line')}>
            Line
          </ToggleButton>
          <ToggleButton size="small" appearance={mode === 'network' ? 'primary' : 'subtle'} checked={mode === 'network'} role="radio" aria-checked={mode === 'network'} onClick={() => setMode('network')}>
            Network
          </ToggleButton>
        </div>
        <span className={styles.muted}>
          {mode === 'line'
            ? `${lineBadge(plan)} · ${estimate ? `≤ ${estimate.nodes.toLocaleString('en-US')} objects` : 'no estimate'}${orientation === 'v' ? ' · top to bottom' : ''}`
            : 'The types two stops around the query'}
        </span>
        <span className={styles.spacer} />
        {gateway && <span className={styles.muted}>Gateway plan: {gateway.subgraphs.length} subgraphs</span>}
      </div>
      <div className={mergeClasses(styles.body, narrow && styles.bodyCol)}>
        <div ref={planBox} className={styles.plan}>
          {mode === 'line' ? (
            <LineSvg drawing={drawing} focus={focus?.id ?? ''} landed={landed} onPick={(s) => (s.on ? s.start !== undefined && onFocusOffset(s.start) : add(s))} onMore={(s) => onFocusOffset(s.start ?? 0)} />
          ) : (
            <Network schema={schema} plan={plan.stops} rootType={plan.rootType} onAdd={(path) => onToggle(path, true)} onOpenType={onOpenType} gateway={gateway} />
          )}
        </div>
        {mode === 'line' && focus && (
          <StationSheet
            key={focus.id}
            schema={schema}
            stop={focus}
            path={stopPath(plan, focus)}
            stubs={plan.stops.filter((s) => s.parent === focus.id && !s.on)}
            narrow={narrow}
            ticketShown={ticketShown}
            onToggle={onToggle}
            onAdd={add}
            onOpenType={onOpenType}
            onEditIn={onEditIn}
          />
        )}
      </div>
    </div>
  );
});

// ─── The line plan ───────────────────────────────────────────────────────────────────────────

function counts(s: LineStop): string {
  if (s.depth === 0) return '';
  const parts = [s.count !== undefined ? `×${s.count.toLocaleString('en-US')}` : '', s.per ?? ''];
  return parts.filter(Boolean).join(' · ');
}

function reads(s: LineStop, max = 28): string {
  const t = s.reads.join(', ');
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

const LineSvg = memo(function LineSvg({ drawing, focus, landed, onPick, onMore }: { drawing: ReturnType<typeof drawLine>; focus: string; landed: string | null; onPick: (s: PlacedStop) => void; onMore: (s: PlacedStop) => void }) {
  const styles = useStyles();
  const h = drawing.orientation === 'h';
  const keyed = (s: PlacedStop) => (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onPick(s);
    }
  };
  return (
    <svg width={drawing.width} height={drawing.height} viewBox={`0 0 ${drawing.width} ${drawing.height}`} role="group" aria-label="The line plan of the query">
      {drawing.segments.map((g) => (
        <path key={`${g.from}>${g.to}`} d={g.d} fill="none" stroke={g.on ? colorOf(g.branch) : tokens.colorNeutralStroke1} strokeWidth={g.on ? 5 : 2} strokeDasharray={g.on ? undefined : '3 5'} strokeLinecap="round" strokeLinejoin="round" />
      ))}
      {drawing.stops.map((s) => {
        const r = s.depth === 0 ? 9 : s.on ? 7 : 5;
        const isFocus = s.id === focus;
        const color = colorOf(s.branch);
        const lx = h ? s.x : s.x + r + 8;
        const ly = h ? s.y - r - 9 : s.y + 4;
        const sub = counts(s);
        return (
          <g
            key={s.id || '(root)'}
            data-stop={s.id}
            className={mergeClasses(styles.stop, s.id === landed && s.on && styles.landed)}
            role="button"
            tabIndex={0}
            aria-pressed={isFocus}
            aria-label={s.on ? `${s.field}: ${s.typeName}${sub ? `, ${sub}` : ''}${s.reads.length ? `, reads ${s.reads.join(', ')}` : ''}` : `Add ${s.field} (${s.typeName})`}
            onClick={() => onPick(s)}
            onKeyDown={keyed(s)}
          >
            <title>{s.on ? `${s.typeName}${s.description ? ` — ${s.description}` : ''}` : `${s.field}: ${s.typeName} · click to add it`}</title>
            {isFocus && <circle cx={s.x} cy={s.y} r={r + 6} fill="none" stroke={tokens.colorCompoundBrandStroke} strokeWidth={3} />}
            <circle className="gq-ring" cx={s.x} cy={s.y} r={r} fill={s.on ? '#ffffff' : tokens.colorNeutralBackground1} stroke={s.on ? (s.depth === 0 ? tokens.colorNeutralForeground1 : color) : tokens.colorNeutralStroke1} strokeWidth={s.on ? 3 : 1.5} strokeDasharray={s.on ? undefined : '2 3'} />
            {!s.on && <path d={`M${s.x - 3} ${s.y}H${s.x + 3}M${s.x} ${s.y - 3}V${s.y + 3}`} stroke={tokens.colorNeutralForeground3} strokeWidth={1.2} />}
            <text className={s.on ? styles.label : styles.stubLabel} x={lx} y={ly} textAnchor={h ? 'middle' : 'start'}>
              {s.depth === 0 ? s.typeName : s.field}
              {!h && s.on && s.depth > 0 && <tspan className={styles.sub}>{`  ${s.typeName}${sub ? ` ${sub}` : ''}`}</tspan>}
              {!h && !s.on && <tspan>{`  + ${s.typeName}`}</tspan>}
            </text>
            {h && s.on && (sub || s.depth > 0) && (
              <text className={styles.sub} x={s.x} y={s.y + r + 14} textAnchor="middle">
                {s.depth > 0 ? `${s.typeName}${sub ? ` ${sub}` : ''}` : ''}
              </text>
            )}
            {s.on && s.reads.length > 0 && (
              <text className={styles.sub} x={h ? s.x : lx} y={h ? s.y + r + 27 : s.y + 17} textAnchor={h ? 'middle' : 'start'}>
                {reads(s)}
              </text>
            )}
            {h && !s.on && (
              <text className={styles.stubLabel} x={s.x} y={s.y + r + 14} textAnchor="middle">
                {s.typeName}
              </text>
            )}
            {s.more && s.more.length > 0 && (
              <text
                className={styles.stubLabel}
                x={h ? s.x + 56 : lx}
                y={h ? s.y + 4 : s.y + 30}
                onClick={(e) => {
                  e.stopPropagation();
                  onMore(s);
                }}
              >
                {`+ ${s.more.length} more`}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
});

// ─── The station's sheet (2A: the map always keeps it) ──────────────────────────────────────

function StationSheet({
  schema,
  stop,
  path,
  stubs,
  narrow,
  ticketShown,
  onToggle,
  onAdd,
  onOpenType,
  onEditIn,
}: {
  schema: GraphQLSchema;
  stop: LineStop;
  path: string;
  stubs: LineStop[];
  narrow: boolean;
  ticketShown: boolean;
  onToggle: (path: string[], on: boolean) => void;
  onAdd: (s: LineStop) => void;
  onOpenType: (type: string) => void;
  onEditIn: (view: 'ticket' | 'text', offset: number) => void;
}) {
  const styles = useStyles();
  const [routeTo, setRouteTo] = useState('');
  const reachable = useMemo(() => reachableFrom(schema, stop.typeName, 6), [schema, stop.typeName]);
  const route = useMemo<RouteStep[] | null>(() => (routeTo ? findRoute(schema, stop.typeName, routeTo) : null), [schema, stop.typeName, routeTo]);
  const args = stop.args.filter((a) => a.value !== undefined || a.required);
  return (
    <aside className={mergeClasses(styles.sheet, narrow && styles.sheetBelow)} aria-label={`The station ${stop.typeName}`}>
      <div className={styles.sheetTitle}>
        <span>{stop.depth === 0 ? stop.typeName : stop.field}</span>
        <span className={styles.muted}>
          {stop.depth === 0 ? 'the root' : `${stop.typeName}${stop.connection ? ' · a connection' : stop.list ? ' · a list' : ''}`}
        </span>
      </div>
      <div>
        <div className={styles.k}>In the query</div>
        <div className={styles.mono}>{path}</div>
        {stop.depth > 0 && <div className={styles.muted}>{stop.unbounded ? 'A list without first or last: counted as 1.' : stop.count !== undefined ? `Up to ${stop.count.toLocaleString('en-US')} ${stop.count === 1 ? 'object' : 'objects'}${stop.per ? `, ${stop.per}` : ''}.` : ''}</div>}
        {stop.readOnly && <div className={styles.muted}>Read through a fragment: edited in Text.</div>}
      </div>
      {args.length > 0 && (
        <div>
          <div className={styles.k}>Arguments</div>
          {args.map((a) => (
            <div key={a.name} className={styles.mono}>
              {a.name}: {a.value ?? <span className={styles.muted}>{a.type} (required)</span>}
            </div>
          ))}
          {stop.start !== undefined && !ticketShown && (
            <Button size="small" appearance="transparent" icon={<TicketDiagonal16Regular />} onClick={() => onEditIn('ticket', stop.start!)}>
              Edit them in the ticket
            </Button>
          )}
        </div>
      )}
      {stop.fields.length > 0 && (
        <div>
          <div className={styles.k}>Read here</div>
          <div className={styles.fields}>
            {stop.fields.slice(0, 40).map((f) => (
              <Checkbox key={f.name} size="medium" label={<span className={styles.mono}>{f.name}</span>} checked={f.selected} disabled={stop.readOnly} onChange={(_, d) => onToggle(f.path, !!d.checked)} />
            ))}
          </div>
        </div>
      )}
      {stubs.length > 0 && (
        <div className={styles.row}>
          {stubs.map((s) => (
            <Button key={s.id} size="small" appearance="outline" icon={<Add12Regular />} onClick={() => onAdd(s)}>
              {s.field}
            </Button>
          ))}
        </div>
      )}
      <div>
        <div className={styles.k}>Route to</div>
        <Combobox
          className={styles.combo}
          size="small"
          placeholder="A type…"
          aria-label="Route to a type"
          value={routeTo}
          onOptionSelect={(_, d) => setRouteTo(d.optionValue ?? '')}
          onChange={(e) => setRouteTo((e.target as HTMLInputElement).value)}
        >
          {reachable.slice(0, 200).map((r) => (
            <Option key={r.type} value={r.type} text={r.type}>
              {`${r.type} · ${r.hops} ${r.hops === 1 ? 'field' : 'fields'}`}
            </Option>
          ))}
        </Combobox>
        {routeTo && (
          <div className={styles.muted}>
            {route ? (
              <>
                <div className={styles.mono}>{routeWords(stop.typeName, route)}</div>
                <Button size="small" appearance="primary" icon={<Directions16Regular />} onClick={() => onToggle(routePath(schema, route, stop.base), true)}>
                  Add the route
                </Button>
              </>
            ) : (
              `No field leads from ${stop.typeName} to ${routeTo}.`
            )}
          </div>
        )}
      </div>
      <div className={styles.row}>
        <Button size="small" appearance="subtle" icon={<DocumentText16Regular />} onClick={() => onOpenType(stop.typeName)}>
          {stop.typeName}’s page
        </Button>
        {stop.depth > 0 && !stop.readOnly && (
          <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => onToggle(stop.path, false)}>
            Take it out
          </Button>
        )}
      </div>
    </aside>
  );
}

// ─── The network (Line · Network) ───────────────────────────────────────────────────────────

function Network({ schema, plan, rootType, onAdd, onOpenType, gateway }: { schema: GraphQLSchema; plan: LineStop[]; rootType: string; onAdd: (path: string[]) => void; onOpenType: (type: string) => void; gateway: GatewayPlan | null }) {
  const styles = useStyles();
  const inQuery = useMemo(() => new Map(plan.filter((s) => s.on).map((s) => [s.typeName, s])), [plan]);
  const centres = useMemo(() => [...inQuery.keys()], [inQuery]);
  const nb = useMemo(() => neighbourhood(schema, centres, 2, 40), [schema, centres]);
  const map = useMemo(() => buildMetro(networkModel(nb)), [nb]);
  const fed = useMemo(() => federationOf(schema), [schema]);
  const [sel, setSel] = useState<string | null>(null);
  const [from, setFrom] = useState(rootType);
  const [to, setTo] = useState('');
  const route = useMemo(() => (from && to ? findRoute(schema, from, to) : null), [schema, from, to]);
  const onRoute = useMemo(() => new Set(route ? [from, ...route.map((r) => r.to)] : []), [route, from]);
  const types = useMemo(() => Object.values(schema.getTypeMap()).filter((t) => !t.name.startsWith('__') && (isObjectType(t) || isInterfaceType(t))).map((t) => t.name).sort(), [schema]);
  const name = (id: string): string => id.replace(/^gql\./, '');
  const selType = sel ? name(sel) : null;
  // + add: the nearest stop of the query a field leads from.
  const addRoute = useMemo(() => {
    if (!selType || inQuery.has(selType)) return null;
    let best: { stop: LineStop; steps: RouteStep[] } | null = null;
    for (const s of inQuery.values()) {
      const steps = findRoute(schema, s.typeName, selType, 3);
      if (steps && (!best || steps.length < best.steps.length)) best = { stop: s, steps };
    }
    return best;
  }, [selType, inQuery, schema]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 'max-content' }}>
      <div className={styles.find}>
        <b>Find a route</b>
        <Combobox className={styles.combo} size="small" aria-label="From" value={from} onOptionSelect={(_, d) => setFrom(d.optionValue ?? '')} onChange={(e) => setFrom((e.target as HTMLInputElement).value)}>
          {types.map((t) => (
            <Option key={t} value={t}>
              {t}
            </Option>
          ))}
        </Combobox>
        <span className={styles.muted}>to</span>
        <Combobox className={styles.combo} size="small" aria-label="To" placeholder="A type…" value={to} onOptionSelect={(_, d) => setTo(d.optionValue ?? '')} onChange={(e) => setTo((e.target as HTMLInputElement).value)}>
          {types.map((t) => (
            <Option key={t} value={t}>
              {t}
            </Option>
          ))}
        </Combobox>
        {to && (route ? <span className={styles.mono}>{routeWords(from, route)}</span> : <span className={styles.muted}>No field leads there.</span>)}
        {route && inQuery.has(from) && (
          <Button size="small" appearance="primary" icon={<Directions16Regular />} onClick={() => onAdd(routePath(schema, route, inQuery.get(from)!.base))}>
            Add it to the query
          </Button>
        )}
      </div>
      <svg width={map.width} height={map.height} viewBox={`0 0 ${map.width} ${map.height}`} role="group" aria-label={`The types around the query: ${map.stations.length} stations`}>
        {map.tracks.map((t) => {
          const lit = onRoute.has(name(t.child)) && onRoute.has(name(t.parent));
          return (
            <polyline key={t.id} points={t.points.map((p) => p.join(',')).join(' ')} fill="none" stroke={LINE_COLORS[(t.line - 1) % LINE_COLORS.length]} strokeOpacity={route && !lit ? 0.25 : 1} strokeWidth={lit ? 8 : 5} strokeLinejoin="round" strokeLinecap="round">
              <title>{`${name(t.child)}.${t.name} → ${name(t.parent)}`}</title>
            </polyline>
          );
        })}
        {map.stations.map((s) => {
          const type = name(s.id);
          const q = inQuery.has(type);
          const r = s.interchange ? 10 : 7;
          const labelY = s.labelAbove ? s.y - r - 10 : s.y + r + 16;
          return (
            <g
              key={s.id}
              className={styles.stop}
              role="button"
              tabIndex={0}
              aria-pressed={sel === s.id}
              aria-label={`${type}${q ? ', in the query' : ''}${fed.entities.includes(type) ? ', an entity' : ''}`}
              onClick={() => setSel(s.id)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setSel(s.id)}
              opacity={route && !onRoute.has(type) ? 0.4 : 1}
            >
              {sel === s.id && <circle cx={s.x} cy={s.y} r={r + 6} fill="none" stroke={tokens.colorCompoundBrandStroke} strokeWidth={3} />}
              <circle className="gq-ring" cx={s.x} cy={s.y} r={r} fill={q ? tokens.colorBrandBackground : '#ffffff'} stroke={tokens.colorNeutralForeground1} strokeWidth={s.interchange ? 3.5 : 3} strokeDasharray={fed.entities.includes(type) ? '3 2' : undefined} />
              <text className={styles.label} x={s.x} y={labelY} textAnchor="middle">
                {type}
              </text>
            </g>
          );
        })}
      </svg>
      {(map.loose.length > 0 || nb.more > 0) && (
        <div className={styles.muted} style={{ padding: '0 10px 6px' }}>
          {map.loose.length > 0 ? `Off the network: ${map.loose.map(name).join(', ')}. ` : ''}
          {nb.more > 0 ? `${nb.more} more types two stops away are left out: Find a route reaches them.` : ''}
        </div>
      )}
      {selType && (
        <div className={styles.find}>
          <b>{selType}</b>
          <span className={styles.muted}>{inQuery.has(selType) ? 'in the query' : addRoute ? routeWords(addRoute.stop.typeName, addRoute.steps) : 'no field of the query leads here'}</span>
          {addRoute && (
            <Button size="small" appearance="primary" icon={<Add12Regular />} onClick={() => onAdd(routePath(schema, addRoute.steps, addRoute.stop.base))}>
              add
            </Button>
          )}
          <Button size="small" appearance="subtle" onClick={() => setTo(selType)}>
            Route to it
          </Button>
          <Button size="small" appearance="subtle" icon={<DocumentText16Regular />} onClick={() => onOpenType(selType)}>
            Its page
          </Button>
        </div>
      )}
      {gateway && <GatewayLines plan={gateway} />}
    </div>
  );
}

/** The gateway's plan (20A): a line per subgraph, a stop per call, an interchange where it changes. */
function GatewayLines({ plan }: { plan: GatewayPlan }) {
  const styles = useStyles();
  const waves = Math.max(0, ...plan.steps.map((s) => s.wave)) + 1;
  const lane = (sg: string): number => plan.subgraphs.indexOf(sg);
  const X = (w: number): number => 60 + w * 150;
  const Y = (l: number): number => 30 + l * 46;
  const width = X(waves - 1) + 120;
  const height = Y(plan.subgraphs.length - 1) + 40;
  return (
    <div className={styles.gw} aria-label="The gateway’s plan">
      <div className={styles.row}>
        <b>The gateway’s plan</b>
        <span className={styles.muted}>{plan.format === 'apollo' ? 'Apollo Router' : 'Fusion'}</span>
        {plan.subgraphs.map((sg) => (
          <span key={sg} className={styles.chip} style={{ backgroundColor: LINE_COLORS[lane(sg) % LINE_COLORS.length] }}>
            {sg}
          </span>
        ))}
      </div>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={gatewayPlanText(plan)}>
        {plan.subgraphs.map((sg) => {
          const at = plan.steps.filter((s) => s.subgraph === sg);
          const pts = at.map((s) => `${X(s.wave)},${Y(lane(sg))}`).join(' ');
          return at.length > 1 ? <polyline key={sg} points={pts} fill="none" stroke={LINE_COLORS[lane(sg) % LINE_COLORS.length]} strokeWidth={5} strokeLinecap="round" /> : null;
        })}
        {plan.steps.flatMap((s) =>
          s.after
            .filter((a) => plan.steps[a].subgraph !== s.subgraph)
            .map((a) => <line key={`${a}>${s.id}`} x1={X(plan.steps[a].wave)} y1={Y(lane(plan.steps[a].subgraph))} x2={X(s.wave)} y2={Y(lane(s.subgraph))} stroke={tokens.colorNeutralForeground3} strokeWidth={2} strokeDasharray="4 3" />),
        )}
        {plan.steps.map((s) => (
          <g key={s.id}>
            <circle cx={X(s.wave)} cy={Y(lane(s.subgraph))} r={s.after.some((a) => plan.steps[a].subgraph !== s.subgraph) ? 9 : 7} fill="#ffffff" stroke={LINE_COLORS[lane(s.subgraph) % LINE_COLORS.length]} strokeWidth={3}>
              <title>{`${s.subgraph}${s.path.length ? ` at ${s.path.join('.')}` : ''}`}</title>
            </circle>
            <text className={styles.sub} x={X(s.wave)} y={Y(lane(s.subgraph)) + 22} textAnchor="middle">
              {s.path.length ? s.path.filter((p) => p !== '@').slice(-1)[0] : 'root'}
              {s.ms !== undefined ? ` · ${s.ms} ms` : ''}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}
