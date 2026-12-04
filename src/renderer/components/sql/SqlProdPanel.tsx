// What an environment's rules for database changes say of a change (decision 17A, the Prod
// board), light by light, and the steps they ask for: a reason for the journal, a dry run (the
// parent's button), "Asks" alone's second look (30 s, then the name), the write login asked once
// for the tab, the glass for an incident. Main decides (ipc/sql.ts, the same shared/sqlRules.ts);
// this only shows its verdict and gathers the consent the change is sent with.
import { useEffect, useRef, useState } from 'react';
import { Button, Input, Spinner, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { ShieldKeyhole16Regular, Timer16Regular } from '@fluentui/react-icons';
import type { SqlAssessment, SqlAssessRequest, SqlConsent } from '../../../shared/types';
import { GLASS_MINUTES, REASON_MIN } from '../../../shared/sqlRules';
import { useErrors } from '../../hooks/useErrors';
import { useSqlTab } from './useSql';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '12px' },
  verdict: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    padding: '8px 12px',
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    fontWeight: tokens.fontWeightSemibold,
  },
  lights: { display: 'inline-flex', gap: '3px' },
  lamp: { width: '9px', height: '9px', borderRadius: '50%', backgroundColor: tokens.colorNeutralStroke2, flexShrink: 0 },
  go: { backgroundColor: tokens.colorPaletteGreenForeground1 },
  wait: { backgroundColor: tokens.colorPaletteMarigoldForeground1 },
  stop: { backgroundColor: tokens.colorPaletteRedForeground1 },
  info: { backgroundColor: tokens.colorPaletteBlueForeground2 },
  checks: { display: 'flex', flexDirection: 'column', gap: '4px' },
  check: { display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: tokens.fontSizeBase200 },
  checkTitle: { fontWeight: tokens.fontWeightSemibold },
  checkText: { color: tokens.colorNeutralForeground3 },
  row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  field: { flex: 1, minWidth: '200px' },
  cool: { fontVariantNumeric: 'tabular-nums', fontWeight: tokens.fontWeightSemibold },
  glass: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '6px 10px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorPaletteRedBackground1,
    color: tokens.colorPaletteRedForeground1,
    fontSize: tokens.fontSizeBase200,
  },
});

interface Props {
  req: SqlAssessRequest;
  consent: SqlConsent;
  onConsent: (c: SqlConsent) => void;
  onAssessment: (a: SqlAssessment | null) => void;
  /** Bumped by the parent when something main counts changed (a dry run). */
  refresh: number;
}

const LAMP_WORD = { go: 'go', wait: 'waits', stop: 'stops', info: 'note' } as const;

