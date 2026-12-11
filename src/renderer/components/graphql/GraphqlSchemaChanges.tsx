// A schema that changes under you (design canvas « Ridestack — Module GraphQL », board « The schema
// that changes », lot ④): what changed since the reading before (main keeps ten, compared by
// graphql-js: breaking first, with the saved operations each touches), DEV ↔ PROD before a release
// (the twin's schema read and compared, a drift never left out), and a schema borrowed from a twin
// when the API hides its own (marked, with the fields the API refused while you worked). Lot ⑤
// (22A): the registry's stage, its last versions compared by Ridestack, and its schema read there.
import { useState } from 'react';
import { Badge, Button, MessageBar, MessageBarBody, MessageBarTitle, Spinner, Tab, TabList, makeStyles, tokens } from '@fluentui/react-components';
import { ArrowSync16Regular, BranchCompare16Regular, TicketDiagonal16Regular } from '@fluentui/react-icons';
import type { GraphqlRegistryChanges, GraphqlRegistryView, GraphqlSavedOperation, GraphqlSchemaChanges, GraphqlTabRules, GraphqlTwinComparison } from '../../../shared/types';
import { REGISTRY_NAMES } from '../../../shared/gqlRegistry';
import { diffWords, savedWords, type SchemaChange } from '../../../shared/gqlSchemaDiff';
import { useErrors } from '../../hooks/useErrors';
import type { GraphqlApi } from './useGraphql';

const useStyles = makeStyles({
  root: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '12px 20px 24px', display: 'flex', flexDirection: 'column', gap: '12px', maxWidth: '1100px' },
  head: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' },
  title: { fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold, margin: 0 },
  panel: { border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusLarge, overflow: 'hidden' },
  change: { display: 'flex', alignItems: 'flex-start', gap: '10px', padding: '8px 12px', borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, ':last-child': { borderBottom: 'none' } },
  what: { fontFamily: tokens.fontFamilyMonospace, fontSize: '13px' },
  col: { display: 'flex', flexDirection: 'column', gap: '2px', flex: 1, minWidth: 0 },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  sheets: { display: 'flex', gap: '12px', flexWrap: 'wrap' },
  sheet: { flex: '1 1 240px', padding: '10px 12px', borderRadius: tokens.borderRadiusLarge, backgroundColor: tokens.colorNeutralBackground2, display: 'flex', flexDirection: 'column', gap: '2px' },
  k: { fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', color: tokens.colorNeutralForeground3 },
});

const SEV = { breaking: 'danger', dangerous: 'warning', safe: 'success' } as const;
const SAFE_SHOWN = 30;

interface Props {
  api: GraphqlApi;
  tab: GraphqlTabRules | null;
  changes: GraphqlSchemaChanges | null;
  borrowedFrom?: string;
  refused: string[];
  saved: GraphqlSavedOperation[];
  onOpenSaved: (op: GraphqlSavedOperation) => void;
  onBorrow: (twinId: string) => void;
  onReload: () => void;
  /** Lot ⑤ (22A): the connection's registry, when one is linked. */
  registry?: GraphqlRegistryView | null;
  onFromRegistry?: () => void;
}

export type SchemaPage = 'since' | 'twin' | 'borrow' | 'registry';

function counts(c: { types: number; queries: number; mutations: number; subscriptions: number }): string {
  return `${c.types} types · ${c.queries} queries · ${c.mutations} mutations · ${c.subscriptions} subscriptions`;
}

