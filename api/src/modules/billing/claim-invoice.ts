// Invoices to a health plan or a county. A plan's invoice holds the DHCS minimum data elements, labelled and ordered as DHCS prints them; the plan's own
// template may rename, reorder and add columns but never drop one. A county's invoice follows the format of its signed contract, with attendance and
// no-show terms from that contract only. Every cell of the workbook is text, so that a number starting with zero stays whole.
import { z } from 'zod';
import { defineAction, fieldError } from '../../platform/actions.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { writeXlsx } from '../exchange/table.js';
import type { ClaimDoc } from './edi837.js';
import { invoicePayload } from './forms.js';
import { find, get, rows, update, type Row } from './store.js';
import { approvedRoute } from './route-register.js';

export const DEFAULT_LAYOUT = 'DHCS default layout, not a plan template';
type Payload = ReturnType<typeof invoicePayload>;
const NO_CLAIM = { claimId: '', claimNumber: '', frequency: '1', billingProvider: { name: '', npi: '', taxId: null }, subscriber: { memberId: '', lastName: '', firstName: '', dob: null, sex: 'U' }, payer: { name: '', payerId: '', filingIndicator: '' }, placeOfService: '', diagnoses: [], totalCharge: 0, serviceFrom: '', serviceTo: '', lines: [{ lineNumber: 1, controlNumber: '', serviceDate: '', code: '', modifiers: [], charge: 0, units: 0, pointers: [] }] } as unknown as ClaimDoc;
const cells = (p: Payload, i: number): Array<[string, string]> => [...Object.entries(p.provider), ...Object.entries(p.member), ...Object.entries(p.services[i] ?? {}), ['Invoice Amount', p['Invoice Amount']] as [string, string], ...Object.entries(p.administrative)].map(([k, v]) => [k, String(v ?? '')]);
/** The names of every DHCS element, in DHCS order. */
export const DHCS_ELEMENTS: string[] = cells(invoicePayload(NO_CLAIM, { number: '', date: '' }), 0).map(([k]) => k);

export interface InvoiceTemplate { name: string; confirmed_on: string; reference: string; columns: Array<{ element?: string; label: string; value?: string }> }
export const invoiceTemplate = z.object({
  name: z.string().trim().min(2).max(120), confirmed_on: z.iso.date('Enter the date the plan confirmed it.'), reference: z.string().trim().min(3, 'Say where the plan’s confirmation is kept.').max(300),
  columns: z.array(z.object({ element: z.string().max(120).optional(), label: z.string().trim().min(1).max(120), value: z.string().max(200).optional() }).strict()).min(1).max(80),
}).strict();
/** A plan's template keeps every DHCS element once; what it adds has a fixed value. */
export function checkTemplate(input: unknown): InvoiceTemplate {
  const t = invoiceTemplate.parse(input); const used = t.columns.map((c) => c.element).filter((e): e is string => Boolean(e));
  const unknown = used.find((e) => !DHCS_ELEMENTS.includes(e)); if (unknown) throw badRequest(`“${unknown}” is not a DHCS invoice element.`);
  const twice = used.find((e, i) => used.indexOf(e) !== i); if (twice) throw badRequest(`“${twice}” is in the template twice.`);
  const missing = DHCS_ELEMENTS.filter((e) => !used.includes(e)); if (missing.length) throw badRequest(`A plan template may rename or move a DHCS element, not leave it out. Missing: ${missing.join(', ')}.`);
  return t;
}
export async function templateFor(ctx: Ctx, payerId: string): Promise<InvoiceTemplate | null> { const route = await approvedRoute(ctx, payerId, 'claims_out'); return route?.route_type === 'invoice' && route.invoice_template ? route.invoice_template as unknown as InvoiceTemplate : null; }

export function invoiceSheets(payloads: Payload[], template: InvoiceTemplate | null): Array<{ name: string; rows: string[][] }> {
  const columns = template?.columns ?? DHCS_ELEMENTS.map((e) => ({ element: e, label: e }));
  const body = payloads.flatMap((p) => p.services.map((_, i) => { const at = new Map(cells(p, i)); return columns.map((c) => (c.element ? at.get(c.element) ?? '' : (c as { value?: string }).value ?? '')); }));
  return [{ name: 'Invoice', rows: [columns.map((c) => c.label), ...body] }, { name: 'Layout', rows: [['Layout'], [template ? `${template.name}, confirmed by the plan on ${usDay(template.confirmed_on)}` : DEFAULT_LAYOUT]] }];
}

