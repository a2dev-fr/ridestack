// Whether a subscription's rules select a message, told locally: Service Bus
// correlation and SQL filters evaluated against a message's properties, to say
// where a message sent to a topic goes. What can't be told for sure is
// 'unknown', never a guess. Keep this file free of Node/Electron/DOM imports.
import type { PropertyType, RuleFilter, RuleInfo } from './types';

/** What a rule sees of a message. */
export interface RuleMessage {
  messageId?: string;
  correlationId?: string;
  /** Service Bus "Label" (sys.Label). */
  subject?: string;
  to?: string;
  replyTo?: string;
  sessionId?: string;
  replyToSessionId?: string;
  contentType?: string;
  /** Application properties: strings, numbers, booleans; timestamps as ISO-8601 strings. */
  properties: Record<string, unknown>;
  /**
   * Each application property's AMQP type, where known (MessageDto.propertyTypes):
   * it tells an integer from a double (division) and a timestamp from a string.
   */
  propertyTypes?: Record<string, PropertyType>;
}

/** 'unknown': the filter uses something we can't evaluate with certainty. */
export type RuleMatch = 'yes' | 'no' | 'unknown';

/** Whether a rule's filter selects the message. Never throws. */
export function filterMatches(filter: RuleFilter, message: RuleMessage): RuleMatch {
  try {
    return filter.type === 'sql' ? sqlMatches(filter.sqlExpression, message) : correlationMatches(filter, message);
  } catch {
    // CannotTell, or anything unexpected in a filter or a message.
    return 'unknown';
  }
}

/**
 * Whether a subscription with these rules receives the message: 'yes' when
 * one rule matches; 'no' when every rule says no (and when it has no rule);
 * 'unknown' otherwise. Actions don't change whether it is received.
 */
export function subscriptionReceives(rules: RuleInfo[], message: RuleMessage): RuleMatch {
  let unknown = false;
  for (const rule of rules) {
    const match = filterMatches(rule.filter, message);
    if (match === 'yes') return 'yes';
    if (match === 'unknown') unknown = true;
  }
  return unknown ? 'unknown' : 'no';
}

/** Thrown where the broker's answer can't be told: the whole filter is then 'unknown'. */
class CannotTell extends Error {}

type SystemField =
  | 'messageId'
  | 'correlationId'
  | 'subject'
  | 'to'
  | 'replyTo'
  | 'sessionId'
  | 'replyToSessionId'
  | 'contentType';

/** An application property as found on the message. */
interface Property {
  value: unknown;
  type?: PropertyType;
}

/** The application properties named `name`, ignoring case. */
function propertiesNamed(name: string, message: RuleMessage): Property[] {
  const wanted = name.toUpperCase();
  return Object.entries(message.properties)
    .filter(([key, value]) => value !== undefined && key.toUpperCase() === wanted)
    .map(([key, value]) => ({ value, type: typeOf(message, key) }));
}

function typeOf(message: RuleMessage, key: string): PropertyType | undefined {
  const types = message.propertyTypes;
  return types && Object.hasOwn(types, key) ? types[key] : undefined;
}

// Correlation filters: every condition set must hold, values compared exactly
// (strings with their case, as documented).

type CorrelationFilter = Extract<RuleFilter, { type: 'correlation' }>;

const CORRELATION_FIELDS: readonly SystemField[] = [
  'correlationId',
  'messageId',
  'to',
  'replyTo',
  'subject',
  'sessionId',
  'replyToSessionId',
  'contentType',
];

function correlationMatches(filter: CorrelationFilter, message: RuleMessage): RuleMatch {
  let conditions = 0;
  let unsure = false;
  for (const field of CORRELATION_FIELDS) {
    const wanted = filter[field];
    if (wanted === undefined) continue;
    conditions++;
    const actual = message[field];
    if (actual === wanted) continue;
    // An empty value may stand for "not set" on the broker's side.
    if (wanted === '' && actual === undefined) unsure = true;
    else return 'no';
  }
  for (const [name, wanted] of Object.entries(filter.applicationProperties ?? {})) {
    conditions++;
    const match = correlationProperty(name, wanted, message);
    if (match === 'no') return 'no';
    if (match === 'unknown') unsure = true;
  }
  // A filter with no condition: what the broker makes of it isn't documented.
  if (conditions === 0) return 'unknown';
  return unsure ? 'unknown' : 'yes';
}

