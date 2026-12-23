import { count } from '../../lib/words.js';
// Form engine: the shape of a form definition and the pure functions that evaluate one
// (show/hide, skip logic, validation, calculated fields, scoring, interpretation bands,
// alerts, early stops, prefill, write-back, print payload, version compare).
//
// THIS FILE HAS NO SERVER IMPORTS ON PURPOSE. The web app evaluates forms live with the same
// code: copy this file to web/ unchanged. Keep it free of Node, database and platform imports.

export type Lang = 'en' | 'es';
/** Text shown to people. A plain string is English; an object carries language variants. */
export type LText = string | { en: string; es?: string };

export const tr = (text: LText | undefined | null, lang: Lang = 'en'): string =>
  text == null ? '' : typeof text === 'string' ? text : (text[lang] ?? text.en);

export const fieldTypes = [
  'short_text', 'long_text', 'number', 'date', 'time', 'single_choice', 'multi_choice', 'dropdown', 'yes_no',
  'scale', 'matrix', 'table', 'signature', 'file', 'calculated', 'score', 'heading', 'instructions', 'lookup',
  'address', 'phone', 'email',
] as const;
export type FormFieldType = (typeof fieldTypes)[number];

export type ConditionOp = 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'not_in' | 'contains' | 'answered' | 'not_answered';
export type Condition =
  | { field: string; op: ConditionOp; value?: unknown }
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition };

export interface FormOption { value: string | number; label: LText; score?: number; /** Choosing this clears the other choices (for "None of the above"). */ exclusive?: boolean }

export interface FieldValidation {
  min?: number; max?: number; integer?: boolean; decimals?: number;
  minLength?: number; maxLength?: number; pattern?: string; patternMessage?: LText;
  notFuture?: boolean; notPast?: boolean; minDate?: string; maxDate?: string;
  /** Date must be on or after the date in another field. */
  notBeforeField?: string;
  minSelected?: number; maxSelected?: number; minRows?: number; maxRows?: number;
  maxFiles?: number; maxFileMb?: number; fileTypes?: string[];
}

export interface FormField {
  key: string;
  type: FormFieldType;
  label: LText;
  /** Item number as printed on a standard form, e.g. "10a". */
  number?: string;
  help?: LText;
  /** Note printed with the question on the official form (shown to staff, kept with the wording). */
  note?: LText;
  placeholder?: LText;
  required?: boolean;
  requiredIf?: Condition;
  showIf?: Condition;
  readOnly?: boolean;
  /** Answer hidden from people without access to sensitive information. */
  sensitive?: boolean;
  default?: unknown;
  options?: FormOption[];
  /** Points for yes/no answers (default yes 1, no 0 when the field is used in a score). */
  scoreMap?: Record<string, number>;
  /** scale: lowest and highest value and their captions. */
  scale?: { min: number; max: number; step?: number; minLabel?: LText; maxLabel?: LText };
  /** matrix: one row per statement, all answered with the same options. */
  rows?: Array<{ key: string; label: LText; number?: string }>;
  /** table (repeating group): the columns of each row. */
  columns?: FormField[];
  /** calculated: expression over other answers, e.g. "round(weight_lb / (height_in * height_in) * 703, 1)". */
  formula?: string;
  /** score: key of the score (see FormDefinition.scoring) this field displays. */
  score?: string;
  /** lookup: record type to search (member, organization, contact, user, diagnosis, medication). */
  lookup?: { object: string; filters?: Array<{ field: string; op: string; value: unknown }> };
  validation?: FieldValidation;
  /** Display hint for the page: number of columns this field spans, or "matrix" to render a run of same-option questions as a grid. */
  layout?: { span?: 1 | 2 | 3 | 4; group?: string };
  /** The wording is not loaded (licence or official form text still to be added). The form cannot be published for use while any field has this. */
  wordingPending?: boolean;
}

export interface FormSection { key: string; title?: LText; description?: LText; showIf?: Condition; collapsible?: boolean; fields: FormField[] }
export interface FormPage { key: string; title?: LText; showIf?: Condition; sections: FormSection[] }

export type Severity = 'none' | 'low' | 'moderate' | 'high' | 'critical';
export interface ScoreBand {
  min: number; max: number; label: LText; severity?: Severity; color?: string; guidance?: LText;
  /** Band applies only when this is true (for thresholds that differ by sex or age). */
  when?: Condition;
  /** Machine-readable result, e.g. "refer_mcp". */
  result?: string;
}
export interface ScoreDef {
  key: string; label: LText;
  method: 'sum' | 'count' | 'mean' | 'formula';
  /** Field keys (or "matrixField.rowKey") that feed the score. */
  items?: string[];
  /** Items whose points are reversed (highest option becomes lowest). */
  reverse?: string[];
  weights?: Record<string, number>;
  formula?: string;
  /** count: the answer values that count as one point. */
  countValues?: unknown[];
  max?: number;
  bands?: ScoreBand[];
  /** The tool's own rule says that an unanswered or refused question scores 0 (DHCS 8765). Without it, open questions leave the range open. */
  openIsZero?: boolean;
}

export interface TaskTemplate {
  subject: LText; priority?: 'low' | 'normal' | 'high' | 'urgent'; dueInHours?: number;
  /** Who gets the task. */
  assignTo?: 'author' | 'care_manager' | 'supervisor';
  type?: string;
}
export interface AlertRule {
  key: string; when: Condition; severity: Severity; message: LText;
  /** Flag recorded on the response and shown on the member's chart, e.g. "suicide_risk". */
  flag?: string;
  task?: TaskTemplate;
  /** Also tell the supervisor (neutral text, no clinical detail). */
  notifySupervisor?: boolean;
}
/** Ends the form early. A stopped form has no total score. */
export interface StopRule { key: string; when: Condition; outcome: string; message: LText; task?: TaskTemplate; severity?: Severity }
/** Skip logic: when true, jump to a page or end the form. */
export interface SkipRule { key: string; when: Condition; action: 'goto_page' | 'end'; fromPage?: string; target?: string }
export interface CrossValidation { key: string; when: Condition; message: LText; level: 'error' | 'warning'; fields?: string[] }

export interface PrefillMap { field: string; /** e.g. "member.first_name", "episode.number", "staff.name", "agency.name", "today". */ source: string; /** Staff can change the prefilled value. */ editable?: boolean }
export interface WritebackMap {
  field: string; /** e.g. "member.phone". */ target: string;
  /** overwrite: replace. if_empty: only when the record has no value. review: never automatic, listed for a person to accept. */
  mode: 'overwrite' | 'if_empty' | 'review';
}

export interface FormLicense {
  status: 'public_domain' | 'free_with_attribution' | 'permission_needed' | 'government_form' | 'agency_owned' | 'not_recorded';
  holder?: string; attribution?: string; terms?: string;
  /** A person must confirm the terms before the form is used with members. */
  confirmBeforeUse?: boolean;
}

export interface FormDefinition {
  schema: 1;
  key: string;
  title: LText;
  description?: LText;
  instructions?: LText;
  languages: Lang[];
  pages: FormPage[];
  scoring?: ScoreDef[];
  alerts?: AlertRule[];
  stops?: StopRule[];
  skips?: SkipRule[];
  validations?: CrossValidation[];
  prefill?: PrefillMap[];
  writeback?: WritebackMap[];
  settings?: {
    whoMayFill?: Array<'staff' | 'member'>;
    requireSignature?: boolean;
    /** Wording, order and scoring come from an outside standard and must not be changed. */
    lockedContent?: boolean;
    /** Marks every screen and output "NOT FOR REFERRAL" until the agency records that its plan designated it. */
    practiceModeSetting?: string;
    /** Completing this form is not an assessment (printed on the result). */
    resultNote?: LText;
    /** A level-of-care tool: the named range of its first score is the recommended level, which a clinician may replace with a reason. */
    levelOfCare?: boolean;
  };
  source?: { name: string; edition?: string; url?: string; note?: string };
  license?: FormLicense;
}

