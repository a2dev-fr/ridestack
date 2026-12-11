// The right-click menu of the whole window (design canvas « Ridestack — Copier avec la casse »,
// 12 decisions all A): Copy, the conversion used last, Copy as › with each result shown, and in a
// field or an editor Cut, Paste, Select all and Change case ›. What it copies comes from
// copy/copyTargets.ts; the conversions from shared/textCase.ts. `ui.features.copyAs` off, the
// menu keeps Copy, Cut and Paste (12A).

import { useCallback, useEffect, useMemo, useState, type KeyboardEvent, type ReactElement } from 'react';
import {
  Menu,
  MenuDivider,
  MenuGroup,
  MenuGroupHeader,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  makeStyles,
  mergeClasses,
  tokens,
  type PositioningVirtualElement,
} from '@fluentui/react-components';
import {
  Braces20Regular,
  ClipboardPaste20Regular,
  Code20Regular,
  Copy20Regular,
  Cut20Regular,
  EyeOff20Regular,
  SelectAllOn20Regular,
  TableSimple20Regular,
  TextCaseLowercase20Regular,
  TextCaseTitle20Regular,
  TextCaseUppercase20Regular,
  TextChangeCase20Regular,
  TextQuote20Regular,
} from '@fluentui/react-icons';
import { electronAPI } from '../../electronApi';
import { useErrors } from '../../hooks/useErrors';
import { useUi } from '../../hooks/useSettings';
import { COPY_FORMATS, convertText, copyChoices, joinValues, type CopyChoice, type CopyFormat, type CopyFormatId } from '../../../shared/textCase';
import { resolveCopyTarget, type CopyTarget } from '../../copy/copyTargets';
import {
  addScope,
  closeCopyMenu,
  lastFormat,
  lastPoint,
  notePoint,
  openCopyMenu,
  rememberFormat,
  showBubble,
  useBubble,
  useOpenMenu,
  type OpenMenu,
} from '../../copy/copyMenuStore';

const useStyles = makeStyles({
  head: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    maxWidth: '320px',
    padding: '6px 10px 8px',
    marginBottom: '4px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  what: {
    fontSize: tokens.fontSizeBase100,
    lineHeight: tokens.lineHeightBase100,
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: '0.3px',
    color: tokens.colorNeutralForeground3,
  },
  value: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase200,
    color: tokens.colorNeutralForeground1,
    whiteSpace: 'pre',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  // A result beside its conversion: what will be copied.
  result: {
    display: 'inline-block',
    maxWidth: '170px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'pre',
    verticalAlign: 'bottom',
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
  },
  key: { textDecorationLine: 'underline', textUnderlineOffset: '2px' },
  bubble: {
    position: 'fixed',
    zIndex: 1000,
    transform: 'translate(-50%, calc(-100% - 8px))',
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
  bubbleBelow: { transform: 'translate(-50%, 12px)' },
});

const ICONS: Partial<Record<CopyFormatId, ReactElement>> = {
  upper: <TextCaseUppercase20Regular />,
  lower: <TextCaseLowercase20Regular />,
  title: <TextCaseTitle20Regular />,
  camel: <Code20Regular />,
  json: <Braces20Regular />,
  sql: <TextQuote20Regular />,
};

/** The name with its key letter underlined (decision 11A). */
function Named({ format }: { format: CopyFormat }) {
  const styles = useStyles();
  const i = [...format.name].findIndex((c) => c.toUpperCase() === format.key);
  if (i < 0) return <>{format.name}</>;
  return (
    <>
      {format.name.slice(0, i)}
      <span className={styles.key}>{format.name.charAt(i)}</span>
      {format.name.slice(i + 1)}
    </>
  );
}

const preview = (results: readonly string[]): string => (results[0] ?? '') + (results.length > 1 ? `  +${results.length - 1}` : '');

/** Copies through main's clipboard and says so at the pointer; a failure is a toast with Details. */
export function useCopyText(): (text: string, said: string) => void {
  const { report } = useErrors();
  return useCallback(
    (text: string, said: string) => {
      electronAPI.copyText(text).then(
        () => showBubble(said),
        (err: unknown) => report(err, { source: 'app', message: 'Couldn’t copy', toast: { title: 'Couldn’t copy' } }),
      );
    },
    [report],
  );
}

