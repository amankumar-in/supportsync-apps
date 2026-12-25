// What can be imported, and how a row of each record type is checked and saved. Most types use the ordinary save of the
// record engine. Staff, appointments and charges are made by the same code their own screens call, so an import can
// never make one that the screen would refuse.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { checkRecord, createRecord, getRecord, objectFor, updateRecord } from '../../platform/engine.js';
import type { FieldDef } from '../../platform/types.js';

export interface ImportOptions {
  /** Fields the file has no column for, with the one value every row gets. */
  same?: Record<string, unknown>;
  /** A mass update: the new value of each field, for every record of the list. Null empties the field. */
  set?: Record<string, unknown>;
  /** Tasks, workflows and automation rules react to the imported records, as if a person had entered them. */
  automations: boolean;
  /** Appointments only: tell members and guests about future ones. */
  notify: boolean;
  /** Name of the file the rows come from; set by the import itself. */
  file?: string;
}
type Data = Record<string, unknown>;
type Changes = Record<string, { from: unknown; to: unknown }>;
export interface ImportType {
  key: string; label: string; plural: string; phi: boolean; fields: FieldDef[];
  /** Existing records can be changed by a file. */
  canUpdate: boolean;
  /** Fields that find an existing record. */
  matchFields: Array<{ key: string; label: string }>;
  permissions: string[];
  check: (ctx: Ctx, id: string | null, data: Data, options: ImportOptions, reason: string) => Promise<Changes>;
  save: (ctx: Ctx, id: string | null, data: Data, options: ImportOptions, reason: string) => Promise<{ id: string }>;
  /** What a person should know about a row that can be imported all the same. */
  notes?: (ctx: Ctx, data: Data) => Promise<Array<{ field: string; message: string }>>;
}

/** Lists that people never fill from a spreadsheet: the software writes them, or they need a file or a signature. */
const NOT_IMPORTED = new Set(['document', 'document_send', 'signature_request', 'signature_event', 'claim', 'claim_submission', 'claim_batch', 'remittance', 'remittance_line', 'eligibility_check', 'exchange_file', 'exchange_row', 'note', 'consent', 'plan_form', 'outside_record', 'conversation', 'message', 'staff_profile', 'staff_account', 'time_entry', 'time_card', 'staff_time', 'time_correction', 'legal_hold', 'disclosure', 'form_response', 'ledger_entry', 'medication_dose', 'review_item', 'appointment_feedback', 'charge_batch', 'receipt', 'statement',
  // Money moves, their proof and what a second person approves: each has its own steps, and a row of a file would skip them.
  'billing_transaction', 'billing_batch', 'billing_period', 'billing_change', 'edi_file', 'claim_status_inquiry', 'authorization_request', 'overpayment_case', 'work_item', 'bank_deposit', 'member_receipt', 'member_refund', 'member_statement', 'till_count', 'processor_transaction', 'payment_method', 'payment_batch', 'payment_batch_item', 'eligibility_batch', 'coverage_change', 'auth_flag', 'abn_notice', 'funding_flag', 'foster_statement',
  // Versions, answers and orders that somebody signs or the software writes.
  'form_version', 'form_assignment', 'note_version', 'report_release', 'access_review', 'visit_feedback', 'med_dose', 'med_movement', 'med_count', 'prescription', 'rx_request']);
/** What a file can do with a record type: nothing, only add, or add and change. Only types with the ordinary save can be changed from a list. */
export const importsOf = (o: { key: string; kept?: boolean; addOnly?: boolean }): 'no' | 'add' | 'change' => (NOT_IMPORTED.has(o.key) || o.kept ? 'no' : o.addOnly || ['service_line', 'calendar_event', 'resource'].includes(o.key) ? 'add' : 'change');
const PLAIN = new Set(['text', 'textarea', 'richtext', 'number', 'currency', 'percent', 'date', 'datetime', 'time', 'boolean', 'picklist', 'multipicklist', 'tags', 'lookup', 'user', 'email', 'phone', 'url']);
const f = (key: string, label: string, type: FieldDef['type'], extra: Partial<FieldDef> = {}): FieldDef => ({ key, label, type, ...extra });
export const OWNER: FieldDef = f('owner_id', 'Owner', 'user');