/**
 * One application property condition. Whether correlation filters match
 * property names with their case isn't documented: the answer must be the
 * same both ways (the exact name, or any property named alike).
 */
function correlationProperty(name: string, wanted: string | number | boolean, message: RuleMessage): RuleMatch {
  const own = Object.hasOwn(message.properties, name) ? message.properties[name] : undefined;
  const sameCase = own === undefined ? undefined : { value: own, type: typeOf(message, name) };
  const anyCase = propertiesNamed(name, message);
  const candidates = [sameCase, ...(anyCase.length > 0 ? anyCase : [undefined])];
  const outcomes = new Set(candidates.map((property) => correlationEquals(wanted, property)));
  return outcomes.size === 1 ? [...outcomes][0] : 'unknown';
}

/** A filter value against a property (undefined: the message has none). Types must match. */
function correlationEquals(wanted: string | number | boolean, property: Property | undefined): RuleMatch {
  if (property === undefined || property.value === null) return 'no';
  // A timestamp against a string or a number: how the broker compares them isn't known.
  if (property.type === 'datetime') return 'unknown';
  const { value } = property;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value === wanted ? 'yes' : 'no';
  }
  return 'unknown';
}

// SQL filters, a subset of SQL-92 (learn.microsoft.com/azure/service-bus-messaging/
// service-bus-messaging-sql-filter). A predicate's value is the set of truth
// values the broker may give it: one when certain, several where the docs leave
// a choice (a null under SQL or C# rules, LIKE and case). What the broker may
// fail on (types it can't compare, an integer division by zero, a function)
// makes the whole filter unknown: a failing filter can send the message to the
// subscription's dead-letter queue.

const T = 1;
const F = 2;
/** SQL's unknown: neither true nor false; a filter that ends unknown doesn't select. */
const U = 4;
type Truths = number;
const TRUTH_VALUES = [T, F, U];

const truth = (b: boolean): Truths => (b ? T : F);

function not(a: Truths): Truths {
  return (a & T ? F : 0) | (a & F ? T : 0) | (a & U);
}

function and(a: Truths, b: Truths): Truths {
  return combine(a, b, (x, y) => (x === F || y === F ? F : x === U || y === U ? U : T));
}

function or(a: Truths, b: Truths): Truths {
  return combine(a, b, (x, y) => (x === T || y === T ? T : x === U || y === U ? U : F));
}

/** Applies a three-valued operator to every pair of possible values. */
function combine(a: Truths, b: Truths, op: (x: number, y: number) => number): Truths {
  let result = 0;
  for (const x of TRUTH_VALUES) {
    if (!(a & x)) continue;
    for (const y of TRUTH_VALUES) if (b & y) result |= op(x, y);
  }
  return result;
}

/**
 * Integer constants are Int64 and decimal ones double on the broker, where
 * integer division truncates. A property's integer may be either when its
 * type isn't known.
 */
type NumberKind = 'int' | 'double' | 'either';

type Value =
  | { t: 'string'; v: string }
  | { t: 'number'; v: number; kind: NumberKind }
  | { t: 'boolean'; v: boolean }
  /** NULL, a property whose value is null, a system property not set. */
  | { t: 'null' }
  /** A user property the message doesn't have: SQL's unknown. */
  | { t: 'unknown' };

const NULL: Value = { t: 'null' };
const UNKNOWN: Value = { t: 'unknown' };

type CompareOp = '=' | '<>' | '!=' | '>' | '>=' | '<' | '<=';
type ArithmeticOp = '+' | '-' | '*' | '/' | '%';

const COMPARE_OPS: readonly CompareOp[] = ['=', '<>', '!=', '>', '>=', '<', '<='];
const ADDITIVE_OPS = ['+', '-'] as const;
const MULTIPLICATIVE_OPS = ['*', '/', '%'] as const;

