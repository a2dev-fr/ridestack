// A JSON cell opened whole: its tree (folds, paths to copy, search) and its text in the code editor,
// formatted on demand. In the console it is read only; in the Data tab, where the column can change,
// Into the ticket puts the edited text in the table's ticket like any other cell.
import { lazy, Suspense, useMemo, useState } from 'react';
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Spinner, Tab, TabList, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Braces16Regular, Copy16Regular, TextAlignLeft16Regular } from '@fluentui/react-icons';
import { checkJsonText, formatJsonText } from '../../../shared/jsonText';
import { electronAPI } from '../../electronApi';
import { useNotify } from '../../hooks/useNotify';
import { useResolvedTheme } from '../../hooks/useResolvedTheme';
import { JsonTree } from '../storage/JsonTree';
import { JsonQueryBuilder, type JsonBuilderSource } from './JsonQueryBuilder';

const CodeEditor = lazy(() => import('../CodeEditor').then((m) => ({ default: m.CodeEditor })));

const useStyles = makeStyles({
  surface: { width: 'min(960px, 94vw)', maxWidth: '94vw' },
  builderSurface: { width: 'min(1100px, 94vw)' },
  content: { display: 'flex', flexDirection: 'column', gap: '10px', height: 'min(70vh, 640px)', minHeight: 0 },
  bar: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  grow: { flex: 1 },
  note: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3 },
  error: { fontSize: tokens.fontSizeBase200, color: tokens.colorPaletteRedForeground1 },
  pane: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'auto' },
  editor: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' },
});

interface Props {
  /** The column, for the title. */
  column: string;
  type?: string;
  value: string;
  /** Where it comes from ("Row 3"), under the title. */
  where?: string;
  /** Given where the cell can change: the edited text, into the table's ticket. */
  onSave?: (text: string) => void;
  /** Why it can't change, where onSave is absent and the column is a table's. */
  readOnlyWhy?: string;
  builder?: JsonBuilderSource;
  startInBuilder?: boolean;
  onClose: () => void;
}

export function JsonCellDialog({ column, type, value, where, onSave, readOnlyWhy, builder, startInBuilder, onClose }: Props) {
  const styles = useStyles();
  const notify = useNotify();
  const dark = useResolvedTheme() === 'dark';
  const [view, setView] = useState(startInBuilder && builder ? 'builder' : 'tree');
  const [text, setText] = useState(value);
  const check = useMemo(() => checkJsonText(text), [text]);
  const error = 'error' in check ? check.error : null;
  const root = 'node' in check ? check.node : null;
  const changed = text !== value;

  const copy = (what: string, content: string): void => {
    void electronAPI.copyText(content).then(
      () => notify.done(`Copied ${what}`),
      () => undefined,
    );
  };
  const format = (): void => {
    const f = formatJsonText(text);
    if (f !== null) setText(f);
  };

  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface className={mergeClasses(styles.surface, view === 'builder' && styles.builderSurface)}>
        <DialogBody>
          <DialogTitle>
            {column}
            {type ? <span className={styles.note}> · {type}</span> : null}
            {where ? <span className={styles.note}> · {where}</span> : null}
          </DialogTitle>
          <DialogContent className={styles.content}>
            <div className={styles.bar}>
              <TabList size="small" selectedValue={view} onTabSelect={(_, d) => setView(String(d.value))}>
                <Tab value="tree">Tree</Tab>
                <Tab value="text">{onSave ? 'Edit' : 'Text'}</Tab>
                {builder && <Tab value="builder" icon={<Braces16Regular />}>Query builder</Tab>}
              </TabList>
              <span className={styles.grow} />
              {view === 'text' && (
                <Button size="small" icon={<TextAlignLeft16Regular />} disabled={!!error} onClick={format}>
                  Format
                </Button>
              )}
              {view !== 'builder' && <Button size="small" icon={<Copy16Regular />} onClick={() => copy('the JSON', text)}>Copy</Button>}
            </div>
            {error ? (
              <div className={styles.error}>
                Not JSON at line {error.line}, column {error.column}: {error.message}
              </div>
            ) : view !== 'builder' && !onSave && readOnlyWhy ? (
              <div className={styles.note}>{readOnlyWhy}</div>
            ) : null}
            <div className={styles.pane}>
              {view === 'builder' && builder ? (
                root && <JsonQueryBuilder source={builder} document={{ label: changed ? 'Edited document' : builder.primaryLabel ?? where ?? 'Selected document', text, node: root }} onCopy={copy} />
              ) : view === 'tree' ? (
                root ? (
                  <JsonTree root={root} text={text} onCopy={(v, what) => copy(what, v)} />
                ) : (
                  <div className={styles.note}>The tree shows once the text is JSON again.</div>
                )
              ) : (
                <div className={styles.editor}>
                  <Suspense fallback={<Spinner size="tiny" />}>
                    <CodeEditor
                      value={text}
                      onChange={onSave ? setText : () => undefined}
                      json
                      original={onSave ? value : undefined}
                      error={error ? { offset: error.offset, message: error.message } : null}
                      dark={dark}
                      ariaLabel={`${column} as JSON`}
                      disabled={!onSave}
                    />
                  </Suspense>
                </div>
              )}
            </div>
          </DialogContent>
          <DialogActions>
            {onSave && (
              <Button appearance="primary" disabled={!changed || !!error} onClick={() => onSave(text)}>
                Into the ticket
              </Button>
            )}
            <Button onClick={onClose}>{onSave && changed ? 'Discard' : 'Close'}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
