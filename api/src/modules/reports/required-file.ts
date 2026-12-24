// What a receiver asks of a required report beyond its text: checks its figures must pass, and the file it is submitted in. Both belong to the report on the schedule,
// so another state, plan or program is added without a change of the app. The file holds the figures and texts of the approved version, never a name of a member.
import { z } from 'zod';
import { badRequest } from '../../lib/errors.js';
import { writeXlsx } from '../exchange/table.js';
import { toCsv } from '../workforce/service.js';
import { FIGURES, type FigureSet } from './required-figures.js';

export const COMPARE = { at_most: 'can’t be more than', at_least: 'can’t be less than', equal: 'must be equal to' } as const;
export const checkInput = z.object({ figure: z.string().max(60).describe('Key of the figure.'), compare: z.enum(['at_most', 'at_least', 'equal']).describe('How it is compared.'), other: z.string().max(60).nullish().describe('Key of the figure it is compared with.'), number: z.number().int().min(0).max(1_000_000_000).nullish().describe('Or the number it is compared with.') });
export type Check = z.infer<typeof checkInput>;
/** What a column of the file can hold. A file with one row for each figure also has the figure’s own name and values. */
export const SOURCES = ['figure', 'before', 'section', 'text', 'agency', 'npi', 'tax_id', 'recipient', 'report', 'period_start', 'period_end', 'due_on', 'prepared_by', 'approved_by', 'approved_on', 'figure_name', 'figure_value', 'figure_before'] as const;
const PER_FIGURE = ['figure_name', 'figure_value', 'figure_before'];
export const layoutInput = z.object({
  format: z.enum(['csv', 'xlsx']).describe('Format of the file.'), rows: z.enum(['report', 'figure']).describe('One row for the whole report, or one for each figure.'), dates: z.enum(['YYYY-MM-DD', 'MM/DD/YYYY', 'YYYYMMDD']).describe('How dates are written.'),
  name: z.string().trim().max(120).nullish().describe('File name. {period} and {agency} are filled in.'),
  columns: z.array(z.object({ header: z.string().trim().min(1, 'Enter a heading for each column.').max(120).describe('Heading of the column, as the receiver writes it.'), from: z.enum(SOURCES).describe('What the column holds.'), key: z.string().max(200).nullish().describe('Key of the figure or section, or the fixed text.'), required: z.boolean().nullish().describe('The file cannot be made while it is empty.') })).min(1, 'Add at least one column.').max(80).describe('Columns, in order.'),
});
export type Layout = z.infer<typeof layoutInput>;
interface Rule { name: string; goes_to: string; figures: string | null; sections: Array<{ key: string; label: string }> }
interface Counts { now: FigureSet; before: FigureSet | null }

/** What is wrong with checks or a layout, in one sentence, or null. */
export function ruleProblem(r: Rule, checks: Check[], layout: Layout | null): { field: 'checks' | 'layout'; text: string } | null {
  const keys = new Set(r.figures ? FIGURES[r.figures]!.rows.map((x) => x.key) : []); const sections = new Set(r.sections.map((s) => s.key));
  for (const c of checks) {
    if (!keys.has(c.figure) || (c.other && !keys.has(c.other))) return { field: 'checks', text: 'A check names a figure that this report does not have.' };
    if (!c.other && c.number == null) return { field: 'checks', text: 'Choose a figure or enter a number to compare with.' }; if (c.other === c.figure) return { field: 'checks', text: 'A figure can’t be compared with itself.' };
  }
  for (const c of layout?.columns ?? []) {
    if (['figure', 'before'].includes(c.from) && !keys.has(c.key ?? '')) return { field: 'layout', text: `Choose the figure of the column “${c.header}”.` }; if (c.from === 'section' && !sections.has(c.key ?? '')) return { field: 'layout', text: `Choose the section of the column “${c.header}”.` };
    if (c.from === 'text' && !c.key?.trim()) return { field: 'layout', text: `Enter the fixed text of the column “${c.header}”.` }; if (PER_FIGURE.includes(c.from) && layout!.rows !== 'figure') return { field: 'layout', text: `The column “${c.header}” needs one row for each figure.` };
  }
  if (layout?.rows === 'figure' && !keys.size) return { field: 'layout', text: 'Choose the figures of this report first.' }; const heads = (layout?.columns ?? []).map((c) => c.header.toLowerCase()); if (new Set(heads).size !== heads.length) return { field: 'layout', text: 'Two columns have the same heading.' }; return null;
}

