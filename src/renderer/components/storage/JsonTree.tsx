// A JSON blob as a tree (decision 6A, Preview): objects and arrays fold, a key gives its path
// ($.error.code) to copy with its value, a search marks the keys and values that hold it. Read
// from the text as written (shared/jsonText.ts), so 9007199254740993 stays 9007199254740993.
import { useMemo, useState } from 'react';
import { Button, Input, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { ChevronDown16Regular, ChevronRight16Regular, Copy16Regular, Search16Regular } from '@fluentui/react-icons';
import { formatJsonPath, jsonNodeAt, type JsonNode, type JsonPathStep } from '../../../shared/jsonText';
import { useCopySource } from '../../copy/copyTargets';

/** Items of an array or members of an object drawn before "Show more". */
const PAGE = 100;

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', gap: '8px', minHeight: 0 },
  tools: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' },
  find: { flex: '1 1 220px' },
  note: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  tree: {
    padding: '6px 0',
    border: `1px solid ${tokens.colorNeutralStroke3}`,
    borderRadius: '6px',
    backgroundColor: tokens.colorNeutralBackground3,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    lineHeight: '20px',
    overflow: 'auto',
  },
  row: { display: 'flex', alignItems: 'center', gap: '4px', minHeight: '24px', paddingRight: '10px', whiteSpace: 'nowrap' },
  hit: { backgroundColor: 'rgba(255, 196, 0, 0.28)' },
  picked: { backgroundColor: tokens.colorSubtleBackgroundSelected, boxShadow: `inset 3px 0 0 ${tokens.colorCompoundBrandStroke}` },
  twisty: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '20px',
    height: '20px',
    padding: 0,
    border: 'none',
    borderRadius: tokens.borderRadiusSmall,
    background: 'transparent',
    color: tokens.colorNeutralForeground3,
    cursor: 'pointer',
    flexShrink: 0,
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover },
  },
  spacer: { display: 'inline-block', width: '20px', flexShrink: 0 },
  key: {
    padding: '0 2px',
    border: 'none',
    borderRadius: tokens.borderRadiusSmall,
    background: 'transparent',
    color: tokens.colorPaletteBlueForeground2,
    font: 'inherit',
    cursor: 'pointer',
    ':hover': { textDecoration: 'underline' },
  },
  index: { color: tokens.colorNeutralForeground3 },
  punct: { color: tokens.colorNeutralForeground3 },
  string: { color: tokens.colorPaletteGreenForeground1 },
  number: { color: tokens.colorPaletteYellowForeground2 },
  literal: { color: tokens.colorPaletteDarkOrangeForeground1 },
  hint: { marginLeft: '8px', fontFamily: tokens.fontFamilyBase, color: tokens.colorNeutralForeground3 },
  bar: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '4px',
    padding: '4px 8px',
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground3,
  },
  path: { flex: '1 1 auto', fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200, overflowWrap: 'anywhere' },
  more: { margin: '2px 0 2px 24px' },
});

interface Row {
  path: JsonPathStep[];
  depth: number;
  key?: string;
  index?: number;
  node: JsonNode;
}

function short(text: string, node: JsonNode): string {
  const raw = text.slice(node.start, node.end);
  return raw.length > 160 ? `${raw.slice(0, 160)}…` : raw;
}

interface Props {
  root: JsonNode;
  text: string;
  /** The lines a content search found (marks the rows on them). */
  onCopy: (value: string, what: string) => void;
  selection?: { path: readonly JsonPathStep[]; onPick: (path: JsonPathStep[], node: JsonNode) => void };
}

