import { useMemo, useState } from 'react';
import { Button, makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import { Braces16Regular, ChevronRight12Regular, Copy16Regular, TextField16Regular } from '@fluentui/react-icons';
import { formatJsonText, jsonNodeAt, parseJsonText, type JsonNode, type JsonPathStep } from '../../../shared/jsonText';
import { buildJsonSql, jsonSqlFunction, previewJsonSql, sqlJsonPath, type JsonSample, type JsonSqlFunction } from '../../../shared/sqlJson';
import { JsonTree } from '../storage/JsonTree';

const useStyles = makeStyles({
  layout: {
    display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '12px', minHeight: 0,
    '@media (max-width: 800px)': { gridTemplateColumns: 'minmax(0, 1fr)' },
  },
  panel: {
    display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, gap: '10px', padding: '12px',
    border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusLarge, backgroundColor: tokens.colorNeutralBackground2,
  },
  heading: { margin: 0, fontSize: tokens.fontSizeBase300, fontWeight: tokens.fontWeightSemibold },
  topLine: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px' },
  detail: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  tree: { overflow: 'auto', minHeight: '100px' },
  modes: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '6px' },
  mode: {
    minWidth: 0, display: 'flex', alignItems: 'center', gap: '8px', padding: '8px', textAlign: 'left',
    color: tokens.colorNeutralForeground2, backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, cursor: 'pointer',
    ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover },
    ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}` },
  },
  modeActive: { ...shorthands.borderColor(tokens.colorBrandStroke1), color: tokens.colorBrandForeground1, backgroundColor: tokens.colorBrandBackground2 },
  modeText: { display: 'grid', gap: '2px', minWidth: 0 },
  code: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
  trail: {
    display: 'flex', alignItems: 'center', gap: '2px', minHeight: '30px', overflow: 'auto', padding: '1px 4px',
    borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground3, color: tokens.colorNeutralForeground3,
    '& > *': { flexShrink: 0 },
  },
  crumb: { minWidth: 0, fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200, maxWidth: '142px', overflow: 'hidden' },
  current: { color: tokens.colorBrandForeground1, backgroundColor: tokens.colorBrandBackground2 },
  preview: { display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 },
  output: {
    margin: 0, padding: '9px 10px', maxHeight: '150px', overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
    fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200, lineHeight: '18px',
    backgroundColor: tokens.colorNeutralBackground3, borderRadius: tokens.borderRadiusMedium,
  },
  value: { color: tokens.colorPaletteGreenForeground1, borderInlineStartWidth: '3px', borderInlineStartStyle: 'solid', borderInlineStartColor: tokens.colorPaletteGreenBorder1 },
  null: { color: tokens.colorPaletteYellowForeground2, borderInlineStartWidth: '3px', borderInlineStartStyle: 'solid', borderInlineStartColor: tokens.colorPaletteMarigoldBorder2 },
  samples: { display: 'flex', flexWrap: 'wrap', gap: '4px' },
  reason: { color: tokens.colorNeutralForeground2, fontFamily: tokens.fontFamilyBase },
  footer: { display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '6px' },
});

const MODES = [
  { name: 'JSON_VALUE', label: 'Text, numbers, booleans', icon: TextField16Regular },
  { name: 'JSON_QUERY', label: 'Objects and arrays', icon: Braces16Regular },
] as const;

export interface JsonBuilderSource {
  expression: string;
  table?: string;
  primaryLabel?: string;
  samples?: readonly JsonSample[];
  applyLabel: string;
  onApply: (sql: string) => void;
}

type Document = JsonSample & { node: JsonNode };

export function JsonQueryBuilder({ document, source, onCopy }: {
  document: Document;
  source: JsonBuilderSource;
  onCopy: (what: string, content: string) => void;
}) {
  const styles = useStyles();
  const [path, setPath] = useState<JsonPathStep[]>([]);
  const [sampleIndex, setSampleIndex] = useState(0);
  const [chosenMode, setChosenMode] = useState<JsonSqlFunction | null>(null);
  const extra = useMemo(() => (source.samples ?? []).flatMap((sample) => {
    const node = parseJsonText(sample.text);
    return node ? [{ ...sample, node }] : [];
  }), [source.samples]);
  const documents = [document, ...extra];
  const selectedIndex = sampleIndex < documents.length ? sampleIndex : 0;
  const selected = documents[selectedIndex];
  const selectedNode = jsonNodeAt(selected.node, path);
  const recommended = selectedNode ? jsonSqlFunction(selectedNode) : 'JSON_QUERY';
  const mode = chosenMode ?? recommended;
  const preview = previewJsonSql(selected.text, selectedNode, mode);
  const generated = buildJsonSql(mode, source.expression, path, source.table);
  const pickPath = (steps: JsonPathStep[]): void => {
    setPath(steps);
    setChosenMode(null);
  };
  const shortened = preview.kind === 'fragment' && preview.value.length > 12000;
  const pretty = preview.kind === 'fragment' && !shortened ? formatJsonText(preview.value) : null;
  const output = preview.kind === 'null' ? 'NULL' : pretty ?? (preview.value === '' ? '""' : preview.value.slice(0, 12000));

  return (
    <div className={styles.layout}>
      <section className={styles.panel} aria-label="JSON source">
        <div className={styles.topLine}>
          <h3 className={styles.heading}>JSON source</h3>
          {documents.length === 1 && <span className={styles.detail}>{selected.label}</span>}
        </div>
        {documents.length > 1 && (
          <div className={styles.samples} role="group" aria-label="Preview documents">
            {documents.map((sample, index) => (
              <Button
                key={`${sample.label}:${index}`}
                size="small"
                appearance={selectedIndex === index ? 'primary' : 'subtle'}
                aria-pressed={selectedIndex === index}
                onClick={() => {
                  setSampleIndex(index);
                  setChosenMode(mode);
                }}
              >
                {sample.label}
              </Button>
            ))}
          </div>
        )}
        <div className={styles.tree}>
          <JsonTree root={selected.node} text={selected.text} selection={{ path, onPick: pickPath }} onCopy={(text, what) => onCopy(what, text)} />
        </div>
      </section>
      <section className={styles.panel} aria-label="JSON extraction">
        <div className={styles.modes} role="group" aria-label="SQL JSON function">
          {MODES.map(({ name, label, icon: Icon }) => (
            <button type="button" key={name} aria-pressed={mode === name} className={mergeClasses(styles.mode, mode === name && styles.modeActive)} onClick={() => setChosenMode(name)}>
              <Icon />
              <span className={styles.modeText}>
                <strong className={styles.code}>{name}</strong>
                <span className={styles.detail}>{label}</span>
              </span>
            </button>
          ))}
        </div>
        <div className={styles.trail} role="group" aria-label="JSON path" title={sqlJsonPath(path)}>
          <Button size="small" appearance="subtle" className={mergeClasses(styles.crumb, path.length === 0 && styles.current)} onClick={() => pickPath([])} aria-label="Select document root">$</Button>
          {path.map((step, index) => (
            <span key={index} className={styles.topLine}>
              <ChevronRight12Regular aria-hidden="true" />
              <Button size="small" appearance="subtle" className={mergeClasses(styles.crumb, index === path.length - 1 && styles.current)} onClick={() => pickPath(path.slice(0, index + 1))} title={String(step)}>
                {typeof step === 'number' ? `[${step}]` : step || '""'}
              </Button>
            </span>
          ))}
        </div>
        <section className={styles.preview} aria-label="Live preview">
          <div className={styles.topLine}>
            <h3 className={styles.heading}>Live preview</h3>
            <span className={styles.detail} role="status">{preview.kind === 'scalar' ? 'Scalar' : preview.kind === 'fragment' ? 'JSON fragment' : 'SQL NULL'}</span>
          </div>
          <pre className={mergeClasses(styles.output, preview.kind === 'null' ? styles.null : styles.value)} aria-label="Extraction result">
            {output}
            {shortened && '…'}
            {preview.kind === 'null' && <span className={styles.reason}>{` · ${preview.reason}`}</span>}
          </pre>
        </section>
        <section className={styles.preview} aria-label="Generated SQL">
          <h3 className={styles.heading}>Generated SQL</h3>
          <pre className={styles.output}>{generated}</pre>
          <div className={styles.footer}>
            <Button size="small" icon={<Copy16Regular />} onClick={() => onCopy('the SQL', generated)}>Copy SQL</Button>
            <Button size="small" appearance="primary" onClick={() => source.onApply(generated)}>{source.applyLabel}</Button>
          </div>
        </section>
      </section>
    </div>
  );
}
