import { Button, Link, makeStyles, tokens } from '@fluentui/react-components';
import { DataUsage16Regular } from '@fluentui/react-icons';
import { electronAPI } from '../electronApi';
import { useErrors } from '../hooks/useErrors';

const useStyles = makeStyles({
  // One slim line under the title bar; the text wraps before the answers leave the window.
  bar: {
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    gap: tokens.spacingHorizontalS,
    minHeight: '32px',
    padding: `2px ${tokens.spacingHorizontalS} 2px ${tokens.spacingHorizontalL}`,
    backgroundColor: tokens.colorNeutralBackground3,
    borderBottom: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
  },
  icon: { flexShrink: 0, color: tokens.colorNeutralForeground3 },
  text: { flexGrow: 1, minWidth: 0 },
  title: { fontWeight: tokens.fontWeightSemibold },
  answer: { flexShrink: 0 },
});

interface Props {
  /** Yes: usage and error statistics on. No: both off. Either way the question is answered. */
  onAnswer: (send: boolean) => void;
  /** Settings › Privacy, which lists what is sent. */
  onShowDetails: () => void;
}

/**
 * The statistics question, under the title bar of every tab until it is answered. Nothing
 * goes to Aptabase before: Aptabase keeps events up to 5 years, longer than the CNIL's
 * consent exemption for audience measurement allows, so statistics need the user's yes.
 * Both answers weigh the same; Settings › Privacy changes it later.
 */
export function StatisticsQuestion({ onAnswer, onShowDetails }: Props) {
  const styles = useStyles();
  const { report } = useErrors();
  const openPolicy = (): void => {
    electronAPI.openWebsite('/legal/privacy').catch((e: unknown) => {
      report(e, { source: 'app', message: 'Could not open the privacy policy', toast: { title: 'Couldn’t open the privacy policy' } });
    });
  };
  return (
    <div className={styles.bar} role="region" aria-label="Statistics">
      <DataUsage16Regular className={styles.icon} />
      <span className={styles.text}>
        <span className={styles.title}>Send usage and error statistics?</span> No names or message content, nothing sent
        until you answer.{' '}
        <Link as="button" inline onClick={onShowDetails}>
          What is sent
        </Link>
        {' · '}
        <Link as="button" inline onClick={openPolicy}>
          Privacy policy
        </Link>
      </span>
      <Button size="small" className={styles.answer} onClick={() => onAnswer(true)}>
        Send statistics
      </Button>
      <Button size="small" className={styles.answer} onClick={() => onAnswer(false)}>
        Don’t send
      </Button>
    </div>
  );
}
