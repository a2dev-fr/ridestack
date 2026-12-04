// Copy as… (design canvas « Ridestack — Copier avec la casse », 12 decisions all A): the
// conversions the right-click menu offers on a value, pure so they are tested
// (tests/textCase.test.mjs). Case keeps accents (é → É); Code takes them out, as a name in
// code would (Société Générale → societeGenerale); Quoted writes the value as a literal.

export type CopyFormatId =
  | 'upper'
  | 'lower'
  | 'title'
  | 'sentence'
  | 'camel'
  | 'pascal'
  | 'snake'
  | 'constant'
  | 'kebab'
  | 'trim'
  | 'line'
  | 'json'
  | 'sql';

export type CopyFormatGroup = 'Case' | 'Code' | 'Clean' | 'Quoted';

export interface CopyFormat {
  id: CopyFormatId;
  group: CopyFormatGroup;
  /** What the menu says: "UPPERCASE", "camelCase"… */
  name: string;
  /** The letter that picks it in the menu (decision 11), one of the name's. */
  key: string;
  /** Needs words: left out for a GUID, a number or a date (decision 6). */
  words?: boolean;
}

export const COPY_FORMATS: readonly CopyFormat[] = [
  { id: 'upper', group: 'Case', name: 'UPPERCASE', key: 'U' },
  { id: 'lower', group: 'Case', name: 'lowercase', key: 'L' },
  { id: 'title', group: 'Case', name: 'Title Case', key: 'T', words: true },
  { id: 'sentence', group: 'Case', name: 'Sentence case', key: 'S', words: true },
  { id: 'camel', group: 'Code', name: 'camelCase', key: 'C', words: true },
  { id: 'pascal', group: 'Code', name: 'PascalCase', key: 'P', words: true },
  { id: 'snake', group: 'Code', name: 'snake_case', key: 'N', words: true },
  { id: 'constant', group: 'Code', name: 'CONSTANT_CASE', key: 'O', words: true },
  { id: 'kebab', group: 'Code', name: 'kebab-case', key: 'K', words: true },
  { id: 'trim', group: 'Clean', name: 'Trimmed', key: 'R' },
  { id: 'line', group: 'Clean', name: 'On one line', key: 'E' },
  { id: 'json', group: 'Quoted', name: 'As a JSON string', key: 'J' },
  { id: 'sql', group: 'Quoted', name: 'As a SQL literal', key: 'Q' },
];

export function copyFormat(id: string): CopyFormat | undefined {
  return COPY_FORMATS.find((f) => f.id === id);
}

/** The literal a SQL literal is written for: SQL Server's N'…' for text that isn't ASCII. */
export type SqlDialect = 'sqlserver' | 'postgres' | 'standard';

export interface ConvertOptions {
  dialect?: SqlDialect;
}

const ACCENTS = /[̀-ͯ]/g;
const withoutAccents = (s: string): string => s.normalize('NFD').replace(ACCENTS, '').normalize('NFC');

/**
 * The words of a value, for the Code forms: split on anything that isn't a letter or a digit,
 * and inside camelCase and PascalCase ("HTTPServerName" → HTTP, Server, Name), accents taken out.
 */
export function splitWords(text: string): string[] {
  return withoutAccents(text)
    .replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

const capitalized = (w: string): string => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();

/** A GUID, a number, a date or a time, a hexadecimal string: no words to change. */
export function looksLikeToken(text: string): boolean {
  const t = text.trim();
  if (t === '') return false;
  return (
    /^[{(]?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[)}]?$/i.test(t) ||
    /^(0x)?[0-9a-f]{16,}$/i.test(t) ||
    /^[\d\s.,:+\-/TZ]+$/.test(t)
  );
}

export function convertText(id: CopyFormatId, text: string, options: ConvertOptions = {}): string {
  switch (id) {
    case 'upper':
      return text.toUpperCase();
    case 'lower':
      return text.toLowerCase();
    case 'title':
      // A letter after the start or after anything but a letter, a digit or an apostrophe.
      return text.toLowerCase().replace(/(^|[^\p{L}\p{N}'’])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase());
    case 'sentence':
      return text.toLowerCase().replace(/\p{L}/u, (letter) => letter.toUpperCase());
    case 'camel': {
      const w = splitWords(text);
      return w.length ? w[0].toLowerCase() + w.slice(1).map(capitalized).join('') : text;
    }
    case 'pascal': {
      const w = splitWords(text);
      return w.length ? w.map(capitalized).join('') : text;
    }
    case 'snake': {
      const w = splitWords(text);
      return w.length ? w.map((x) => x.toLowerCase()).join('_') : text;
    }
    case 'constant': {
      const w = splitWords(text);
      return w.length ? w.map((x) => x.toUpperCase()).join('_') : text;
    }
    case 'kebab': {
      const w = splitWords(text);
      return w.length ? w.map((x) => x.toLowerCase()).join('-') : text;
    }
    case 'trim':
      return text.trim();
    case 'line':
      return text.replace(/\s+/g, ' ').trim();
    case 'json':
      return JSON.stringify(text);
    case 'sql': {
      const quoted = `'${text.replace(/'/g, "''")}'`;
      // eslint-disable-next-line no-control-regex -- ASCII is exactly \x00–\x7F.
      return options.dialect === 'sqlserver' && /[^\x00-\x7F]/.test(text) ? `N${quoted}` : quoted;
    }
  }
}

export interface CopyChoice {
  format: CopyFormat;
  /** One result per value, in their order. */
  results: string[];
}

/**
 * What Copy as offers for these values (decision 6: only what changes something): no format
 * needing words for GUIDs, numbers and dates, no Code form without a word, nothing that gives
 * the values back as they are, and On one line only where it differs from Trimmed.
 */
export function copyChoices(values: readonly string[], options: ConvertOptions = {}): CopyChoice[] {
  if (values.length === 0 || values.every((v) => v === '')) return [];
  const tokens = values.every((v) => v === '' || looksLikeToken(v));
  const out: CopyChoice[] = [];
  for (const format of COPY_FORMATS) {
    if (format.words && tokens) continue;
    if (format.group === 'Code' && values.every((v) => splitWords(v).length === 0)) continue;
    const results = values.map((v) => convertText(format.id, v, options));
    if (results.every((r, i) => r === values[i])) continue;
    if (format.id === 'line') {
      const trimmed = out.find((c) => c.format.id === 'trim');
      if (trimmed && trimmed.results.every((r, i) => r === results[i])) continue;
    }
    out.push({ format, results });
  }
  return out;
}

/** What is copied: one value per line. */
export function joinValues(results: readonly string[]): string {
  return results.join('\n');
}