const appointments: Pick<ImportType, 'fields' | 'check' | 'save' | 'notes'> = {
  // A file may book over what is already there, as a person can with a reason: the preview says on which rows.
  notes: async (ctx, data) => {
    const d = visit({ ...data }, null); const start = new Date(String(d.start_at)); if (!(start >= now())) return [];
    const { conflictsFor } = await import('../scheduling/events.js');
    const found = await conflictsFor(ctx, [{ staff_ids: [String(d.staff_id ?? ctx.user.id)], resource_ids: [], member_ids: d.member_id ? [String(d.member_id)] : [], start, end: new Date(String(d.end_at ?? new Date(start.getTime() + 3_600_000).toISOString())), kind: 'appointment', show_as: 'busy', id: null, seriesId: null }]);
    return found.filter((w) => !w.ask && w.code !== 'credential').map((w) => ({ field: 'start_at', message: w.message }));
  },
  fields: [f('member_id', 'Member', 'lookup', { ref: 'member', required: true }), f('start_at', 'Start date and time', 'datetime', { required: true }), f('end_at', 'End date and time', 'datetime'), f('duration', 'Duration (minutes)', 'number', { min: 1, max: 1440 }), f('appointment_type_id', 'Appointment type', 'lookup', { ref: 'appointment_type' }), f('staff_id', 'Staff', 'user'), f('status', 'Status', 'picklist', { picklist: 'appointment_status' }), f('title', 'Title', 'text', { maxLength: 300 }), f('location_type', 'Location', 'picklist', { picklist: 'event_location_type' }), f('site_id', 'Site', 'lookup', { ref: 'site' }), f('program_id', 'Program', 'lookup', { ref: 'program' }), f('payer_id', 'Payer', 'lookup', { ref: 'payer' }), f('description', 'Description', 'textarea')],
  check: async (ctx, id, data, _o, reason) => { const d = visit(data, id); if (id) return checkRecord(ctx, 'calendar_event', id, d, { reason }); const [cal] = await query<{ id: string }>(`select id from o_calendar where agency_id = $1 and deleted_at is null order by (staff_id = $2) desc nulls last limit 1`, [ctx.agency.id, d.staff_id ?? ctx.user.id]);
    // The person's calendar is made with the first appointment when they have none, so any calendar will do for the check.
    return checkRecord(ctx, 'calendar_event', null, { title: 'Appointment', ...d, end_at: d.end_at ?? new Date(new Date(String(d.start_at)).getTime() + 3_600_000).toISOString(), kind: 'appointment', ...(cal ? { calendar_id: cal.id } : {}) }, { reason }).catch((e: Error) => { if (!cal && /^Calendar is required/.test(e.message)) return {}; throw e; }); },
  save: async (ctx, id, data, options, reason) => {
    const d = visit(data, id); if (id) return updateRecord(ctx, 'calendar_event', id, d, { reason, quiet: !options.automations });
    const past = new Date(String(d.start_at)) < now();
    // A visit that already took place is history: it is stored as it was, and nobody is told about it.
    const { createEvent } = await import('../scheduling/actions.js');
    const made = await createEvent(ctx, { ...d, kind: 'appointment', ...(past || !options.notify ? { use_default_reminders: false, reminders: [] } : {}) }, { notify: options.notify && !past, check_conflicts: !past, override_reason: 'Imported from a file' });
    return { id: String(made.event!.id) };
  },
};
function visit(data: Data, id: string | null): Data { const { duration, ...d } = data; if (typeof d.start_at !== 'string') { if (!id) throw badRequest('Start date and time is required.'); if (duration) throw badRequest('Duration needs the start date and time.'); return d; } if (!d.end_at && duration) d.end_at = new Date(new Date(d.start_at).getTime() + Number(duration) * 60_000).toISOString(); return d; }

