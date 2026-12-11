import { useState } from 'react';
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogSurface,
  Field,
  Input,
  Link,
  MessageBar,
  MessageBarBody,
  ProgressBar,
  Radio,
  RadioGroup,
  Spinner,
  Tab,
  TabList,
  Textarea,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import type { FluentIcon } from '@fluentui/react-icons';
import {
  ArrowSync20Regular,
  Channel20Regular,
  CheckmarkCircle20Filled,
  Clock20Regular,
  Dismiss20Regular,
  Filter20Regular,
  Lightbulb20Regular,
  Mail20Regular,
  Megaphone20Regular,
  Person20Regular,
  PlugConnected20Regular,
  Send20Regular,
  Settings20Regular,
} from '@fluentui/react-icons';
import type { FeedbackKind, PollIcon } from '../../shared/types';
import type { FeedbackApi } from '../hooks/useFeedback';
import { FEEDBACK_LIMITS as LIMITS, SECRET_MESSAGE, SECRET_PATTERN } from '../feedbackText';
import { VersionRatingStrip } from './VersionRating';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REPLY_FROM = 'contact@ridestack.dev';
const CHANNEL_LABELS = { store: 'Store', installer: 'Installer', dev: 'Dev' } as const;

const POLL_ICONS: Record<PollIcon, FluentIcon> = {
  person: Person20Regular,
  channel: Channel20Regular,
  mail: Mail20Regular,
  megaphone: Megaphone20Regular,
  lightbulb: Lightbulb20Regular,
  settings: Settings20Regular,
  plug: PlugConnected20Regular,
  sync: ArrowSync20Regular,
  filter: Filter20Regular,
  clock: Clock20Regular,
};

const useStyles = makeStyles({
  surface: {
    padding: 0,
    width: 'min(720px, calc(100vw - 48px))',
    maxWidth: 'none',
    height: 'min(680px, calc(100vh - 48px))',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  header: {
    flexShrink: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    padding: '16px 16px 0 24px',
    backgroundColor: tokens.colorNeutralBackground2,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  headerRow: { display: 'flex', alignItems: 'center', gap: '8px' },
  dialogTitle: {
    margin: 0,
    flexGrow: 1,
    fontSize: tokens.fontSizeBase500,
    lineHeight: tokens.lineHeightBase500,
    fontWeight: tokens.fontWeightSemibold,
  },
  tabs: { marginLeft: '-10px' },
  body: { flexGrow: 1, minHeight: 0, overflowY: 'auto', padding: '24px' },
  footer: {
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '12px 24px',
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  center: {
    flexGrow: 1,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    padding: '24px',
    textAlign: 'center',
  },
  title: { margin: 0, fontSize: tokens.fontSizeBase500, lineHeight: tokens.lineHeightBase500, fontWeight: tokens.fontWeightSemibold },
  lead: { margin: '4px 0 20px', color: tokens.colorNeutralForeground3 },
  caption: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground3 },
  message: { marginBottom: '16px' },
  grow: { flexGrow: 1 },
  // Vote
  options: { display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: '8px' },
  option: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '4px',
    padding: '8px 12px 8px 4px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
    transitionProperty: 'background-color, border-color',
    transitionDuration: tokens.durationFaster,
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
  },
  optionSelected: {
    backgroundColor: tokens.colorBrandBackground2,
    border: `1px solid ${tokens.colorCompoundBrandStroke}`,
    ':hover': { backgroundColor: tokens.colorBrandBackground2 },
  },
  radio: { flexGrow: 1 },
  optionLabel: { display: 'flex', alignItems: 'flex-start', gap: '12px' },
  optionIcon: { flexShrink: 0, color: tokens.colorNeutralForeground2, marginTop: '1px' },
  optionText: { display: 'flex', flexDirection: 'column', gap: '2px' },
  optionTitle: { fontWeight: tokens.fontWeightSemibold },
  optionDescription: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground3 },
  results: { display: 'flex', flexDirection: 'column' },
  result: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    padding: '12px 0',
    borderTop: `1px solid ${tokens.colorNeutralStroke3}`,
    ':last-child': { borderBottom: `1px solid ${tokens.colorNeutralStroke3}` },
  },
  resultLine: { display: 'flex', alignItems: 'center', gap: '8px' },
  count: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, fontVariantNumeric: 'tabular-nums' },
  percent: { minWidth: '40px', textAlign: 'right', fontWeight: tokens.fontWeightSemibold, fontVariantNumeric: 'tabular-nums' },
  // Feedback
  form: { display: 'flex', flexDirection: 'column', gap: '16px' },
  kinds: { display: 'flex', gap: '16px' },
  doneIcon: { width: '40px', height: '40px', color: tokens.colorPaletteGreenForeground3 },
  doneActions: { display: 'flex', gap: '8px', marginTop: '16px' },
});

