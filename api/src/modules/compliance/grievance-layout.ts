// The grievance log in the columns a health plan asks for (COMP-091). A person loads the plan's own blank file; its headings become the columns and
// each one is matched to a fact of ours. The export uses a layout only after a named person confirmed it with the plan; until then it uses our own.
// Precedent: export templates of Salesforce Data Loader and the plan file layouts in modules/exchange.
import { z } from 'zod';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { query } from '../../db/client.js';
import { registerDdl } from '../../platform/ddl.js';
import { now } from '../../lib/clock.js';
import { audit } from '../../platform/audit.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import { readTable } from '../exchange/table.js';
import { agencyToday } from '../../lib/agency-date.js';
import { manages } from './flow.js';

registerDdl(`create table if not exists grievance_layout (agency_id uuid not null references agency(id) on delete cascade, payer_id uuid not null, edition text not null, file_type text not null, date_format text not null, columns jsonb not null,
  confirmed_with text, confirmed_on date, confirmed_by text, saved_by text not null, saved_at timestamptz not null, primary key (agency_id, payer_id))`);

/** Every fact of the log, with the headings plans use for it. The order is the order of our own layout. */
export const LOG_FIELDS = {
  number: ['Number', 'grievance number|case number|case id|grievance id|tracking number|log number|reference number'], kind: ['Type', 'case type|grievance or appeal|grievance/appeal|record type'], priority: ['Priority', 'expedited|standard or expedited|urgency'],
  member: ['Member', 'member name|name of member|enrollee name|beneficiary name|patient name'], first_name: ['Member first name', 'first name|enrollee first name'], last_name: ['Member last name', 'last name|enrollee last name'], date_of_birth: ['Date of birth', 'dob|birth date|member dob|member date of birth'],
  member_number: ['Member number', 'agency member id|record number'], cin: ['Medi-Cal ID (CIN)', 'cin|medi-cal id|medi-cal number|client index number|member cin'], plan_member_id: ['Health plan member ID', 'member id|plan member id|health plan id|subscriber id|enrollee id'],
  plan: ['Health plan', 'plan|plan name|payer'], program: ['Program', 'service type|line of business'], provider: ['Agency name', 'provider|provider name|agency|organization|name of provider'], npi: ['Agency NPI', 'npi|provider npi'],
  handled_by: ['Decided by', 'responsible party'], category: ['Category', 'grievance category|grievance type|issue type|nature of grievance|reason code'], own_words: ['What was said', 'description|description of grievance|description of complaint|details of grievance|grievance details|grievance description|complaint|summary of grievance|reason for grievance|nature of complaint'],
  received_on: ['Received', 'date received|received date|date of grievance|date filed|receipt date'], acknowledged_on: ['Acknowledged', 'date acknowledged|acknowledgment date|acknowledgement date|date of acknowledgment letter'], plan_filed_on: ['Sent to health plan', 'date sent to plan|date reported to plan|date forwarded'],
  plan_reference: ['Health plan reference', 'plan reference number|plan case number'], resolution_due: ['Decision due', 'due date|resolution due date'], resolved_on: ['Decided', 'date resolved|resolution date|date closed|disposition date|date of resolution'], outcome: ['Outcome', 'disposition|resolution status|decision|result'],
  resolution: ['Resolution', 'resolution description|action taken|resolution summary|corrective action'], notified_on: ['Result letter', 'date member notified|notification date|resolution letter date|date of resolution letter'], days: ['Days to decide', 'days to resolve|number of days|resolution days'], levels: ['Later levels', 'appeal levels'], status: ['Status', 'case status|current status'],
} as const satisfies Record<string, readonly [string, string]>;
export type LogField = keyof typeof LOG_FIELDS;
const KEYS = Object.keys(LOG_FIELDS) as [LogField, ...LogField[]];
/** Our own layout. Names are in one column there, and what a plan already has beside the member stays out. */
export const OWN_LAYOUT: LogField[] = KEYS.filter((k) => !['first_name', 'last_name', 'date_of_birth', 'cin', 'plan_member_id', 'program', 'provider', 'npi', 'days'].includes(k));
export const DATE_FORMATS = { 'MM/DD/YYYY': '12/24/2026', 'YYYY-MM-DD': '2026-12-24', MMDDYYYY: '12242026', YYYYMMDD: '20261224' } as const;
export type DateFormat = keyof typeof DATE_FORMATS;
export interface LayoutColumn { heading: string; field: LogField | null; /** The same words on every line. */ text?: string | null; /** Our word, and the code or word the plan wants for it. */ words?: Record<string, string> | null }
export interface Layout { payer_id: string; edition: string; file_type: 'csv' | 'xlsx'; date_format: DateFormat; columns: LayoutColumn[]; confirmed_with: string | null; confirmed_on: string | null; confirmed_by: string | null }