export type Answers = Record<string, unknown>;
export interface EvalContext {
  /** Values from the member, episode, staff and agency used by prefill and by conditions as "$ctx.member.sex_at_birth". */
  ctx?: Record<string, unknown>;
  /** Today's date (YYYY-MM-DD) in the agency's time zone. Passed in so evaluation stays pure. */
  today?: string;
  lang?: Lang;
}

// ---------------------------------------------------------------------------------------------
// Walking a definition
// ---------------------------------------------------------------------------------------------

export function allFields(def: FormDefinition): FormField[] {
  return def.pages.flatMap((p) => p.sections.flatMap((s) => s.fields));
}
export function fieldMap(def: FormDefinition): Map<string, FormField> {
  return new Map(allFields(def).map((f) => [f.key, f]));
}
const inputTypes = new Set<FormFieldType>(['short_text', 'long_text', 'number', 'date', 'time', 'single_choice', 'multi_choice', 'dropdown', 'yes_no', 'scale', 'matrix', 'table', 'signature', 'file', 'lookup', 'address', 'phone', 'email']);
export const isInput = (field: FormField) => inputTypes.has(field.type);

export function isEmpty(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.values(value as object).every((v) => isEmpty(v));
  return false;
}

/** yes/no answers are stored as "yes" / "no"; booleans from older clients are accepted. */
export const normalizeYesNo = (value: unknown): unknown => (value === true ? 'yes' : value === false ? 'no' : typeof value === 'string' ? value.toLowerCase() : value);

// ---------------------------------------------------------------------------------------------
// Looking up values: answers, "$score.<key>", "$ctx.<path>", "matrixField.rowKey"
// ---------------------------------------------------------------------------------------------

interface Scope { answers: Answers; scores: Record<string, ScoreResult>; ctx: Record<string, unknown>; today: string }

function dig(source: unknown, path: string[]): unknown {
  let current: unknown = source;
  for (const part of path) {
    if (current === null || current === undefined || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export function lookupValue(path: string, scope: Scope): unknown {
  if (path === 'today' || path === '$today') return scope.today;
  if (path.startsWith('$score.')) {
    const [key, prop] = path.slice(7).split('.');
    const score = scope.scores[key ?? ''];
    if (!score) return undefined;
    return prop === 'band' ? score.band : prop === 'severity' ? score.severity : prop === 'result' ? score.result : score.value;
  }
  if (path.startsWith('$ctx.')) return dig(scope.ctx, path.slice(5).split('.'));
  if (path in scope.answers) return scope.answers[path];
  const parts = path.split('.');
  return parts.length > 1 ? dig(scope.answers, parts) : undefined;
}

const comparable = (value: unknown): unknown => {
  const v = normalizeYesNo(value);
  if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v)) && !/^\d{4}-\d{2}-\d{2}/.test(v)) return Number(v);
  return v;
};

export function testCondition(condition: Condition | undefined, scope: Scope): boolean {
  if (!condition) return true;
  if ('all' in condition) return condition.all.every((c) => testCondition(c, scope));
  if ('any' in condition) return condition.any.some((c) => testCondition(c, scope));
  if ('not' in condition) return !testCondition(condition.not, scope);
  const raw = lookupValue(condition.field, scope);
  const left = comparable(raw);
  const right = comparable(condition.value);
  switch (condition.op) {
    case 'answered': return !isEmpty(raw);
    case 'not_answered': return isEmpty(raw);
    case 'eq': return Array.isArray(raw) ? raw.map(comparable).includes(right) : left === right;
    case 'ne': return Array.isArray(raw) ? !raw.map(comparable).includes(right) : left !== right;
    case 'in': {
      const list = (Array.isArray(condition.value) ? condition.value : [condition.value]).map(comparable);
      return Array.isArray(raw) ? raw.map(comparable).some((v) => list.includes(v)) : list.includes(left);
    }
    case 'not_in': {
      const list = (Array.isArray(condition.value) ? condition.value : [condition.value]).map(comparable);
      return Array.isArray(raw) ? !raw.map(comparable).some((v) => list.includes(v)) : !list.includes(left);
    }
    case 'contains':
      if (Array.isArray(raw)) return raw.map(comparable).includes(right);
      return typeof raw === 'string' && raw.toLowerCase().includes(String(condition.value ?? '').toLowerCase());
    case 'gt': case 'gte': case 'lt': case 'lte': {
      if (isEmpty(raw) || left === undefined || right === undefined || left === null || right === null) return false;
      const a = left as number | string; const b = right as number | string;
      if (typeof a !== typeof b) return false;
      return condition.op === 'gt' ? a > b : condition.op === 'gte' ? a >= b : condition.op === 'lt' ? a < b : a <= b;
    }
    default: return false;
  }
}

/** Every field path a condition reads, for checking a definition and for drawing a logic map. */
export function conditionFields(condition: Condition | undefined): string[] {
  if (!condition) return [];
  if ('all' in condition) return condition.all.flatMap(conditionFields);
  if ('any' in condition) return condition.any.flatMap(conditionFields);
  if ('not' in condition) return conditionFields(condition.not);
  return [condition.field];
}

// ---------------------------------------------------------------------------------------------
// Formulas: a small, safe expression language (no eval). Numbers, text, field names, + - * / %,
// comparisons, && || !, a ? b : c, and functions.
// ---------------------------------------------------------------------------------------------

type Token = { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'id'; v: string } | { t: 'op'; v: string };

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (/\s/.test(ch)) { i++; continue; }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(source[i + 1] ?? ''))) {
      let j = i; while (j < source.length && /[0-9.]/.test(source[j]!)) j++;
      tokens.push({ t: 'num', v: Number(source.slice(i, j)) }); i = j; continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1; while (j < source.length && source[j] !== ch) j++;
      if (j >= source.length) throw new Error('Text in the formula is missing its closing quote.');
      tokens.push({ t: 'str', v: source.slice(i + 1, j) }); i = j + 1; continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i; while (j < source.length && /[A-Za-z0-9_$.]/.test(source[j]!)) j++;
      tokens.push({ t: 'id', v: source.slice(i, j) }); i = j; continue;
    }
    const two = source.slice(i, i + 2);
    if (['==', '!=', '>=', '<=', '&&', '||'].includes(two)) { tokens.push({ t: 'op', v: two }); i += 2; continue; }
    if ('+-*/%()<>!?:,'.includes(ch)) { tokens.push({ t: 'op', v: ch }); i++; continue; }
    throw new Error(`The formula has a character that is not allowed: ${ch}`);
  }
  return tokens;
}

type Node =
  | { k: 'num'; v: number } | { k: 'str'; v: string } | { k: 'ref'; v: string }
  | { k: 'un'; op: string; a: Node } | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'tern'; c: Node; a: Node; b: Node } | { k: 'call'; fn: string; args: Node[] };

const precedence: Record<string, number> = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };

