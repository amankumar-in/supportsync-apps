// The text of a template, line by line, as an editor document and back. The stored text stays the one source: the merge language of
// api/src/modules/documents/template.ts. Whatever is opened here and not changed is saved letter for letter as it was.
export type LineKind = 'text' | 'h1' | 'h2' | 'bullet' | 'strong' | 'break';
export interface MergeDoc { type: 'doc'; content: LineNode[] }
export interface LineNode { type: 'line'; attrs: { kind: LineKind; indent: string; /** How many conditions or lists begin before the heading or bullet mark. */ lead?: number }; content?: InlineNode[] }
export type InlineNode = { type: 'text'; text: string } | { type: 'field' | 'part'; attrs: { code: string } };
export interface Field { path: string; label: string; type?: string }
export interface Group { key: string; label: string; list?: boolean; /** The labels already say whose they are ("Agency phone"). */ full?: boolean; fields: Field[] }

const TAG = /\{\{([\s\S]*?)\}\}/g;
export const isPart = (code: string) => /^(#|\/|else$)/.test(code);
const START: Array<[LineKind, RegExp]> = [['h2', /^## /], ['h1', /^# /], ['bullet', /^(\s*)[-•] /]];

/** Conditions and lists that begin before the mark of a heading or bullet: the whole line then stands or falls with them. */
const LEAD = /^(?:\s*\{\{\s*(?:#[\s\S]*?|else|\/if|\/each)\s*\}\})+(?=(?:#{1,2}|[-•]) )/;
const inline = (text: string): InlineNode[] => {
  const out: InlineNode[] = []; let last = 0;
  for (const m of text.matchAll(TAG)) { if (m.index > last) out.push({ type: 'text', text: text.slice(last, m.index) }); last = m.index + m[0].length; out.push({ type: isPart(m[1]!.trim()) ? 'part' : 'field', attrs: { code: m[1]! } }); }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) }); return out;
};
/** What kind of line it is, and its words and fields. */
function lineOf(line: string): LineNode {
  if (/^\s*-{3,}\s*$/.test(line)) return { type: 'line', attrs: { kind: 'break', indent: line } };
  let kind: LineKind = 'text'; let rest = line; let indent = ''; const before = inline(LEAD.exec(line)?.[0] ?? ''); const strong = /^\*\*([^*]+)\*\*$/.exec(line);
  if (strong) { kind = 'strong'; rest = strong[1]!; }
  else { const tail = line.slice(LEAD.exec(line)?.[0].length ?? 0); for (const [k, start] of START) { const m = start.exec(tail); if (m) { kind = k; indent = k === 'bullet' ? m[0] : ''; rest = tail.slice(m[0].length); break; } } }
  const lead = kind === 'text' || kind === 'strong' ? 0 : before.length; const content = [...(lead ? before : []), ...inline(rest)];
  return { type: 'line', attrs: { kind, indent, ...(lead ? { lead } : {}) }, ...(content.length ? { content } : {}) };
}
/** `plain`: every line is text, whatever it begins with. */
export const toDoc = (text: string, plain = false): MergeDoc => ({ type: 'doc', content: text.replace(/\r\n?/g, '\n').replace(TAG, (t) => t.replace(/\n/g, ' ')).split('\n').map(plain ? (line) => { const content = inline(line); return { type: 'line', attrs: { kind: 'text', indent: '' }, ...(content.length ? { content } : {}) }; } : lineOf) });

export function toText(doc: { content?: unknown }): string {
  return ((doc.content ?? []) as LineNode[]).map((l) => {
    const text = (list: InlineNode[]) => list.map((n) => (n.type === 'text' ? n.text : `{{${n.attrs.code}}}`)).join(''); const all = l.content ?? [];
    // Only while those beginnings still stand at the start of the line.
    let lead = 0; while (lead < (l.attrs.lead ?? 0) && all[lead] && (all[lead]!.type === 'part' || !text([all[lead]!]).trim())) lead += 1; const first = text(all.slice(0, lead)); const words = text(all.slice(lead));
    switch (l.attrs.kind) {
      case 'h1': return `${first}# ${words}`; case 'h2': return `${first}## ${words}`; case 'strong': return first + words ? `**${first}${words}**` : '';
      case 'bullet': return `${first}${l.attrs.indent || '- '}${words}`; case 'break': return l.attrs.indent || '---'; default: return first + words;
    }
  }).join('\n');
}

/** The places of the starts, middles and ends of conditions and lists that have lost their other half. */
export function unpaired(codes: string[]): number[] {
  const open: Array<{ at: number; kind: string; middle?: number }> = []; const loose: number[] = [];
  codes.forEach((raw, at) => {
    const code = raw.trim(); if (code.startsWith('#')) { open.push({ at, kind: code.slice(1).split(/\s/)[0]! }); return; }
    if (code === 'else') { const top = open.at(-1); if (top?.kind === 'if' && top.middle === undefined) top.middle = at; else loose.push(at); return; }
    const kind = code.slice(1); const i = open.findLastIndex((o) => o.kind === kind); if (i < 0) { loose.push(at); return; }
    for (const lost of open.splice(i).slice(1)) loose.push(lost.at, ...(lost.middle === undefined ? [] : [lost.middle]));
  });
  for (const lost of open) loose.push(lost.at, ...(lost.middle === undefined ? [] : [lost.middle]));
  return loose.sort((a, b) => a - b);
}

const bare = (path: string) => path.split('|')[0]!.trim();
export interface FieldCode { path: string; filters: string; fallback: string }
/** A field's place, its format and what is printed when it is empty. */
export function readField(code: string): FieldCode {
  const [path = '', ...rest] = code.split('|').map((x) => x.trim()); const fallback = rest.map((r) => /^default\s*:\s*["“']?(.*?)["”']?$/.exec(r)?.[1]).find((x) => x !== undefined) ?? '';
  return { path, filters: rest.filter((r) => !r.startsWith('default')).join(' | '), fallback };
}
export const writeField = (f: FieldCode) => [f.path, f.filters, f.fallback.trim() && `default:"${f.fallback.trim().replace(/["|{}]/g, '')}"`].filter(Boolean).join(' | ');

export interface TableCode { path: string; columns: Array<{ path: string; label: string }> }
/** A table of a list: `table member.medications: name = "Medication"; start_date | date = "Since"`. */
export function readTable(code: string): TableCode {
  const c = code.trim().replace(/^table\s+/, ''); const at = c.indexOf(':');
  return { path: (at < 0 ? c : c.slice(0, at)).trim(), columns: (at < 0 ? '' : c.slice(at + 1)).split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/).flatMap((x) => { const m = /^\s*(.*?)\s*=\s*"([^"]*)"\s*$/.exec(x); return m ? [{ path: m[1]!, label: m[2]! }] : []; }) };
}
export const writeTable = (t: TableCode) => `table ${t.path}: ${t.columns.map((c) => `${c.path} = "${c.label.replace(/["|;{}]/g, ' ').trim()}"`).join('; ')}`;

export type Test = 'filled' | 'empty' | 'is' | 'not';
export interface Condition { path: string; test: Test; value: string }
/** A condition a person can set in three choices, or null for one written by hand, which is shown and kept as it is. */
export function readCondition(code: string): Condition | null {
  const c = code.replace(/^#if\s+/, '').trim(); const P = '([A-Za-z_@][\\w.]*)';
  const plain = new RegExp(`^(not\\s+)?${P}$`).exec(c); if (plain) return { path: plain[2]!, test: plain[1] ? 'empty' : 'filled', value: '' };
  const is = new RegExp(`^${P}\\s*(==|!=)\\s*["“'](.*?)["”']$`).exec(c); return is ? { path: is[1]!, test: is[2] === '==' ? 'is' : 'not', value: is[3]! } : null;
}
export const writeCondition = (c: Condition) => `#if ${c.test === 'empty' ? 'not ' : ''}${c.path}${c.test === 'is' || c.test === 'not' ? ` ${c.test === 'is' ? '==' : '!='} "${c.value.replace(/["{}]/g, '')}"` : ''}`;

const words = (path: string) => { const w = path.split('.').at(-1)!.replaceAll('_', ' '); return w.charAt(0).toUpperCase() + w.slice(1); };
/** What a person reads in place of the code. `inside` is the list the place stands in, whose own fields come first. */
export function nameOf(path: string, groups: Group[], inside?: string | null, format = ''): string {
  const own = inside ? groups.find((g) => g.list && g.key === inside) : undefined; const near = own?.fields.find((f) => bare(f.path) === path); if (near) return near.label;
  for (const g of groups) { if (g.list) { if (g.key === path) return g.label.replace(/\s*\(a list\)$/, ''); continue; } const all = g.fields.filter((f) => bare(f.path) === path); const f = all.find((x) => x.path.split('|').slice(1).join('|').trim() === format) ?? all[0]; if (f) return g.full ? f.label : g.key === 'general' ? f.label.replace(/\s*\(.*\)$/, '') : `${g.label === 'Your agency' ? 'Agency' : g.label.startsWith('The person') ? 'Staff' : g.label}: ${f.label}`; }
  return path === '@number' ? 'Number' : words(path);
}
export function labelOf(code: string, groups: Group[], inside?: string | null): string {
  const c = code.trim(); if (c === 'else') return 'Otherwise'; if (c === '/if') return 'End if'; if (c === '/each') return 'End list';
  if (c.startsWith('#each ')) return `For each: ${nameOf(c.slice(6).trim(), groups, inside)}`;
  if (c.startsWith('#if ')) { const t = readCondition(c); if (!t) return `If ${c.slice(4)}`; const n = nameOf(t.path, groups, inside); return t.test === 'filled' ? `If ${n} is filled` : t.test === 'empty' ? `If ${n} is empty` : `If ${n} ${t.test === 'is' ? 'is' : 'is not'} “${t.value}”`; }
  if (c.startsWith('table ')) { const t = readTable(c); return `Table: ${nameOf(t.path, groups, inside)} (${t.columns.map((x) => x.label).join(', ')})`; }
  const f = readField(c); return `${nameOf(f.path, groups, inside, f.filters)}${f.fallback ? `, or “${f.fallback}”` : ''}`;
}