const COLUMNS = `payer_id, edition, file_type, date_format, columns, confirmed_with, confirmed_on::text as confirmed_on, confirmed_by`;
export async function layoutOf(agencyId: string, payerId: string): Promise<Layout | null> { return (await query<Layout>(`select ${COLUMNS} from grievance_layout where agency_id = $1 and payer_id = $2`, [agencyId, payerId]))[0] ?? null; }
export const usable = (l: Layout | null): l is Layout => Boolean(l?.confirmed_on && l.confirmed_with);

const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(the|of|a)\b/g, ' ').replace(/\s+/g, ' ').trim();
const BY_WORDS = new Map<string, LogField>(KEYS.flatMap((k) => [LOG_FIELDS[k][0], ...LOG_FIELDS[k][1].split('|')].map((w) => [flat(w), k] as const)));
/** Only an exact heading is matched. Anything else stays open for the person, because a wrong column is worse than an empty one. */
export const proposeColumns = (headings: string[]): LayoutColumn[] => { const used = new Set<LogField>(); return headings.map((heading) => { const field = BY_WORDS.get(flat(heading)); if (!field || used.has(field)) return { heading, field: null }; used.add(field); return { heading, field }; }); };

function mayWork(ctx: Ctx): void { if (!manages(ctx)) throw forbidden('Your role cannot change health plan requirements.'); }
/** The headings of the plan's blank, with a proposal for each. Nothing is saved. */
export async function readLayout(ctx: Ctx, buffer: Buffer, fileName: string): Promise<{ file_type: 'csv' | 'xlsx'; columns: LayoutColumn[] }> {
  mayWork(ctx); const { headers } = await readTable(buffer, fileName); const named = headers.map((h) => h.replace(/\s+/g, ' ').trim());
  if (named.filter(Boolean).length < 2) throw badRequest('The first row with text has only one heading. Delete the title lines above the headings, and then load the file again.');
  if (named.length > 80) throw badRequest('This file has more than 80 columns.');
  return { file_type: /\.xlsx$/i.test(fileName) ? 'xlsx' : 'csv', columns: proposeColumns(named) };
}

