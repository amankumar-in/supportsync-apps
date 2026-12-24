// Payer enrollment beside its record: the contact log with the payer (WORK-055) and provider rosters in the layout a payer asks for (WORK-059).
// Precedent: Medallion, where each enrollment keeps its payer calls with the next follow-up, and a roster is built from a payer's template.
// SupportSync ships no layout: a template names the payer's published document it was taken from.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { fieldError, forbidden, notFound } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { agencyPicklists, createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import { closeTask } from '../clinical/common.js';
import { writeCsv, writeXlsx } from '../exchange/table.js';
import { dayOf } from './logic.js';
import { INTERNAL } from './objects-people.js';

const KEEPERS = ['credentialing.manage', 'workforce.manage'];
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const mayKeep = (ctx: Ctx) => { if (!KEEPERS.some((p) => ctx.can(p))) throw forbidden('You need the credentialing permission for this.'); };

// ----- Contact log -----
export const CONTACT_METHODS = { phone: 'Phone', email: 'Email', portal: 'Payer portal', fax: 'Fax', mail: 'Mail', meeting: 'Meeting' } as const;
export interface ContactEntry { id: string; date: string; method: keyof typeof CONTACT_METHODS; person: string | null; note: string; reference: string | null; follow_up: string | null; by: string; at: string }

defineAction({
  name: 'log_enrollment_contact', title: 'Log payer contact', effect: 'change', permission: [], description: 'Adds one contact with the payer to an enrollment and sets the next follow-up date. The follow-up becomes a task on its day.',
  input: z.object({
    enrollment_id: z.uuid().describe('The payer enrollment.'), date: day.describe('Day of the contact, YYYY-MM-DD.'), method: z.enum(Object.keys(CONTACT_METHODS) as [ContactEntry['method']]).describe('How the payer was contacted.'),
    person: z.string().trim().max(120).optional().describe('Who answered at the payer.'), reference: z.string().trim().max(80).optional().describe('Call or ticket number.'),
    note: z.string().trim().min(1, 'Enter what was said.').max(2000).describe('What was said.'), follow_up: day.nullish().describe('Next follow-up date, YYYY-MM-DD.'),
  }),
  run: async (ctx, i) => {
    mayKeep(ctx); const row = await getRecord(ctx, 'payer_enrollment', i.enrollment_id); const today = agencyToday(ctx);
    if (i.date > today) throw fieldError('date', 'The contact date cannot be in the future.');
    if (i.follow_up && i.follow_up < today) throw fieldError('follow_up', 'The next follow-up cannot be in the past.');
    const log = Array.isArray(row.contact_log) ? (row.contact_log as ContactEntry[]) : [];
    const entry: ContactEntry = { id: crypto.randomUUID(), date: i.date, method: i.method, person: i.person || null, note: i.note, reference: i.reference || null, follow_up: i.follow_up ?? null, by: ctx.user.name, at: now().toISOString() };
    // The contact answers the open follow-up; a new date starts the next one.
    await closeTask(ctx, `payer_enrollment:${row.id}`);
    await updateRecord(ctx, 'payer_enrollment', row.id, { contact_log: [...log, entry], follow_up_date: i.follow_up ?? null, follow_up_task_id: null, [INTERNAL]: true }, { system: true });
    return { ok: true, entries: log.length + 1 };
  },
});

