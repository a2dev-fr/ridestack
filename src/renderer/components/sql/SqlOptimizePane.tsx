// The console's Optimize tab (lot ① of « Optimiser une requête SQL avec l'assistant », 5A): the
// verdict on split-flap digits, the plan as a route (the operators from where rows are read to
// what the query gives, the pipe as thick as the rows that pass, a numbered badge on each
// operator a finding is about; hovering a finding lights its stop), then the findings as cards
// tagged « Ridestack's rule », each with its evidence from the plan and its actions: an index goes
// to the Model's migration ticket with its risk, size and write cost (8A); « Mute this rule
// here » mutes it for this query (10A). Ridestack's own rules: no assistant, nothing sent.
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Badge, Button, Spinner, Tooltip, makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import {
  ArrowClockwise16Regular,
  CheckmarkCircle16Regular,
  Copy16Regular,
  Gauge16Regular,
  Ruler16Regular,
  ShieldCheckmark16Regular,
  Speaker216Regular,
  SpeakerMute16Regular,
  TicketDiagonal16Regular,
  Wand16Regular,
} from '@fluentui/react-icons';
import type { SqlEngine, SqlModelChange, SqlRisk, SqlTuneFinding, SqlTuneOperator, SqlTuneReview } from '../../../shared/types';
import { compact } from '../../../shared/sqlTune';
import { indexText, planMigration } from '../../../shared/sqlModel';
import { appTokens } from '../../theme/appTokens';
import { electronAPI } from '../../electronApi';
import { FlapCount } from '../FlapCount';
import { LoadError } from '../LoadError';
import { asAppError } from '../../hooks/useErrors';
import { RiskChip } from './SqlRiskChip';
import { useSqlTab } from './useSql';

