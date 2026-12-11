// Rating this version: 1 to 5 stars, one rating per installation and per release, changed
// at will (useFeedback's rating, main's feedback.ts, app_rate). The start page's
// Feedback & roadmap card holds the stars, their status and an optional one-line note,
// and asks once per release (HomePage, useRatingAsk); the Feedback & roadmap dialog
// repeats the stars in its header. Same rating in both. After a rating, a link to the
// Microsoft Store's review page once the build has Ridestack's Store ID (none in 1.0).
import { useState } from 'react';
import { Button, Input, Link, Rating, RatingDisplay, makeStyles, tokens, useId } from '@fluentui/react-components';
import { CheckmarkCircle12Filled, Dismiss12Regular, ErrorCircle16Regular, Open12Regular } from '@fluentui/react-icons';
import type { RatingApi, RatingSource } from '../hooks/useFeedback';
import { FEEDBACK_LIMITS, SECRET_MESSAGE, SECRET_PATTERN } from '../feedbackText';
import { STORE_ID } from '../../shared/features';

const WORDS = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'] as const;
/** The note's question follows the stars. */
const NOTE_QUESTIONS = [
  '',
  'What went wrong?',
  'What went wrong?',
  'What would make it better?',
  'What would make it 5 stars?',
  'What do you like most?',
] as const;

const useStyles = makeStyles({
  card: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    marginTop: '8px',
    paddingTop: '8px',
    borderTop: `1px solid ${tokens.colorNeutralStroke3}`,
  },
  line: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: '8px', rowGap: '2px', minHeight: '28px' },
  version: {
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground2,
    whiteSpace: 'nowrap',
  },
  word: {
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    fontWeight: tokens.fontWeightSemibold,
    whiteSpace: 'nowrap',
  },
  status: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '4px',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground3,
  },
  savedIcon: { color: tokens.colorPaletteGreenForeground1 },
  error: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '6px',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground2,
  },
  errorIcon: { flexShrink: 0, color: tokens.colorPaletteRedForeground1 },
  strong: { fontWeight: tokens.fontWeightSemibold, color: tokens.colorNeutralForeground1 },
  link: { fontSize: tokens.fontSizeBase200 },
  note: { display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '6px' },
  noteLabel: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground2 },
  noteField: { display: 'flex', gap: '6px' },
  noteInput: { flexGrow: 1, minWidth: 0 },
  noteText: {
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground2,
    overflowWrap: 'anywhere',
  },
  noteError: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorPaletteRedForeground1 },
  store: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '4px',
    marginTop: '6px',
    padding: '6px 4px 6px 10px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
  },
  storeText: {
    flexGrow: 1,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: '2px',
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground2,
  },
  storeLink: { display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: tokens.fontSizeBase200 },
  strip: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: '10px',
    rowGap: '2px',
    margin: '6px 8px 2px 0',
    padding: '4px 10px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
  },
  stripLabel: { fontSize: tokens.fontSizeBase300, lineHeight: tokens.lineHeightBase300, fontWeight: tokens.fontWeightSemibold },
  grow: { flexGrow: 1 },
  rule: { fontSize: tokens.fontSizeBase200, lineHeight: tokens.lineHeightBase200, color: tokens.colorNeutralForeground3 },
});

type Styles = ReturnType<typeof useStyles>;

function starsLabel(stars: number): string {
  return `${stars} ${stars === 1 ? 'star' : 'stars'}, ${WORDS[stars] ?? ''}`;
}

function Stars({
  rating,
  source,
  size,
}: {
  rating: RatingApi;
  source: RatingSource;
  size: 'medium' | 'large' | 'extra-large';
}) {
  const release = rating.state?.release ?? '';
  return (
    <Rating
      color="marigold"
      size={size}
      value={rating.stars}
      itemLabel={starsLabel}
      aria-label={`Your rating of Ridestack ${release}`}
      onChange={(_, data) => rating.rate(data.value, source)}
    />
  );
}

/** Saving, saved, not saved (with Retry), or not rated yet. */
function RatingStatus({ rating, styles }: { rating: RatingApi; styles: Styles }) {
  const { state, status } = rating;
  if (status === 'error') {
    return (
      <div className={styles.error} role="alert">
        <ErrorCircle16Regular className={styles.errorIcon} aria-hidden />
        <span>
          <span className={styles.strong}>Couldn’t save your rating.</span> {rating.error}{' '}
          <Link as="button" className={styles.link} onClick={rating.retry}>
            Retry
          </Link>
        </span>
      </div>
    );
  }
  if (status === 'saving') return <span className={styles.status}>Saving…</span>;
  if (state?.mine) {
    return (
      <span className={styles.status}>
        <CheckmarkCircle12Filled className={styles.savedIcon} aria-hidden />
        Saved · change it any time
      </span>
    );
  }
  if (state?.previous) {
    return (
      <span className={styles.status}>
        You gave {state.previous.release}
        <RatingDisplay value={state.previous.stars} size="small" color="marigold" compact />
        · rate {state.release}?
      </span>
    );
  }
  return <span className={styles.status}>Not rated yet · one rating per installation for each version</span>;
}

