import { useState } from 'react';
import { Combobox, Option, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import type { SqlDatabase } from '../../../shared/types';

const useStyles = makeStyles({
  root: { width: '220px', minWidth: 0, maxWidth: '100%' },
  input: { minWidth: 0, textOverflow: 'ellipsis' },
  list: {
    width: 'max-content',
    minWidth: 'min(360px, calc(100vw - 16px))',
    maxHeight: 'min(336px, 50vh)',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  label: { minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
});

interface Props {
  databases: readonly SqlDatabase[];
  database: string;
  onSelect: (name: string) => void;
  disabled?: boolean;
  className?: string;
}

export function SqlDatabaseCombobox({ databases, database, onSelect, disabled, className }: Props) {
  const styles = useStyles();
  const [filter, setFilter] = useState<string | null>(null);
  const open = filter !== null;
  const query = filter?.trim().toLowerCase() ?? '';
  const matches = databases.filter((d) => (!d.system || d.current) && d.name.toLowerCase().includes(query));

  return (
    <Combobox
      className={mergeClasses(styles.root, className)}
      size="small"
      aria-label="Database"
      placeholder="Filter databases…"
      value={filter ?? database}
      selectedOptions={[database]}
      disabled={disabled}
      open={open}
      onOpenChange={(_, d) => setFilter(d.open ? '' : null)}
      onChange={(e) => setFilter(e.target.value)}
      expandIcon={{ tabIndex: -1 }}
      input={{
        className: styles.input,
        title: open ? undefined : database,
        onFocus: (e) => e.currentTarget.select(),
        onClickCapture: (e) => {
          // Keep the list open when clicking in the filter to move the caret.
          if (open) e.stopPropagation();
        },
        onKeyDownCapture: (e) => {
          // Leave on Tab without committing Fluent's active suggestion.
          if (open && e.key === 'Tab') e.stopPropagation();
        },
      }}
      listbox={{ className: styles.list, 'aria-label': 'Databases' }}
      positioning={{ matchTargetSize: undefined, autoSize: 'width', overflowBoundaryPadding: 8 }}
      onOptionSelect={(_, d) => {
        if (d.optionValue) onSelect(d.optionValue);
      }}
    >
      {matches.map(({ name }) => (
        <Option key={name} value={name} text={name} title={name}>
          <span className={styles.label}>{name}</span>
        </Option>
      ))}
      {matches.length === 0 && (
        <Option disabled>{query ? 'No matching databases' : 'No databases available'}</Option>
      )}
    </Combobox>
  );
}
