// The merge language used by letters, packets and PDF form mappings. It only looks values up and
// formats them; it cannot run code.
//
//   {{member.first_name}}                      a value
//   {{member.date_of_birth | date}}            a value with a format (see FILTERS)
//   {{member.preferred_name | default:"friend"}}
//   {{#if member.interpreter_needed}} ... {{else}} ... {{/if}}
//   {{#if episode.stage == "enrolled"}} ... {{/if}}     also: !=, not, and, or
//   {{#each member.contacts}} {{@number}}. {{first_name}} {{last_name}} {{/each}}
//   {{table member.medications: name = "Medication"; start_date | date = "Since"}}     a table with one row per record; printed as lines of cells between bars
import { HttpError } from '../../lib/errors.js';

export type Node =
  | { type: 'text'; text: string }
  | { type: 'value'; path: string; filters: Array<{ name: string; arg?: string }> }
  | { type: 'if'; condition: string; then: Node[]; otherwise: Node[] }
  | { type: 'each'; path: string; body: Node[] }
  | { type: 'table'; path: string; columns: Array<{ value: ValueNode; label: string }> };
type ValueNode = { type: 'value'; path: string; filters: Array<{ name: string; arg?: string }> };

export class TemplateError extends HttpError {
  constructor(message: string) { super(400, 'template_error', message); }
}

const BLOCKED = new Set(['__proto__', 'constructor', 'prototype']);
const PATH = /^(@?[A-Za-z_][A-Za-z0-9_]*)(\.[A-Za-z0-9_]+)*$/;
const MAX_OUTPUT = 2_000_000;
const MAX_LOOPS = 5000;

const lineOf = (source: string, index: number) => source.slice(0, index).split('\n').length;

export function parseTemplate(source: string): Node[] {
  const root: Node[] = [];
  const stack: Array<{ node: Extract<Node, { type: 'if' | 'each' }>; target: Node[]; line: number }> = [];
  let target = root;
  const tag = /\{\{([\s\S]*?)\}\}/g;
  let last = 0;
  for (let match = tag.exec(source); match; match = tag.exec(source)) {
    if (match.index > last) target.push({ type: 'text', text: source.slice(last, match.index) });
    last = match.index + match[0].length;
    const inner = match[1]!.trim();
    const line = lineOf(source, match.index);
    if (inner.startsWith('#if ')) {
      const node: Extract<Node, { type: 'if' }> = { type: 'if', condition: inner.slice(4).trim(), then: [], otherwise: [] };
      checkCondition(node.condition, line);
      target.push(node);
      stack.push({ node, target, line });
      target = node.then;
    } else if (inner.startsWith('#each ')) {
      const path = inner.slice(6).trim();
      if (!PATH.test(path)) throw new TemplateError(`Line ${line}: “${path}” is not a list name.`);
      const node: Extract<Node, { type: 'each' }> = { type: 'each', path, body: [] };
      target.push(node);
      stack.push({ node, target, line });
      target = node.body;
    } else if (inner === 'else') {
      const open = stack[stack.length - 1];
      if (!open || open.node.type !== 'if') throw new TemplateError(`Line ${line}: {{else}} has no {{#if}} before it.`);
      target = open.node.otherwise;
    } else if (inner === '/if' || inner === '/each') {
      const open = stack.pop();
      if (!open || open.node.type !== inner.slice(1)) throw new TemplateError(`Line ${line}: {{${inner}}} does not match an opening {{#${inner.slice(1)}}}.`);
      target = open.target;
    } else if (inner.startsWith('#') || inner.startsWith('/')) {
      throw new TemplateError(`Line ${line}: {{${inner}}} isn’t a supported tag. Use #if or #each.`);
    } else if (inner.startsWith('table ')) {
      target.push(readTable(inner.slice(6), line));
    } else target.push(readValue(inner, line));
  }
  if (last < source.length) target.push({ type: 'text', text: source.slice(last) });
  const open = stack[stack.length - 1];
  if (open) throw new TemplateError(`Line ${open.line}: {{#${open.node.type}}} is never closed. Add {{/${open.node.type}}}.`);
  return root;
}