export function parseFormula(source: string): Node {
  const tokens = tokenize(source);
  let pos = 0;
  const peek = () => tokens[pos];
  const isOp = (v: string) => { const tok = tokens[pos]; return tok?.t === 'op' && tok.v === v; };
  const expect = (v: string) => { if (!isOp(v)) throw new Error(`The formula is missing "${v}".`); pos++; };

  function primary(): Node {
    const tok = tokens[pos++];
    if (!tok) throw new Error('The formula ends too early.');
    if (tok.t === 'num') return { k: 'num', v: tok.v };
    if (tok.t === 'str') return { k: 'str', v: tok.v };
    if (tok.t === 'id') {
      if (isOp('(')) {
        pos++;
        const args: Node[] = [];
        if (!isOp(')')) { do { args.push(ternary()); } while (isOp(',') && ++pos); }
        expect(')');
        return { k: 'call', fn: tok.v.toLowerCase(), args };
      }
      if (tok.v === 'true') return { k: 'num', v: 1 };
      if (tok.v === 'false') return { k: 'num', v: 0 };
      return { k: 'ref', v: tok.v };
    }
    if (tok.v === '(') { const inner = ternary(); expect(')'); return inner; }
    if (tok.v === '-' || tok.v === '!') return { k: 'un', op: tok.v, a: unary() };
    throw new Error(`The formula has "${tok.v}" where a value was expected.`);
  }
  function unary(): Node {
    if (isOp('-') || isOp('!')) { const op = (tokens[pos++] as { v: string }).v; return { k: 'un', op, a: unary() }; }
    return primary();
  }
  function binary(min: number): Node {
    let left = unary();
    for (;;) {
      const tok = peek();
      if (!tok || tok.t !== 'op') break;
      const prec = precedence[tok.v];
      if (prec === undefined || prec < min) break;
      pos++;
      left = { k: 'bin', op: tok.v, a: left, b: binary(prec + 1) };
    }
    return left;
  }
  function ternary(): Node {
    const cond = binary(1);
    if (isOp('?')) { pos++; const a = ternary(); expect(':'); const b = ternary(); return { k: 'tern', c: cond, a, b }; }
    return cond;
  }
  const tree = ternary();
  if (pos < tokens.length) throw new Error('The formula has extra text at the end.');
  return tree;
}

export function formulaRefs(source: string): string[] {
  const out: string[] = [];
  const walk = (n: Node) => {
    if (n.k === 'ref') out.push(n.v);
    else if (n.k === 'un') walk(n.a);
    else if (n.k === 'bin') { walk(n.a); walk(n.b); }
    else if (n.k === 'tern') { walk(n.c); walk(n.a); walk(n.b); }
    else if (n.k === 'call') n.args.forEach(walk);
  };
  walk(parseFormula(source));
  return out;
}

const toNum = (value: unknown): number | null => {
  const v = normalizeYesNo(value);
  if (v === 'yes') return 1;
  if (v === 'no') return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
  return null;
};
const truthy = (value: unknown) => { const v = normalizeYesNo(value); return !(v === 0 || v === '' || v === null || v === undefined || v === false || v === 'no' || (Array.isArray(v) && !v.length)); };

const dayMs = 86_400_000;
const parseDay = (value: unknown): number | null => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
  const ms = Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10)));
  return Number.isNaN(ms) ? null : ms;
};
/** Whole years between two dates (age on a date). */
export function yearsBetween(from: string, to: string): number | null {
  if (parseDay(from) === null || parseDay(to) === null) return null;
  let years = Number(to.slice(0, 4)) - Number(from.slice(0, 4));
  if (to.slice(5, 10) < from.slice(5, 10)) years--;
  return years;
}
/** Whole months between two dates. */
export function monthsBetween(from: string, to: string): number | null {
  if (parseDay(from) === null || parseDay(to) === null) return null;
  let months = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
  if (to.slice(8, 10) < from.slice(8, 10)) months--;
  return months;
}

function run(node: Node, scope: Scope): unknown {
  switch (node.k) {
    case 'num': return node.v;
    case 'str': return node.v;
    case 'ref': return lookupValue(node.v, scope);
    case 'un': {
      const a = run(node.a, scope);
      if (node.op === '!') return truthy(a) ? 0 : 1;
      const n = toNum(a); return n === null ? null : -n;
    }
    case 'tern': return truthy(run(node.c, scope)) ? run(node.a, scope) : run(node.b, scope);
    case 'bin': {
      if (node.op === '&&') return truthy(run(node.a, scope)) && truthy(run(node.b, scope)) ? 1 : 0;
      if (node.op === '||') return truthy(run(node.a, scope)) || truthy(run(node.b, scope)) ? 1 : 0;
      const a = run(node.a, scope); const b = run(node.b, scope);
      if (node.op === '==' || node.op === '!=') {
        const same = comparable(a) === comparable(b) || (isEmpty(a) && isEmpty(b));
        return (node.op === '==') === same ? 1 : 0;
      }
      if (['<', '>', '<=', '>='].includes(node.op)) {
        const x = comparable(a); const y = comparable(b);
        if (isEmpty(x) || isEmpty(y) || typeof x !== typeof y) return 0;
        const l = x as number | string; const r = y as number | string;
        return (node.op === '<' ? l < r : node.op === '>' ? l > r : node.op === '<=' ? l <= r : l >= r) ? 1 : 0;
      }
      if (node.op === '+' && (typeof a === 'string' || typeof b === 'string') && (toNum(a) === null || toNum(b) === null)) return `${a ?? ''}${b ?? ''}`;
      const x = toNum(a); const y = toNum(b);
      if (x === null || y === null) return null;
      switch (node.op) {
        case '+': return x + y;
        case '-': return x - y;
        case '*': return x * y;
        case '/': return y === 0 ? null : x / y;
        case '%': return y === 0 ? null : x % y;
        default: return null;
      }
    }
    case 'call': {
      const args = node.args.map((a) => run(a, scope));
      const nums = args.flatMap((a) => (Array.isArray(a) ? a : [a])).map(toNum).filter((n): n is number => n !== null);
      switch (node.fn) {
        case 'sum': return nums.reduce((s, n) => s + n, 0);
        case 'mean': case 'avg': return nums.length ? nums.reduce((s, n) => s + n, 0) / nums.length : null;
        case 'min': return nums.length ? Math.min(...nums) : null;
        case 'max': return nums.length ? Math.max(...nums) : null;
        case 'count': return args.filter((a) => !isEmpty(a)).length;
        case 'has': return (Array.isArray(args[0]) ? args[0] : [args[0]]).map(comparable).includes(comparable(args[1])) ? 1 : 0;
        case 'abs': return nums[0] === undefined ? null : Math.abs(nums[0]);
        case 'floor': return nums[0] === undefined ? null : Math.floor(nums[0]);
        case 'ceil': return nums[0] === undefined ? null : Math.ceil(nums[0]);
        case 'round': {
          const n = toNum(args[0]); if (n === null) return null;
          const factor = 10 ** (toNum(args[1]) ?? 0);
          return Math.round((n + Number.EPSILON) * factor) / factor;
        }
        case 'num': return toNum(args[0]);
        case 'if': return truthy(args[0]) ? args[1] : args[2];
        case 'coalesce': return args.find((a) => !isEmpty(a)) ?? null;
        case 'answered': return isEmpty(args[0]) ? 0 : 1;
        case 'len': return Array.isArray(args[0]) ? args[0].length : typeof args[0] === 'string' ? args[0].length : 0;
        case 'concat': return args.filter((a) => !isEmpty(a)).join('');
        case 'today': return scope.today;
        case 'age': return typeof args[0] === 'string' ? yearsBetween(args[0], typeof args[1] === 'string' ? args[1] : scope.today) : null;
        case 'datediff': {
          const a = parseDay(args[0]); const b = parseDay(args[1]);
          if (a === null || b === null) return null;
          const unit = String(args[2] ?? 'days');
          if (unit === 'years') return yearsBetween(args[0] as string, args[1] as string);
          if (unit === 'months') return monthsBetween(args[0] as string, args[1] as string);
          return Math.round((b - a) / dayMs);
        }
        case 'bmi': {
          const lb = toNum(args[0]); const inches = toNum(args[1]);
          return lb === null || inches === null || inches <= 0 ? null : Math.round((lb / (inches * inches)) * 703 * 10) / 10;
        }
        case 'score': return scope.scores[String(args[0])]?.value ?? null;
        default: throw new Error(`The formula uses "${node.fn}", which is not a known function.`);
      }
    }
  }
}