const column = z.object({ heading: z.string().trim().max(300).describe('The heading as the plan writes it.'), field: z.enum(KEYS).nullable().describe('The fact that fills the column. Empty leaves the column empty or prints the fixed text.'), text: z.string().trim().max(300).nullish().describe('Fixed text for every line, when no fact fills the column.'), words: z.record(z.string().max(200), z.string().trim().max(200)).nullish().describe('Our word on the left, what the plan wants on the right.') });
defineAction({
  name: 'get_grievance_layout', title: 'Get a plan’s grievance log layout', effect: 'read', permission: ['compliance.manage'], description: 'The columns a health plan asks for in the grievance log, and the facts that can fill them.',
  input: z.object({ payer_id: z.uuid().describe('The health plan.') }),
  run: async (ctx, i) => { await getRecord(ctx, 'payer', i.payer_id, { system: true }); return { layout: await layoutOf(ctx.agency.id, i.payer_id), fields: KEYS.map((key) => ({ key, label: LOG_FIELDS[key][0] })), lists: WORD_LISTS, dates: Object.entries(DATE_FORMATS).map(([value, example]) => ({ value, example })) }; },
});
defineAction({
  name: 'list_grievance_log_plans', title: 'List health plans for the grievance log', effect: 'read', permission: ['compliance.manage'], description: 'The health plans whose grievance log can be exported by itself, each with its layout when one is on file and whether it is confirmed.', input: z.object({}),
  run: async (ctx) => ({ plans: await query<{ id: string; name: string; edition: string | null; confirmed: boolean }>(`select y.id, y.name, l.edition, (l.confirmed_on is not null) as confirmed from o_payer y left join grievance_layout l on l.agency_id = y.agency_id and l.payer_id = y.id
    where y.agency_id = $1 and y.deleted_at is null and (l.payer_id is not null or exists (select 1 from o_grievance g where g.agency_id = y.agency_id and g.payer_id = y.id and g.deleted_at is null) or exists (select 1 from o_plan_requirement q where q.agency_id = y.agency_id and q.payer_id = y.id and q.deleted_at is null)) order by y.name`, [ctx.agency.id]) }),
});
defineAction({
  name: 'save_grievance_layout', title: 'Save a plan’s grievance log layout', effect: 'change', permission: ['compliance.manage'], description: 'Saves the columns of the grievance log for one health plan. The export uses them once it is recorded who at the plan confirmed them.',
  input: z.object({
    payer_id: z.uuid().describe('The health plan.'), edition: z.string().trim().min(1, 'Edition is required.').max(120).describe('Name or date of the plan’s template.'), file_type: z.enum(['csv', 'xlsx']).describe('The file the plan takes.'), date_format: z.enum(Object.keys(DATE_FORMATS) as [DateFormat, ...DateFormat[]]).describe('How dates are written.'),
    columns: z.array(column).min(1, 'Add at least one column.').max(80).describe('The columns in order.'), confirmed_with: z.string().trim().max(200).nullish().describe('Who at the health plan confirmed the layout, or the document that says so.'), confirmed_on: z.iso.date().nullish().describe('The date of the confirmation, YYYY-MM-DD.'),
  }),
  run: async (ctx, i) => {
    const payer = await getRecord(ctx, 'payer', i.payer_id, { system: true }); const by = i.confirmed_with?.trim() || null;
    if (by && !i.confirmed_on) throw fieldError('confirmed_on', 'Date confirmed is required.'); if (i.confirmed_on && !by) throw fieldError('confirmed_with', 'Confirmed with is required.'); if (i.confirmed_on && i.confirmed_on > agencyToday(ctx)) throw fieldError('confirmed_on', 'Date confirmed can’t be later than today.');
    if (!i.columns.some((c) => c.field)) throw badRequest('Choose what fills at least one column.');
    await query(`insert into grievance_layout (agency_id, payer_id, edition, file_type, date_format, columns, confirmed_with, confirmed_on, confirmed_by, saved_by, saved_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      on conflict (agency_id, payer_id) do update set edition = excluded.edition, file_type = excluded.file_type, date_format = excluded.date_format, columns = excluded.columns, confirmed_with = excluded.confirmed_with, confirmed_on = excluded.confirmed_on, confirmed_by = excluded.confirmed_by, saved_by = excluded.saved_by, saved_at = excluded.saved_at`,
    [ctx.agency.id, i.payer_id, i.edition, i.file_type, i.date_format, JSON.stringify(i.columns.map((c) => ({ heading: c.heading, field: c.field, text: c.field ? null : c.text || null, words: c.field && c.words ? Object.fromEntries(Object.entries(c.words).filter(([, v]) => v)) : null }))), by, i.confirmed_on ?? null, by ? ctx.user.name : null, ctx.user.id, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'payer', recordId: i.payer_id, recordLabel: String(payer.name), summary: `Grievance log layout saved: ${i.edition}${by ? `, confirmed with ${by}` : ''}`, ip: ctx.ip, userAgent: ctx.userAgent });
    return { layout: await layoutOf(ctx.agency.id, i.payer_id) };
  },
});
defineAction({
  name: 'delete_grievance_layout', title: 'Delete a plan’s grievance log layout', effect: 'change', permission: ['compliance.manage'], description: 'Removes the layout of one health plan. Its log is exported in our own layout again.',
  input: z.object({ payer_id: z.uuid().describe('The health plan.') }),
  run: async (ctx, i) => { const payer = await getRecord(ctx, 'payer', i.payer_id, { system: true }); await query(`delete from grievance_layout where agency_id = $1 and payer_id = $2`, [ctx.agency.id, i.payer_id]); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'delete', object: 'payer', recordId: i.payer_id, recordLabel: String(payer.name), summary: 'Grievance log layout deleted', ip: ctx.ip, userAgent: ctx.userAgent }); return { ok: true }; },
});

/** Facts that come from a list, so a plan's own codes can stand in place of our words. */
export const WORD_LISTS: Partial<Record<LogField, string>> = { kind: 'grievance_kind', priority: 'grievance_priority', handled_by: 'grievance_handling', category: 'grievance_category', outcome: 'grievance_outcome', status: 'grievance_status' };
const DATES = new Set<LogField>(['date_of_birth', 'received_on', 'acknowledged_on', 'plan_filed_on', 'resolution_due', 'resolved_on', 'notified_on']);
const asDate = (day: string, f: DateFormat) => { const [y, m, d] = day.split('-') as [string, string, string]; return f === 'YYYY-MM-DD' ? day : f === 'MM/DD/YYYY' ? `${m}/${d}/${y}` : f === 'MMDDYYYY' ? `${m}${d}${y}` : `${y}${m}${d}`; };
/** One line of the log in the plan's columns. `facts` holds our words, with dates as YYYY-MM-DD. */
export const lineFor = (layout: Pick<Layout, 'columns' | 'date_format'>, facts: Record<LogField, string>): string[] => layout.columns.map((c) => { if (!c.field) return c.text ?? ''; const v = facts[c.field]; return DATES.has(c.field) && v ? asDate(v, layout.date_format) : c.words?.[v] ?? v; });