interface PropertyRef {
  scope: 'sys' | 'user';
  name: string;
}

type Node =
  | { k: 'or' | 'and'; left: Node; right: Node }
  | { k: 'not'; operand: Node }
  | { k: 'compare'; op: CompareOp; left: Node; right: Node }
  | { k: 'isNull'; property: PropertyRef; negated: boolean }
  | { k: 'in'; operand: Node; list: Node[]; negated: boolean }
  | { k: 'like'; operand: Node; pattern: Node; escape?: Node; negated: boolean }
  | { k: 'exists'; property: PropertyRef }
  | { k: 'arithmetic'; op: ArithmeticOp; left: Node; right: Node }
  | { k: 'sign'; op: '+' | '-'; operand: Node }
  | { k: 'constant'; value: Value }
  | { k: 'property'; property: PropertyRef };

const PREDICATES: ReadonlySet<Node['k']> = new Set<Node['k']>(['or', 'and', 'not', 'compare', 'isNull', 'in', 'like', 'exists']);

/** System properties a filter may name (`sys.` names ignore case), as the message gives them. */
const SYSTEM_PROPERTIES = new Map<string, SystemField>([
  ['messageid', 'messageId'],
  ['correlationid', 'correlationId'],
  ['label', 'subject'],
  ['to', 'to'],
  ['replyto', 'replyTo'],
  ['sessionid', 'sessionId'],
  ['replytosessionid', 'replyToSessionId'],
  ['contenttype', 'contentType'],
]);

/** Parsed expressions, as a dialog evaluates the same few for many messages. */
const parsed = new Map<string, Node | null>();

function sqlMatches(expression: string, message: RuleMessage): RuleMatch {
  let node = parsed.get(expression);
  if (node === undefined) {
    try {
      node = new Parser(tokenize(expression)).parse();
    } catch {
      node = null;
    }
    if (parsed.size >= 256) parsed.clear();
    parsed.set(expression, node);
  }
  if (node === null) return 'unknown';
  const truths = evaluate(node, message);
  if (truths === T) return 'yes';
  return truths & T ? 'unknown' : 'no';
}

type Token =
  | { k: 'number'; text: string }
  | { k: 'string'; value: string }
  // delimited: written [like this] or "like this", so never a keyword or a scope.
  | { k: 'name'; name: string; delimited: boolean }
  | { k: 'keyword'; word: string }
  | { k: 'symbol'; symbol: string }
  | { k: 'end' };

const KEYWORDS = new Set(['AND', 'OR', 'NOT', 'IN', 'LIKE', 'ESCAPE', 'IS', 'NULL', 'EXISTS', 'TRUE', 'FALSE']);
// Two-character symbols first.
const SYMBOLS = ['<>', '!=', '>=', '<=', '=', '<', '>', '+', '-', '*', '/', '%', '(', ')', ',', '.'];
const NAME = /\p{L}[\p{L}\p{Nd}_]*/uy;
const NUMBER = /\d+(?:\.\d*)?(?:[eE][+-]?\d+)?/y;

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === "'" || c === '[' || c === '"') {
      const [value, end] = enclosed(text, i, c === '[' ? ']' : c);
      tokens.push(c === "'" ? { k: 'string', value } : { k: 'name', name: value, delimited: true });
      i = end;
      continue;
    }
    const word = sticky(NAME, text, i);
    if (word !== undefined) {
      const upper = word.toUpperCase();
      tokens.push(KEYWORDS.has(upper) ? { k: 'keyword', word: upper } : { k: 'name', name: word, delimited: false });
      i += word.length;
      continue;
    }
    const number = sticky(NUMBER, text, i);
    if (number !== undefined) {
      tokens.push({ k: 'number', text: number });
      i += number.length;
      continue;
    }
    const symbol = SYMBOLS.find((s) => text.startsWith(s, i));
    // Anything else (a parameter @p, a comment, a semicolon) isn't read.
    if (symbol === undefined) throw new CannotTell();
    tokens.push({ k: 'symbol', symbol });
    i += symbol.length;
  }
  tokens.push({ k: 'end' });
  return tokens;
}