export function SqlProdPanel({ req, consent, onConsent, onAssessment, refresh }: Props) {
  const styles = useStyles();
  const { api } = useSqlTab();
  const { report } = useErrors();
  const [a, setA] = useState<SqlAssessment | null>(null);
  const [again, setAgain] = useState(0);
  const [readyAt, setReadyAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [login, setLogin] = useState({ user: '', password: '' });
  const [signing, setSigning] = useState(false);
  const [glassForm, setGlassForm] = useState<{ reason: string; minutes: number } | null>(null);
  const onA = useRef(onAssessment);
  useEffect(() => {
    onA.current = onAssessment;
  });

  const key = JSON.stringify([req, consent]);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      api.sqlAssess(JSON.parse(key)[0] as SqlAssessRequest, JSON.parse(key)[1] as SqlConsent).then(
        (r) => {
          if (!live) return;
          setA(r);
          onA.current(r);
        },
        (err: unknown) => {
          if (!live) return;
          report(err, { source: 'sql', message: 'Couldn’t read what the rules say' });
          onA.current(null);
        },
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [api, key, refresh, again, report]);

  // The second look's countdown; once over, the rules are asked again.
  useEffect(() => {
    if (readyAt === null) return;
    const t = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n >= readyAt) {
        clearInterval(t);
        setAgain((x) => x + 1);
      }
    }, 250);
    return () => clearInterval(t);
  }, [readyAt]);

  if (!a) return <Spinner size="tiny" label="Reading the rules…" />;
  if (!a.on) return null;

  const need = (n: string): boolean => a.checks.some((c) => c.need === n && c.light !== 'go');
  const askLeft = readyAt !== null ? Math.max(0, Math.ceil((readyAt - now) / 1000)) : null;
  const verdictText = a.verdict === 'go' ? 'Ready: the rules let it through' : a.verdict === 'wait' ? 'Waiting for the steps below' : 'Held back by the rules';

  const startLook = (): void => {
    api.sqlAsk().then(
      (r) => {
        onConsent({ ...consent, askId: r.askId });
        setReadyAt(r.readyAt);
        setNow(Date.now());
      },
      (err: unknown) => report(err, { source: 'sql', message: 'Couldn’t start the second look', toast: { title: 'Couldn’t start the second look' } }),
    );
  };

  const signIn = (): void => {
    setSigning(true);
    api.sqlWriteLogin(login.user, login.password).then(
      () => {
        setSigning(false);
        setLogin({ user: login.user, password: '' });
        setAgain((x) => x + 1);
      },
      (err: unknown) => {
        setSigning(false);
        report(err, { source: 'sql', message: 'The write login couldn’t sign in', toast: { title: 'The write login couldn’t sign in' } });
      },
    );
  };

  const breakGlass = (): void => {
    if (!glassForm) return;
    api.sqlBreakGlass(glassForm.minutes, glassForm.reason).then(
      () => {
        setGlassForm(null);
        setAgain((x) => x + 1);
      },
      (err: unknown) => report(err, { source: 'sql', message: 'Couldn’t break the glass', toast: { title: 'Couldn’t break the glass' } }),
    );
  };

  return (
    <div className={styles.root} aria-label="What the rules say">
      {a.glass && (
        <div className={styles.glass} role="status">
          <ShieldKeyhole16Regular />
          Glass broken until {new Date(a.glass.until).toLocaleTimeString()}: « {a.glass.reason} ». The window and the second look stand aside; the row limits and the copy before don’t.
        </div>
      )}
      <div className={styles.verdict} role="status">
        <span className={styles.lights} aria-hidden>
          <span className={mergeClasses(styles.lamp, a.verdict === 'stop' && styles.stop)} />
          <span className={mergeClasses(styles.lamp, a.verdict === 'wait' && styles.wait)} />
          <span className={mergeClasses(styles.lamp, a.verdict === 'go' && styles.go)} />
        </span>
        {verdictText}
      </div>
      <div className={styles.checks}>
        {a.checks.map((c, i) => (
          <div key={i} className={styles.check}>
            <span className={mergeClasses(styles.lamp, styles[c.light])} style={{ marginTop: '4px' }} aria-label={LAMP_WORD[c.light]} />
            <span>
              <span className={styles.checkTitle}>{c.title}</span> <span className={styles.checkText}>{c.text}</span>
            </span>
          </div>
        ))}
      </div>
      {a.needs.reason && (
        <Input
          size="small"
          value={consent.reason ?? ''}
          placeholder="Reason, for the journal: what and why"
          aria-label="Reason, for the journal"
          onChange={(_, d) => onConsent({ ...consent, reason: d.value })}
          contentAfter={(consent.reason ?? '').trim().length >= REASON_MIN ? undefined : <span style={{ fontSize: tokens.fontSizeBase100 }}>{REASON_MIN}+</span>}
        />
      )}
      {need('ask') && (
        <div className={styles.row}>
          {askLeft !== null && askLeft > 0 ? (
            <>
              <span className={styles.cool}>{askLeft} s</span>
              <span className={styles.checkText}>Read it again: the statement above, its rows, its table.</span>
            </>
          ) : (
            <>
              <Button size="small" icon={<Timer16Regular />} onClick={startLook}>
                Read it again (30 s)
              </Button>
              <span className={styles.checkText}>Alone, nobody else approves: Ridestack makes you wait, shows it again, then asks for the name.</span>
            </>
          )}
        </div>
      )}
      {a.needs.name && !need('ask') && (
        <Input size="small" value={consent.typedName ?? ''} placeholder={`Type ${a.needs.name} to run it`} aria-label={`Type ${a.needs.name} to run it`} onChange={(_, d) => onConsent({ ...consent, typedName: d.value })} />
      )}
      {need('writeLogin') && (
        <div className={styles.row}>
          <Input className={styles.field} size="small" value={login.user} placeholder="Login that writes" aria-label="Login that writes" onChange={(_, d) => setLogin({ ...login, user: d.value })} />
          <Input className={styles.field} size="small" type="password" value={login.password} placeholder="Its password" aria-label="Password of the login that writes" onChange={(_, d) => setLogin({ ...login, password: d.value })} />
          <Button size="small" disabled={!login.user || signing} onClick={signIn}>
            {signing ? <Spinner size="tiny" /> : 'Sign in once'}
          </Button>
        </div>
      )}
      {need('window') && !glassForm && !a.glass && (
        <div className={styles.row}>
          <Button size="small" icon={<ShieldKeyhole16Regular />} onClick={() => setGlassForm({ reason: '', minutes: 30 })}>
            Break the glass…
          </Button>
          <span className={styles.checkText}>For an incident: the window and the second look stand aside for a while, every statement is kept in the journal.</span>
        </div>
      )}
      {glassForm && (
        <div className={styles.row}>
          <Input className={styles.field} size="small" value={glassForm.reason} placeholder="What is happening" aria-label="What is happening" onChange={(_, d) => setGlassForm({ ...glassForm, reason: d.value })} />
          {GLASS_MINUTES.map((m) => (
            <Button key={m} size="small" appearance={glassForm.minutes === m ? 'primary' : 'secondary'} onClick={() => setGlassForm({ ...glassForm, minutes: m })}>
              {m === 60 ? '1 h' : `${m} min`}
            </Button>
          ))}
          <Button size="small" disabled={glassForm.reason.trim().length < REASON_MIN} onClick={breakGlass}>
            Break the glass
          </Button>
          <Button size="small" appearance="subtle" onClick={() => setGlassForm(null)}>
            Cancel
          </Button>
        </div>
      )}
    </div>
  );
}