const useStyles = makeStyles({
  pane: { display: 'flex', flexDirection: 'column', gap: '14px', padding: '12px 16px 20px', maxWidth: '1100px', minWidth: 0 },
  verdict: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '10px 18px',
    padding: '12px 16px',
    borderRadius: '10px',
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow4,
  },
  verdictWords: { display: 'flex', flexDirection: 'column', gap: '2px', flex: '1 1 260px', minWidth: 0 },
  verdictTitle: { fontWeight: tokens.fontWeightSemibold, fontSize: tokens.fontSizeBase400, lineHeight: '20px' },
  sub: { fontSize: tokens.fontSizeBase200, lineHeight: '16px', color: tokens.colorNeutralForeground3 },
  figure: { display: 'flex', flexDirection: 'column', gap: '3px' },
  figureLabel: { fontSize: '11px', lineHeight: '14px', letterSpacing: '.04em', textTransform: 'uppercase', color: tokens.colorNeutralForeground3 },
  figureRow: { display: 'inline-flex', alignItems: 'baseline', gap: '4px' },
  unit: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  head: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 10px' },
  h2: { margin: 0, fontSize: tokens.fontSizeBase300, lineHeight: '20px', fontWeight: tokens.fontWeightSemibold },
  route: {
    display: 'flex',
    alignItems: 'center',
    overflowX: 'auto',
    padding: '12px 10px 6px 2px',
    '@media (max-width: 640px)': { flexDirection: 'column', alignItems: 'stretch', overflowX: 'visible', padding: '10px 10px 0 0' },
  },
  op: {
    position: 'relative',
    flex: 'none',
    width: '180px',
    display: 'flex',
    flexDirection: 'column',
    gap: '3px',
    padding: '9px 12px',
    borderRadius: '8px',
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    backgroundColor: tokens.colorNeutralBackground1,
    transitionProperty: 'box-shadow',
    transitionDuration: '150ms',
    '@media (max-width: 640px)': { width: 'auto' },
  },
  opHot: { ...shorthands.borderColor(appTokens.attnBorder), backgroundColor: appTokens.attnBackground },
  opLit: { boxShadow: `0 0 0 2px ${tokens.colorCompoundBrandStroke}` },
  opName: { fontWeight: tokens.fontWeightSemibold, fontSize: tokens.fontSizeBase300, lineHeight: '18px' },
  opOn: { fontFamily: tokens.fontFamilyMonospace, fontSize: '11px', color: tokens.colorNeutralForeground3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  opRows: { fontSize: tokens.fontSizeBase200 },
  pipe: {
    flex: 'none',
    // As thick as the rows that pass (--pipe), across the route; down it when the route stacks.
    width: '30px',
    height: 'var(--pipe, 3px)',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorCompoundBrandBackground,
    '@media (max-width: 640px)': { width: 'var(--pipe, 3px)', height: '14px', alignSelf: 'flex-start', marginLeft: '24px' },
  },
  // The findings' numbers on the route: Fluent's own circular badges, coloured by severity.
  pins: { position: 'absolute', top: '-8px', right: '-6px', display: 'flex', gap: '2px' },
  list: { display: 'flex', flexDirection: 'column', gap: '10px', minWidth: 0 },
  card: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    padding: '12px 14px',
    borderRadius: '8px',
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    backgroundColor: tokens.colorNeutralBackground1,
    minWidth: 0,
  },
  cardLit: { ...shorthands.borderColor(tokens.colorCompoundBrandStroke), boxShadow: `inset 0 0 0 1px ${tokens.colorCompoundBrandStroke}` },
  cardHead: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 8px' },
  cardTitle: { flex: '1 1 220px', minWidth: 0, fontWeight: tokens.fontWeightSemibold, fontSize: tokens.fontSizeBase300, lineHeight: '20px', overflowWrap: 'anywhere' },
  cardText: { margin: 0, fontSize: tokens.fontSizeBase300, lineHeight: '18px', color: tokens.colorNeutralForeground2 },
  pill: { flex: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px', height: '20px', padding: '0 8px', borderRadius: tokens.borderRadiusCircular, fontSize: '11px', fontWeight: tokens.fontWeightSemibold, whiteSpace: 'nowrap' },
  hot: { backgroundColor: appTokens.attnBackground, color: appTokens.attnForeground, ...shorthands.border('1px', 'solid', appTokens.attnBorder) },
  worth: { backgroundColor: tokens.colorPaletteMarigoldBackground1, color: tokens.colorPaletteMarigoldForeground1 },
  minor: { backgroundColor: tokens.colorNeutralBackground6, color: tokens.colorNeutralForeground3 },
  who: { backgroundColor: tokens.colorNeutralBackground6, color: tokens.colorNeutralForeground2 },
  evidence: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '6px',
    padding: '6px 8px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: '12px',
    lineHeight: '16px',
    color: tokens.colorNeutralForeground2,
    overflowWrap: 'anywhere',
    '& svg': { flexShrink: 0, color: tokens.colorNeutralForeground3 },
  },
  code: {
    margin: 0,
    padding: '8px 10px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: '12px',
    lineHeight: '18px',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
  facts: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 10px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
  fact: { display: 'inline-flex', alignItems: 'center', gap: '4px' },
  ticket: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '6px 10px',
    padding: '8px 10px',
    borderRadius: '6px',
    ...shorthands.border('1px', 'dashed', tokens.colorCompoundBrandStroke),
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorBrandForeground2,
    fontSize: tokens.fontSizeBase300,
  },
  foot: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' },
  quiet: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    padding: '10px 12px',
    borderRadius: tokens.borderRadiusMedium,
    ...shorthands.border('1px', 'solid', tokens.colorPaletteMarigoldBorder2),
    backgroundColor: tokens.colorPaletteMarigoldBackground1,
    fontSize: tokens.fontSizeBase300,
  },
  muted: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 10px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  empty: { padding: '24px 16px', color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '10px' },
  stale: { fontSize: tokens.fontSizeBase200, color: tokens.colorPaletteMarigoldForeground1 },
});