function sticky(re: RegExp, text: string, at: number): string | undefined {
  re.lastIndex = at;
  return re.exec(text)?.[0];
}

/** The text enclosed from `start` to `close`, a doubled `close` standing for itself; and the index after it. */
function enclosed(text: string, start: number, close: string): [string, number] {
  let value = '';
  let i = start + 1;
  for (;;) {
    const end = text.indexOf(close, i);
    if (end < 0) throw new CannotTell();
    value += text.slice(i, end);
    if (text[end + 1] !== close) return [value, end + 1];
    value += close;
    i = end + 2;
  }
}

/**
 * Precedence, lowest first: OR, AND, NOT, comparisons (=, IS NULL, IN, LIKE),
 * + -, * / %, unary + -. Predicates and expressions share one grammar so that
 * parentheses can hold either; their places are checked as they're built.
 */
class Parser {
  private pos = 0;

  constructor(private readonly tokens: Token[]) {}

  parse(): Node {
    const node = predicate(this.or());
    if (this.peek().k !== 'end') throw new CannotTell();
    return node;
  }

  private or(): Node {
    let left = this.and();
    while (this.keyword('OR')) left = { k: 'or', left: predicate(left), right: predicate(this.and()) };
    return left;
  }

  private and(): Node {
    let left = this.not();
    while (this.keyword('AND')) left = { k: 'and', left: predicate(left), right: predicate(this.not()) };
    return left;
  }

  private not(): Node {
    if (this.keyword('NOT')) return { k: 'not', operand: predicate(this.not()) };
    return this.comparison();
  }

  private comparison(): Node {
    const left = this.additive();
    const op = this.take(COMPARE_OPS);
    if (op !== undefined) return { k: 'compare', op, left: expression(left), right: expression(this.additive()) };
    if (this.keyword('IS')) {
      const negated = this.keyword('NOT');
      this.expectKeyword('NULL');
      if (left.k !== 'property') throw new CannotTell();
      return { k: 'isNull', property: left.property, negated };
    }
    const negated = this.isKeyword('NOT') && (this.isKeyword('IN', 1) || this.isKeyword('LIKE', 1));
    if (negated) this.pos++;
    if (this.keyword('IN')) {
      this.expect('(');
      const list = [expression(this.additive())];
      while (this.take([','])) list.push(expression(this.additive()));
      this.expect(')');
      return { k: 'in', operand: expression(left), list, negated };
    }
    if (this.keyword('LIKE')) {
      const pattern = expression(this.additive());
      const escape = this.keyword('ESCAPE') ? expression(this.additive()) : undefined;
      return { k: 'like', operand: expression(left), pattern, escape, negated };
    }
    return left;
  }

  private additive(): Node {
    let left = this.multiplicative();
    for (let op = this.take(ADDITIVE_OPS); op !== undefined; op = this.take(ADDITIVE_OPS)) {
      left = { k: 'arithmetic', op, left: expression(left), right: expression(this.multiplicative()) };
    }
    return left;
  }

  private multiplicative(): Node {
    let left = this.unary();
    for (let op = this.take(MULTIPLICATIVE_OPS); op !== undefined; op = this.take(MULTIPLICATIVE_OPS)) {
      left = { k: 'arithmetic', op, left: expression(left), right: expression(this.unary()) };
    }
    return left;
  }

  private unary(): Node {
    const op = this.take(ADDITIVE_OPS);
    if (op !== undefined) return { k: 'sign', op, operand: expression(this.unary()) };
    return this.primary();
  }

  private primary(): Node {
    const t = this.next();
    if (t.k === 'number') return { k: 'constant', value: numberConstant(t.text) };
    if (t.k === 'string') return { k: 'constant', value: { t: 'string', v: t.value } };
    if (t.k === 'name') return { k: 'property', property: this.propertyFrom(t) };
    if (t.k === 'keyword') {
      if (t.word === 'TRUE' || t.word === 'FALSE') return { k: 'constant', value: { t: 'boolean', v: t.word === 'TRUE' } };
      if (t.word === 'NULL') return { k: 'constant', value: NULL };
      if (t.word === 'EXISTS') {
        this.expect('(');
        const name = this.next();
        if (name.k !== 'name') throw new CannotTell();
        const property = this.propertyFrom(name);
        this.expect(')');
        return { k: 'exists', property };
      }
    }
    if (t.k === 'symbol' && t.symbol === '(') {
      const inner = this.or();
      this.expect(')');
      return inner;
    }
    throw new CannotTell();
  }

