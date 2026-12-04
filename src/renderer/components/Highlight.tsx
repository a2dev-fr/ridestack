import React from 'react';
import { makeStyles, tokens } from '@fluentui/react-components';
import { appTokens } from '../theme/appTokens';

const useStyles = makeStyles({
  highlight: {
    backgroundColor: appTokens.hit,
    color: 'inherit',
    borderRadius: tokens.borderRadiusSmall,
    padding: '0 2px',
  },
});

/**
 * Past this many matches in one text the rest is left plain: a one-letter
 * search in a large body would otherwise create tens of thousands of elements.
 */
const MAX_MARKS = 500;

/**
 * Wraps occurrences of `needle` (already lowercased) inside `text` with
 * `<mark>` tags using the brand-colored highlight class. Matching is
 * case-insensitive.
 */
export function Highlight({ text, needle }: { text: string; needle: string }) {
  const styles = useStyles();
  if (!needle) return <>{text}</>;
  const lower = text.toLowerCase();
  const parts: React.ReactNode[] = [];
  let i = 0;
  let marks = 0;
  while (i < text.length) {
    const idx = marks < MAX_MARKS ? lower.indexOf(needle, i) : -1;
    if (idx === -1) {
      parts.push(text.slice(i));
      break;
    }
    if (idx > i) parts.push(text.slice(i, idx));
    parts.push(
      <mark key={idx} className={styles.highlight}>
        {text.slice(idx, idx + needle.length)}
      </mark>,
    );
    marks += 1;
    i = idx + needle.length;
  }
  return <>{parts}</>;
}