// ----- Rosters -----
interface RosterPerson {
  name: string; legal_name: string | null; work_email: string | null; work_phone: string | null; job_title: string | null; credential_suffix: string | null; npi: string | null; taxonomy_code: string | null; caqh_id: string | null; languages: unknown; specialties: unknown; populations: unknown; start_date: unknown; end_date: unknown;
  site: string | null; street: string | null; unit: string | null; city: string | null; state: string | null; zip: string | null; county: string | null; site_phone: string | null; site_fax: string | null; site_npi: string | null; hours: string | null;
  provider_number: string | null; status: string; effective_date: unknown; enrollment_end: unknown; recredentialing_due: unknown;
  license_type: string | null; license_name: string | null; license_number: string | null; license_state: string | null; license_issued: unknown; license_expires: unknown; dea: string | null;
}
type Value = (p: RosterPerson, c: { agency: string; tax_id: string | null; group_npi: string | null; label: (list: string, v: unknown) => string }) => unknown;
const parts = (p: RosterPerson) => { const words = (p.legal_name || p.name).trim().split(/\s+/); return { first: words[0] ?? '', middle: words.length > 2 ? words.slice(1, -1).join(' ') : '', last: words.length > 1 ? words[words.length - 1]! : '' }; };
const words = (v: unknown) => (Array.isArray(v) ? v.join('; ') : v);
/** What a column can hold. Every value comes from a record; the template only orders and names them. */
export const ROSTER_VALUES: Record<string, { label: string; value: Value }> = {
  last_name: { label: 'Last name', value: (p) => parts(p).last }, first_name: { label: 'First name', value: (p) => parts(p).first }, middle_name: { label: 'Middle name', value: (p) => parts(p).middle }, full_name: { label: 'Full name', value: (p) => p.legal_name || p.name },
  suffix: { label: 'Credential suffix', value: (p) => p.credential_suffix }, job_title: { label: 'Job title', value: (p) => p.job_title }, npi: { label: 'Provider NPI', value: (p) => p.npi }, taxonomy: { label: 'Taxonomy code', value: (p) => p.taxonomy_code }, caqh: { label: 'CAQH ID', value: (p) => p.caqh_id },
  provider_number: { label: 'Payer provider ID', value: (p) => p.provider_number }, status: { label: 'Enrollment status', value: (p, c) => c.label('wf_enrollment_status', p.status) }, effective: { label: 'Enrollment effective date', value: (p) => dayOf(p.effective_date) }, ends: { label: 'Enrollment end date', value: (p) => dayOf(p.enrollment_end) }, recredentialing: { label: 'Recredentialing due date', value: (p) => dayOf(p.recredentialing_due) },
  license_type: { label: 'License type', value: (p, c) => c.label('wf_override_license', p.license_type) || p.license_name }, license_number: { label: 'License number', value: (p) => p.license_number }, license_state: { label: 'License state', value: (p) => (p.license_state ?? '').toUpperCase() }, license_issued: { label: 'License issue date', value: (p) => dayOf(p.license_issued) }, license_expires: { label: 'License expiration date', value: (p) => dayOf(p.license_expires) }, dea: { label: 'DEA number', value: (p) => p.dea },
  languages: { label: 'Languages', value: (p, c) => (Array.isArray(p.languages) ? p.languages.map((l) => c.label('language', l)).join('; ') : '') }, specialties: { label: 'Specialties', value: (p) => words(p.specialties) }, populations: { label: 'Populations served', value: (p) => words(p.populations) },
  work_email: { label: 'Work email', value: (p) => p.work_email }, work_phone: { label: 'Work phone', value: (p) => p.work_phone }, hired: { label: 'Start date', value: (p) => dayOf(p.start_date) }, left: { label: 'Last day', value: (p) => dayOf(p.end_date) },
  site: { label: 'Site name', value: (p) => p.site }, site_street: { label: 'Site street address', value: (p) => [p.street, p.unit].filter(Boolean).join(', ') }, site_city: { label: 'Site city', value: (p) => p.city }, site_state: { label: 'Site state', value: (p) => (p.state ?? '').toUpperCase() }, site_zip: { label: 'Site ZIP code', value: (p) => p.zip }, site_county: { label: 'Site county', value: (p, c) => c.label('county_ca', p.county) },
  site_phone: { label: 'Site phone', value: (p) => p.site_phone }, site_fax: { label: 'Site fax', value: (p) => p.site_fax }, site_npi: { label: 'Site NPI', value: (p) => p.site_npi }, site_hours: { label: 'Site hours', value: (p) => p.hours },
  agency: { label: 'Agency name', value: (_, c) => c.agency }, tax_id: { label: 'Agency tax ID', value: (_, c) => c.tax_id }, group_npi: { label: 'Agency NPI', value: (_, c) => c.group_npi }, fixed: { label: 'Fixed text', value: () => '' }, empty: { label: 'Leave empty', value: () => '' },
};
const DATES = ['iso', 'us', 'compact'] as const;
const dateAs = (value: string, style: (typeof DATES)[number]) => { const [y, m, d] = value.split('-'); return style === 'us' ? `${m}/${d}/${y}` : style === 'compact' ? `${y}${m}${d}` : value; };
const column = z.object({ label: z.string().trim().min(1, 'Enter the heading.').max(120), value: z.string().refine((v) => v in ROSTER_VALUES, 'Choose what the column holds.'), text: z.string().trim().max(200).optional(), must: z.boolean().optional() });
type Column = z.infer<typeof column>;

defineAction({ name: 'get_roster_values', title: 'What a roster column can hold', effect: 'read', permission: [], description: 'The facts that a column of a provider roster can be filled with.', input: z.object({}), run: async (ctx) => { mayKeep(ctx); return { values: Object.entries(ROSTER_VALUES).map(([value, v]) => ({ value, label: v.label })) }; } });