  /** `name`, `[name]`, `sys.Name` or `user.name`. */
  private propertyFrom(t: Extract<Token, { k: 'name' }>): PropertyRef {
    if (!t.delimited && this.isSymbol('.')) {
      const scope = t.name.toLowerCase();
      if (scope !== 'sys' && scope !== 'user') throw new CannotTell();
      this.pos++;
      const name = this.next();
      if (name.k !== 'name') throw new CannotTell();
      return { scope, name: name.name };
    }
    // A function (newid(), property(…), p(…)) isn't evaluated.
    if (!t.delimited && this.isSymbol('(')) throw new CannotTell();
    return { scope: 'user', name: t.name };
  }

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }

  private next(): Token {
    const t = this.peek();
    if (t.k !== 'end') this.pos++;
    return t;
  }

  private isKeyword(word: string, offset = 0): boolean {
    const t = this.peek(offset);
    return t.k === 'keyword' && t.word === word;
  }

  private isSymbol(symbol: string): boolean {
    const t = this.peek();
    return t.k === 'symbol' && t.symbol === symbol;
  }

  /** Takes the next token if it is this keyword. */
  private keyword(word: string): boolean {
    if (!this.isKeyword(word)) return false;
    this.pos++;
    return true;
  }

  private expectKeyword(word: string): void {
    if (!this.keyword(word)) throw new CannotTell();
  }

  /** Takes the next token if it is one of these symbols. */
  private take<S extends string>(symbols: readonly S[]): S | undefined {
    const t = this.peek();
    const symbol = t.k === 'symbol' ? symbols.find((s) => s === t.symbol) : undefined;
    if (symbol !== undefined) this.pos++;
    return symbol;
  }

  private expect(symbol: string): void {
    if (this.take([symbol]) === undefined) throw new CannotTell();
  }
}

function predicate(node: Node): Node {
  if (!PREDICATES.has(node.k)) throw new CannotTell();
  return node;
}

function expression(node: Node): Node {
  if (PREDICATES.has(node.k)) throw new CannotTell();
  return node;
}

function numberConstant(text: string): Value {
  const v = Number(text);
  const integer = /^\d+$/.test(text);
  // Past 2^53 a double rounds the broker's Int64.
  if (integer ? !Number.isSafeInteger(v) : !Number.isFinite(v)) throw new CannotTell();
  return { t: 'number', v, kind: integer ? 'int' : 'double' };
}

function evaluate(node: Node, message: RuleMessage): Truths {
  switch (node.k) {
    case 'or':
      return or(evaluate(node.left, message), evaluate(node.right, message));
    case 'and':
      return and(evaluate(node.left, message), evaluate(node.right, message));
    case 'not':
      return not(evaluate(node.operand, message));
    case 'compare':
      return compare(node.op, value(node.left, message), value(node.right, message));
    case 'isNull': {
      const found = lookup(node.property, message);
      const isNull = truth(found === undefined || found.value === null);
      return node.negated ? not(isNull) : isNull;
    }
    case 'exists': {
      const found = lookup(node.property, message);
      if (found === undefined) return node.property.scope === 'sys' ? T | F : F;
      // Whether a property whose value is null exists isn't documented.
      return found.value === null ? T | F : T;
    }
    case 'in': {
      const operand = value(node.operand, message);
      const items = node.list.map((item) => value(item, message));
      let result: Truths = F;
      if (operand.t === 'unknown') result = U;
      else for (const item of items) result = or(result, compare('=', operand, item));
      return node.negated ? not(result) : result;
    }
    case 'like': {
      const operand = value(node.operand, message);
      const pattern = value(node.pattern, message);
      const escape = node.escape && value(node.escape, message);
      const result =
        operand.t === 'unknown' || pattern.t === 'unknown' || escape?.t === 'unknown' ? U : like(operand, pattern, escape);
      return node.negated ? not(result) : result;
    }
    default:
      throw new CannotTell();
  }
}