/**
 * The conversion used last and Copy as › (decision 3A), for any menu: this one, the sidebar's,
 * the tabs'. Nothing when the values offer no conversion, or with `ui.features.copyAs` off.
 */
export function CopyAsItems({ target }: { target: CopyTarget }) {
  const styles = useStyles();
  const ui = useUi();
  const copy = useCopyText();
  const choices = useMemo(() => (target.hidden ? [] : copyChoices(target.values, { dialect: target.dialect })), [target]);
  if (!ui.features.copyAs || choices.length === 0) return null;
  const run = (c: CopyChoice): void => {
    rememberFormat(c.format.id);
    copy(joinValues(c.results), `Copied as ${c.format.name}`);
  };
  const last = choices.find((c) => c.format.id === lastFormat());
  const groups = [...new Set(choices.map((c) => c.format.group))];
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.key.length !== 1) return;
    const c = choices.find((x) => x.format.key === e.key.toUpperCase());
    if (!c) return;
    e.preventDefault();
    run(c);
    closeCopyMenu();
  };
  return (
    <>
      {last && (
        <MenuItem icon={ICONS[last.format.id] ?? <TextChangeCase20Regular />} secondaryContent={<span className={styles.result}>{preview(last.results)}</span>} onClick={() => run(last)}>
          Copy as {last.format.name}
        </MenuItem>
      )}
      <Menu>
        <MenuTrigger disableButtonEnhancement>
          <MenuItem icon={<TextChangeCase20Regular />}>Copy as</MenuItem>
        </MenuTrigger>
        <MenuPopover>
          <MenuList onKeyDown={onKeyDown}>
            {groups.map((g, gi) => (
              <MenuGroup key={g}>
                {gi > 0 && <MenuDivider />}
                <MenuGroupHeader>{g}</MenuGroupHeader>
                {choices
                  .filter((c) => c.format.group === g)
                  .map((c) => (
                    <MenuItem
                      key={c.format.id}
                      icon={ICONS[c.format.id] ?? <span />}
                      secondaryContent={<span className={styles.result}>{preview(c.results)}</span>}
                      onClick={() => run(c)}
                    >
                      <Named format={c.format} />
                    </MenuItem>
                  ))}
              </MenuGroup>
            ))}
          </MenuList>
        </MenuPopover>
      </Menu>
    </>
  );
}