defineAction({
  name: 'save_roster_template', title: 'Save a roster template', effect: 'change', permission: [], description: 'Saves the layout of a payer’s provider roster: the payer’s document it comes from and its columns in order.',
  input: z.object({
    template_id: z.uuid().optional().describe('An existing template; leave out for a new one.'), name: z.string().trim().min(1, 'Name is required.').max(120).describe('Name of the template.'), payer_id: z.uuid().describe('The payer that asks for it.'),
    source_title: z.string().trim().min(1, 'Payer document is required.').max(200).describe('The payer’s document with this layout.'), source_url: z.url().max(500).or(z.literal('')).optional().describe('Where the payer publishes it.'), source_checked_on: day.describe('Day the document was read, YYYY-MM-DD.'),
    file_type: z.enum(['xlsx', 'csv']).describe('File the payer takes.'), date_style: z.enum(DATES).describe('How dates are written: iso 2026-12-31, us 12/31/2026, compact 20261231.'), columns: z.array(column).min(1, 'Add at least one column.').max(80).describe('Columns in order: label, value (from get_roster_values), text for a fixed one, must when the payer refuses an empty value.'),
  }),
  run: async (ctx, i) => {
    mayKeep(ctx); await getRecord(ctx, 'payer', i.payer_id); if (i.source_checked_on > agencyToday(ctx)) throw fieldError('source_checked_on', 'The date cannot be in the future.');
    i.columns.forEach((c, n) => { if (c.value === 'fixed' && !c.text) throw fieldError(`columns.${n}.text`, 'Enter the text of this column.'); });
    const { template_id, ...values } = i; const row = { ...values, source_url: i.source_url || null, [INTERNAL]: true };
    const saved = template_id ? await updateRecord(ctx, 'roster_template', template_id, row, { system: true }) : await createRecord(ctx, 'roster_template', row, { system: true }); return { id: saved.id };
  },
});
defineAction({
  name: 'delete_roster_template', title: 'Delete a roster template', effect: 'final', permission: [], description: 'Deletes the layout. Rosters already sent are not affected.', input: z.object({ template_id: z.uuid().describe('The template.') }),
  run: async (ctx, i) => { mayKeep(ctx); await getRecord(ctx, 'roster_template', i.template_id, { system: true }); await updateRecord(ctx, 'roster_template', i.template_id, { retired: true, [INTERNAL]: true }, { system: true }); return { ok: true }; },
});
defineAction({
  name: 'list_roster_templates', title: 'Roster templates', effect: 'read', permission: [], description: 'The provider roster layouts on file, with the payer document each was taken from.', input: z.object({}),
  run: async (ctx) => {
    mayKeep(ctx);
    const rows = await query<Record<string, unknown>>(`select r.id, r.name, r.payer_id, p.name as payer, r.source_title, r.source_url, r.source_checked_on, r.file_type, r.date_style, r.columns, r.last_made_at, r.last_made_by from o_roster_template r left join o_payer p on p.id = r.payer_id where r.agency_id = $1 and r.deleted_at is null and r.retired is not true order by p.name, r.name`, [ctx.agency.id]);
    return { templates: rows.map((r) => ({ ...r, source_checked_on: dayOf(r.source_checked_on) })) };
  },
});

export const ROSTER_SCOPES = { active: 'Active enrollments', active_and_pending: 'Active and pending enrollments' } as const;
const choice = z.object({ template_id: z.uuid().describe('The template, from list_roster_templates.'), as_of: day.describe('Roster date, YYYY-MM-DD.'), scope: z.enum(Object.keys(ROSTER_SCOPES) as [keyof typeof ROSTER_SCOPES]).describe('Which providers are listed.') });
export const rosterChoice = choice;

