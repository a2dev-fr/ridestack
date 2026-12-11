// A token's boarding pass (decision 6A): from (the issuer), to (the audience), passenger, class
// (scopes and roles), valid until (a countdown), the three checks, and the gate (the API). Drawn
// from what main decoded on this computer: the window never has the token. Decoding isn't
// verifying, and the pass says so.
import { useEffect, useState } from 'react';
import { makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { CheckmarkCircle16Filled, DismissCircle16Filled, Info16Regular, Warning16Filled } from '@fluentui/react-icons';
import type { GraphqlPass } from '../../../shared/types';
import { ago } from '../../../shared/gqlToken';

const useStyles = makeStyles({
  pass: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) 120px',
    borderRadius: tokens.borderRadiusXLarge,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow4,
    overflow: 'hidden',
    '@media (max-width: 520px)': { gridTemplateColumns: 'minmax(0, 1fr)' },
  },
  main: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px', minWidth: 0 },
  kicker: { fontSize: '11px', letterSpacing: '0.06em', textTransform: 'uppercase', color: tokens.colorNeutralForeground3 },
  route: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto minmax(0, 1fr)', alignItems: 'center', gap: '10px' },
  code: { fontSize: tokens.fontSizeBase500, fontWeight: tokens.fontWeightSemibold, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  city: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  arrow: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase400 },
  facts: { display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)', gap: '4px 12px', margin: 0, fontSize: tokens.fontSizeBase200 },
  dt: { color: tokens.colorNeutralForeground3 },
  dd: { margin: 0, overflowWrap: 'anywhere' },
  checks: { display: 'flex', flexDirection: 'column', gap: '4px', fontSize: tokens.fontSizeBase200 },
  check: { display: 'grid', gridTemplateColumns: '18px minmax(0, 1fr)', gap: '6px', alignItems: 'start' },
  ok: { color: tokens.colorPaletteGreenForeground1 },
  warn: { color: tokens.colorPaletteMarigoldForeground1 },
  fail: { color: tokens.colorPaletteRedForeground1 },
  stub: {
    padding: '14px 12px',
    borderLeft: `2px dashed ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    fontSize: tokens.fontSizeBase200,
    minWidth: 0,
    '@media (max-width: 520px)': { borderLeft: 'none', borderTop: `2px dashed ${tokens.colorNeutralStroke2}` },
  },
  stamp: { fontWeight: tokens.fontWeightBold, letterSpacing: '0.04em', textTransform: 'uppercase' },
  note: { fontSize: '11px', color: tokens.colorNeutralForeground3 },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontSize: '11px', overflowWrap: 'anywhere' },
});

function time(ms: number): string {
  return new Date(ms).toISOString().slice(11, 16) + ' UTC';
}

/** A countdown that moves every 30 s (still where motion is reduced: it is text). */
function useNow(every = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}

export function BoardingPassCard({ pass, gate, compact }: { pass: GraphqlPass; gate: string; compact?: boolean }) {
  const styles = useStyles();
  const now = useNow();
  const blocked = pass.blocked;
  const expired = pass.expiresAt !== undefined && pass.expiresAt <= now;
  const stamp = blocked ? 'Not sent' : expired ? 'Expired' : pass.kind === 'opaque' ? 'Opaque' : 'Valid';
  const stampClass = blocked || expired ? styles.fail : pass.kind === 'opaque' ? styles.warn : styles.ok;
  return (
    <div className={styles.pass} aria-label="Boarding pass">
      <div className={styles.main}>
        <span className={styles.kicker}>Boarding pass · read on this computer, never sent elsewhere</span>
        {pass.kind === 'jwt' ? (
          <div className={styles.route}>
            <div style={{ minWidth: 0 }}>
              <div className={styles.code}>{pass.issuerHost ?? '?'}</div>
              <div className={styles.city}>from · {pass.entraTenant ? `directory ${pass.entraTenant}` : (pass.issuer ?? 'no issuer')}</div>
            </div>
            <span className={styles.arrow} aria-hidden>
              →
            </span>
            <div style={{ minWidth: 0 }}>
              <div className={styles.code}>{pass.audience[0] ?? '?'}</div>
              <div className={styles.city}>to · {pass.audience.length > 1 ? `${pass.audience.length} audiences` : 'audience'}</div>
            </div>
          </div>
        ) : (
          <div className={styles.city}>An opaque token: Ridestack can’t read who it is for, nor until when.</div>
        )}
        {!compact && (
          <dl className={styles.facts}>
            {pass.passenger && (
              <>
                <dt className={styles.dt}>Passenger</dt>
                <dd className={styles.dd}>{pass.passenger}</dd>
              </>
            )}
            {(pass.scopes.length > 0 || pass.roles.length > 0) && (
              <>
                <dt className={styles.dt}>Class</dt>
                <dd className={styles.dd}>{[...pass.scopes, ...pass.roles].join(' · ')}</dd>
              </>
            )}
            {pass.expiresAt !== undefined && (
              <>
                <dt className={styles.dt}>Valid until</dt>
                <dd className={styles.dd}>
                  {time(pass.expiresAt)} · {expired ? `ended ${ago(now - pass.expiresAt)} ago` : `${ago(pass.expiresAt - now)} left`}
                </dd>
              </>
            )}
            <dt className={styles.dt}>Token</dt>
            <dd className={mergeClasses(styles.dd, styles.mono)}>{pass.mask}</dd>
          </dl>
        )}
        <div className={styles.checks}>
          {pass.checks.map((c) => (
            <div key={c.id} className={styles.check}>
              {c.state === 'ok' ? (
                <CheckmarkCircle16Filled className={styles.ok} />
              ) : c.state === 'warn' ? (
                <Warning16Filled className={styles.warn} />
              ) : c.state === 'fail' ? (
                <DismissCircle16Filled className={styles.fail} />
              ) : (
                <Info16Regular />
              )}
              <span>
                <strong>{c.title}</strong> · {c.detail}
              </span>
            </div>
          ))}
        </div>
        {!compact && <span className={styles.note}>Ridestack decodes the token to show it; the signature is the server’s to check.</span>}
      </div>
      <div className={styles.stub}>
        <span className={mergeClasses(styles.stamp, stampClass)}>{stamp}</span>
        <span className={styles.note}>Gate</span>
        <span className={styles.mono}>{gate}</span>
        {pass.algorithm && <span className={styles.note}>{pass.algorithm}</span>}
      </div>
    </div>
  );
}
