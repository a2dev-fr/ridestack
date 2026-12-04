// One name field per connection, for connections saved together (SQL databases checked on one server,
// servers picked at once): each is the suggested name until the user types another.
import { Field, Input, makeStyles } from '@fluentui/react-components';
import { nameOf, nameProblems, type NameEdits, type NameRow } from './connectionNameRules';

const useStyles = makeStyles({
  list: { display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '260px', overflowY: 'auto', padding: '2px 6px 2px 2px' },
});

const WORDS = {
  empty: 'A name is needed.',
  twice: 'Another connection saved now has this name: their tabs would look the same.',
  taken: 'Another connection is already called this: their tabs would look the same.',
};

interface Props {
  rows: readonly NameRow[];
  edits: NameEdits;
  onChange: (key: string, name: string) => void;
  /** The labels of the connections saved already. */
  saved: readonly string[];
  label?: string;
}

export function ConnectionNames({ rows, edits, onChange, saved, label = 'Names' }: Props) {
  const styles = useStyles();
  const problems = nameProblems(rows, edits, saved);
  return (
    <div className={styles.list} role="group" aria-label={label}>
      {rows.map((row) => {
        const problem = problems.get(row.key);
        return (
          <Field
            key={row.key}
            label={row.caption}
            required
            validationState={problem === 'empty' ? 'error' : problem ? 'warning' : 'none'}
            {...(problem ? { validationMessage: WORDS[problem] } : {})}
          >
            <Input value={nameOf(row, edits)} autoComplete="off" onChange={(_, d) => onChange(row.key, d.value)} />
          </Field>
        );
      })}
    </div>
  );
}
