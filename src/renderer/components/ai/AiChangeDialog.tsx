import { useEffect, useState } from 'react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Link,
  MessageBar,
  MessageBarBody,
  makeStyles,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import { Checkmark20Regular } from '@fluentui/react-icons';
import type { ConnectionEnvironment, McpChangeRequest } from '../../../shared/types';
import { useMcpState } from '../../hooks/useMcp';
import { EnvironmentBar, TypeNameField } from '../NameConfirmation';

const useStyles = makeStyles({
  content: { display: 'flex', flexDirection: 'column', gap: '12px' },
  facts: {
    margin: 0,
    display: 'grid',
    gridTemplateColumns: 'max-content minmax(0, 1fr)',
    gap: '6px 16px',
    '& dt': { color: tokens.colorNeutralForeground3 },
    '& dd': { margin: 0, overflowWrap: 'anywhere' },
  },
  items: {
    margin: 0,
    maxHeight: '120px',
    overflowY: 'auto',
    padding: '6px 10px',
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    borderRadius: tokens.borderRadiusMedium,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    overflowWrap: 'anywhere',
  },
  code: {
    margin: 0,
    maxHeight: '220px',
    overflow: 'auto',
    padding: '8px 12px',
    ...shorthands.border('1px', 'solid', tokens.colorNeutralStroke2),
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
  props: { display: 'flex', flexWrap: 'wrap', gap: '4px 12px', fontSize: tokens.fontSizeBase200 },
  type: { marginLeft: '4px', color: tokens.colorNeutralForeground3, fontFamily: tokens.fontFamilyMonospace },
  hint: { margin: 0, fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  error: { margin: 0, color: tokens.colorPaletteRedForeground1 },
  mono: { fontFamily: tokens.fontFamilyMonospace },
});

/** "1:48" before the request expires. */
function left(expiresAt: number, now: number): string {
  const s = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** What an assistant asks to change, as Ridestack built it from the request: Allow once or Deny. One at a time. */
export function AiChangeDialog({ environments }: { environments: ConnectionEnvironment[] }) {
  const { status, answerChange } = useMcpState();
  const change = status?.change?.state === 'waiting' ? status.change : undefined;
  return change ? <ChangeApproval key={change.id} change={change} environments={environments} answer={answerChange} /> : null;
}

function ChangeApproval({
  change,
  environments,
  answer,
}: {
  change: McpChangeRequest;
  environments: ConnectionEnvironment[];
  answer: ReturnType<typeof useMcpState>['answerChange'];
}) {
  const styles = useStyles();
  const [now, setNow] = useState(() => Date.now());
  const [typed, setTyped] = useState('');
  const [standing, setStanding] = useState(false);
  const [showItems, setShowItems] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const environment = environments.find((e) => e.name === change.connection.environment);
  const confirmed = change.confirmName === undefined || typed.trim() === change.confirmName;

  const reply = async (allow: boolean): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await answer(change.id, { allow, typedName: allow ? typed.trim() : undefined, standing: allow && standing });
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
      setBusy(false);
    }
  };

  const asked = new Date(change.askedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  return (
    // Closing it is denying it: the assistant is told at once.
    <Dialog open modalType="alert" onOpenChange={(_, d) => !d.open && void reply(false)}>
      <DialogSurface style={{ maxWidth: '620px' }}>
        <DialogBody>
          <DialogTitle>{change.title}</DialogTitle>
          <DialogContent className={styles.content}>
            {environment ? (
              <EnvironmentBar
                environment={environment}
                title={`${environment.name} · ${change.connection.label}`}
                connectionLabel={change.connection.endpoint}
              />
            ) : (
              <p className={styles.hint}>
                {change.connection.label}
                {change.connection.endpoint ? ` · ${change.connection.endpoint}` : ''}
              </p>
            )}
            <dl className={styles.facts}>
              {change.facts.map((f, i) => (
                <FactRow key={i} label={f.label} value={f.value} />
              ))}
              <dt>Asked</dt>
              <dd>
                {asked} · the request expires in {left(change.expiresAt, now)}
              </dd>
            </dl>
            {change.items && change.items.length > 0 && (
              <div>
                <Link as="button" onClick={() => setShowItems((v) => !v)}>
                  {showItems ? 'Hide the messages' : 'Show the messages'}
                </Link>
                {showItems && <p className={styles.items}>{change.items.join(', ')}</p>}
              </div>
            )}
            {change.preview && (
              <>
                {change.preview.properties.length > 0 && (
                  <div className={styles.props} aria-label="Application properties">
                    {change.preview.properties.map((p) => (
                      <span key={p.name}>
                        {p.name} = {p.value}
                        {p.type && <span className={styles.type}>{p.type}</span>}
                      </span>
                    ))}
                  </div>
                )}
                {change.preview.body !== '' && <pre className={styles.code}>{change.preview.body}</pre>}
                {change.preview.bodyNote && <p className={styles.hint}>{change.preview.bodyNote}</p>}
              </>
            )}
            {change.warning && (
              <MessageBar intent="warning" layout="multiline">
                <MessageBarBody>{change.warning}</MessageBarBody>
              </MessageBar>
            )}
            <p className={styles.hint}>
              Denying tells {change.client} the change was refused; nothing else happens.
            </p>
            {change.standing && (
              <Checkbox
                checked={standing}
                onChange={(_, d) => setStanding(d.checked === true)}
                label={`Allow sends to ${change.standing.label} without asking until Ridestack closes`}
              />
            )}
            {change.confirmName !== undefined && <TypeNameField name={change.confirmName} value={typed} onChange={setTyped} />}
            {error && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
          </DialogContent>
          <DialogActions>
            <Button disabled={busy} onClick={() => void reply(false)}>
              Deny
            </Button>
            <Button appearance="primary" icon={<Checkmark20Regular />} disabled={busy || !confirmed} onClick={() => void reply(true)}>
              Allow once
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

function FactRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  );
}