export type OptimizeState =
  | { status: 'idle' }
  | { status: 'loading'; text: string }
  | { status: 'failed'; error: unknown; text: string }
  | { status: 'ready'; review: SqlTuneReview; text: string; ran?: { ms: number; rows: number } };

interface Props {
  engine: SqlEngine;
  state: OptimizeState;
  /** The console's text changed since this review. */
  stale: boolean;
  onOptimize: () => void;
  onMute: (f: { rule: SqlTuneFinding['rule']; table?: string }, muted: boolean) => void;
  onPropose: (database: string, changes: SqlModelChange[], title: string) => void;
}

const SEV_WORDS: Record<SqlTuneFinding['severity'], string> = { hot: 'Hot', worth: 'Worth it', minor: 'Minor' };
const SEV_BADGE = { hot: 'danger', worth: 'warning', minor: 'informative' } as const;

interface Pin {
  n: number;
  severity: SqlTuneFinding['severity'];
}

function FindingNumber({ n, severity, label }: Pin & { label?: string }) {
  return (
    <Badge shape="circular" size="medium" appearance="filled" color={SEV_BADGE[severity]} aria-label={label} aria-hidden={label ? undefined : true}>
      {n}
    </Badge>
  );
}
const seconds = (ms: number): string => (ms / 1000).toFixed(ms >= 10_000 ? 0 : 1);
const kb = (x: number): string => (x >= 1024 * 1024 ? `${(x / 1024 / 1024).toFixed(1)} GB` : x >= 1024 ? `${Math.round(x / 1024)} MB` : `${x} KB`);

/** A stop's rows, as the route says them. */
function rowsOf(op: SqlTuneOperator): string {
  if (op.read !== undefined && op.read > op.rows * 1.05) return `${compact(op.read)} read → ${compact(op.rows)}`;
  return `${compact(op.read ?? op.rows)} row${Math.round(op.read ?? op.rows) === 1 ? '' : 's'}${op.read !== undefined ? ' read' : ''}`;
}

/** The pipe into a stop, as thick as the rows the stop before handed on. */
function pipeWidth(rows: number): number {
  return rows >= 1e6 ? 14 : rows >= 1e5 ? 11 : rows >= 1e4 ? 8 : rows >= 1e3 ? 5 : 3;
}