const formulaCache = new Map<string, Node>();
export function evalFormula(source: string, scope: { answers: Answers; scores?: Record<string, ScoreResult>; ctx?: Record<string, unknown>; today?: string }): unknown {
  let tree = formulaCache.get(source);
  if (!tree) { tree = parseFormula(source); formulaCache.set(source, tree); }
  return run(tree, { answers: scope.answers, scores: scope.scores ?? {}, ctx: scope.ctx ?? {}, today: scope.today ?? '' });
}

// ---------------------------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------------------------

export interface ScoreResult {
  key: string; label: string; value: number | null; max: number | null;
  band: string | null; severity: Severity | null; color: string | null; guidance: string | null; result: string | null;
  /** Items that had no answer (they count as 0). */
  missing: string[];
  answered: number;
}

function optionScores(field: FormField): number[] {
  if (field.type === 'yes_no') { const map = field.scoreMap ?? { yes: 1, no: 0 }; return Object.values(map); }
  if (field.type === 'scale' && field.scale) return [field.scale.min, field.scale.max];
  return (field.options ?? []).map((o) => o.score ?? 0);
}

/** Points for one answer. Unanswered or unknown answers give null (counted as 0 by sums). */
export function itemPoints(field: FormField, value: unknown): number | null {
  if (isEmpty(value)) return null;
  if (field.type === 'yes_no') { const map = field.scoreMap ?? { yes: 1, no: 0 }; const v = String(normalizeYesNo(value)); return v in map ? map[v]! : null; }
  if (field.type === 'number' || field.type === 'scale' || field.type === 'calculated') return toNum(value);
  const options = field.options ?? [];
  const pointsOf = (v: unknown) => options.find((o) => String(o.value) === String(v))?.score;
  if (Array.isArray(value)) { const scores = value.map(pointsOf).filter((s): s is number => s !== undefined); return scores.length ? scores.reduce((s, n) => s + n, 0) : null; }
  return pointsOf(value) ?? null;
}

function itemField(path: string, fields: Map<string, FormField>): FormField | undefined {
  return fields.get(path) ?? fields.get(path.split('.')[0]!);
}

function computeScore(def: ScoreDef, fields: Map<string, FormField>, scope: Scope, visible: Record<string, boolean>, lang: Lang): ScoreResult {
  const missing: string[] = [];
  let answered = 0;
  let value: number | null = null;
  let max: number | null = def.max ?? null;
  /** What the questions still open could add. */
  let open = 0;
  if (def.method === 'formula') {
    value = def.formula ? toNum(run(parseCached(def.formula), scope)) : null;
  } else {
    let total = 0; let possible = 0;
    for (const path of def.items ?? []) {
      const field = itemField(path, fields);
      if (!field) continue;
      const weight = def.weights?.[path] ?? 1;
      const range = optionScores(field);
      const hi = range.length ? Math.max(...range) : 0; const lo = range.length ? Math.min(...range) : 0;
      possible += hi * weight;
      const raw = visible[field.key] === false ? undefined : lookupValue(path, scope);
      if (def.method === 'count') {
        if (isEmpty(raw)) { missing.push(path); if (visible[field.key] !== false) open += weight; continue; }
        answered++;
        const wanted = (def.countValues ?? ['yes']).map(comparable);
        if (wanted.includes(comparable(raw))) total += weight;
        continue;
      }
      let points = itemPoints(field, raw);
      if (points === null) { missing.push(path); if (visible[field.key] !== false) open += (hi - lo) * weight; continue; }
      answered++;
      if (def.reverse?.includes(path)) points = hi + lo - points;
      total += points * weight;
    }
    if (def.method === 'count') possible = (def.items ?? []).reduce((s, p) => s + (def.weights?.[p] ?? 1), 0);
    value = def.method === 'mean' ? (answered ? Math.round((total / answered) * 100) / 100 : null) : answered || def.openIsZero ? total : null; // nobody answered: there is no score, not a score of 0
    if (max === null && def.method !== 'mean') max = possible;
  }
  const withValue: Scope = { ...scope, scores: { ...scope.scores, [def.key]: { key: def.key, label: '', value, max, band: null, severity: null, color: null, guidance: null, result: null, missing, answered } } };
  const bandAt = (v: number) => (def.bands ?? []).find((b) => v >= b.min && v <= b.max && testCondition(b.when, withValue));
  const reached = value === null ? undefined : bandAt(value);
  // With questions still open, a range is named only when their answers could not change it: "None" from half a form would be false.
  const band = reached && open > 0 && !def.openIsZero && def.method !== 'mean' && bandAt(value! + open) !== reached ? undefined : reached;
  return {
    key: def.key, label: tr(def.label, lang), value, max,
    band: band ? tr(band.label, lang) : null, severity: band?.severity ?? null, color: band?.color ?? null,
    guidance: band?.guidance ? tr(band.guidance, lang) : null, result: band?.result ?? null, missing, answered,
  };
}
function parseCached(source: string): Node {
  let tree = formulaCache.get(source);
  if (!tree) { tree = parseFormula(source); formulaCache.set(source, tree); }
  return tree;
}

// ---------------------------------------------------------------------------------------------
// Validation of one answer
// ---------------------------------------------------------------------------------------------

export interface FieldError { field: string; message: string; level: 'error' | 'warning'; row?: number }

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