function value(node: Node, message: RuleMessage): Value {
  switch (node.k) {
    case 'constant':
      return node.value;
    case 'property': {
      const found = lookup(node.property, message);
      if (found === undefined) return node.property.scope === 'sys' ? NULL : UNKNOWN;
      return propertyValue(found);
    }
    case 'sign': {
      const operand = value(node.operand, message);
      if (operand.t === 'unknown' || operand.t === 'null') return operand;
      if (operand.t !== 'number') throw new CannotTell();
      return node.op === '-' ? { ...operand, v: -operand.v } : operand;
    }
    case 'arithmetic':
      return arithmetic(node.op, value(node.left, message), value(node.right, message));
    default:
      throw new CannotTell();
  }
}

/** A property of the message; undefined when it has none (or a system property isn't set). */
function lookup(ref: PropertyRef, message: RuleMessage): Property | undefined {
  if (ref.scope === 'sys') {
    // Other system properties (EnqueuedTimeUtc, Size, DeliveryCount…) change on a new send or aren't known here.
    const field = SYSTEM_PROPERTIES.get(ref.name.toLowerCase());
    if (field === undefined) throw new CannotTell();
    const v = message[field];
    return v === undefined ? undefined : { value: v };
  }
  // Property names ignore case: two names alike are ambiguous unless their values agree.
  const [first, ...others] = propertiesNamed(ref.name, message);
  if (first === undefined) return undefined;
  if (others.some((p) => p.value !== first.value || p.type !== first.type)) throw new CannotTell();
  return first;
}

function propertyValue({ value, type }: Property): Value {
  if (value === null) return NULL;
  // A timestamp: the broker compares it as a date, which no filter constant is.
  if (type === 'datetime') throw new CannotTell();
  if (typeof value === 'string') return { t: 'string', v: value };
  if (typeof value === 'boolean') return { t: 'boolean', v: value };
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (!Number.isInteger(value)) return { t: 'number', v: value, kind: 'double' };
    // Past 2^53 the value read is already rounded.
    if (!Number.isSafeInteger(value)) throw new CannotTell();
    const kind = type === 'double' ? 'double' : type === 'int' || type === 'long' ? 'int' : 'either';
    return { t: 'number', v: value, kind };
  }
  throw new CannotTell();
}

function compare(op: CompareOp, a: Value, b: Value): Truths {
  if (a.t === 'unknown' || b.t === 'unknown') return U;
  const ordering = op !== '=' && op !== '<>' && op !== '!=';
  if (a.t === 'null' || b.t === 'null') {
    if (ordering && (a.t === 'string' || a.t === 'boolean' || b.t === 'string' || b.t === 'boolean')) throw new CannotTell();
    // SQL makes it unknown; C#, which the broker follows "whenever possible", has NULL = NULL and NULL <> 'x'.
    const equal = a.t === b.t;
    if (op === '=') return truth(equal) | U;
    if (!ordering) return truth(!equal) | U;
    return F | U;
  }
  if (a.t === 'number' && b.t === 'number') return truth(compareNumbers(op, a.v, b.v));
  // Strings and booleans have equality only (C# orders neither); other pairs need a conversion we can't be sure of.
  if (!ordering && ((a.t === 'string' && b.t === 'string') || (a.t === 'boolean' && b.t === 'boolean'))) {
    return truth((a.v === b.v) === (op === '='));
  }
  throw new CannotTell();
}

function compareNumbers(op: CompareOp, x: number, y: number): boolean {
  switch (op) {
    case '=':
      return x === y;
    case '<>':
    case '!=':
      return x !== y;
    case '>':
      return x > y;
    case '>=':
      return x >= y;
    case '<':
      return x < y;
    case '<=':
      return x <= y;
  }
}