const CHARGE = ['member_id', 'service_date', 'service_code', 'revenue_code', 'units', 'minutes', 'payer_id', 'program_id', 'episode_id', 'place_of_service', 'rendering_user_id', 'charge', 'start_time', 'end_time'];
const charges = (all: FieldDef[]): Pick<ImportType, 'fields' | 'check' | 'save'> => ({
  fields: all.filter((x) => CHARGE.includes(x.key) || /^(modifier|diagnosis)_[1-4]$/.test(x.key)).map((x) => ({ ...x, required: ['member_id', 'service_date', 'service_code'].includes(x.key) })),
  check: async (ctx, _id, data) => { await checkCharge(ctx, charge(data)); return { member_id: { from: null, to: data.member_id } }; },
  save: async (ctx, _id, data) => { const { createCharge } = await import('../billing/lines.js'); return createCharge(ctx, charge(data)); },
});
/** What the billing screen refuses before it makes a charge. */
async function checkCharge(ctx: Ctx, c: ReturnType<typeof charge>): Promise<void> {
  const [{ loadCodes }, { codeStatus }] = await Promise.all([import('../billing/lines.js'), import('../billing/checks.js')]); const code = String((c as Data).service_code ?? '').toUpperCase(); const mods = c.modifiers.map((m) => m.toUpperCase());
  if (!c.member_id || !c.service_date || !code) throw badRequest(`${!c.member_id ? 'Member' : !c.service_date ? 'Date of service' : 'Procedure code'} is required.`);
  if (c.service_date > agencyToday(ctx)) throw badRequest('Date of service cannot be in the future.');
  const status = codeStatus(await loadCodes(ctx), code, mods); if (status === 'unknown_code') throw badRequest(`Procedure code ${code} is not in the code library.`); if (status === 'unlisted_modifiers') throw badRequest(`${code} with ${mods.length ? `modifiers ${mods.join(', ')}` : 'no modifier'} isn't a valid combination in the code library.`);
  const { refuseOutside } = await import('../billing/code-dates.js'); await refuseOutside(ctx, c.service_date, { code, modifiers: mods, place: ((c as Data).place_of_service as string | undefined) ?? null, diagnoses: c.diagnoses });
}
function charge(d: Data) { const list = (p: string) => [1, 2, 3, 4].map((n) => d[`${p}_${n}`]).filter((v): v is string => typeof v === 'string' && v !== ''); const { member_id, service_date } = d as { member_id: string; service_date: string }; return { ...Object.fromEntries(CHARGE.filter((k) => d[k] !== undefined).map((k) => [k, d[k]])), member_id, service_date, modifiers: list('modifier'), diagnoses: list('diagnosis') }; }

const staff: Omit<ImportType, 'permissions'> = {
  key: 'staff', label: 'Staff member', plural: 'Staff', phi: false, canUpdate: false, matchFields: [],
  fields: [f('name', 'Name', 'text', { required: true, maxLength: 120 }), f('email', 'Email', 'email', { required: true }), f('role', 'Role', 'text', { required: true }), f('team', 'Team', 'text'), f('job_title', 'Job title', 'text'), f('department', 'Department', 'text'), f('legal_name', 'Legal name', 'text'), f('start_date', 'Start date', 'date'), f('access_ends_on', 'Last day of access', 'date'), f('supervisor_email', 'Supervisor email', 'email'), f('work_phone', 'Work phone', 'phone'), f('mobile_phone', 'Mobile phone', 'phone'), f('credential_suffix', 'Credentials', 'text'), f('npi', 'NPI', 'text', { format: 'npi' })],
  check: async (ctx, _id, data) => { await staffInput(ctx, data); return { name: { from: null, to: data.name } }; },
  save: async (ctx, _id, data) => {
    const { addStaffMember } = await import('../workforce/access.js'); const input = await staffInput(ctx, data); await addStaffMember(ctx, input);
    const [p] = await query<{ id: string }>(`select p.id from o_staff_profile p join "user" u on u.id = p.user_id where p.agency_id = $1 and u.email = $2 and p.deleted_at is null`, [ctx.agency.id, input.email.toLowerCase()]); return { id: p!.id };
  },
};
async function staffInput(ctx: Ctx, d: Data) {
  const text = (k: string) => (typeof d[k] === 'string' && d[k] ? String(d[k]).trim() : null);
  for (const k of ['name', 'email', 'role']) if (!text(k)) throw badRequest(`${staff.fields.find((x) => x.key === k)!.label} is required.`);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(text('email')!)) throw badRequest('Email: enter a valid email address.');
  const [role] = await query<{ id: string; key: string; based_on: string | null }>(`select id, key, based_on from role where agency_id = $1 and (lower(name) = lower($2) or key = lower($2))`, [ctx.agency.id, text('role')]); if (!role) throw badRequest(`Role: “${text('role')}” is not a role in this agency.`);
  const { assertDated, assertMayGrantRole } = await import('../workforce/access.js'); await assertMayGrantRole(ctx, role.id);
  const [team] = text('team') ? await query<{ id: string }>(`select id from team where agency_id = $1 and lower(name) = lower($2)`, [ctx.agency.id, text('team')]) : []; if (text('team') && !team) throw badRequest(`Team: “${text('team')}” is not a team in this agency.`);
  if ((await query(`select 1 from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and lower(u.email) = lower($2)`, [ctx.agency.id, text('email')])).length) throw badRequest('This email already belongs to a staff member.');
  const { validNpi } = await import('../../platform/engine.js'); if (text('npi') && !validNpi(text('npi')!)) throw badRequest('NPI: enter a valid 10-digit NPI.');
  const [boss] = text('supervisor_email') ? await query<{ id: string }>(`select u.id from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.status <> 'deactivated' and lower(u.email) = lower($2)`, [ctx.agency.id, text('supervisor_email')]) : []; if (text('supervisor_email') && !boss) throw badRequest('Supervisor email: no current staff member has this email.');
  assertDated(role, { start_date: text('start_date'), access_ends_on: text('access_ends_on'), supervisor_id: boss?.id ?? null });
  return { name: text('name')!, email: text('email')!, roleId: role.id, teamId: team?.id ?? null, access_ends_on: text('access_ends_on'), mobile_phone: text('mobile_phone'), profile: { legal_name: text('legal_name'), supervisor_id: boss?.id ?? null, job_title: text('job_title'), department: text('department'), start_date: text('start_date'), work_phone: text('work_phone'), credential_suffix: text('credential_suffix'), npi: text('npi') } };
}