function checkValue(field: FormField, value: unknown, scope: Scope, lang: Lang, label: string): string | null {
  const v = field.validation ?? {};
  const optionValues = (field.options ?? []).map((o) => String(o.value));
  switch (field.type) {
    case 'short_text': case 'long_text': {
      if (typeof value !== 'string') return `${label}: enter text.`;
      if (v.minLength && value.trim().length < v.minLength) return `${label}: enter at least ${count(v.minLength, 'character')}.`;
      const maxLength = v.maxLength ?? (field.type === 'short_text' ? 500 : 50_000);
      if (value.length > maxLength) return `${label}: use ${count(maxLength, 'character')} or fewer.`;
      if (v.pattern) {
        let re: RegExp | null = null;
        try { re = new RegExp(v.pattern); } catch { re = null; }
        if (re && !re.test(value)) return `${label}: ${tr(v.patternMessage, lang) || 'the format is not right.'}`;
      }
      return null;
    }
    case 'number': case 'scale': {
      const n = toNum(value);
      if (n === null) return `${label}: enter a number.`;
      const min = v.min ?? field.scale?.min; const max = v.max ?? field.scale?.max;
      if ((v.integer || field.type === 'scale') && !Number.isInteger(n) && !field.scale?.step) return `${label}: enter a whole number.`;
      if (min !== undefined && n < min) return `${label}: enter ${min} or more.`;
      if (max !== undefined && n > max) return `${label}: enter ${max} or less.`;
      if (v.decimals !== undefined && Math.round(n * 10 ** v.decimals) / 10 ** v.decimals !== n) return `${label}: use up to ${v.decimals} decimal places.`;
      return null;
    }
    case 'date': {
      if (parseDay(value) === null) return `${label}: enter a date.`;
      const day = (value as string).slice(0, 10);
      if (v.notFuture && scope.today && day > scope.today) return `${label}: the date cannot be in the future.`;
      if (v.notPast && scope.today && day < scope.today) return `${label}: the date cannot be in the past.`;
      if (v.minDate && day < v.minDate) return `${label}: enter a date on or after ${v.minDate}.`;
      if (v.maxDate && day > v.maxDate) return `${label}: enter a date on or before ${v.maxDate}.`;
      if (v.notBeforeField) {
        const other = lookupValue(v.notBeforeField, scope);
        if (typeof other === 'string' && parseDay(other) !== null && day < other.slice(0, 10)) return `${label}: the date is earlier than allowed.`;
      }
      return null;
    }
    case 'time': return typeof value === 'string' && timePattern.test(value.slice(0, 5)) ? null : `${label}: enter a time.`;
    case 'yes_no': return ['yes', 'no'].includes(String(normalizeYesNo(value))) ? null : `${label}: choose Yes or No.`;
    case 'single_choice': case 'dropdown': return optionValues.includes(String(value)) ? null : `${label}: choose one of the listed answers.`;
    case 'multi_choice': {
      if (!Array.isArray(value)) return `${label}: choose from the listed answers.`;
      if (value.some((x) => !optionValues.includes(String(x)))) return `${label}: choose from the listed answers.`;
      const exclusive = (field.options ?? []).filter((o) => o.exclusive).map((o) => String(o.value));
      if (value.length > 1 && value.some((x) => exclusive.includes(String(x)))) return `${label}: "${tr(field.options!.find((o) => o.exclusive)!.label, lang)}" cannot be combined with other answers.`;
      if (v.minSelected && value.length < v.minSelected) return `${label}: choose at least ${v.minSelected}.`;
      if (v.maxSelected && value.length > v.maxSelected) return `${label}: choose up to ${v.maxSelected}.`;
      return null;
    }
    case 'matrix': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return `${label}: answer each line.`;
      for (const [row, answer] of Object.entries(value as Record<string, unknown>)) {
        if (!(field.rows ?? []).some((r) => r.key === row)) return `${label}: unknown line "${row}".`;
        if (!isEmpty(answer) && !optionValues.includes(String(answer))) return `${label}: choose one of the listed answers on each line.`;
      }
      return null;
    }
    case 'email': return typeof value === 'string' && emailPattern.test(value.trim()) ? null : `${label}: enter a valid email address.`;
    case 'phone': {
      const digits = String(value).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
      return /^[2-9]\d{9}$/.test(digits) ? null : `${label}: enter a 10-digit US phone number.`;
    }
    case 'address': {
      if (typeof value !== 'object' || value === null) return `${label}: enter an address.`;
      const a = value as Record<string, unknown>;
      if (!isEmpty(a.zip) && !/^\d{5}(-\d{4})?$/.test(String(a.zip))) return `${label}: enter a 5-digit or 9-digit ZIP code.`;
      if (!isEmpty(a.state) && !/^[A-Za-z]{2}$/.test(String(a.state))) return `${label}: enter a 2-letter state.`;
      return null;
    }
    case 'signature': {
      const s = value as Record<string, unknown> | null;
      if (typeof s !== 'object' || s === null || isEmpty(s.name)) return `${label}: type the signer’s full name.`;
      return null;
    }
    case 'file': {
      if (!Array.isArray(value)) return `${label}: attach a file.`;
      if (v.maxFiles && value.length > v.maxFiles) return `${label}: attach up to ${count(v.maxFiles, 'file')}.`;
      return null;
    }
    case 'lookup': {
      const id = typeof value === 'object' && value !== null ? (value as Record<string, unknown>).id : value;
      return typeof id === 'string' && id.length > 0 ? null : `${label}: choose a record.`;
    }
    default: return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Evaluating a whole form
// ---------------------------------------------------------------------------------------------

export interface FiredAlert { key: string; severity: Severity; message: string; flag: string | null; task: TaskTemplate | null; notifySupervisor: boolean }
export interface FormEvaluation {
  /** Answers after hidden fields are removed and calculated fields are added. */
  values: Answers;
  visible: Record<string, boolean>;
  required: Record<string, boolean>;
  pages: Array<{ key: string; visible: boolean; reachable: boolean }>;
  errors: FieldError[];
  warnings: FieldError[];
  scores: Record<string, ScoreResult>;
  alerts: FiredAlert[];
  /** Set when a stop rule ended the form early. No total score is given. */
  stop: { key: string; outcome: string; message: string; severity: Severity; task: TaskTemplate | null } | null;
  progress: { answered: number; total: number; percent: number };
  /** No errors: the form can be completed. */
  complete: boolean;
}

/** Questions the person saw and left open, that the form does not insist on. Free text is left out: an empty "anything else" says nothing was added. */
export interface OpenQuestion { field: string; label: string; section: string }
const ASKED = new Set<FormFieldType>(['single_choice', 'multi_choice', 'dropdown', 'yes_no', 'scale', 'matrix', 'date', 'number']);
export function openQuestions(def: FormDefinition, evaluation: Pick<FormEvaluation, 'values' | 'visible' | 'required' | 'stop'>, lang: Lang = 'en'): OpenQuestion[] {
  if (evaluation.stop) return [];
  const noAnswer = (f: FormField) => { const v = evaluation.values[f.key]; return isEmpty(v) || (f.type === 'matrix' && typeof v === 'object' && v !== null && Object.values(v).every(isEmpty)); };
  return def.pages.flatMap((p) => p.sections.flatMap((s) => s.fields.filter((f) => ASKED.has(f.type) && evaluation.visible[f.key] && !evaluation.required[f.key] && noAnswer(f)).map((f) => ({ field: f.key, label: tr(f.label, lang), section: tr(s.title ?? p.title ?? '', lang) }))));
}
/** Why an open question has no answer. */
export interface Unanswered { field: string; state: 'declined' | 'not_asked'; reason?: string | null }
export const unansweredWords = (u: Unanswered | undefined): string => (!u ? 'Not answered' : `${u.state === 'declined' ? 'Declined' : 'Not asked'}${u.reason ? `: ${u.reason}` : ''}`);

export function evaluateForm(def: FormDefinition, input: Answers, context: EvalContext = {}): FormEvaluation {
  const lang = context.lang ?? 'en';
  const fields = allFields(def);
  const map = new Map(fields.map((f) => [f.key, f]));
  const ctx = context.ctx ?? {};
  const today = context.today ?? '';

  const normalized: Answers = {};
  for (const field of fields) {
    if (!(field.key in input)) continue;
    const value = input[field.key];
    normalized[field.key] = field.type === 'yes_no' ? normalizeYesNo(value) : value;
  }

  // Visibility settles in a few passes: an answer in a hidden field does not count, which can hide more fields.
  let visible: Record<string, boolean> = {};
  let pageVisible: Record<string, boolean> = {};
  let effective: Answers = { ...normalized };
  for (let pass = 0; pass < 6; pass++) {
    const scope: Scope = { answers: effective, scores: {}, ctx, today };
    const nextVisible: Record<string, boolean> = {};
    const nextPages: Record<string, boolean> = {};
    for (const page of def.pages) {
      const pageOn = testCondition(page.showIf, scope);
      nextPages[page.key] = pageOn;
      for (const section of page.sections) {
        const sectionOn = pageOn && testCondition(section.showIf, scope);
        for (const field of section.fields) nextVisible[field.key] = sectionOn && testCondition(field.showIf, scope);
      }
    }
    const nextEffective: Answers = {};
    for (const [key, value] of Object.entries(normalized)) if (nextVisible[key]) nextEffective[key] = value;
    const settled = JSON.stringify(nextVisible) === JSON.stringify(visible);
    visible = nextVisible; pageVisible = nextPages; effective = nextEffective;
    if (settled) break;
  }

  // Calculated fields, in order (a later one may use an earlier one).
  const errors: FieldError[] = [];
  const warnings: FieldError[] = [];
  for (const field of fields) {
    if (field.type !== 'calculated' || !visible[field.key] || !field.formula) continue;
    try {
      const result = run(parseCached(field.formula), { answers: effective, scores: {}, ctx, today });
      if (!isEmpty(result)) effective[field.key] = result; else delete effective[field.key];
    } catch (error) {
      errors.push({ field: field.key, message: `${tr(field.label, lang)}: ${(error as Error).message}`, level: 'error' });
    }
  }

  const baseScope: Scope = { answers: effective, scores: {}, ctx, today };

  // Early stops are checked in order; the first that applies ends the form.
  let stop: FormEvaluation['stop'] = null;
  for (const rule of def.stops ?? []) {
    if (testCondition(rule.when, baseScope)) {
      stop = { key: rule.key, outcome: rule.outcome, message: tr(rule.message, lang), severity: rule.severity ?? 'high', task: rule.task ?? null };
      break;
    }
  }

  // Skip logic decides which pages are reached.
  const reachable: Record<string, boolean> = {};
  {
    let index = 0; let ended = false;
    const order = def.pages.map((p) => p.key);
    const seen = new Set<string>();
    while (index < order.length && !ended) {
      const key = order[index]!;
      if (seen.has(key)) break; // a loop in the skip rules
      seen.add(key);
      if (pageVisible[key]) {
        reachable[key] = true;
        const rule = (def.skips ?? []).find((s) => (!s.fromPage || s.fromPage === key) && testCondition(s.when, baseScope) && (s.action === 'end' || (s.target !== undefined && order.indexOf(s.target) > index)));
        if (rule) {
          if (rule.action === 'end') { ended = true; continue; }
          index = order.indexOf(rule.target!); continue;
        }
      }
      index++;
    }
  }
  for (const page of def.pages) {
    if (reachable[page.key]) continue;
    for (const section of page.sections) for (const field of section.fields) { visible[field.key] = false; delete effective[field.key]; }
  }

  // Scores (none when the form stopped early).
  const scores: Record<string, ScoreResult> = {};
  if (!stop) {
    for (const scoreDef of def.scoring ?? []) {
      try { scores[scoreDef.key] = computeScore(scoreDef, map, { ...baseScope, scores }, visible, lang); }
      catch (error) { errors.push({ field: scoreDef.key, message: (error as Error).message, level: 'error' }); }
    }
    for (const field of fields) if (field.type === 'score' && field.score && scores[field.score] && visible[field.key]) effective[field.key] = scores[field.score]!.value;
  }
  const scope: Scope = { ...baseScope, scores };

  // Required and validation. After a stop, only what was answered is checked: nothing more is required.
  const required: Record<string, boolean> = {};
  let answered = 0; let total = 0;
  // The same question asked in several sections is named with its section, so that a message says which one is meant.
  const seen = new Map<string, number>(); for (const f of fields) if (isInput(f)) { const l = tr(f.label, lang); seen.set(l, (seen.get(l) ?? 0) + 1); }
  const sectionOf = new Map(def.pages.flatMap((p) => p.sections.flatMap((s) => s.fields.map((f) => [f.key, tr(s.title ?? p.title ?? '', lang)] as const))));
  for (const field of fields) {
    if (!isInput(field) || !visible[field.key]) continue;
    const own = tr(field.label, lang).slice(0, 80) || field.key; const label = (seen.get(tr(field.label, lang)) ?? 0) > 1 && sectionOf.get(field.key) ? `${sectionOf.get(field.key)}, ${own}` : own;
    const value = effective[field.key];
    const must = !stop && (Boolean(field.required) || (field.requiredIf ? testCondition(field.requiredIf, scope) : false));
    required[field.key] = must;
    total++;
    const empty = isEmpty(value);
    if (!empty) answered++;
    if (empty) { if (must) errors.push({ field: field.key, message: `${label}: an answer is needed.`, level: 'error' }); continue; }
    if (field.type === 'table') {
      const rows = Array.isArray(value) ? (value as Array<Record<string, unknown>>) : null;
      if (!rows) { errors.push({ field: field.key, message: `${label}: add rows.`, level: 'error' }); continue; }
      const v = field.validation ?? {};
      if (v.minRows && rows.length < v.minRows) errors.push({ field: field.key, message: `${label}: add at least ${v.minRows}.`, level: 'error' });
      if (v.maxRows && rows.length > v.maxRows) errors.push({ field: field.key, message: `${label}: keep to ${v.maxRows} or fewer.`, level: 'error' });
      rows.forEach((row, index) => {
        for (const column of field.columns ?? []) {
          const cell = row?.[column.key];
          const columnLabel = `${label}, row ${index + 1}, ${tr(column.label, lang)}`;
          if (isEmpty(cell)) { if (column.required) errors.push({ field: field.key, row: index, message: `${columnLabel}: an answer is needed.`, level: 'error' }); continue; }
          const problem = checkValue(column, column.type === 'yes_no' ? normalizeYesNo(cell) : cell, scope, lang, columnLabel);
          if (problem) errors.push({ field: field.key, row: index, message: problem, level: 'error' });
        }
      });
      continue;
    }
    if (field.type === 'matrix' && must) {
      const missingRow = (field.rows ?? []).find((r) => isEmpty((value as Record<string, unknown>)?.[r.key]));
      if (missingRow) errors.push({ field: field.key, message: `${label}: answer "${tr(missingRow.label, lang).slice(0, 60)}".`, level: 'error' });
    }
    const problem = checkValue(field, value, scope, lang, label);
    if (problem) errors.push({ field: field.key, message: problem, level: 'error' });
  }
  for (const rule of def.validations ?? []) {
    if (!testCondition(rule.when, scope)) continue;
    const entry: FieldError = { field: rule.fields?.[0] ?? rule.key, message: tr(rule.message, lang), level: rule.level };
    (rule.level === 'error' ? errors : warnings).push(entry);
  }

  const alerts: FiredAlert[] = [];
  for (const rule of def.alerts ?? []) {
    if (testCondition(rule.when, scope)) alerts.push({ key: rule.key, severity: rule.severity, message: tr(rule.message, lang), flag: rule.flag ?? null, task: rule.task ?? null, notifySupervisor: Boolean(rule.notifySupervisor) });
  }

  return {
    values: effective, visible, required,
    pages: def.pages.map((p) => ({ key: p.key, visible: Boolean(pageVisible[p.key]), reachable: Boolean(reachable[p.key]) })),
    errors, warnings, scores, alerts, stop,
    progress: { answered, total, percent: total ? Math.round((answered / total) * 100) : 100 },
    complete: errors.length === 0,
  };
}

// ---------------------------------------------------------------------------------------------
// Prefill and write-back
// ---------------------------------------------------------------------------------------------

/** Starting answers from record fields. Only fields listed in the definition's prefill map are filled; nothing else is ever guessed. */
export function resolvePrefill(def: FormDefinition, ctx: Record<string, unknown>, today = ''): Answers {
  const out: Answers = {};
  const fields = fieldMap(def);
  for (const map of def.prefill ?? []) {
    if (!fields.has(map.field)) continue;
    const value = map.source === 'today' ? today : dig(ctx, map.source.split('.'));
    if (!isEmpty(value)) out[map.field] = value;
  }
  for (const field of fields.values()) if (field.default !== undefined && !(field.key in out) && isInput(field)) out[field.key] = field.default;
  return out;
}

export interface WritebackChange { field: string; target: string; object: string; property: string; value: unknown; current: unknown; mode: WritebackMap['mode']; apply: boolean; reason: string }

/**
 * What completing the form would write to records. Nothing is applied unless the answers are verified
 * (entered or checked by staff): member-reported answers never overwrite a record on their own.
 */
export function planWriteback(def: FormDefinition, values: Answers, current: Record<string, unknown>, verified: boolean): WritebackChange[] {
  const out: WritebackChange[] = [];
  for (const map of def.writeback ?? []) {
    const value = values[map.field];
    if (isEmpty(value)) continue;
    const [object, ...rest] = map.target.split('.');
    const property = rest.join('.');
    if (!object || !property) continue;
    const existing = dig(current, [object, ...rest]);
    if (JSON.stringify(existing ?? null) === JSON.stringify(value)) continue;
    let apply = true; let reason = 'Will be saved to the record.';
    if (!verified) { apply = false; reason = 'Reported by the member. A staff member must check it before it is saved.'; }
    else if (map.mode === 'review') { apply = false; reason = 'Needs a person to accept it.'; }
    else if (map.mode === 'if_empty' && !isEmpty(existing)) { apply = false; reason = 'The record already has a value.'; }
    out.push({ field: map.field, target: map.target, object, property, value, current: existing ?? null, mode: map.mode, apply, reason });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Print / PDF payload
// ---------------------------------------------------------------------------------------------

export function displayValue(field: FormField, value: unknown, lang: Lang = 'en'): string {
  if (isEmpty(value)) return '';
  const optionLabel = (v: unknown) => { const o = (field.options ?? []).find((x) => String(x.value) === String(v)); return o ? tr(o.label, lang) : String(v); };
  switch (field.type) {
    case 'yes_no': return normalizeYesNo(value) === 'yes' ? (lang === 'es' ? 'Sí' : 'Yes') : 'No';
    case 'single_choice': case 'dropdown': return optionLabel(value);
    case 'multi_choice': return (value as unknown[]).map(optionLabel).join('; ');
    case 'matrix': return (field.rows ?? []).map((r) => `${tr(r.label, lang)}: ${optionLabel((value as Record<string, unknown>)[r.key]) || '—'}`).join('\n');
    case 'table': return (value as Array<Record<string, unknown>>).map((row, i) => `${i + 1}. ${(field.columns ?? []).map((c) => `${tr(c.label, lang)}: ${displayValue(c, row[c.key], lang) || '—'}`).join(', ')}`).join('\n');
    case 'address': { const a = value as Record<string, unknown>; return [a.street, a.unit, a.city, a.state, a.zip].filter((x) => !isEmpty(x)).join(', '); }
    case 'signature': { const s = value as Record<string, unknown>; return `${s.name ?? ''}${s.signedAt ? ` (${String(s.signedAt)})` : ''}`; }
    case 'file': return (value as Array<Record<string, unknown>>).map((f) => String(f.name ?? f.id ?? '')).join('; ');
    case 'lookup': return typeof value === 'object' ? String((value as Record<string, unknown>).name ?? (value as Record<string, unknown>).id ?? '') : String(value);
    default: return String(value);
  }
}

export interface PrintPayload {
  title: string; formKey: string; version: number | null; language: Lang; watermark: string | null;
  header: Array<{ label: string; value: string }>;
  pages: Array<{ title: string; sections: Array<{ title: string; description: string; rows: Array<{ key: string; number: string | null; label: string; value: string; note: string; kind: FormFieldType }> }> }>;
  scores: ScoreResult[]; alerts: Array<{ severity: Severity; message: string }>; stop: string | null;
  resultNote: string | null; signatures: Array<{ role: string; name: string; credentials: string | null; signedAt: string | null }>;
  amendments: Array<{ at: string; by: string; reason: string; text: string }>;
  source: string | null; license: string | null;
}

/** Everything a PDF renderer needs, in reading order, with only the questions that were shown. */
export function buildPrintPayload(def: FormDefinition, evaluation: FormEvaluation, meta: {
  lang?: Lang; version?: number | null; header?: Array<{ label: string; value: string }>; watermark?: string | null;
  signatures?: PrintPayload['signatures']; amendments?: PrintPayload['amendments']; hideSensitive?: boolean;
} = {}): PrintPayload {
  const lang = meta.lang ?? 'en';
  return {
    title: tr(def.title, lang), formKey: def.key, version: meta.version ?? null, language: lang, watermark: meta.watermark ?? null,
    header: meta.header ?? [],
    pages: def.pages.filter((p) => evaluation.pages.find((x) => x.key === p.key)?.reachable).map((page) => ({
      title: tr(page.title, lang),
      sections: page.sections.map((section) => ({
        title: tr(section.title, lang), description: tr(section.description, lang),
        rows: section.fields.filter((f) => evaluation.visible[f.key]).map((f) => ({
          key: f.key, number: f.number ?? null, label: tr(f.label, lang), kind: f.type, note: tr(f.note, lang),
          value: f.sensitive && meta.hideSensitive ? (isEmpty(evaluation.values[f.key]) ? '' : 'Restricted') : displayValue(f, evaluation.values[f.key], lang),
        })),
      })).filter((s) => s.rows.length),
    })),
    scores: Object.values(evaluation.scores),
    alerts: evaluation.alerts.map((a) => ({ severity: a.severity, message: a.message })),
    stop: evaluation.stop?.message ?? null,
    resultNote: def.settings?.resultNote ? tr(def.settings.resultNote, lang) : null,
    signatures: meta.signatures ?? [], amendments: meta.amendments ?? [],
    source: def.source ? [def.source.name, def.source.edition].filter(Boolean).join(', ') : null,
    license: def.license?.attribution ?? null,
  };
}

// ---------------------------------------------------------------------------------------------
// Checking and comparing definitions
// ---------------------------------------------------------------------------------------------

/** Problems that must be fixed before a definition is saved or published. */
export function checkDefinition(def: FormDefinition): string[] {
  const problems: string[] = [];
  if (!def || def.schema !== 1) return ['This is not a form definition this version understands.'];
  if (!/^[a-z][a-z0-9_]*$/.test(def.key ?? '')) problems.push('The form key must start with a letter and use lowercase letters, numbers and underscores.');
  if (!tr(def.title)) problems.push('Give the form a title.');
  if (!Array.isArray(def.pages) || !def.pages.length) problems.push('Add at least one page.');
  const seen = new Set<string>(); const pageKeys = new Set<string>();
  const fields = new Map<string, FormField>();
  for (const page of def.pages ?? []) {
    if (pageKeys.has(page.key)) problems.push(`Two pages share the key "${page.key}".`);
    pageKeys.add(page.key);
    for (const section of page.sections ?? []) {
      for (const field of section.fields ?? []) {
        if (!/^[a-z][a-z0-9_]*$/.test(field.key)) problems.push(`Field key "${field.key}" must use lowercase letters, numbers and underscores.`);
        if (seen.has(field.key)) problems.push(`Two fields share the key "${field.key}".`);
        seen.add(field.key); fields.set(field.key, field);
        if (!(fieldTypes as readonly string[]).includes(field.type)) problems.push(`Field "${field.key}" has an unknown type "${field.type}".`);
        if (['single_choice', 'multi_choice', 'dropdown', 'matrix'].includes(field.type) && !(field.options?.length)) problems.push(`Field "${field.key}" needs answer choices.`);
        if (field.options && new Set(field.options.map((o) => String(o.value))).size !== field.options.length) problems.push(`Field "${field.key}" has two choices with the same value.`);
        if (field.type === 'matrix' && !(field.rows?.length)) problems.push(`Field "${field.key}" needs at least one line.`);
        if (field.type === 'table' && !(field.columns?.length)) problems.push(`Field "${field.key}" needs at least one column.`);
        if (field.type === 'scale' && !field.scale) problems.push(`Field "${field.key}" needs a lowest and highest value.`);
        if (field.type === 'calculated') {
          if (!field.formula) problems.push(`Field "${field.key}" needs a formula.`);
          else try { parseFormula(field.formula); } catch (error) { problems.push(`Field "${field.key}": ${(error as Error).message}`); }
        }
        if (field.validation?.pattern) { try { new RegExp(field.validation.pattern); } catch { problems.push(`Field "${field.key}" has a pattern that cannot be read.`); } }
      }
    }
  }
  const scoreKeys = new Set((def.scoring ?? []).map((s) => s.key));
  const known = (path: string) => path === 'today' || path.startsWith('$ctx.') || (path.startsWith('$score.') ? scoreKeys.has(path.slice(7).split('.')[0]!) : fields.has(path) || fields.has(path.split('.')[0]!));
  const checkCondition = (where: string, condition?: Condition) => { for (const path of conditionFields(condition)) if (!known(path)) problems.push(`${where} refers to "${path}", which is not in the form.`); };
  for (const page of def.pages ?? []) {
    checkCondition(`Page "${page.key}"`, page.showIf);
    for (const section of page.sections ?? []) {
      checkCondition(`Section "${section.key}"`, section.showIf);
      for (const field of section.fields ?? []) {
        checkCondition(`Field "${field.key}"`, field.showIf); checkCondition(`Field "${field.key}"`, field.requiredIf);
        if (field.type === 'score' && (!field.score || !scoreKeys.has(field.score))) problems.push(`Field "${field.key}" shows a score that is not defined.`);
        if (field.type === 'calculated' && field.formula) { try { for (const ref of formulaRefs(field.formula)) if (!known(ref)) problems.push(`Field "${field.key}" formula refers to "${ref}", which is not in the form.`); } catch { /* reported above */ } }
      }
    }
  }
  for (const score of def.scoring ?? []) {
    for (const item of score.items ?? []) if (!fields.has(item) && !fields.has(item.split('.')[0]!)) problems.push(`Score "${score.key}" uses "${item}", which is not in the form.`);
    if (score.method === 'formula') { if (!score.formula) problems.push(`Score "${score.key}" needs a formula.`); else try { parseFormula(score.formula); } catch (error) { problems.push(`Score "${score.key}": ${(error as Error).message}`); } }
    const bands = [...(score.bands ?? [])].filter((b) => !b.when).sort((a, b) => a.min - b.min);
    for (let i = 1; i < bands.length; i++) if (bands[i]!.min <= bands[i - 1]!.max) problems.push(`Score "${score.key}" has overlapping ranges.`);
    for (const band of score.bands ?? []) checkCondition(`Score "${score.key}" range`, band.when);
  }
  for (const rule of def.alerts ?? []) checkCondition(`Alert "${rule.key}"`, rule.when);
  for (const rule of def.stops ?? []) checkCondition(`Stop rule "${rule.key}"`, rule.when);
  for (const rule of def.validations ?? []) checkCondition(`Check "${rule.key}"`, rule.when);
  for (const rule of def.skips ?? []) {
    checkCondition(`Skip rule "${rule.key}"`, rule.when);
    if (rule.action === 'goto_page' && (!rule.target || !pageKeys.has(rule.target))) problems.push(`Skip rule "${rule.key}" jumps to a page that does not exist.`);
  }
  for (const map of def.prefill ?? []) if (!fields.has(map.field)) problems.push(`Prefill refers to "${map.field}", which is not in the form.`);
  for (const map of def.writeback ?? []) {
    if (!fields.has(map.field)) problems.push(`Save-to-record refers to "${map.field}", which is not in the form.`);
    if (!/^[a-z_]+\.[a-z0-9_.]+$/.test(map.target)) problems.push(`Save-to-record target "${map.target}" must look like member.phone.`);
  }
  return [...new Set(problems)];
}

/** Fields whose wording is not loaded yet. A form with any of these cannot be used with members. */
export const pendingWording = (def: FormDefinition): string[] => allFields(def).filter((f) => f.wordingPending).map((f) => f.key);

export interface DefinitionDiff { added: string[]; removed: string[]; changed: Array<{ key: string; what: string[] }>; other: string[] }
/** What changed between two versions of a form. */
export function diffDefinitions(before: FormDefinition, after: FormDefinition): DefinitionDiff {
  const a = fieldMap(before); const b = fieldMap(after);
  const diff: DefinitionDiff = { added: [], removed: [], changed: [], other: [] };
  for (const key of b.keys()) if (!a.has(key)) diff.added.push(key);
  for (const key of a.keys()) if (!b.has(key)) diff.removed.push(key);
  for (const [key, field] of b) {
    const old = a.get(key); if (!old) continue;
    const what: string[] = [];
    for (const prop of ['type', 'label', 'help', 'note', 'required', 'requiredIf', 'showIf', 'options', 'validation', 'formula', 'rows', 'columns', 'scale', 'scoreMap', 'sensitive'] as const) {
      if (JSON.stringify(old[prop] ?? null) !== JSON.stringify(field[prop] ?? null)) what.push(prop);
    }
    if (what.length) diff.changed.push({ key, what });
  }
  for (const prop of ['title', 'scoring', 'alerts', 'stops', 'skips', 'validations', 'prefill', 'writeback', 'settings', 'languages'] as const) {
    if (JSON.stringify(before[prop] ?? null) !== JSON.stringify(after[prop] ?? null)) diff.other.push(prop);
  }
  const order = (d: FormDefinition) => allFields(d).map((f) => f.key).filter((k) => a.has(k) && b.has(k)).join(',');
  if (order(before) !== order(after)) diff.other.push('order');
  return diff;
}

/** Text that has no translation yet, for a language the form says it supports. */
export function missingTranslations(def: FormDefinition, lang: Lang): string[] {
  if (lang === 'en') return [];
  const missing: string[] = [];
  const check = (where: string, text?: LText) => { if (text !== undefined && (typeof text === 'string' ? text !== '' : !text[lang])) missing.push(where); };
  check('title', def.title);
  for (const page of def.pages) {
    check(`page ${page.key}`, page.title);
    for (const section of page.sections) {
      check(`section ${section.key}`, section.title);
      for (const field of section.fields) {
        check(`field ${field.key}`, field.label); check(`field ${field.key} help`, field.help);
        for (const option of field.options ?? []) check(`field ${field.key} choice ${option.value}`, option.label);
        for (const row of field.rows ?? []) check(`field ${field.key} line ${row.key}`, row.label);
      }
    }
  }
  return missing;
}
