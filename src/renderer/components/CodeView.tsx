import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Highlight } from './Highlight';
import { appTokens } from '../theme/appTokens';
import { electronAPI } from '../electronApi';
import { useCopySource } from '../copy/copyTargets';

/** Past this, the formatted view stops (Raw still shows everything). */
const MAX_LINES = 20_000;

type TokenKind = 'key' | 'str' | 'num' | 'bool' | 'p';

interface Token {
  kind: TokenKind;
  text: string;
  /**
   * An object or array opening here: where it starts and ends in the text,
   * to copy it whole. No end when the view stopped before it closed.
   */
  span?: { start: number; end?: number };
}

interface Line {
  indent: number;
  parts: Token[];
}

/** True for a JSON object or array: those get the formatted view. */
export function isJsonDocument(text: string): boolean {
  const first = text.trimStart()[0];
  if (first !== '{' && first !== '[') return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Re-indents valid JSON text, two spaces per level, keeping every value as it
 * is written: numbers are never parsed, so 64-bit ids and long decimals stay
 * exact (JSON.parse would round them).
 */
export function formatJson(text: string, maxLines = MAX_LINES): { lines: Line[]; truncated: boolean } {
  const lines: Line[] = [];
  let parts: Token[] = [];
  let indent = 0;
  let truncated = false;
  // The objects and arrays still open, to note where each one ends.
  const open: Token[] = [];
  const flush = (): void => {
    if (parts.length > 0) lines.push({ indent, parts });
    parts = [];
  };
  const nextChar = (from: number): string => {
    let j = from;
    while (j < text.length && /\s/.test(text[j])) j++;
    return text[j] ?? '';
  };
  let i = 0;
  while (i < text.length) {
    if (lines.length >= maxLines) {
      truncated = true;
      break;
    }
    const ch = text[i];
    if (/\s/.test(ch)) {
      i++;
    } else if (ch === '{' || ch === '[') {
      const close = ch === '{' ? '}' : ']';
      // Empty object or array: kept on one line.
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (text[j] === close) {
        parts.push({ kind: 'p', text: ch + close, span: { start: i, end: j + 1 } });
        i = j + 1;
      } else {
        const opener: Token = { kind: 'p', text: ch, span: { start: i } };
        parts.push(opener);
        open.push(opener);
        flush();
        indent++;
        i++;
      }
    } else if (ch === '}' || ch === ']') {
      flush();
      indent = Math.max(0, indent - 1);
      parts.push({ kind: 'p', text: ch });
      const opener = open.pop();
      if (opener?.span) opener.span.end = i + 1;
      i++;
    } else if (ch === ',') {
      parts.push({ kind: 'p', text: ',' });
      flush();
      i++;
    } else if (ch === ':') {
      parts.push({ kind: 'p', text: ': ' });
      i++;
    } else if (ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      const str = text.slice(i, j + 1);
      i = j + 1;
      parts.push({ kind: nextChar(i) === ':' ? 'key' : 'str', text: str });
    } else {
      let j = i;
      while (j < text.length && !/[\s,:\]}]/.test(text[j])) j++;
      const word = text.slice(i, j);
      i = j;
      parts.push({ kind: /^[-\d]/.test(word) ? 'num' : 'bool', text: word });
    }
  }
  flush();
  return { lines, truncated };
}

/** Lines of formatJson as text, two spaces per level. */
function linesToText(lines: Line[]): string {
  return lines.map((l) => '  '.repeat(l.indent) + l.parts.map((p) => p.text).join('')).join('\n');
}

/** A JSON string token's text, unescaped. */
function unquote(token: string): string {
  try {
    return JSON.parse(token) as string;
  } catch {
    return token.slice(1, -1);
  }
}

/**
 * What a click on a token copies, and the words said once it is: a name
 * without its quotes, a value as written (a string unescaped), an object or
 * array formatted as shown. Null for punctuation.
 */