export async function importType(ctx: Ctx, key: string): Promise<ImportType> {
  if (key === 'staff') return { ...staff, permissions: ['setup.users'] };
  const o = await objectFor(ctx, key);
  if (NOT_IMPORTED.has(key)) throw badRequest(`${o.plural} cannot be imported from a spreadsheet.`);
  const fields = [...o.fields.filter((x) => PLAIN.has(x.type) && !x.readOnly && !/(hash|secret|token|password)/.test(x.key)), OWNER];
  const listing = key === 'resource' ? await import('../resources/import.js') : null;
  const own: (Pick<ImportType, 'fields' | 'check' | 'save' | 'notes'>) | null = key === 'calendar_event' ? appointments : key === 'service_line' ? charges(o.fields) : listing ? { fields: listing.listingFields(fields), check: listing.checkListing, save: listing.saveListing, notes: listing.listingNotes } : null;
  const unique = o.fields.filter((x) => (x.unique || x.type === 'email') && !x.custom).map((x) => ({ key: x.key, label: x.label }));
  return {
    key, label: o.label, plural: key === 'calendar_event' ? 'Appointments' : o.plural, phi: Boolean(o.phi), fields: own?.fields ?? fields, canUpdate: key !== 'service_line',
    ...(own?.notes ? { notes: own.notes } : {}),
    matchFields: [{ key: 'id', label: 'Record ID' }, ...(listing ? [{ key: 'source_key', label: 'Source ID' }] : []), ...(o.numberPrefix ? [{ key: 'number', label: o.fieldMap.get('number')?.label ?? 'Number' }] : []), ...unique],
    permissions: [`${key}.create`, ...(o.base.writePermission ? [o.base.writePermission] : [])],
    check: own?.check ?? ((ctx2, id, data, _options, reason) => checkRecord(ctx2, key, id, data, { reason })),
    save: own?.save ?? ((ctx2, id, data, options, reason) => (id ? updateRecord(ctx2, key, id, data, { reason, quiet: !options.automations }) : createRecord(ctx2, key, data, { reason, quiet: !options.automations }))),
  };
}
export const recordOf = (ctx: Ctx, type: Pick<ImportType, 'key'>, id: string) => getRecord(ctx, type.key === 'staff' ? 'staff_profile' : type.key, id);

/** Import is allowed for each record type on its own, next to the general permission to import. */
export const mayImport = (ctx: Ctx, type: Pick<ImportType, 'key' | 'permissions'>) => ctx.can('data.import') && (type.key === 'staff' || ctx.can(`${type.key}.import`)) && type.permissions.every((p) => ctx.can(p));