/** Change case › in an editor: each selected range changed in place (decision 8A). */
function ChangeCaseItems({ change }: { change: (convert: (text: string) => string) => void }) {
  const formats = COPY_FORMATS.filter((f) => f.group === 'Case' || f.group === 'Code');
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <MenuItem icon={<TextChangeCase20Regular />}>Change case</MenuItem>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          {formats.map((f) => (
            <MenuItem key={f.id} icon={ICONS[f.id] ?? <span />} secondaryContent={f.id === 'upper' ? 'Ctrl Shift U' : f.id === 'lower' ? 'Ctrl Shift L' : undefined} onClick={() => change((t) => convertText(f.id, t))}>
              {f.name}
            </MenuItem>
          ))}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

function at(x: number, y: number): PositioningVirtualElement {
  return { getBoundingClientRect: () => ({ x, y, left: x, top: y, right: x, bottom: y, width: 0, height: 0 }) as DOMRect };
}

function CopyMenuPopover({ menu }: { menu: OpenMenu }) {
  const styles = useStyles();
  const copy = useCopyText();
  const { target } = menu;
  const edit = target.edit;
  const empty = target.values.every((v) => v === '');
  const positioning = useMemo(() => ({ target: at(menu.x, menu.y), position: 'below' as const, align: 'start' as const }), [menu.x, menu.y]);
  const shown = target.hidden ? '••••••••' : empty ? '(empty)' : preview(target.values);
  const paste = (): void => {
    if (!edit) return;
    void navigator.clipboard.readText().then((text) => edit.replaceSelection(text), () => undefined);
  };
  const selected = edit ? edit.selection() : '';
  return (
    <Menu open onOpenChange={(_, d) => !d.open && closeCopyMenu()} positioning={positioning}>
      <MenuPopover>
        <div className={styles.head}>
          <span className={styles.what}>{target.what}</span>
          <span className={styles.value}>{shown}</span>
        </div>
        <MenuList>
          {edit && !edit.readOnly && !edit.secret && (
            <MenuItem
              icon={<Cut20Regular />}
              secondaryContent="Ctrl X"
              disabled={!selected}
              onClick={() => {
                copy(selected, 'Cut');
                edit.replaceSelection('');
              }}
            >
              Cut
            </MenuItem>
          )}
          {target.hidden ? (
            <MenuItem icon={<EyeOff20Regular />} secondaryContent="Hidden value" disabled>
              Copy
            </MenuItem>
          ) : (
            <MenuItem icon={<Copy20Regular />} secondaryContent="Ctrl C" disabled={empty} onClick={() => copy(joinValues(target.values), 'Copied')}>
              Copy
            </MenuItem>
          )}
          {edit && !edit.readOnly && (
            <MenuItem icon={<ClipboardPaste20Regular />} secondaryContent="Ctrl V" onClick={paste}>
              Paste
            </MenuItem>
          )}
          {edit && !edit.secret && (
            <MenuItem icon={<SelectAllOn20Regular />} secondaryContent="Ctrl A" onClick={() => edit.selectAll()}>
              Select all
            </MenuItem>
          )}
          {!empty && <CopyAsItems target={target} />}
          {edit?.changeCase && !edit.readOnly && selected && <ChangeCaseItems change={edit.changeCase} />}
          {target.column && (
            <>
              <MenuDivider />
              <MenuItem icon={<TableSimple20Regular />} onClick={() => copy(target.column ?? '', 'Copied')}>
                Copy the column name
              </MenuItem>
            </>
          )}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

/**
 * Where the menu draws: inside a connection tab's theme scope (EnvironmentThemeScope), so it
 * takes the tab's environment theme, or, `root`, the window's own for every other click.
 */
export function CopyMenuOutlet({ root = false }: { root?: boolean }) {
  // The scope is the element this outlet sits in (the theme scope's FluentProvider).
  const [scope, setScope] = useState<Element | null>(null);
  const marker = useCallback((el: HTMLSpanElement | null) => setScope(el?.parentElement ?? null), []);
  useEffect(() => (scope ? addScope(scope) : undefined), [scope]);
  const menu = useOpenMenu();
  const mine = !!menu && (root ? menu.scope === null : menu.scope !== null && menu.scope === scope);
  return (
    <>
      {!root && <span ref={marker} hidden />}
      {mine && <CopyMenuPopover key={menu.at} menu={menu} />}
      {root && <CopiedBubble />}
    </>
  );
}

function CopiedBubble() {
  const styles = useStyles();
  const bubble = useBubble();
  if (!bubble) return null;
  // Under the pointer when there's no room above it.
  const below = bubble.y < 48;
  return (
    <div className={mergeClasses(styles.bubble, below && styles.bubbleBelow)} style={{ left: bubble.x, top: bubble.y }} role="status">
      {bubble.said}
    </div>
  );
}

/**
 * Every right-click of the window (App): a menu that handled it already (the sidebar's, the
 * tabs') prevented it; anywhere else, what is under the pointer decides, and nothing there
 * opens nothing. Shift F10 and the menu key fire it too, at the element with the focus (11A).
 */
export function useCopyMenuListener(): void {
  useEffect(() => {
    const note = (e: MouseEvent): void => {
      const p = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : focusPoint();
      notePoint(p.x, p.y);
    };
    const open = (e: MouseEvent): void => {
      if (e.defaultPrevented || !(e.target instanceof Element)) return;
      const target = resolveCopyTarget(e.target);
      if (!target) return;
      e.preventDefault();
      const p = lastPoint();
      openCopyMenu(target, p.x, p.y, e.target);
    };
    document.addEventListener('contextmenu', note, true);
    document.addEventListener('contextmenu', open);
    return () => {
      document.removeEventListener('contextmenu', note, true);
      document.removeEventListener('contextmenu', open);
    };
  }, []);
}

function focusPoint(): { x: number; y: number } {
  const el = document.activeElement;
  if (!el || el === document.body) return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  const r = el.getBoundingClientRect();
  return { x: r.left + Math.min(r.width, 24), y: r.top + Math.min(r.height, 24) };
}