/** The optional note: offered after a rating, then shown with Edit. */
function RatingNote({ rating, source, styles }: { rating: RatingApi; source: RatingSource; styles: Styles }) {
  const inputId = useId('rating-note');
  const saved = rating.state?.mine ?? null;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const stars = rating.stars;
  if (stars === 0) return null;

  const startEditing = (): void => {
    setDraft(saved?.note ?? '');
    setProblem(null);
    setEditing(true);
  };

  if (saved?.note && !editing) {
    return (
      <div className={styles.note}>
        <span className={styles.noteText}>
          Your note: “{saved.note}”{' '}
          <Link as="button" className={styles.link} onClick={startEditing}>
            Edit
          </Link>
        </span>
      </div>
    );
  }
  if (!editing && !rating.justRated) {
    if (!saved) return null;
    return (
      <div className={styles.note}>
        <Link as="button" className={styles.link} onClick={startEditing}>
          Add a note
        </Link>
      </div>
    );
  }

  const submit = async (): Promise<void> => {
    const note = draft.trim();
    if (SECRET_PATTERN.test(note)) {
      setProblem(SECRET_MESSAGE);
      return;
    }
    if (!note && !saved?.note) return;
    setSaving(true);
    setProblem(null);
    const done = await rating.saveNote(note, source);
    setSaving(false);
    if (done) setEditing(false);
  };

  return (
    <form
      className={styles.note}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label htmlFor={inputId} className={styles.noteLabel}>
        {NOTE_QUESTIONS[stars]} (optional)
      </label>
      <div className={styles.noteField}>
        <Input
          id={inputId}
          className={styles.noteInput}
          size="small"
          value={draft}
          maxLength={FEEDBACK_LIMITS.note}
          placeholder="One line, no connection strings"
          onChange={(_, data) => {
            setDraft(data.value);
            setProblem(null);
          }}
        />
        <Button size="small" type="submit" disabled={saving || (!draft.trim() && !saved?.note)}>
          {saved?.note ? 'Save' : 'Add'}
        </Button>
      </div>
      {problem && <span className={styles.noteError}>{problem}</span>}
    </form>
  );
}

/** After a rating, whatever its stars: a review on the Store helps people find Ridestack. */
function StoreLink({ rating, styles }: { rating: RatingApi; styles: Styles }) {
  return (
    <div className={styles.store}>
      <div className={styles.storeText}>
        <span>Ridestack is on the Microsoft Store: a review there helps other people find it.</span>
        <Link as="button" className={styles.storeLink} onClick={rating.openStore}>
          Rate on the Microsoft Store
          <Open12Regular aria-hidden />
        </Link>
      </div>
      <Button
        appearance="transparent"
        size="small"
        icon={<Dismiss12Regular />}
        aria-label="Hide the Microsoft Store link"
        onClick={rating.hideStore}
      />
    </div>
  );
}

/** The rating inside the start page's Feedback & roadmap card; `asking`: the card asks for it. */
export function VersionRatingCard({ rating, asking = false }: { rating: RatingApi; asking?: boolean }) {
  const styles = useStyles();
  if (!rating.state) return null;
  const source: RatingSource = asking ? 'ask' : 'card';
  // Shown once rated in this window; the bundler drops it from a build without a Store ID.
  const storeLink = STORE_ID !== '' && rating.state.storeLink && rating.justRated && rating.state.mine !== null;
  return (
    <div className={styles.card}>
      <div className={styles.line}>
        <span className={styles.version}>Ridestack {rating.state.release}</span>
        <Stars rating={rating} source={source} size={asking ? 'extra-large' : 'large'} />
        {rating.stars > 0 && <span className={styles.word}>{WORDS[rating.stars]}</span>}
      </div>
      {/* While it asks, the card's own text says it all. */}
      {!asking && <RatingStatus rating={rating} styles={styles} />}
      <RatingNote rating={rating} source={source} styles={styles} />
      {storeLink && <StoreLink rating={rating} styles={styles} />}
    </div>
  );
}

/** The same stars, in the header of the Feedback & roadmap dialog. */
export function VersionRatingStrip({ rating }: { rating: RatingApi }) {
  const styles = useStyles();
  if (!rating.state) return null;
  const word =
    rating.status === 'saving' ? 'Saving…' : rating.stars > 0 ? WORDS[rating.stars] : 'Not rated yet';
  return (
    <div className={styles.strip}>
      <span className={styles.stripLabel}>Your rating of {rating.state.release}</span>
      <Stars rating={rating} source="dialog" size="medium" />
      {rating.status === 'error' ? (
        <span className={styles.error} role="alert">
          <ErrorCircle16Regular className={styles.errorIcon} aria-hidden />
          <span>
            Not saved.{' '}
            <Link as="button" className={styles.link} onClick={rating.retry}>
              Retry
            </Link>
          </span>
        </span>
      ) : (
        <span className={styles.word}>{word}</span>
      )}
      <span className={styles.grow} />
      <span className={styles.rule}>One rating per installation for each version · change it any time</span>
    </div>
  );
}