/** The checks that the figures do not pass, each as a sentence with both numbers. */
export function failedChecks(figures: string | null, checks: Check[], c: Counts | null): string[] {
  if (!figures || !c) return []; const label = (k: string) => FIGURES[figures]!.rows.find((x) => x.key === k)?.label ?? k; const n = (v: number) => v.toLocaleString('en-US');
  return checks.flatMap((x) => { const a = c.now[x.figure] ?? 0; const b = x.other ? c.now[x.other] ?? 0 : x.number ?? 0; if (x.compare === 'at_most' ? a <= b : x.compare === 'at_least' ? a >= b : a === b) return [];
    return [`${label(x.figure)} (${n(a)}) ${COMPARE[x.compare]} ${x.other ? `${label(x.other)} (${n(b)})` : n(b)}`]; });
}

export interface FileFacts { rule: Rule; layout: Layout; counts: Counts | null; texts: Record<string, string>; period: { start: string; end: string; name: string; due: string }; agency: { name: string; npi: string | null; tax_id: string | null }; prepared_by: string | null; approved_by: string | null; approved_on: string | null }
/** The rows of the file and the required columns that are empty. */
export function fileRows(f: FileFacts): { rows: string[][]; empty: string[] } {
  const date = (d: string | null) => (!d ? '' : f.layout.dates === 'YYYYMMDD' ? d.replace(/-/g, '') : f.layout.dates === 'MM/DD/YYYY' ? `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}` : d);
  const figures = f.rule.figures ? FIGURES[f.rule.figures]!.rows : []; const num = (v: number | undefined) => (v === undefined ? '' : String(v));
  const cell = (c: Layout['columns'][number], row: { key: string; label: string } | null): string => {
    switch (c.from) {
      case 'figure': return num(f.counts?.now[c.key!]); case 'before': return num(f.counts?.before?.[c.key!]); case 'section': return f.texts[c.key!] ?? ''; case 'text': return c.key ?? '';
      case 'agency': return f.agency.name; case 'npi': return f.agency.npi ?? ''; case 'tax_id': return f.agency.tax_id ?? ''; case 'recipient': return f.rule.goes_to; case 'report': return f.rule.name;
      case 'period_start': return date(f.period.start); case 'period_end': return date(f.period.end); case 'due_on': return date(f.period.due); case 'prepared_by': return f.prepared_by ?? ''; case 'approved_by': return f.approved_by ?? ''; case 'approved_on': return date(f.approved_on);
      case 'figure_name': return row?.label ?? ''; case 'figure_value': return num(f.counts?.now[row?.key ?? '']); case 'figure_before': return num(f.counts?.before?.[row?.key ?? '']);
    }
  };
  const lines = (f.layout.rows === 'figure' ? figures : [null]).map((row) => f.layout.columns.map((c) => cell(c, row)));
  return { rows: [f.layout.columns.map((c) => c.header), ...lines], empty: f.layout.columns.filter((c, i) => c.required && lines.some((l) => !l[i]!.trim())).map((c) => c.header) };
}
export async function reportFile(f: FileFacts): Promise<{ name: string; mime: string; bytes: Buffer }> {
  const { rows, empty } = fileRows(f); if (empty.length) throw badRequest(`The file needs ${empty.join(', ')}. ${empty.length === 1 ? 'It is' : 'They are'} empty.`);
  const safe = (s: string) => s.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, ''); const named = f.layout.name?.trim() ? f.layout.name.replace(/\{period\}/g, f.period.name).replace(/\{agency\}/g, f.agency.name) : `${f.rule.name} ${f.period.name}`;
  const name = `${safe(named.replace(/\.(csv|xlsx)$/i, '')) || 'report'}.${f.layout.format}`;
  return f.layout.format === 'csv' ? { name, mime: 'text/csv; charset=utf-8', bytes: Buffer.from(toCsv(rows)) } : { name, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: await writeXlsx([{ name: 'Report', rows }]) };
}
/** One rule or layout in words, for the history of the setup. */
export const checkWords = (figures: string | null, c: Check): string => { const label = (k: string) => (figures && FIGURES[figures]?.rows.find((x) => x.key === k)?.label) || 'A figure'; return `${label(c.figure)} ${COMPARE[c.compare]} ${c.other ? label(c.other) : String(c.number ?? 0)}`; };
