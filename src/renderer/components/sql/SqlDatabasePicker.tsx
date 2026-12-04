import { useCallback, useState } from 'react';
import { Button, Checkbox, Field, Input, Radio, RadioGroup, Spinner, Text, makeStyles, tokens } from '@fluentui/react-components';
import { Search16Regular } from '@fluentui/react-icons';
import type { SqlServerSecret } from '../../../shared/types';
import { electronAPI } from '../../electronApi';
import { useLoad } from '../../hooks/useLoad';
import { LoadError } from '../LoadError';

const useStyles = makeStyles({
  checkboxes: { display: 'grid', maxHeight: '180px', overflowY: 'auto', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium },
  muted: { color: tokens.colorNeutralForeground3 },
});

interface Props {
  login: SqlServerSecret;
  selected: string[];
  wholeServer: boolean;
  onChange: (scope: 'server' | string[]) => void;
}

export function SqlDatabasePicker({ login, selected, wholeServer, onChange }: Props) {
  const styles = useStyles();
  const [query, setQuery] = useState('');
  const discover = useCallback(() => electronAPI.sqlDiscoverDatabases(login), [login]);
  const { data, error, loading, retrying, reload } = useLoad(discover, { message: `Couldn’t list databases on ${login.server}` });
  const names = [...new Set([...(data ?? []).filter((db) => !db.state).map((db) => db.name), ...selected])];
  const typed = query.trim();
  const matches = names.filter((name) => name.toLowerCase().includes(typed.toLowerCase()));
  const canAdd = !!typed && !names.includes(typed);
  const add = (): void => {
    if (!canAdd) return;
    onChange([...selected, typed]);
    setQuery('');
  };

  return (
    <>
      <Field label="Connection scope">
        <RadioGroup
          layout="horizontal"
          value={wholeServer ? 'server' : 'selected'}
          onChange={(_, d) => onChange(d.value === 'server' ? 'server' : selected)}
        >
          <Radio value="selected" label="Selected databases" />
          <Radio value="server" label="Entire server" />
        </RadioGroup>
      </Field>
      {wholeServer ? (
        <Text size={200} className={styles.muted}>The connection lists the databases visible to your account on this server, including databases added later.</Text>
      ) : (
        <>
          <Field label="Find or enter a database name">
            <Input
              value={query}
              maxLength={128}
              spellCheck={false}
              autoComplete="off"
              contentBefore={<Search16Regular />}
              contentAfter={canAdd ? <Button size="small" appearance="subtle" onClick={add}>Add database</Button> : undefined}
              onChange={(_, d) => setQuery(d.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || !canAdd) return;
                e.preventDefault();
                add();
              }}
            />
          </Field>
          {loading && <Spinner size="tiny" label="Listing databases with your account…" labelPosition="after" />}
          {error && <LoadError size="inline" title="Couldn’t list databases" error={error} retrying={retrying} onRetry={reload} />}
          {matches.length > 0 && (
            <div className={styles.checkboxes} role="group" aria-label="Databases">
              {matches.map((name) => (
                <Checkbox
                  key={name}
                  label={name}
                  checked={selected.includes(name)}
                  onChange={(_, d) => onChange(d.checked === true ? [...selected, name] : selected.filter((value) => value !== name))}
                />
              ))}
            </div>
          )}
          {data && names.length === 0 && <Text size={200}>No databases were listed. Enter a database name to add it.</Text>}
          <Text size={200} role="status">
            {selected.length === 0 ? 'Select at least one database.'
              : selected.length === 1 ? `1 database selected: ${selected[0]}.`
              : `${selected.length} databases selected. ${selected[0]} opens first.`}
          </Text>
        </>
      )}
    </>
  );
}