/** One invoice holds the services of one member, one day and one provider (BILL-133). */
export async function oneDayOneProvider(ctx: Ctx, claim: Row, lines: Row[]): Promise<void> {
  if (await countyFormat(ctx, claim)) return;
  if (new Set(lines.map((l) => String(l.service_date))).size > 1) throw badRequest('An invoice holds the services of one day. Split this claim by date first.');
  if (new Set(lines.map((l) => String(l.rendering_user_id ?? ''))).size > 1) throw badRequest('An invoice holds the services of one provider. Split this claim by staff first.');
  const [other] = await query<{ number: string }>(`select c.number from o_claim c join o_service_line l on l.claim_id = c.id and l.deleted_at is null where c.agency_id = $1 and c.deleted_at is null and c.id <> $2 and c.payer_id = $3 and c.member_id = $4 and l.service_date = $5 and coalesce(l.rendering_user_id::text, '') = $6 and c.status not in ('voided', 'superseded') and c.original_claim_id is distinct from $2 and c.id is distinct from $7 limit 1`,
    [ctx.agency.id, claim.id, claim.payer_id, claim.member_id, lines[0]?.service_date ?? null, String(lines[0]?.rendering_user_id ?? ''), claim.original_claim_id ?? null]);
  if (other) throw badRequest(`Claim ${other.number} has other services of this member, day and provider. They go on one invoice: put them on one claim.`);
}

// ----- County contracts -----
/** What a column of a county invoice can hold. Nothing else is offered: a value comes from the service record. */
export const COUNTY_VALUES = {
  invoice_number: 'Invoice number', invoice_date: 'Invoice date', contract: 'Contract reference', provider_name: 'Provider name', provider_npi: 'Provider NPI', provider_tax_id: 'Provider tax ID', member_name: 'Member name', member_id: 'Member ID', member_dob: 'Date of birth',
  service_date: 'Date of service', start_time: 'Start time', end_time: 'End time', minutes: 'Minutes', code: 'Procedure code', modifiers: 'Modifiers', service: 'Service', staff: 'Staff', place: 'Place of service', units: 'Units', unit_price: 'Unit price', amount: 'Amount', attendance: 'Attendance', authorization: 'Authorization number', fixed: 'Fixed text',
} as const;
export const countyFormatInput = z.object({
  name: z.string().trim().min(2).max(120), reference: z.string().trim().min(3, 'Name the signed contract and exhibit.').max(300), columns: z.array(z.object({ value: z.enum(Object.keys(COUNTY_VALUES) as [keyof typeof COUNTY_VALUES, ...Array<keyof typeof COUNTY_VALUES>]), label: z.string().trim().min(1).max(120), text: z.string().max(200).optional() }).strict()).min(1).max(60),
  /** What the signed contract says about missed appointments. */
  no_show: z.enum(['not_stated', 'listed_unpaid', 'paid']), no_show_terms: z.string().trim().max(500).optional(),
}).strict();
export type CountyFormat = z.infer<typeof countyFormatInput>;
export function checkCountyFormat(input: unknown): CountyFormat {
  const f = countyFormatInput.parse(input); if (f.no_show !== 'not_stated' && (f.no_show_terms ?? '').length < 5) throw fieldError('no_show_terms', 'Write the contract’s wording on missed appointments.');
  if (!f.columns.some((c) => c.value === 'amount')) throw badRequest('An invoice needs an amount column.'); return f;
}
export async function countyFormat(ctx: Ctx, claim: Row): Promise<CountyFormat | null> { return ((await find(ctx, 'payer_contract', claim.contract_id))?.invoice_format as CountyFormat | null) ?? null; }

export async function countySheets(ctx: Ctx, claim: Row, doc: ClaimDoc, lines: Row[], invoice: { number: string; date: string }, format: CountyFormat): Promise<Array<{ name: string; rows: string[][] }>> {
  const people = new Map((await query<{ id: string; name: string }>(`select id::text as id, name from "user" where id::text = any($1::text[])`, [lines.map((l) => String(l.rendering_user_id ?? '')).filter(Boolean)])).map((u) => [u.id, u.name]));
  const us = (d: string) => (d ? `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}` : ''); const clock = (t: unknown) => String(t ?? '').slice(0, 5);
  const missed = format.no_show === 'listed_unpaid' ? await query<Row>(`select e.start_at, e.title, u.name as staff, to_char(e.start_at at time zone $5, 'YYYY-MM-DD') as day, to_char(e.start_at at time zone $5, 'HH24:MI') as at_time from o_calendar_event e left join "user" u on u.id = e.staff_id where e.agency_id = $1 and e.deleted_at is null and e.kind = 'appointment' and e.status = 'no_show' and e.member_id = $2 and (e.start_at at time zone $5)::date between $3::date and $4::date order by e.start_at`, [ctx.agency.id, claim.member_id, doc.serviceFrom, doc.serviceTo, ctx.agency.timezone]) : [];
  const common = { invoice_number: invoice.number, invoice_date: us(invoice.date), contract: format.reference, provider_name: doc.billingProvider.name, provider_npi: doc.billingProvider.npi, provider_tax_id: doc.billingProvider.taxId ?? '', member_name: `${doc.subscriber.lastName}, ${doc.subscriber.firstName}`, member_id: doc.subscriber.memberId, member_dob: us(doc.subscriber.dob ?? '') };
  const body: Array<Record<string, string>> = [
    ...doc.lines.map((l, i) => { const s = lines.find((x) => x.id === l.serviceLineId) ?? lines[i] ?? {}; return { ...common, service_date: us(l.serviceDate), start_time: clock(s.start_time), end_time: clock(s.end_time), minutes: l.minutes == null ? '' : String(l.minutes), code: l.code, modifiers: l.modifiers.join(', '), service: String(s.charge_label ?? l.code), staff: people.get(String(s.rendering_user_id ?? '')) ?? '', place: l.placeOfService ?? doc.placeOfService, units: String(l.units), unit_price: (l.units ? l.charge / l.units : l.charge).toFixed(2), amount: l.charge.toFixed(2), attendance: 'Attended', authorization: l.authorizationNumber ?? doc.authorizationNumber ?? '' }; }),
    ...missed.map((e) => ({ ...common, service_date: us(e.day), start_time: e.at_time, end_time: '', minutes: '0', code: '', modifiers: '', service: 'Missed appointment', staff: e.staff ?? '', place: '', units: '0', unit_price: '0.00', amount: '0.00', attendance: 'No-show', authorization: '' })),
  ];
  const total = format.columns.map((c, i) => (c.value === 'amount' ? doc.totalCharge.toFixed(2) : i === 0 ? 'Total' : ''));
  return [{ name: 'Invoice', rows: [format.columns.map((c) => c.label), ...body.map((r) => format.columns.map((c) => (c.value === 'fixed' ? c.text ?? '' : r[c.value] ?? ''))), total] }, { name: 'Contract', rows: [['Format', format.name], ['Contract', format.reference], ['Missed appointments', format.no_show === 'not_stated' ? 'The contract does not say' : format.no_show_terms ?? '']] }];
}