export async function buildRoster(ctx: Ctx, i: z.infer<typeof choice>) {
  mayKeep(ctx); const t = await getRecord(ctx, 'roster_template', i.template_id, { system: true });
  const [people, labels, facts] = await Promise.all([
    query<RosterPerson & { user_id: string }>(
      `select distinct on (e.user_id, e.site_id) e.user_id, u.name, sp.legal_name, coalesce(sp.work_email, u.email) as work_email, sp.work_phone, sp.job_title, sp.credential_suffix, sp.npi, sp.taxonomy_code, sp.caqh_id, sp.languages, sp.specialties, sp.populations, sp.start_date, sp.end_date,
              s.name as site, s.street, s.unit, s.city, s.state, s.zip, s.county, s.phone as site_phone, s.fax as site_fax, s.npi as site_npi, s.hours, e.provider_number, e.status, e.effective_date, e.end_date as enrollment_end, e.recredentialing_due,
              l.license_type, l.name as license_name, l.identifier as license_number, l.state as license_state, l.issue_date as license_issued, l.expiry_date as license_expires, d.identifier as dea
         from o_payer_enrollment e join "user" u on u.id = e.user_id left join o_staff_profile sp on sp.agency_id = e.agency_id and sp.user_id = e.user_id and sp.deleted_at is null
         left join o_site s on s.agency_id = e.agency_id and s.id = coalesce(e.site_id, sp.site_id)
         left join lateral (select c.* from o_staff_credential c where c.agency_id = e.agency_id and c.user_id = e.user_id and c.deleted_at is null and c.type = 'professional_license' order by c.expiry_date desc nulls last limit 1) l on true
         left join lateral (select c.* from o_staff_credential c where c.agency_id = e.agency_id and c.user_id = e.user_id and c.deleted_at is null and c.type = 'dea' order by c.expiry_date desc nulls last limit 1) d on true
        where e.agency_id = $1 and e.payer_id = $2 and e.deleted_at is null and e.user_id is not null and coalesce(e.end_date, 'infinity'::date) >= $3::date
          and ((e.status = 'approved' and e.effective_date <= $3::date) or ($4 and e.status in ('submitted', 'in_process', 'approved')))
        order by e.user_id, e.site_id, (e.status = 'approved') desc, e.effective_date desc nulls last`, [ctx.agency.id, t.payer_id, i.as_of, i.scope === 'active_and_pending']),
    agencyPicklists(ctx.agency.id),
    query<{ tax_id: string | null; npi: string | null }>(`select tax_id, npi from o_billing_provider where agency_id = $1 and deleted_at is null and coalesce(effective_from, '-infinity'::date) <= $2::date and coalesce(effective_to, 'infinity'::date) >= $2::date order by is_default desc nulls last limit 1`, [ctx.agency.id, i.as_of]),
  ]);
  const names = new Map(labels.flatMap((l) => l.options.map((o) => [`${l.key}|${o.value}`, o.label] as const))); const from = { agency: ctx.agency.name, tax_id: facts[0]?.tax_id ?? null, group_npi: facts[0]?.npi ?? null, label: (list: string, v: unknown) => (v ? (names.get(`${list}|${String(v)}`) ?? '') : '') };
  const columns = t.columns as Column[];
  // The tax ID is shown only to people who keep the billing provider: the file would show it to anybody else.
  if (columns.some((c) => c.value === 'tax_id') && !ctx.can('billing_provider.edit')) throw forbidden('This roster has the agency’s tax ID. Somebody who can edit the billing provider has to make it.');
  const style = t.date_style as (typeof DATES)[number];
  const sorted = [...people].sort((a, b) => parts(a).last.localeCompare(parts(b).last) || parts(a).first.localeCompare(parts(b).first));
  const rows = sorted.map((p) => columns.map((c) => { if (c.value === 'fixed') return c.text ?? ''; const v = ROSTER_VALUES[c.value]?.value(p, from); const s = v === null || v === undefined ? '' : String(v); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? dateAs(s, style) : s; }));
  const missing = sorted.flatMap((p, n) => { const gaps = columns.filter((c, k) => c.must && !rows[n]![k]).map((c) => c.label); return gaps.length ? [{ user_id: p.user_id, name: p.legal_name || p.name, columns: gaps }] : []; });
  return { template: t, headers: columns.map((c) => c.label), rows, missing };
}
defineAction({ name: 'preview_provider_roster', title: 'Preview a provider roster', effect: 'read', permission: [], description: 'The rows of a payer’s provider roster on a date, and what is missing.', input: choice, run: async (ctx, i) => { const r = await buildRoster(ctx, i); return { headers: r.headers, rows: r.rows, missing: r.missing }; } });

export async function rosterFile(ctx: Ctx, i: z.infer<typeof choice>): Promise<{ name: string; type: string; body: Buffer }> {
  const r = await buildRoster(ctx, i); const xlsx = r.template.file_type === 'xlsx'; const table = [r.headers, ...r.rows];
  const body = xlsx ? await writeXlsx([{ name: 'Roster', rows: table }]) : writeCsv(table);
  await updateRecord(ctx, 'roster_template', r.template.id, { last_made_at: now().toISOString(), last_made_by: ctx.user.name, [INTERNAL]: true }, { system: true });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'roster_template', recordId: r.template.id, recordLabel: String(r.template.name), summary: `Downloaded a provider roster of ${count(r.rows.length, 'provider')} as of ${dateAs(i.as_of, 'us')}`, rows: r.rows.length });
  return { name: `${String(r.template.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${i.as_of}.${xlsx ? 'xlsx' : 'csv'}`, type: xlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv; charset=utf-8', body };
}