function copyOf(token: Token, source: string): { text: string; said: string } | null {
  switch (token.kind) {
    case 'key':
      return { text: unquote(token.text), said: 'Name copied' };
    case 'str':
      return { text: unquote(token.text), said: 'Value copied' };
    case 'num':
    case 'bool':
      return { text: token.text, said: 'Value copied' };
    default: {
      const span = token.span;
      if (span?.end === undefined) return null;
      const said = token.text.startsWith('{') ? 'Object copied' : 'Array copied';
      return { text: linesToText(formatJson(source.slice(span.start, span.end), Infinity).lines), said };
    }
  }
}

/** Tokens a click copies: names, values, and the opening bracket of an object or array. */
const isCopyable = (t: Token): boolean => t.kind !== 'p' || t.span?.end !== undefined;

const useStyles = makeStyles({
  box: {
    display: 'flex',
    overflowX: 'auto',
    padding: '10px 12px 10px 0',
    border: `1px solid ${tokens.colorNeutralStroke3}`,
    borderRadius: '6px',
    backgroundColor: tokens.colorNeutralBackground3,
  },
  pre: {
    margin: 0,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    lineHeight: '18px',
    whiteSpace: 'pre',
  },
  gutter: {
    flex: 'none',
    minWidth: '32px',
    boxSizing: 'border-box',
    paddingLeft: '6px',
    paddingRight: '12px',
    textAlign: 'right',
    color: tokens.colorNeutralForeground4,
    userSelect: 'none',
  },
  text: { color: tokens.colorNeutralForeground1 },
  raw: {
    margin: 0,
    padding: '10px 12px',
    border: `1px solid ${tokens.colorNeutralStroke3}`,
    borderRadius: '6px',
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    lineHeight: '18px',
    color: tokens.colorNeutralForeground1,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-all',
  },
  key: { color: appTokens.jsonKey },
  str: { color: appTokens.jsonString },
  num: { color: appTokens.jsonNumber },
  bool: { color: appTokens.jsonBool },
  p: { color: tokens.colorNeutralForeground3 },
  // A name or a value: a click copies it.
  copyable: {
    cursor: 'copy',
    borderRadius: tokens.borderRadiusSmall,
    ':hover': {
      backgroundColor: tokens.colorNeutralBackground1Hover,
      outline: `1px solid ${tokens.colorNeutralStroke1}`,
    },
    // Just copied (set on the element itself: the lines don't render again).
    '&[data-copied]': { backgroundColor: tokens.colorBrandBackground2, outline: `1px solid ${tokens.colorBrandStroke2}` },
    '&[data-copied]:hover': { backgroundColor: tokens.colorBrandBackground2, outline: `1px solid ${tokens.colorBrandStroke2}` },
  },
  // Said once a click copied something, over what was copied.
  bubble: {
    position: 'fixed',
    zIndex: 1000,
    transform: 'translate(-50%, calc(-100% - 6px))',
    padding: '2px 8px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackgroundInverted,
    color: tokens.colorNeutralForegroundInverted,
    fontFamily: tokens.fontFamilyBase,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    whiteSpace: 'nowrap',
    pointerEvents: 'none',
    boxShadow: tokens.shadow4,
  },
  bubbleBelow: { transform: 'translate(-50%, 6px)' },
  note: { margin: '6px 0 0', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
});

/** What was copied last and where, for the bubble. */
interface Copied {
  said: string;
  x: number;
  y: number;
  below: boolean;
}

/**
 * JSON with line numbers and the body colours of Settings › Theme & colors.
 * A click on a name copies the name, on a value the value, on the bracket
 * opening an object or array the whole of it; a drag still selects text.
 */
export function JsonCode({ text, needle }: { text: string; needle: string }) {
  const styles = useStyles();
  const { lines, truncated } = useMemo(() => formatJson(text), [text]);
  const numbers = useMemo(() => lines.map((_, i) => i + 1).join('\n'), [lines]);
  const kinds = useMemo(
    () => ({
      key: mergeClasses(styles.key, styles.copyable),
      str: mergeClasses(styles.str, styles.copyable),
      num: mergeClasses(styles.num, styles.copyable),
      bool: mergeClasses(styles.bool, styles.copyable),
      p: mergeClasses(styles.p, styles.copyable),
    }),
    [styles],
  );
  const [copied, setCopied] = useState<Copied | null>(null);
  // A right-click on a name or a value: the window's menu, with Copy as (copy/copyTargets.ts).
  const copySource = useCopySource((at) => {
    const [n, k] = at.split(':').map(Number);
    const token = lines[n]?.parts[k];
    const copy = token && copyOf(token, text);
    if (!token || !copy) return null;
    const what = token.kind === 'key' ? 'JSON name' : token.kind === 'p' ? (token.text.startsWith('{') ? 'JSON object' : 'JSON array') : 'JSON value';
    return { what, values: [copy.text] };
  });
  const timer = useRef<number | undefined>(undefined);
  const tinted = useRef<HTMLElement | null>(null);
  const clear = (): void => {
    window.clearTimeout(timer.current);
    tinted.current?.removeAttribute('data-copied');
    tinted.current = null;
    setCopied(null);
  };
  // Another body, or the view closing: the tint and the bubble go.
  useEffect(() => clear, [text]);

  const onClick = (e: MouseEvent<HTMLDivElement>): void => {
    // A drag or a double click selects text: leave it to Ctrl+C.
    if (e.detail > 1) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.toString() !== '') return;
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-copy]');
    const at = el?.dataset.copy;
    if (!el || !at) return;
    const [n, k] = at.split(':').map(Number);
    const token = lines[n]?.parts[k];
    const copy = token && copyOf(token, text);
    if (!copy) return;
    const rect = el.getBoundingClientRect();
    void electronAPI.copyText(copy.text).then(
      () => {
        clear();
        el.setAttribute('data-copied', '');
        tinted.current = el;
        // Under the token when there's no room over it.
        const below = rect.top < 48;
        setCopied({ said: copy.said, x: rect.left + Math.min(rect.width, 160) / 2, y: below ? rect.bottom : rect.top, below });
        timer.current = window.setTimeout(clear, 1400);
      },
      () => undefined,
    );
  };

  // Rendered again only for another body or search, never for a click.
  const code = useMemo(
    () => (
      <pre className={`${styles.pre} ${styles.text}`}>
        {lines.map((line, n) => (
          <Fragment key={n}>
            {'  '.repeat(line.indent)}
            {line.parts.map((t, k) => {
              const copyable = isCopyable(t);
              return (
                <span
                  key={k}
                  className={copyable ? kinds[t.kind] : styles[t.kind]}
                  data-copy={copyable ? `${n}:${k}` : undefined}
                  data-copy-source={copyable ? copySource : undefined}
                  data-copy-at={copyable ? `${n}:${k}` : undefined}
                >
                  {needle ? <Highlight text={t.text} needle={needle} /> : t.text}
                </span>
              );
            })}
            {'\n'}
          </Fragment>
        ))}
      </pre>
    ),
    [lines, needle, kinds, styles, copySource],
  );

  return (
    <>
      <div className={styles.box} onClick={onClick}>
        <pre className={`${styles.pre} ${styles.gutter}`} aria-hidden="true">
          {numbers}
        </pre>
        {code}
      </div>
      {copied && (
        <div
          className={mergeClasses(styles.bubble, copied.below && styles.bubbleBelow)}
          style={{ left: copied.x, top: copied.y }}
          role="status"
        >
          {copied.said}
        </div>
      )}
      {truncated && (
        <p className={styles.note}>
          Showing the first {MAX_LINES.toLocaleString('en-US')} lines. Raw shows the whole body.
        </p>
      )}
    </>
  );
}

/** Any text as written, wrapped. */
export function RawCode({ text, needle }: { text: string; needle: string }) {
  const styles = useStyles();
  return (
    <pre className={styles.raw}>
      <Highlight text={text} needle={needle} />
    </pre>
  );
}