type Styles = ReturnType<typeof useStyles>;

function plural(count: number, word: string): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? word : `${word}s`}`;
}

/** "Feedback & roadmap": vote for the next feature, send a bug report or an idea. */
export function FeedbackDialog({ feedback }: { feedback: FeedbackApi }) {
  const styles = useStyles();
  const { context } = feedback;
  const appLabel = context ? `Ridestack ${context.appVersion} · ${CHANNEL_LABELS[context.channel]}` : '';

  return (
    <Dialog open={feedback.open} onOpenChange={(_, data) => !data.open && feedback.close()}>
      <DialogSurface className={styles.surface} aria-labelledby="feedback-dialog-title">
        <div className={styles.header}>
          <div className={styles.headerRow}>
            <h2 id="feedback-dialog-title" className={styles.dialogTitle}>
              Feedback &amp; roadmap
            </h2>
            <span className={styles.caption}>{appLabel}</span>
            <Button appearance="subtle" icon={<Dismiss20Regular />} aria-label="Close" onClick={feedback.close} />
          </div>
          <VersionRatingStrip rating={feedback.rating} />
          <TabList
            className={styles.tabs}
            selectedValue={feedback.tab}
            onTabSelect={(_, data) => feedback.setTab(data.value === 'feedback' ? 'feedback' : 'vote')}
          >
            <Tab value="vote" icon={<Lightbulb20Regular />}>
              Vote
            </Tab>
            <Tab value="feedback" icon={<Send20Regular />}>
              Send feedback
            </Tab>
          </TabList>
        </div>
        {feedback.tab === 'vote' ? (
          <VotePanel feedback={feedback} styles={styles} />
        ) : (
          <FeedbackPanel feedback={feedback} styles={styles} />
        )}
      </DialogSurface>
    </Dialog>
  );
}

function VotePanel({ feedback, styles }: { feedback: FeedbackApi; styles: Styles }) {
  const [choice, setChoice] = useState('');
  const [voting, setVoting] = useState(false);
  const [justVoted, setJustVoted] = useState(false);
  const [voteError, setVoteError] = useState<string | null>(null);

  if (feedback.loading && !feedback.state) {
    return (
      <div className={styles.center}>
        <Spinner size="small" label="Loading the vote…" />
      </div>
    );
  }
  if (feedback.error && !feedback.state) {
    return (
      <div className={styles.body}>
        <MessageBar intent="error" className={styles.message}>
          <MessageBarBody>The vote could not be loaded. {feedback.error}</MessageBarBody>
        </MessageBar>
        <Button onClick={feedback.reload}>Try again</Button>
      </div>
    );
  }

  const poll = feedback.state?.poll ?? null;
  const myVote = feedback.state?.myVote ?? null;
  if (!poll) {
    return (
      <>
        <div className={styles.body}>
          <h3 className={styles.title}>No vote right now</h3>
          <p className={styles.lead}>A new round opens with each release. You can still send feedback.</p>
        </div>
        <div className={styles.footer}>
          <span className={styles.grow} />
          <Button onClick={() => feedback.setTab('feedback')}>Send feedback</Button>
        </div>
      </>
    );
  }

  if (myVote === null && poll.status === 'open') {
    const submit = async (): Promise<void> => {
      if (!choice) return;
      setVoting(true);
      setVoteError(null);
      try {
        await feedback.vote(poll.id, choice);
        setJustVoted(true);
      } catch (e) {
        setVoteError((e as Error).message);
      } finally {
        setVoting(false);
      }
    };
    return (
      <>
        <div className={styles.body}>
          <h3 className={styles.title}>{poll.title}</h3>
          <p className={styles.lead}>Pick one. Each installation has one vote; results show once you have voted.</p>
          {voteError && (
            <MessageBar intent="error" className={styles.message}>
              <MessageBarBody>{voteError}</MessageBarBody>
            </MessageBar>
          )}
          <RadioGroup aria-label="Features" value={choice} onChange={(_, data) => setChoice(data.value)} className={styles.options}>
            {poll.options.map((option) => {
              const Icon = POLL_ICONS[option.icon] ?? Lightbulb20Regular;
              return (
                <div key={option.id} className={mergeClasses(styles.option, choice === option.id && styles.optionSelected)}>
                  <Radio
                    className={styles.radio}
                    value={option.id}
                    label={
                      <span className={styles.optionLabel}>
                        <Icon className={styles.optionIcon} />
                        <span className={styles.optionText}>
                          <span className={styles.optionTitle}>{option.title}</span>
                          <span className={styles.optionDescription}>{option.description}</span>
                        </span>
                      </span>
                    }
                  />
                </div>
              );
            })}
          </RadioGroup>
        </div>
        <div className={styles.footer}>
          <span className={styles.caption}>
            Votes carry no name or email.{' '}
            <Link as="button" onClick={feedback.openPrivacyPolicy}>
              Privacy policy
            </Link>
          </span>
          <span className={styles.grow} />
          <Button appearance="primary" disabled={!choice || voting} onClick={() => void submit()}>
            {voting ? 'Voting…' : 'Vote'}
          </Button>
        </div>
      </>
    );
  }

  const total = poll.total;
  const votedTitle = poll.options.find((option) => option.id === myVote)?.title;
  return (
    <>
      <div className={styles.body}>
        {justVoted && votedTitle && (
          <MessageBar intent="success" className={styles.message}>
            <MessageBarBody>
              Your vote for <strong>{votedTitle}</strong> is recorded. One vote per installation.
            </MessageBarBody>
          </MessageBar>
        )}
        <h3 className={styles.title}>{poll.status === 'closed' ? 'Results' : 'Current results'}</h3>
        <p className={styles.lead}>
          {poll.title} · {plural(total, 'vote')} ·{' '}
          {poll.status === 'closed' ? 'this round is closed' : 'the winner moves up the roadmap'}
        </p>
        <div className={styles.results}>
          {poll.options.map((option) => {
            const count = poll.counts[option.id] ?? 0;
            const percent = total > 0 ? Math.round((count * 100) / total) : 0;
            return (
              <div key={option.id} className={styles.result}>
                <div className={styles.resultLine}>
                  <span>{option.title}</span>
                  {myVote === option.id && (
                    <Badge appearance="tint" color="brand" size="small">
                      Your vote
                    </Badge>
                  )}
                  {poll.winner === option.id && (
                    <Badge appearance="filled" color="brand" size="small">
                      Next up
                    </Badge>
                  )}
                  <span className={styles.grow} />
                  <span className={styles.count}>{plural(count, 'vote')}</span>
                  <span className={styles.percent}>{percent}%</span>
                </div>
                <ProgressBar value={total > 0 ? count / total : 0} thickness="large" aria-label={`${option.title}: ${percent}%`} />
              </div>
            );
          })}
        </div>
      </div>
      <div className={styles.footer}>
        <span className={styles.caption}>
          {poll.status === 'closed' ? 'A new round opens with the next release.' : 'Results update each time you open this window.'}
        </span>
        <span className={styles.grow} />
        <Button onClick={() => feedback.setTab('feedback')}>Send feedback</Button>
      </div>
    </>
  );
}

function FeedbackPanel({ feedback, styles }: { feedback: FeedbackApi; styles: Styles }) {
  const [kind, setKind] = useState<FeedbackKind>('idea');
  const [summary, setSummary] = useState('');
  const [details, setDetails] = useState('');
  const [email, setEmail] = useState('');
  const [includeSystem, setIncludeSystem] = useState(true);
  const [submitted, setSubmitted] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const summaryError = !summary.trim() ? 'Write a one-line summary.' : SECRET_PATTERN.test(summary) ? SECRET_MESSAGE : null;
  const detailsError = SECRET_PATTERN.test(details) ? SECRET_MESSAGE : null;
  const emailError =
    email.trim() && (!EMAIL_PATTERN.test(email.trim()) || SECRET_PATTERN.test(email))
      ? 'Enter a valid email or leave it empty.'
      : null;
  const valid = !summaryError && !detailsError && !emailError;

  const { context } = feedback;
  const systemLabel = context
    ? `Include app version and system (Ridestack ${context.appVersion}, ${context.os})`
    : 'Include app version and system';

  const reset = (): void => {
    setSummary('');
    setDetails('');
    setSubmitted(false);
    setError(null);
    setSent(false);
  };

  const send = async (): Promise<void> => {
    setSubmitted(true);
    if (!valid) return;
    setSending(true);
    setError(null);
    try {
      await feedback.send({
        kind,
        summary: summary.trim(),
        details: details.trim(),
        email: email.trim() || null,
        includeSystem,
      });
      setSent(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  if (sent) {
    return (
      <div className={styles.center}>
        <CheckmarkCircle20Filled className={styles.doneIcon} aria-hidden />
        <h3 className={styles.title}>Feedback sent</h3>
        <p className={styles.lead}>Thanks. If you left an email, the reply comes from {REPLY_FROM}.</p>
        <div className={styles.doneActions}>
          <Button onClick={reset}>Send another</Button>
          <Button appearance="subtle" onClick={() => feedback.setTab('vote')}>
            See the vote
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className={styles.body}>
        <h3 className={styles.title}>Send feedback</h3>
        <p className={styles.lead}>Report a bug or suggest an improvement. Leave an email if you want a reply.</p>
        {error && (
          <MessageBar intent="error" className={styles.message}>
            <MessageBarBody>{error}</MessageBarBody>
          </MessageBar>
        )}
        <form
          className={styles.form}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <Field label="Type">
            <RadioGroup
              layout="horizontal"
              value={kind}
              onChange={(_, data) => setKind(data.value as FeedbackKind)}
              className={styles.kinds}
            >
              <Radio value="bug" label="Bug" />
              <Radio value="idea" label="Idea" />
              <Radio value="other" label="Other" />
            </RadioGroup>
          </Field>
          <Field
            label="Summary"
            required
            validationState={submitted && summaryError ? 'error' : 'none'}
            validationMessage={submitted ? (summaryError ?? undefined) : undefined}
          >
            <Input
              value={summary}
              maxLength={LIMITS.summary}
              placeholder="One line, e.g. Export dead-letter messages as CSV"
              onChange={(_, data) => setSummary(data.value)}
            />
          </Field>
          <Field label="Details" validationState={detailsError ? 'error' : 'none'} validationMessage={detailsError ?? undefined}>
            <Textarea
              value={details}
              rows={4}
              resize="vertical"
              maxLength={LIMITS.details}
              placeholder="What happened, what you expected, steps to reproduce."
              onChange={(_, data) => setDetails(data.value)}
            />
          </Field>
          <Field
            label="Email (optional)"
            validationState={submitted && emailError ? 'error' : 'none'}
            validationMessage={submitted ? (emailError ?? undefined) : undefined}
            hint="Only used to reply. Feedback is kept 24 months; your rights are in the privacy policy."
          >
            <Input
              type="email"
              value={email}
              maxLength={LIMITS.email}
              placeholder="you@example.com"
              onChange={(_, data) => setEmail(data.value)}
            />
          </Field>
          <Checkbox checked={includeSystem} label={systemLabel} onChange={(_, data) => setIncludeSystem(data.checked === true)} />
          <MessageBar intent="warning">
            <MessageBarBody>Never paste connection strings, keys or message contents.</MessageBarBody>
          </MessageBar>
          <button type="submit" hidden aria-hidden tabIndex={-1} />
        </form>
      </div>
      <div className={styles.footer}>
        <Link as="button" className={styles.caption} onClick={feedback.openPrivacyPolicy}>
          Privacy policy
        </Link>
        <span className={styles.grow} />
        <Button appearance="primary" icon={<Send20Regular />} disabled={sending} onClick={() => void send()}>
          {sending ? 'Sending…' : 'Send'}
        </Button>
      </div>
    </>
  );
}