function arithmetic(op: ArithmeticOp, a: Value, b: Value): Value {
  if (a.t === 'unknown' || b.t === 'unknown') return UNKNOWN;
  // Strings (C# would concatenate them with +) and booleans aren't arithmetic here.
  if (a.t === 'string' || a.t === 'boolean' || b.t === 'string' || b.t === 'boolean') throw new CannotTell();
  if (a.t === 'null' || b.t === 'null') return NULL;
  const kind: NumberKind = a.kind === 'double' || b.kind === 'double' ? 'double' : a.kind === 'int' && b.kind === 'int' ? 'int' : 'either';
  // Integer division and remainder by zero fail.
  if ((op === '/' || op === '%') && b.v === 0) throw new CannotTell();
  let v: number;
  switch (op) {
    case '+':
      v = a.v + b.v;
      break;
    case '-':
      v = a.v - b.v;
      break;
    case '*':
      v = a.v * b.v;
      break;
    case '%':
      v = a.v % b.v;
      break;
    case '/': {
      const real = a.v / b.v;
      const whole = Math.trunc(real);
      // Integer division truncates: with an integer of unknown type, only a result that's the same both ways is sure.
      if (kind === 'either' && real !== whole) throw new CannotTell();
      v = kind === 'int' ? whole : real;
      break;
    }
  }
  if (!Number.isFinite(v) || (kind !== 'double' && !Number.isSafeInteger(v))) throw new CannotTell();
  return { t: 'number', v, kind };
}

type LikePart = { k: 'many' } | { k: 'one' } | { k: 'char'; c: string };

function like(operand: Value, pattern: Value, escape: Value | undefined): Truths {
  if (pattern.t !== 'string') throw new CannotTell();
  let escapeChar: string | undefined;
  if (escape !== undefined) {
    if (escape.t !== 'string' || escape.v.length !== 1 || escape.v === '%' || escape.v === '_') throw new CannotTell();
    escapeChar = escape.v;
  }
  const parts = likeParts(pattern.v, escapeChar);
  if (operand.t === 'null') return F | U;
  if (operand.t !== 'string') throw new CannotTell();
  const exact = likeMatches(parts, operand.v, false);
  // Undocumented: whether LIKE ignores case, and whether % and _ take a line
  // break or half a surrogate pair. Sure only when the answer is the same.
  const unsure =
    likeMatches(parts, operand.v, true) !== exact ||
    (parts.some((p) => p.k !== 'char') && /[\n\uD800-\uDFFF]/.test(operand.v));
  return unsure ? T | F : truth(exact);
}

/** % any text, _ any one character; `escape` makes the next one plain. */
function likeParts(pattern: string, escape: string | undefined): LikePart[] {
  const parts: LikePart[] = [];
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === escape) {
      const next = pattern.charAt(i + 1);
      // Escaping anything else (or nothing, at the end) isn't documented.
      if (next !== '%' && next !== '_' && next !== '[' && next !== escape) throw new CannotTell();
      parts.push({ k: 'char', c: next });
      i++;
    } else if (c === '%') {
      parts.push({ k: 'many' });
    } else if (c === '_') {
      parts.push({ k: 'one' });
    } else if (c === '[') {
      // Could open a character class, as in T-SQL: not documented.
      throw new CannotTell();
    } else {
      parts.push({ k: 'char', c });
    }
  }
  return parts;
}

/** Wildcard matching: on a mismatch, the last % takes one more character and the rest is tried again. */
function likeMatches(parts: LikePart[], text: string, ignoreCase: boolean): boolean {
  const same = (a: string, b: string) =>
    a === b || (ignoreCase && (a.toUpperCase() === b.toUpperCase() || a.toLowerCase() === b.toLowerCase()));
  let p = 0;
  let t = 0;
  let star = -1;
  let resume = 0;
  while (t < text.length) {
    const part = p < parts.length ? parts[p] : undefined;
    if (part !== undefined && (part.k === 'one' || (part.k === 'char' && same(part.c, text[t])))) {
      p++;
      t++;
    } else if (part?.k === 'many') {
      star = p++;
      resume = t;
    } else if (star >= 0) {
      p = star + 1;
      t = ++resume;
    } else {
      return false;
    }
  }
  while (p < parts.length && parts[p].k === 'many') p++;
  return p === parts.length;
}