export function SqlOptimizePane({ engine, state, stale, onOptimize, onMute, onPropose }: Props) {
  const styles = useStyles();
  const [lit, setLit] = useState<number | null>(null);

  if (state.status === 'idle') {
    return (
      <div className={styles.empty}>
        <span>Ridestack reads the query’s estimated plan with its own rules: nothing runs, nothing is sent anywhere.</span>
        <Button size="small" icon={<Wand16Regular />} onClick={onOptimize}>
          Optimize · Ctrl Shift O
        </Button>
      </div>
    );
  }
  if (state.status === 'loading') {
    return (
      <div className={styles.empty}>
        <Spinner size="tiny" label="Reading the plan…" labelPosition="after" />
      </div>
    );
  }
  if (state.status === 'failed') {
    return (
      <div className={styles.pane}>
        <LoadError error={asAppError(state.error, 'sql')} title="Ridestack couldn’t read the plan" size="section" onRetry={onOptimize} />
      </div>
    );
  }
  const { review, ran } = state;
  const indexes = review.findings.filter((f) => f.index);
  const other = review.findings.filter((f) => !f.index);
  const findings = [...indexes, ...other];
  const pins = new Map<number, Pin[]>();
  findings.forEach((f, i) => f.operator !== undefined && pins.set(f.operator, [...(pins.get(f.operator) ?? []), { n: i + 1, severity: f.severity }]));
  const hotOps = new Set(findings.filter((f) => f.severity === 'hot' && f.operator !== undefined).map((f) => f.operator!));
  const title = review.quiet ? 'Text-only review' : indexes.length ? `${indexes.length} index recommendation${indexes.length === 1 ? '' : 's'}` : 'No index recommended';
  const sub = review.quiet
    ? review.quiet.text
    : `${other.length ? `${other.length} ${indexes.length ? 'other ' : ''}finding${other.length === 1 ? '' : 's'} · ` : ''}Estimated plan · reviewed in ${review.ms.toLocaleString('en-US')} ms.${review.muted.length ? ` ${review.muted.length} muted here.` : ''}`;
  const costWords = review.cost !== undefined ? `${review.cost >= 100 ? Math.round(review.cost).toLocaleString('en-US') : review.cost.toPrecision(3)} ${engine === 'sqlserver' ? 'estimated subtree cost' : 'planner cost units'}` : '';

  return (
    <div className={styles.pane}>
      <div className={styles.verdict} role="status">
        <div className={styles.verdictWords}>
          <span className={styles.verdictTitle}>{title}</span>
          <span className={styles.sub}>{sub}</span>
          {stale && <span className={styles.stale}>The query changed since: Optimize again to read its plan.</span>}
        </div>
        {ran && (
          <Figure label="Now" sub={`measured · ${compact(ran.rows)} row${ran.rows === 1 ? '' : 's'}`} aria={ran.ms >= 1000 ? `${seconds(ran.ms)} seconds` : `${ran.ms} milliseconds`}>
            <FlapCount from={0} to={ran.ms} expected={ran.ms} done={false} {...(ran.ms >= 1000 ? { format: seconds } : {})} />
            <span className={styles.unit}>{ran.ms >= 1000 ? 's' : 'ms'}</span>
          </Figure>
        )}
        {!review.quiet && (
          <Figure label="Rows read" sub={`${review.tables} table${review.tables === 1 ? '' : 's'} · estimated`} aria={`${compact(review.rowsRead)} rows read`}>
            <FlapCount from={0} to={Math.round(review.rowsRead)} expected={-1} done={false} />
          </Figure>
        )}
        {!review.quiet && review.rowsOut !== undefined && (
          <Figure label="For" sub="rows the plan gives" aria={`for ${compact(review.rowsOut)} rows`}>
            <FlapCount from={0} to={Math.round(review.rowsOut)} expected={-1} done={false} />
          </Figure>
        )}
        <Tooltip relationship="description" content="Reads the plan again: the query as it is in the editor, or its selection">
          <Button size="small" appearance="subtle" icon={<ArrowClockwise16Regular />} onClick={onOptimize}>
            Again
          </Button>
        </Tooltip>
      </div>

      {review.quiet?.grant && <QuietPlan grant={review.quiet.grant} />}

      {findings.length > 0 && (
        <div className={styles.list} role="list" aria-label="Findings">
          {findings.map((f, i) => (
            <FindingCard
              key={`${review.database}:${f.rule}:${f.table ?? ''}:${f.operator ?? ''}:${f.title}`}
              engine={engine}
              database={review.database}
              finding={f}
              number={i + 1}
              lit={lit === i}
              onLite={(on) => setLit(on ? i : null)}
              onMute={() => onMute(f, true)}
              onPropose={onPropose}
            />
          ))}
        </div>
      )}
      {review.operators.length > 0 && (
        <>
          <div className={styles.head}>
            <h2 className={styles.h2}>Execution plan</h2>
            {costWords && <span className={styles.sub}>{costWords}</span>}
          </div>
          <div className={styles.route} role="list" aria-label="The plan, from where rows are read to what the query gives">
            {review.operators.map((op, i) => (
              <RouteStop key={i} op={op} prev={review.operators[i - 1]} pins={pins.get(i) ?? []} hot={hotOps.has(i)} lit={lit !== null && findings[lit]?.operator === i} />
            ))}
          </div>
        </>
      )}
      {review.muted.length > 0 && (
        <div className={styles.muted}>
          <SpeakerMute16Regular />
          <span>Muted for this query:</span>
          {review.muted.map((m) => (
            <Button key={`${m.rule}:${m.table ?? ''}`} size="small" appearance="subtle" icon={<Speaker216Regular />} onClick={() => onMute(m, false)} title={`Unmute: ${m.title}`}>
              {m.title}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

function Figure({ label, sub, aria, children }: { label: string; sub: string; aria: string; children: ReactNode }) {
  const styles = useStyles();
  return (
    <div className={styles.figure} aria-label={`${label}: ${aria}`}>
      <span className={styles.figureLabel}>{label}</span>
      <span className={styles.figureRow}>{children}</span>
      <span className={styles.sub}>{sub}</span>
    </div>
  );
}

function RouteStop({ op, prev, pins, hot, lit }: { op: SqlTuneOperator; prev?: SqlTuneOperator; pins: Pin[]; hot: boolean; lit: boolean }) {
  const styles = useStyles();
  return (
    <>
      {prev && <span className={styles.pipe} style={{ '--pipe': `${pipeWidth(prev.rows)}px` } as CSSProperties} aria-hidden />}
      <div className={mergeClasses(styles.op, hot && styles.opHot, lit && styles.opLit)} role="listitem" aria-label={`${op.name}${op.on ? `, ${op.on}` : ''}: ${rowsOf(op)}, ${Math.round(op.share * 100)}% of the cost${pins.length ? `, finding ${pins.map((p) => p.n).join(', ')}` : ''}`}>
        {pins.length > 0 && (
          <span className={styles.pins} aria-hidden>
            {pins.map((p) => (
              <FindingNumber key={p.n} {...p} />
            ))}
          </span>
        )}
        <span className={styles.opName}>{op.name}</span>
        {op.on && (
          <span className={styles.opOn} title={op.on}>
            {op.on}
          </span>
        )}
        <span className={styles.opRows}>{rowsOf(op)}</span>
        <span className={styles.opRows}>
          <b>{Math.round(op.share * 100)}%</b> of the cost
        </span>
      </div>
    </>
  );
}

function QuietPlan({ grant }: { grant: string }) {
  const styles = useStyles();
  const [copied, setCopied] = useState(false);
  return (
    <div className={styles.quiet}>
      <span>Without SHOWPLAN, Ridestack can’t read the plan, and its rules on the plan stay quiet. The database’s administrator can give it:</span>
      <pre className={styles.code}>{grant}</pre>
      <div>
        <Button size="small" icon={copied ? <CheckmarkCircle16Regular /> : <Copy16Regular />} onClick={() => void electronAPI.copyText(grant).then(() => setCopied(true), () => undefined)}>
          {copied ? 'Copied' : 'Copy for the administrator'}
        </Button>
      </div>
    </div>
  );
}

interface CardProps {
  engine: SqlEngine;
  database: string;
  finding: SqlTuneFinding;
  number: number;
  lit: boolean;
  onLite: (on: boolean) => void;
  onMute: () => void;
  onPropose: (database: string, changes: SqlModelChange[], title: string) => void;
}

function FindingCard({ engine, database, finding: f, number, lit, onLite, onMute, onPropose }: CardProps) {
  const styles = useStyles();
  const [ticketed, setTicketed] = useState<string>();
  const [copied, setCopied] = useState<string>();
  const code = f.index ? indexText(engine, f.index) : f.sql;
  const ticketAdded = ticketed === code && !!code;
  return (
    <article
      className={mergeClasses(styles.card, lit && styles.cardLit)}
      role="listitem"
      onMouseEnter={() => onLite(true)}
      onMouseLeave={() => onLite(false)}
      onFocus={() => onLite(true)}
      onBlur={() => onLite(false)}
    >
      <div className={styles.cardHead}>
        <FindingNumber n={number} severity={f.severity} label={`Finding ${number}`} />
        <span className={styles.cardTitle}>{f.title}</span>
        <span className={mergeClasses(styles.pill, styles[f.severity])}>{SEV_WORDS[f.severity]}</span>
        <span className={mergeClasses(styles.pill, styles.who)}>
          <ShieldCheckmark16Regular style={{ width: 12, height: 12 }} />
          Ridestack’s rule
        </span>
      </div>
      <p className={styles.cardText}>{f.text}</p>
      {f.index && <h3 className={styles.h2}>{f.index.overlaps ? 'Index to widen' : 'Index to create'}</h3>}
      {code && <pre className={styles.code}>{code}</pre>}
      {f.index && <IndexFacts engine={engine} database={database} finding={f} />}
      {ticketAdded && f.index && (
        <div className={styles.ticket} role="status">
          <TicketDiagonal16Regular />
          <span style={{ flex: '1 1 220px' }}>In the Model’s migration ticket, marked « from Optimize »: nothing is applied from here.</span>
        </div>
      )}
      <div className={styles.foot}>
        {code && (
          <Button size="small" icon={copied === code ? <CheckmarkCircle16Regular /> : <Copy16Regular />} onClick={() => void electronAPI.copyText(code).then(() => setCopied(code), () => undefined)}>
            {copied === code ? 'Copied' : f.index ? 'Copy index SQL' : 'Copy the statement'}
          </Button>
        )}
        {f.index && !ticketAdded && (
          <Tooltip relationship="description" content="The index goes to the Model’s migration ticket with its risk: never run from here">
            <Button
              size="small"
              icon={<TicketDiagonal16Regular />}
              onClick={() => {
                onPropose(database, f.index!.changes, f.index!.overlaps ? `Widen ${f.index!.overlaps}` : `An index for ${f.index!.table}`);
                setTicketed(code);
              }}
            >
              Add to the migration ticket
            </Button>
          </Tooltip>
        )}
        <Tooltip relationship="description" content="Ridestack won’t raise this rule again for this query and table, on this connection">
          <Button size="small" appearance="subtle" icon={<SpeakerMute16Regular />} onClick={onMute}>
            Mute this rule here
          </Button>
        </Tooltip>
      </div>
      <div className={styles.evidence}>
        <Gauge16Regular />
        <span>{f.evidence}</span>
      </div>
    </article>
  );
}

/** An index's risk (the Model's own script), size and write cost. */
function IndexFacts({ engine, database, finding: f }: { engine: SqlEngine; database: string; finding: SqlTuneFinding }) {
  const styles = useStyles();
  const { runOp } = useSqlTab();
  const ix = f.index!;
  const changes = ix.changes;
  const key = useMemo(() => JSON.stringify(changes), [changes]);
  const [risk, setRisk] = useState<{ key: string; risk: SqlRisk; why: string } | null>(null);
  useEffect(() => {
    let live = true;
    runOp({ verb: 'Checking index', label: ix.table }, (opApi) => opApi.sqlMigrationFacts(database, changes)).then(
      (facts) => {
        if (!live) return;
        const plan = planMigration(engine, changes, facts);
        const add = plan.steps.find((s) => s.change.kind === 'addIndex') ?? plan.steps[0];
        if (add) setRisk({ key, risk: add.risk, why: add.text });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
    // `key` stands for the changes: a new array of the same changes reads nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runOp, database, engine, key]);
  const shown = risk?.key === key ? risk : null;
  const maintenance = ix.overlaps ? 'wider index to maintain' : 'additional index to maintain';
  const writes = ix.writesPerDay !== undefined ? `About ${compact(ix.writesPerDay)} table writes per day · ${maintenance}` : maintenance;
  return (
    <div className={styles.facts}>
      {shown && (
        <Tooltip relationship="description" content={shown.why}>
          <span className={styles.fact}>
            Migration build
            <RiskChip risk={shown.risk} />
          </span>
        </Tooltip>
      )}
      {ix.sizeKb !== undefined && (
        <span className={styles.fact}>
          <Ruler16Regular />
          About {kb(ix.sizeKb)}
        </span>
      )}
      <span className={styles.fact}>{writes}</span>
    </div>
  );
}
