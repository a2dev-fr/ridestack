// The exchange log of a GraphQL tab (decision 9A): every HTTP request it made (the probe, the
// schema, each run and page), with its headers and bodies, the token and secret headers masked
// by main before they reach the window. Memory only, the last 200.
import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { ArrowClockwise16Regular, Delete16Regular } from '@fluentui/react-icons';
import type { GraphqlExchange } from '../../../shared/types';
import { useErrors } from '../../hooks/useErrors';
import type { GraphqlApi } from './useGraphql';

const useStyles = makeStyles({
  surface: { maxWidth: '1100px', width: 'calc(100vw - 48px)', height: 'min(80vh, 760px)' },
  body: { display: 'grid', gridTemplateColumns: 'minmax(260px, 340px) minmax(0, 1fr)', gap: '12px', height: '100%', minHeight: 0, '@media (max-width: 760px)': { gridTemplateColumns: 'minmax(0, 1fr)' } },
  list: { overflowY: 'auto', minHeight: 0, display: 'flex', flexDirection: 'column', gap: '2px', borderRight: `1px solid ${tokens.colorNeutralStroke3}`, paddingRight: '8px' },
  item: {
    display: 'grid',
    gridTemplateColumns: '60px 1fr auto',
    gap: '6px',
    alignItems: 'center',
    padding: '6px 8px',
    border: 'none',
    borderRadius: tokens.borderRadiusMedium,
    background: 'transparent',
    textAlign: 'left',
    cursor: 'pointer',
    fontSize: tokens.fontSizeBase200,
    color: tokens.colorNeutralForeground1,
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
  },
  on: { backgroundColor: tokens.colorSubtleBackgroundSelected },
  time: { color: tokens.colorNeutralForeground3, fontVariantNumeric: 'tabular-nums' },
  detail: { overflowY: 'auto', minHeight: 0, display: 'flex', flexDirection: 'column', gap: '10px', fontSize: tokens.fontSizeBase200 },
  h: { fontWeight: tokens.fontWeightSemibold, margin: 0 },
  kv: { display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)', gap: '2px 12px', margin: 0 },
  k: { color: tokens.colorNeutralForeground3, fontFamily: tokens.fontFamilyMonospace },
  v: { margin: 0, fontFamily: tokens.fontFamilyMonospace, overflowWrap: 'anywhere' },
  pre: { margin: 0, padding: '8px', borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground3, fontFamily: tokens.fontFamilyMonospace, fontSize: '11.5px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '260px', overflowY: 'auto' },
  error: { color: tokens.colorPaletteRedForeground1 },
  muted: { color: tokens.colorNeutralForeground3 },
});

const PURPOSE: Record<GraphqlExchange['purpose'], string> = { probe: 'Probe', schema: 'Schema', run: 'Run', page: 'Page', live: 'Live' };

function pretty(body: string): string {
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

export function GraphqlExchanges({ open, api, onClose }: { open: boolean; api: GraphqlApi; onClose: () => void }) {
  const styles = useStyles();
  const { report } = useErrors();
  const [list, setList] = useState<GraphqlExchange[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const load = useCallback(() => {
    api.gqlExchanges().then(
      (l) => {
        setList(l);
        setPicked((p) => (p && l.some((e) => e.id === p) ? p : (l[0]?.id ?? null)));
      },
      (err: unknown) => report(err, { source: 'graphql', message: 'Couldn’t read the exchange log' }),
    );
  }, [api, report]);
  useEffect(() => {
    if (open) load();
  }, [open, load]);
  const e = list.find((x) => x.id === picked);
  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody style={{ height: '100%' }}>
          <DialogTitle>Exchange log</DialogTitle>
          <DialogContent style={{ minHeight: 0 }}>
            <div className={styles.body}>
              <div className={styles.list} role="listbox" aria-label="Exchanges">
                {!list.length && <span className={styles.muted}>Nothing sent yet.</span>}
                {list.map((x) => (
                  <button key={x.id} type="button" role="option" aria-selected={x.id === picked} className={mergeClasses(styles.item, x.id === picked && styles.on)} onClick={() => setPicked(x.id)}>
                    <span className={styles.time}>{new Date(x.at).toLocaleTimeString()}</span>
                    <span>
                      {PURPOSE[x.purpose]} · {x.method}
                    </span>
                    {x.error ? (
                      <Badge appearance="tint" color="danger" size="small">
                        failed
                      </Badge>
                    ) : (
                      <Badge appearance="tint" color={x.status && x.status < 300 ? 'success' : 'warning'} size="small">
                        {x.status} · {x.ms} ms
                      </Badge>
                    )}
                  </button>
                ))}
              </div>
              <div className={styles.detail}>
                {e && (
                  <>
                    <span className={styles.v}>
                      {e.method} {e.url}
                    </span>
                    {e.error && <span className={styles.error}>{e.error}</span>}
                    <h4 className={styles.h}>Request headers · the token and secret headers masked</h4>
                    <dl className={styles.kv}>
                      {e.requestHeaders.map(([k, v], i) => (
                        <Kv key={i} k={k} v={v} />
                      ))}
                    </dl>
                    {e.requestBody && (
                      <>
                        <h4 className={styles.h}>Request body</h4>
                        <pre className={styles.pre}>{pretty(e.requestBody)}</pre>
                      </>
                    )}
                    {e.responseHeaders.length > 0 && (
                      <>
                        <h4 className={styles.h}>Response headers · HTTP {e.status}</h4>
                        <dl className={styles.kv}>
                          {e.responseHeaders.map(([k, v], i) => (
                            <Kv key={i} k={k} v={v} />
                          ))}
                        </dl>
                      </>
                    )}
                    {e.responseBody && (
                      <>
                        <h4 className={styles.h}>Response body</h4>
                        <pre className={styles.pre}>{e.responseBody}</pre>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>
          </DialogContent>
          <DialogActions>
            <Button icon={<Delete16Regular />} onClick={() => void api.gqlClearExchanges().then(load)}>
              Clear
            </Button>
            <Button icon={<ArrowClockwise16Regular />} onClick={load}>
              Refresh
            </Button>
            <Button appearance="primary" onClick={onClose}>
              Close
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

function Kv({ k, v }: { k: string; v: string }) {
  const styles = useStyles();
  return (
    <>
      <dt className={styles.k}>{k}</dt>
      <dd className={styles.v}>{v}</dd>
    </>
  );
}