function readValue(inner: string, line: number): ValueNode {
  const [path, ...rest] = splitPipes(inner);
  if (!path || !PATH.test(path.trim())) throw new TemplateError(`Line ${line}: “${inner}” is not a merge field. A merge field looks like {{member.first_name}}.`);
  const filters = rest.map((raw) => {
    const [name, ...argParts] = raw.split(':');
    const key = name!.trim();
    if (!FILTERS[key]) throw new TemplateError(`Line ${line}: “${key}” is not a known format. Known formats: ${Object.keys(FILTERS).join(', ')}.`);
    const arg = argParts.length ? argParts.join(':').trim().replace(/^["“'](.*)["”']$/s, '$1') : undefined;
    return { name: key, arg };
  });
  return { type: 'value', path: path.trim(), filters };
}
/** `member.medications: name = "Medication"; start_date | date = "Since"` */
function readTable(inner: string, line: number): Extract<Node, { type: 'table' }> {
  const at = inner.indexOf(':'); const path = (at < 0 ? inner : inner.slice(0, at)).trim(); if (!PATH.test(path)) throw new TemplateError(`Line ${line}: “${path}” is not a list name.`);
  const columns = (at < 0 ? '' : inner.slice(at + 1)).split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((c) => c.trim()).filter(Boolean).map((c) => { const m = /^(.*?)\s*=\s*"([^"]*)"$/s.exec(c); if (!m) throw new TemplateError(`Line ${line}: A column of a table looks like name = "Name".`); return { value: readValue(m[1]!, line), label: m[2]!.trim() }; });
  if (!columns.length) throw new TemplateError(`Line ${line}: Choose at least one column for the table.`); if (columns.length > 8) throw new TemplateError(`Line ${line}: A table has room for 8 columns.`);
  return { type: 'table', path, columns };
}

function splitPipes(inner: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quote: string | null = null;
  for (const ch of inner) {
    if (quote) { current += ch; if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; current += ch; continue; }
    if (ch === '|') { parts.push(current); current = ''; continue; }
    current += ch;
  }
  parts.push(current);
  return parts;
}

// ---------- Looking values up ----------

export type Scope = { data: unknown; parent: Scope | null; meta?: Record<string, unknown> };

function own(value: unknown, key: string): unknown {
  if (BLOCKED.has(key) || value === null || value === undefined) return undefined;
  if (Array.isArray(value)) return key === 'length' ? value.length : /^\d+$/.test(key) ? value[Number(key)] : undefined;
  if (typeof value === 'object' && Object.prototype.hasOwnProperty.call(value, key)) {
    const found = (value as Record<string, unknown>)[key];
    return typeof found === 'function' ? undefined : found;
  }
  return undefined;
}

export function lookup(scope: Scope, path: string): unknown {
  const parts = path.split('.');
  const first = parts[0]!;
  if (first.startsWith('@')) {
    for (let s: Scope | null = scope; s; s = s.parent) if (s.meta && first.slice(1) in s.meta) return s.meta[first.slice(1)];
    return undefined;
  }
  let value: unknown;
  if (first === 'this') value = scope.data;
  else {
    for (let s: Scope | null = scope; s; s = s.parent) {
      value = own(s.data, first);
      if (value !== undefined) break;
    }
  }
  for (const part of parts.slice(1)) value = own(value, part);
  return value;
}

const isEmpty = (value: unknown) => value === null || value === undefined || value === '' || value === false || (Array.isArray(value) && value.length === 0);

// ---------- Conditions ----------

type Token = { kind: 'path' | 'string' | 'number' | 'op'; value: string };

export function tokenize(condition: string): Token[] {
  const tokens: Token[] = [];
  const pattern = /\s*(?:("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|“[^”]*”)|(-?\d+(?:\.\d+)?)|(==|!=|>=|<=|>|<)|([@A-Za-z_][A-Za-z0-9_.]*))\s*/y;
  let index = 0;
  while (index < condition.length) {
    pattern.lastIndex = index;
    const match = pattern.exec(condition);
    if (!match) throw new Error(`“${condition}” isn’t a supported condition.`);
    if (match[1] !== undefined) tokens.push({ kind: 'string', value: match[1].slice(1, -1) });
    else if (match[2] !== undefined) tokens.push({ kind: 'number', value: match[2] });
    else if (match[3] !== undefined) tokens.push({ kind: 'op', value: match[3] });
    else if (['and', 'or', 'not'].includes(match[4]!)) tokens.push({ kind: 'op', value: match[4]! });
    else tokens.push({ kind: 'path', value: match[4]! });
    index = pattern.lastIndex;
  }
  return tokens;
}

function checkCondition(condition: string, line: number): void {
  try {
    evaluateCondition(condition, { data: {}, parent: null });
  } catch (error) {
    throw new TemplateError(`Line ${line}: ${(error as Error).message}`);
  }
}

/** True or false for a condition such as `member.ok_email and not member.no_fixed_address` or `episode.stage == "enrolled"`. */
export function evaluateCondition(condition: string, scope: Scope): boolean {
  const tokens = tokenize(condition);
  let position = 0;
  const peek = () => tokens[position];
  const operand = (): unknown => {
    const token = tokens[position++];
    if (!token || token.kind === 'op') throw new Error(`“${condition}” isn’t a supported condition.`);
    if (token.kind === 'string') return token.value;
    if (token.kind === 'number') return Number(token.value);
    if (token.value === 'true') return true;
    if (token.value === 'false') return false;
    if (!PATH.test(token.value)) throw new Error(`“${token.value}” is not a merge field.`);
    return lookup(scope, token.value);
  };
  const comparison = (): boolean => {
    if (peek()?.kind === 'op' && peek()!.value === 'not') { position++; return !comparison(); }
    const left = operand();
    const next = peek();
    if (next?.kind === 'op' && !['and', 'or', 'not'].includes(next.value)) {
      position++;
      const right = operand();
      const a = typeof right === 'number' ? Number(left) : String(left ?? '');
      const b = typeof right === 'number' ? right : String(right ?? '');
      switch (next.value) {
        case '==': return a === b;
        case '!=': return a !== b;
        case '>': return a > b;
        case '<': return a < b;
        case '>=': return a >= b;
        default: return a <= b;
      }
    }
    return !isEmpty(left);
  };
  const conjunction = (): boolean => {
    let value = comparison();
    while (peek()?.kind === 'op' && peek()!.value === 'and') { position++; const right = comparison(); value = value && right; }
    return value;
  };
  let value = conjunction();
  while (peek()?.kind === 'op' && peek()!.value === 'or') { position++; const right = conjunction(); value = value || right; }
  if (position < tokens.length) throw new Error(`“${condition}” isn’t a supported condition.`);
  return value;
}

// ---------- Formats ----------

const pad = (n: number) => String(n).padStart(2, '0');
function dateParts(value: unknown): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value instanceof Date ? value.toISOString() : String(value ?? ''));
  return match ? { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) } : null;
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const text = (value: unknown): string => (value === null || value === undefined ? '' : Array.isArray(value) ? value.map(text).join(', ') : typeof value === 'object' ? '' : String(value));
const digits = (value: unknown) => text(value).replace(/\D/g, '');

export const FILTERS: Record<string, (value: unknown, arg: string | undefined, today: string) => unknown> = {
  date: (v) => { const p = dateParts(v); return p ? `${pad(p.m)}/${pad(p.d)}/${p.y}` : ''; },
  longdate: (v) => { const p = dateParts(v); return p ? `${MONTHS[p.m - 1]} ${p.d}, ${p.y}` : ''; },
  upper: (v) => text(v).toUpperCase(),
  lower: (v) => text(v).toLowerCase(),
  title: (v) => text(v).replace(/[_-]+/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase()),
  phone: (v) => { const d = digits(v).replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : text(v); },
  last4: (v) => digits(v).slice(-4),
  default: (v, arg) => (isEmpty(v) ? arg ?? '' : v),
  yesno: (v) => (v === 'Restricted' || v === '•••••' ? 'Restricted' : isEmpty(v) ? 'No' : 'Yes'),
  money: (v) => (isEmpty(v) || Number.isNaN(Number(v)) ? '' : Number(v).toLocaleString('en-US', { style: 'currency', currency: 'USD' })),
  number: (v) => (isEmpty(v) || Number.isNaN(Number(v)) ? '' : Number(v).toLocaleString('en-US')),
  join: (v, arg) => (Array.isArray(v) ? v.map(text).join(arg ?? ', ') : text(v)),
  count: (v) => (Array.isArray(v) ? v.length : isEmpty(v) ? 0 : 1),
  age: (v, _arg, today) => {
    const born = dateParts(v);
    const now = dateParts(today);
    if (!born || !now) return '';
    return now.y - born.y - (now.m < born.m || (now.m === born.m && now.d < born.d) ? 1 : 0);
  },
};

// ---------- Rendering ----------

export interface RenderResult { text: string; missing: string[] }

export function renderNodes(nodes: Node[], data: Record<string, unknown>, today: string): RenderResult {
  const missing = new Set<string>();
  let loops = 0;
  let size = 0;
  const out: string[] = [];
  const emit = (piece: string) => {
    size += piece.length;
    if (size > MAX_OUTPUT) throw new TemplateError('This template produces more text than a document can hold. Shorten it or narrow its lists.');
    out.push(piece);
  };
  const said = (node: ValueNode, scope: Scope): string => {
    let value = lookup(scope, `${node.path}__said`) ?? lookup(scope, node.path); for (const filter of node.filters) value = FILTERS[filter.name]!(value, filter.arg, today);
    return typeof value === 'boolean' ? (value ? 'Yes' : 'No') : text(value);
  };
  const cells = (values: string[]) => `| ${values.map((v) => v.replace(/\s*\|\s*/g, ' / ').replace(/\s+/g, ' ').trim()).join(' | ')} |`;
  const walk = (list: Node[], scope: Scope) => {
    for (const node of list) {
      if (node.type === 'text') emit(node.text);
      else if (node.type === 'table') {
        const value = lookup(scope, node.path); const items = Array.isArray(value) ? value : []; if (!items.length) { missing.add(node.path); continue; }
        if ((loops += items.length) > MAX_LOOPS) throw new TemplateError('This template repeats too many times. Narrow its lists.');
        emit([cells(node.columns.map((c) => c.label)), ...items.map((item) => cells(node.columns.map((c) => said(c.value, { data: item, parent: scope }))))].join('\n'));
      }
      else if (node.type === 'value') {
        // A value of a list is printed in the letter's language (merge.ts). Conditions compare with the English word.
        let value = lookup(scope, `${node.path}__said`) ?? lookup(scope, node.path);
        if (isEmpty(value) && value !== false && !node.filters.some((f) => f.name === 'default' || f.name === 'yesno' || f.name === 'count')) {
          missing.add(node.path);
          if (data._mark_gaps) { emit(`[[${node.path}]]`); continue; }
        }
        for (const filter of node.filters) value = FILTERS[filter.name]!(value, filter.arg, today);
        emit(typeof value === 'boolean' ? (value ? 'Yes' : 'No') : text(value));
      } else if (node.type === 'if') {
        let result: boolean;
        try { result = evaluateCondition(node.condition, scope); } catch (error) { throw new TemplateError((error as Error).message); }
        walk(result ? node.then : node.otherwise, scope);
      } else {
        const value = lookup(scope, node.path);
        const items = Array.isArray(value) ? value : [];
        items.forEach((item, index) => {
          if (++loops > MAX_LOOPS) throw new TemplateError('This template repeats too many times. Narrow its lists.');
          walk(node.body, { data: item, parent: scope, meta: { index, number: index + 1, first: index === 0, last: index === items.length - 1 } });
        });
      }
    }
  };
  walk(nodes, { data, parent: null });
  return { text: out.join(''), missing: [...missing] };
}

/** The merge fields of a template whose values are held back for this member, with the reason (`data._held`, see merge.ts). */
export function heldFields(source: string, data: Record<string, unknown>): Array<{ field: string; reason: string }> {
  const held = (data._held ?? {}) as Record<string, string>;
  return fieldsUsed(source).filter((path) => held[path]).map((field) => ({ field, reason: held[field]! }));
}

export const heldSentence = (held: Array<{ field: string; reason: string }>) =>
  [...new Set(held.map((h) => h.reason))].map((reason) => `${held.filter((h) => h.reason === reason).map((h) => `{{${h.field}}}`).join(', ')}: ${reason}`).join(' ');

/**
 * Refuses to merge a held-back field unless the caller has shown the person what is left out (`data._accept_held`),
 * so that no writer of letters or signing pages leaves a hole nobody saw.
 */
export function renderTemplate(source: string, data: Record<string, unknown>, today: string): RenderResult {
  if (data._held && !data._accept_held) {
    const held = heldFields(source, data);
    if (held.length) throw new TemplateError(`Not printed. ${heldSentence(held)}`);
  }
  return renderNodes(parseTemplate(source), data, today);
}

/** Every merge field a template mentions (used to check a template against what can be merged). */
export function fieldsUsed(source: string): string[] {
  const found = new Set<string>();
  const walk = (list: Node[]) => {
    for (const node of list) {
      if (node.type === 'value') found.add(node.path);
      else if (node.type === 'if') { for (const token of tokenize(node.condition)) if (token.kind === 'path' && !['true', 'false'].includes(token.value)) found.add(token.value); walk(node.then); walk(node.otherwise); }
      else if (node.type === 'each') { found.add(node.path); walk(node.body); }
      else if (node.type === 'table') { found.add(node.path); for (const c of node.columns) found.add(c.value.path); }
    }
  };
  walk(parseTemplate(source));
  return [...found];
}

/**
 * A value for one form control. The source is either a bare merge field ("member.first_name") or
 * text with merge fields in it ("{{member.first_name}} {{member.last_name}}").
 */
export function evaluateSource(source: string, data: Record<string, unknown>, today: string): string {
  const trimmed = source.trim();
  if (!trimmed) return '';
  if (!trimmed.includes('{{')) {
    const [path, ...filters] = splitPipes(trimmed);
    if (PATH.test(path!.trim())) return renderTemplate(`{{${[path, ...filters].join('|')}}}`, data, today).text.trim();
  }
  return renderTemplate(trimmed, data, today).text.trim();
}

/** The parts of a finished text that say nothing: a heading with nothing under it, or a list mark with no words after it. Such a paper neither goes to a member nor is filed, because a PDF cannot be completed afterwards. */
/** Parts that can honestly have nothing in them. Left empty, the heading is not in the finished letter. */
// In Spanish too: an agency writes its own appointment letter under either heading.
const MAY_BE_EMPTY = ['What to bring', 'Qué traer', 'Qué llevar'];

/** The headings and bare list marks of a text that have nothing under them, each with its line. */
function emptyLines(text: string): Array<{ at: number; part: string }> {
  const lines = text.split('\n').map((l) => l.trim());
  // 1-6 a heading, 7 a line in bold alone, 8 a label in bold with its answer on the same line.
  const level = (line: string) => (/^\*\*[^*]+\*\*$/.test(line) ? 7 : /^\*\*[^*]+:\*\*/.test(line) ? 8 : /^(#{1,6})\s+\S/.exec(line)?.[1]!.length ?? 0);
  const words = (line: string) => line.replace(/^#+\s*|\*\*|:(?=\*\*$)/g, '').trim();
  const out: Array<{ at: number; part: string }> = []; let heading = '';
  lines.forEach((line, at) => {
    const own = level(line);
    if (own && own < 8) {
      heading = words(line);
      // The answer to "**Label:**" stands directly under it; a heading may leave a line free first.
      const next = line.endsWith(':**') ? lines[at + 1] : lines.slice(at + 1).find(Boolean);
      const bound = next ? level(next) : 0;
      if (!next || (bound > 0 && bound <= Math.max(own, line.endsWith(':**') ? 8 : own))) out.push({ at, part: heading });
    } else if (/^([-•*]|\d+[.)])$/.test(line)) out.push({ at, part: heading || 'a list' });
  });
  return out;
}

/** The required parts of a text that say nothing. */
export const emptyParts = (text: string): string[] => [...new Set(emptyLines(text).map((e) => e.part).filter((p) => !MAY_BE_EMPTY.includes(p)))];

/** The text without the parts that may be empty and are. */
export function dropEmptyOptional(text: string): string {
  const gone = new Set(emptyLines(text).filter((e) => MAY_BE_EMPTY.includes(e.part)).map((e) => e.at));
  return gone.size ? text.split('\n').filter((_, at) => !gone.has(at)).join('\n').replace(/\n{3,}/g, '\n\n') : text;
}
export const emptySentence = (name: string, parts: string[]) => `“${name}” has nothing under ${parts.map((p) => `“${p}”`).join(' and ')}.`;
