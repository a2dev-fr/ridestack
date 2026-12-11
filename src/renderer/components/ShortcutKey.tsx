// A command's keys on its button (F5, Ctrl S…), as the Composer's Send shows Ctrl ↵. Settings ›
// What's shown › Show keyboard shortcuts on buttons (`ui.features.shortcutHints`, on by default)
// hides them all; the tooltips keep saying the keys.
import { makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { useUi } from '../hooks/useSettings';

const useStyles = makeStyles({
  key: {
    marginLeft: '6px',
    padding: '0 5px',
    borderRadius: tokens.borderRadiusSmall,
    // The button's own colour: readable on a primary button as on a subtle one.
    border: '1px solid color-mix(in srgb, currentColor 35%, transparent)',
    fontSize: tokens.fontSizeBase100,
    lineHeight: '16px',
    fontWeight: tokens.fontWeightRegular,
    whiteSpace: 'nowrap',
    opacity: 0.85,
  },
});

/** Whether buttons show their keys (for a part that draws its own chip). */
export function useShortcutHints(): boolean {
  return useUi().features.shortcutHints;
}

/** `bare`: only `className`'s look (a part that already drew its chip: the search fields'). */
export function ShortcutKey({ keys, className, bare, as: Tag = 'span' }: { keys: string; className?: string; bare?: boolean; as?: 'span' | 'kbd' }) {
  const styles = useStyles();
  if (!useShortcutHints()) return null;
  return (
    <Tag className={bare ? className : mergeClasses(styles.key, className)} aria-hidden="true">
      {keys}
    </Tag>
  );
}