export function JsonTree({ root, text, onCopy, selection }: Props) {
  const styles = useStyles();
  // A right-click on a value copies it: a string without its quotes, an object or an array as written.
  const copySource = useCopySource((at) => {
    const [start, end, kind, path] = at.split('|');
    const raw = text.slice(Number(start), Number(end));
    let value = raw;
    if (kind === 'string') {
      try {
        value = JSON.parse(raw) as string;
      } catch {
        value = raw;
      }
    }
    return { what: `JSON value · ${path}`, values: [value] };
  });
  // Open by default down to depth 2; the rest opens on a click.
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const [pages, setPages] = useState<ReadonlyMap<string, number>>(new Map());
  const [find, setFind] = useState('');
  const [picked, setPicked] = useState<JsonPathStep[] | null>(null);

  const keyOf = (path: readonly JsonPathStep[]): string => JSON.stringify(path);
  const isOpen = (path: JsonPathStep[], depth: number): boolean => (depth < 2) !== toggled.has(keyOf(path));
  const toggle = (path: JsonPathStep[]): void =>
    setToggled((prev) => {
      const next = new Set(prev);
      const k = keyOf(path);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  const needle = find.trim().toLowerCase();
  const rows = useMemo(() => {
    const out: (Row | { more: JsonPathStep[]; depth: number; left: number })[] = [];
    const walk = (node: JsonNode, path: JsonPathStep[], depth: number, key?: string, index?: number): void => {
      out.push({ path, depth, key, index, node });
      if ((node.kind !== 'object' && node.kind !== 'array') || !isOpen(path, depth)) return;
      const limit = pages.get(keyOf(path)) ?? PAGE;
      if (node.kind === 'object') {
        const members = node.members ?? [];
        members.slice(0, limit).forEach((m) => walk(m.value, [...path, m.key], depth + 1, m.key));
        if (members.length > limit) out.push({ more: path, depth: depth + 1, left: members.length - limit });
      } else {
        const items = node.items ?? [];
        items.slice(0, limit).forEach((it, i) => walk(it, [...path, i], depth + 1, undefined, i));
        if (items.length > limit) out.push({ more: path, depth: depth + 1, left: items.length - limit });
      }
    };
    walk(root, [], 0);
    return out;
    // isOpen reads `toggled`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, toggled, pages]);

  const hits = needle ? rows.filter((r) => 'node' in r && ((r.key ?? '').toLowerCase().includes(needle) || (r.node.kind !== 'object' && r.node.kind !== 'array' && short(text, r.node).toLowerCase().includes(needle)))).length : 0;

  const valueClass = (n: JsonNode): string =>
    n.kind === 'string' ? styles.string : n.kind === 'number' ? styles.number : n.kind === 'object' || n.kind === 'array' ? styles.punct : styles.literal;

  const selectedPath = selection?.path ?? picked;
  const pickedNode = selectedPath ? jsonNodeAt(root, selectedPath) : undefined;
  const pick = (row: Row): void => {
    if (selection) selection.onPick(row.path, row.node);
    else setPicked(row.path);
  };

  return (
    <div className={styles.root}>
      <div className={styles.tools}>
        <Input className={styles.find} size="small" contentBefore={<Search16Regular />} placeholder="Find a key or a value" aria-label="Find in the JSON" value={find} onChange={(_, d) => setFind(d.value)} />
        <Button size="small" appearance="subtle" onClick={() => setToggled(new Set())}>
          Fold to 2 levels
        </Button>
        <span className={styles.note}>{needle ? `${hits} match${hits === 1 ? '' : 'es'} shown` : selection ? 'Pick a key or array item' : 'Click a key to get its path'}</span>
      </div>
      <div className={styles.tree} role="tree" aria-label="JSON">
        {rows.map((r, i) => {
          if ('more' in r) {
            return (
              <div key={`more-${i}`} className={styles.row} style={{ paddingLeft: `${8 + r.depth * 18}px` }}>
                <Button size="small" appearance="subtle" onClick={() => setPages((p) => new Map(p).set(keyOf(r.more), (p.get(keyOf(r.more)) ?? PAGE) + PAGE))}>
                  Show {Math.min(PAGE, r.left)} more of {r.left}
                </Button>
              </div>
            );
          }
          const branch = r.node.kind === 'object' || r.node.kind === 'array';
          const open = branch && isOpen(r.path, r.depth);
          const raw = branch ? (r.node.kind === 'object' ? (open ? '{' : '{…}') : open ? '[' : '[…]') : short(text, r.node);
          const size = r.node.kind === 'object' ? r.node.members?.length ?? 0 : r.node.kind === 'array' ? r.node.items?.length ?? 0 : 0;
          const match = needle && ((r.key ?? '').toLowerCase().includes(needle) || (!branch && raw.toLowerCase().includes(needle)));
          const isPicked = pickedNode === r.node;
          return (
            <div
              key={`${keyOf(r.path)}:${r.node.start}`}
              className={mergeClasses(styles.row, match && styles.hit, isPicked && styles.picked)}
              role="treeitem"
              aria-selected={selection ? isPicked : undefined}
              aria-expanded={branch ? open : undefined}
              style={{ paddingLeft: `${8 + r.depth * 18}px` }}
            >
              {branch ? (
                <button type="button" className={styles.twisty} aria-label={open ? 'Fold' : 'Unfold'} onClick={() => toggle(r.path)}>
                  {open ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                </button>
              ) : (
                <span className={styles.spacer} />
              )}
              {(r.key !== undefined || (selection && r.depth === 0)) && (
                <>
                  <button type="button" className={styles.key} onClick={() => pick(r)}>
                    {r.key === '' ? '""' : r.key ?? '$'}
                  </button>
                  <span className={styles.punct}>:</span>
                </>
              )}
              {r.index !== undefined && (
                <>
                  <button type="button" className={mergeClasses(styles.key, styles.index)} onClick={() => pick(r)}>
                    {r.index}
                  </button>
                  <span className={styles.punct}>:</span>
                </>
              )}
              <span className={valueClass(r.node)} data-copy-source={copySource} data-copy-at={`${r.node.start}|${r.node.end}|${r.node.kind}|${formatJsonPath(r.path.map(String))}`}>
                {raw}
              </span>
              {branch && <span className={styles.hint}>{r.node.kind === 'object' ? `${size} key${size === 1 ? '' : 's'}` : `${size} item${size === 1 ? '' : 's'}`}</span>}
            </div>
          );
        })}
      </div>
      {!selection && picked && pickedNode && (
        <div className={styles.bar}>
          <span className={styles.path}>{formatJsonPath(picked.map(String))}</span>
          <Button size="small" appearance="subtle" icon={<Copy16Regular />} onClick={() => onCopy(formatJsonPath(picked.map(String)), 'the path')}>
            Copy path
          </Button>
          <Button size="small" appearance="subtle" onClick={() => onCopy(text.slice(pickedNode.start, pickedNode.end), 'the value')}>
            Copy value
          </Button>
        </div>
      )}
    </div>
  );
}