export function GraphqlSchemaChanges({ api, tab, changes, borrowedFrom, refused, saved, onOpenSaved, onBorrow, onReload, registry, onFromRegistry, initial }: Props & { initial?: SchemaPage }) {
  const styles = useStyles();
  const { report } = useErrors();
  const [page, setPage] = useState<SchemaPage>(initial ?? (borrowedFrom ? 'borrow' : 'since'));
  const [cmp, setCmp] = useState<GraphqlTwinComparison | null>(null);
  const [comparing, setComparing] = useState<string | null>(null);
  const [reg, setReg] = useState<GraphqlRegistryChanges | null>(null);
  const [regBusy, setRegBusy] = useState(false);
  const readRegistry = (): void => {
    setRegBusy(true);
    api.gqlRegistryChanges().then(
      (r) => {
        setReg(r);
        setRegBusy(false);
      },
      (err: unknown) => {
        setRegBusy(false);
        report(err, { source: 'graphql', message: 'Couldn’t read the registry’s versions', toast: { title: 'Couldn’t read the registry' } });
      },
    );
  };
  const since = changes?.since;
  const twins = tab?.twins ?? [];
  // What a release from the twin would bring that breaks: its own side only (a drift is said apart).
  const reaching = cmp ? cmp.diff.changes.filter((c) => c.severity === 'breaking' && c.side === 'twin').length : 0;

  const compare = (twinId: string): void => {
    setComparing(twinId);
    api.gqlCompareTwin(twinId).then(
      (c) => {
        setCmp(c);
        setComparing(null);
      },
      (err: unknown) => {
        setComparing(null);
        report(err, { source: 'graphql', message: 'Couldn’t compare with the twin', toast: { title: 'Couldn’t compare with the twin' } });
      },
    );
  };

  const list = (cs: SchemaChange[], side?: boolean) => {
    const safe = cs.filter((c) => c.severity === 'safe');
    const shown = [...cs.filter((c) => c.severity !== 'safe'), ...safe.slice(0, SAFE_SHOWN)];
    return (
      <div className={styles.panel}>
        {shown.map((c, i) => (
          <div key={i} className={styles.change}>
            <Badge appearance="tint" color={SEV[c.severity]}>
              {c.severity}
            </Badge>
            <div className={styles.col}>
              <span className={styles.what}>{c.what}</span>
              {c.saved.length > 0 && (
                <span className={styles.row}>
                  <TicketDiagonal16Regular />
                  {c.saved.length} saved {c.saved.length === 1 ? 'operation' : 'operations'}: {c.saved.join(', ')}
                  {c.saved.map((n) => {
                    const op = saved.find((o) => o.name === n);
                    return op ? (
                      <Button key={n} size="small" appearance="outline" onClick={() => onOpenSaved(op)}>
                        Open {n}
                      </Button>
                    ) : null;
                  })}
                </span>
              )}
            </div>
            {side && c.side && <span className={styles.muted}>{c.side === 'here' ? 'only here (a drift)' : 'only on the twin'}</span>}
          </div>
        ))}
        {safe.length > SAFE_SHOWN && <div className={styles.change}>{`+ ${safe.length - SAFE_SHOWN} more safe changes`}</div>}
        {!shown.length && <div className={styles.change}>Nothing changed.</div>}
      </div>
    );
  };

  return (
    <div className={styles.root}>
      <div className={styles.head}>
        <h2 className={styles.title}>Schema</h2>
        {borrowedFrom ? (
          <Badge appearance="tint" color="informative">
            borrowed from {borrowedFrom}
          </Badge>
        ) : (
          <Badge appearance="tint">{changes?.readings.length ?? 0} readings kept</Badge>
        )}
        <span style={{ flex: 1 }} />
        <Button size="small" appearance="subtle" icon={<ArrowSync16Regular />} onClick={onReload}>
          Read it again
        </Button>
      </div>
      <TabList size="small" selectedValue={page} onTabSelect={(_, d) => setPage(d.value as SchemaPage)}>
        <Tab value="since">Since the last read {since && since.diff.counts.breaking + since.diff.counts.dangerous > 0 ? `· ${since.diff.counts.breaking + since.diff.counts.dangerous}` : ''}</Tab>
        <Tab value="twin">DEV ↔ PROD</Tab>
        <Tab value="borrow">{borrowedFrom ? 'Borrowed' : 'Without introspection'}</Tab>
        {registry && <Tab value="registry">In the registry</Tab>}
      </TabList>

      {page === 'registry' && registry && (
        <>
          <div className={styles.row}>
            <Badge appearance="tint" color="brand">
              {REGISTRY_NAMES[registry.kind]} · {registry.stage}
            </Badge>
            <Button size="small" icon={regBusy ? <Spinner size="extra-tiny" /> : <ArrowSync16Regular />} disabled={regBusy} onClick={readRegistry}>
              {reg ? 'Read the versions again' : 'Read the stage’s versions'}
            </Button>
            {onFromRegistry && (
              <Button size="small" onClick={onFromRegistry}>
                Take the stage’s schema
              </Button>
            )}
            <span className={styles.muted}>Read only: Ridestack never publishes. The safest schema where PROD hides its introspection.</span>
          </div>
          {reg && (
            <>
              <div className={styles.row}>
                <span className={styles.muted}>Versions:</span>
                {reg.versions.map((v, i) => (
                  <Badge key={`${v.version ?? i}`} appearance={i === 0 ? 'tint' : 'outline'} color={i === 0 ? 'brand' : 'informative'}>
                    {v.version ?? 'unnamed'}
                    {v.at ? ` · ${new Date(v.at).toLocaleDateString()}` : ''}
                  </Badge>
                ))}
              </div>
              {reg.since ? (
                <>
                  <MessageBar intent={reg.since.diff.counts.breaking ? 'warning' : 'info'} layout="multiline">
                    <MessageBarBody>
                      <MessageBarTitle>
                        {reg.since.version ?? 'The newest version'} against {reg.since.before ?? 'the one before'}
                      </MessageBarTitle>
                      {diffWords(reg.since.diff)}. {savedWords(reg.since.diff)}
                    </MessageBarBody>
                  </MessageBar>
                  {list(reg.since.diff.changes)}
                </>
              ) : (
                <span className={styles.muted}>{reg.versions.length ? 'Only one version on this stage: nothing to compare.' : 'No version published on this stage.'}</span>
              )}
            </>
          )}
        </>
      )}

      {page === 'since' &&
        (since && since.diff.changes.length === 0 ? (
          <span className={styles.muted}>The schema is the same as at its reading of {new Date(since.before).toLocaleString()}: nothing changed.</span>
        ) : since ? (
          <>
            <MessageBar intent={since.diff.counts.breaking ? 'warning' : 'info'} layout="multiline">
              <MessageBarBody>
                <MessageBarTitle>The schema changed since {new Date(since.before).toLocaleString()}</MessageBarTitle>
                {diffWords(since.diff)}. {savedWords(since.diff)}
              </MessageBarBody>
            </MessageBar>
            {list(since.diff.changes)}
          </>
        ) : (
          <span className={styles.muted}>{changes?.readings.length ? 'The schema is the same as at its first reading: nothing changed yet.' : 'No reading kept yet.'}</span>
        ))}
      {page === 'since' && changes && changes.readings.length > 0 && (
        <div className={styles.row}>
          <span className={styles.muted}>Readings kept:</span>
          {changes.readings.map((r, i) => (
            <Badge key={r.at} appearance={i === 0 ? 'tint' : 'outline'} color={i === 0 ? 'brand' : 'informative'}>
              {new Date(r.at).toLocaleString()}
            </Badge>
          ))}
          <span className={styles.muted}>· sealed on this computer, 10 per connection, compared by graphql-js</span>
        </div>
      )}

      {page === 'twin' && (
        <>
          {twins.length ? (
            <div className={styles.row}>
              {twins.map((t) => (
                <Button key={t.savedId} size="small" icon={comparing === t.savedId ? <Spinner size="extra-tiny" /> : <BranchCompare16Regular />} disabled={!!comparing} onClick={() => compare(t.savedId)}>
                  Compare with {t.label}
                  {t.environment ? ` · ${t.environment.name}` : ''}
                </Button>
              ))}
            </div>
          ) : (
            <span className={styles.muted}>This API has no twin: declare its DEV, QA or PROD with Run on ▾ › Twins of this API.</span>
          )}
          {cmp && (
            <>
              <div className={styles.sheets}>
                <div className={styles.sheet}>
                  <span className={styles.k}>{cmp.twin}{cmp.environment ? ` · ${cmp.environment}` : ''}</span>
                  <b>read {new Date(cmp.readAt).toLocaleTimeString()}</b>
                  <span className={styles.muted}>{counts(cmp.counts.twin)}</span>
                </div>
                <div className={styles.sheet}>
                  <span className={styles.k}>This tab</span>
                  <b>the schema it holds</b>
                  <span className={styles.muted}>{counts(cmp.counts.here)}</span>
                </div>
                <div className={styles.sheet}>
                  <span className={styles.k}>Ready to ship?</span>
                  <b>{reaching ? `${reaching} breaking ${reaching === 1 ? 'change' : 'changes'} would reach here` : 'Nothing breaking would reach here'}</b>
                  <span className={styles.muted}>{cmp.diff.drift ? `${cmp.diff.drift} only here: a drift, usually a hotfix that never came back.` : 'No drift: nothing here the twin lacks.'}</span>
                </div>
              </div>
              {list(cmp.diff.changes, true)}
            </>
          )}
        </>
      )}

      {page === 'borrow' && (
        <>
          {borrowedFrom ? (
            <MessageBar intent="info" layout="multiline">
              <MessageBarBody>
                <MessageBarTitle>This tab’s schema is borrowed from {borrowedFrom}</MessageBarTitle>
                Its API hides its own. The ticket, the map and the checks read the twin’s; what the API refuses is said below. Ridestack never guesses a schema from error suggestions.
              </MessageBarBody>
            </MessageBar>
          ) : (
            <span className={styles.muted}>When an API hides its schema (introspection off, as is common in production), borrow a twin’s: it is marked borrowed everywhere.</span>
          )}
          {twins.length > 0 && (
            <div className={styles.row}>
              {twins.map((t) => (
                <Button key={t.savedId} size="small" onClick={() => onBorrow(t.savedId)}>
                  Borrow {t.label}’s schema
                </Button>
              ))}
            </div>
          )}
          {refused.length > 0 && (
            <div className={styles.panel}>
              {refused.map((f) => (
                <div key={f} className={styles.change}>
                  <Badge appearance="tint" color="informative">
                    refused
                  </Badge>
                  <span className={styles.what}>{f}</span>
                  <span className={styles.muted}>the API answered it can’t be queried</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