/** The invoice as an Excel file. Before it is recorded as sent it carries no number. */
export async function invoiceWorkbook(ctx: Ctx, claimId: string, build: (claim: Row) => Promise<{ doc: ClaimDoc; lines: Row[]; member: { homelessIndicator: boolean; mrn: string | null } }>, day: string): Promise<{ name: string; file: Buffer }> {
  const claim = await get(ctx, 'claim', claimId); const { doc, lines, member } = await build(claim);
  const sent = (await rows(ctx, 'claim_submission', `t.claim_id = $2 and t.route = 'invoice' and t.status <> 'withdrawn'`, [claimId], 'order by t.created_at desc limit 1'))[0]; const kept = sent?.file_content ? JSON.parse(String(sent.file_content)) as Payload & { sheets?: Array<{ name: string; rows: string[][] }> } : null;
  // What was sent is given out again exactly as it was, also after the template changed.
  if (kept?.sheets) return { name: `invoice-${String(kept.administrative['Invoice Number'])}.xlsx`, file: await writeXlsx(kept.sheets) };
  const printed = kept ? String(kept.administrative['Invoice Date (MM/DD/YYYY)']) : ''; const invoice = kept ? { number: String(kept.administrative['Invoice Number']), date: `${printed.slice(6)}-${printed.slice(0, 2)}-${printed.slice(3, 5)}` } : { number: 'Assigned when sent', date: day };
  const format = await countyFormat(ctx, claim); const sheets = format ? await countySheets(ctx, claim, doc, lines, invoice, format) : invoiceSheets([kept ?? invoicePayload(doc, { ...invoice, homelessIndicator: member.homelessIndicator, mrn: member.mrn })], await templateFor(ctx, String(claim.payer_id)));
  return { name: `invoice-${kept ? invoice.number : String(claim.number)}.xlsx`, file: await writeXlsx(sheets) };
}

defineAction({
  name: 'set_county_invoice_format', title: 'Set a county contract’s invoice format', effect: 'change', permission: ['payer_contract.edit'],
  description: 'Sets the columns of the invoice that a signed county contract asks for and what it says about missed appointments. Claims under the contract then go as invoices in this format and never in an electronic file. Leave format empty to remove it.',
  input: z.object({ contract_id: z.uuid().describe('The contract.'), format: countyFormatInput.nullable().describe('The format; empty removes it.') }),
  run: async (ctx, i) => {
    const format = i.format ? checkCountyFormat(i.format) : null; const contract = await get(ctx, 'payer_contract', i.contract_id);
    return { contract: await update(ctx, 'payer_contract', contract.id, { invoice_format: format, ...(format ? { claim_form: 'invoice' } : {}) }, format ? `County invoice format: ${format.name} (${format.reference})` : 'County invoice format removed') };
  },
});
defineAction({ name: 'get_invoice_elements', title: 'Get the elements an invoice can hold', effect: 'read', permission: ['payer_contract.view'], description: 'The DHCS invoice elements in order, and what a column of a county invoice can hold.', input: z.object({}), run: async () => ({ dhcs: DHCS_ELEMENTS, county: Object.entries(COUNTY_VALUES).map(([value, label]) => ({ value, label })) }) });
