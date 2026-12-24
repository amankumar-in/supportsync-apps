// SupportSync's own sales, worked in the same CRM every agency gets. The sales team has an agency workspace of its own,
// marked as the company's: its opportunities have pipelines for new and existing agencies, a demo booking makes the lead,
// organization, contact and opportunity, and a sale cannot be won before its order and BAA are on file.
import { query } from '../../../db/client.js';
import { addDays, agencyToday, dayIn } from '../../../lib/agency-date.js';
import { createAgency } from '../../../lib/agencies.js';
import { now } from '../../../lib/clock.js';
import type { Ctx } from '../../../lib/context.js';
import { badRequest } from '../../../lib/errors.js';
import { createRecord, getRecord, invalidateAgencySetup, onRecordEvent, updateRecord } from '../../../platform/engine.js';
import type { PicklistOption } from '../../../platform/types.js';
import { getPicklist } from '../../../platform/registry.js';
import { knownPerson, onlyMissing, takeInquiry } from '../../crm/inquiries.js';
import { onOpportunitySave } from '../../crm/pipelines.js';
import { setVisitorHandler, type VisitorDetails } from '../../scheduling/booking.js';
import { answerValues } from '../../scheduling/booking-routing.js';
import { systemCtx } from '../../workflow/store.js';
import { consoleAudit, type Operator } from '../access.js';
import { DEMO_PROGRAM_OPTIONS, PLANS, STAFF_SIZE_OPTIONS } from '../registry.js';
import { loadAgency, patchPlatformInfo, platformInfo, type AgencyRecord } from '../tenant-info.js';
import { openRequest } from '../tenants/requests.js';

export const COMPANY_SLUG = 'supportsync';
export const DEMO_PAGE_SLUG = 'demo';
const NEW = 'new_agency'; const EXISTING = 'existing_agency';
const SYS = { system: true } as const;

export const COMPANY_STAGES: PicklistOption[] = [
  { value: 'ag_new', label: 'New', color: 'default', pipelines: [NEW], probability: 5, forecast: 'pipeline' }, { value: 'ag_qualified', label: 'Qualified', color: 'blue', pipelines: [NEW], probability: 15, forecast: 'pipeline' },
  { value: 'demo_booked', label: 'Demo booked', color: 'cyan', pipelines: [NEW], probability: 25, forecast: 'pipeline' }, { value: 'demo_held', label: 'Demo held', color: 'geekblue', pipelines: [NEW], probability: 40, forecast: 'pipeline' },
  { value: 'ag_trial', label: 'Trial or demo', color: 'purple', pipelines: [NEW], probability: 50, forecast: 'best_case' },
  { value: 'change_open', label: 'Open', color: 'default', pipelines: [EXISTING], probability: 50, forecast: 'pipeline' },
  { value: 'proposal_sent', label: 'Proposal sent', color: 'gold', pipelines: [NEW, EXISTING], probability: 60, forecast: 'best_case' }, { value: 'contract_baa', label: 'Contract and BAA', color: 'orange', pipelines: [NEW, EXISTING], probability: 85, forecast: 'commit' },
];
const option = (label: string) => ({ value: label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''), label, active: true });
export const VISITOR_KINDS = ['Community care agency', 'Health plan, county or provider group', 'Consultant or technology partner', 'Member or family looking for care'];
const LISTS: Record<string, PicklistOption[]> = {
  'custom.programs': DEMO_PROGRAM_OPTIONS.map((o) => ({ ...o, active: true })), 'custom.staff_size': STAFF_SIZE_OPTIONS.map(option),
  'custom.visitor_kind': VISITOR_KINDS.map(option), 'custom.health_plans': PLANS.map((p) => ({ value: p.id.toLowerCase(), label: p.shortName, active: true })),
};
/** The discovery checklist. Ordinary custom fields, so the sales team changes them in Object manager. */
const FIELDS: Array<[key: string, label: string, type: string, config: Record<string, unknown>, section: string]> = [
  ['c_visitor_kind', 'Kind of organization', 'picklist', { picklist: 'custom.visitor_kind' }, 'Discovery'], ['c_programs', 'Programs', 'multipicklist', { picklist: 'custom.programs' }, 'Discovery'],
  ['c_counties', 'Counties served', 'multipicklist', { picklist: 'county_ca' }, 'Discovery'], ['c_health_plans', 'Health plans', 'multipicklist', { picklist: 'custom.health_plans' }, 'Discovery'],
  ['c_staff_count', 'Number of staff', 'picklist', { picklist: 'custom.staff_size' }, 'Discovery'], ['c_sites', 'Number of sites', 'number', {}, 'Discovery'], ['c_legal_entities', 'Legal entities', 'text', {}, 'Discovery'],
  ['c_current_system', 'Current system', 'text', {}, 'Discovery'], ['c_migration_needs', 'Records to move', 'textarea', {}, 'Discovery'], ['c_claims_needs', 'Claims and billing needs', 'textarea', {}, 'Discovery'],
  ['c_go_live_wanted', 'Go-live date wanted', 'date', {}, 'Discovery'],
  ['c_signed_order', 'Signed order reference', 'text', {}, 'Order'], ['c_seats', 'Seats ordered', 'number', {}, 'Order'], ['c_storage_gb', 'Storage ordered (GB)', 'number', {}, 'Order'], ['c_addons', 'Add-ons ordered', 'text', {}, 'Order'], ['c_signed_baa', 'Signed BAA reference', 'text', {}, 'Order'], ['c_term_start', 'Term start', 'date', {}, 'Order'], ['c_term_end', 'Term end', 'date', {}, 'Order'],
];

export async function companyAgency(): Promise<AgencyRecord | null> {
  const [row] = await query<AgencyRecord>(`select * from agency where settings->'platform'->>'company' = 'true' order by created_at limit 1`);
  return row ?? null;
}
const isCompany = (agency: { settings?: Record<string, unknown> | null }) => platformInfo(agency).company;

/** Makes the sales workspace, or adds whatever a newer version needs to the one that exists. Safe to run again. */
/** The demo page in Spanish. Answers in the drop-downs keep the wording the routing rules compare. */
const DEMO_PAGE_ES = {
  title: 'Reserve una demostración', description: 'Conozca SupportSync con alguien de nuestro equipo.', confirmation_message: 'Su demostración está reservada. La invitación tiene el enlace de video.',
  questions: { c_visitor_kind: '¿Qué lo describe mejor?', c_staff_count: '¿Cuánto personal tiene?', c_programs: '¿Qué programas ofrece?', c_health_plans: '¿Con qué planes de salud trabaja?', c_current_system: '¿Qué usa hoy?', topics: '¿Qué le gustaría ver?' },
  options: {
    c_visitor_kind: Object.fromEntries(VISITOR_KINDS.map((k, i) => [k, ['Agencia de atención comunitaria', 'Plan de salud, condado o grupo de proveedores', 'Consultor o socio de tecnología', 'Miembro o familia que busca atención'][i]!])),
    c_staff_count: Object.fromEntries(STAFF_SIZE_OPTIONS.map((o) => [o, o.replace('More than', 'Más de').replace(' to ', ' a ')])),
  },
  privacy_note: 'No incluya nombres ni información de salud de las personas que atiende.', contact_message: 'Gracias por comunicarse con SupportSync. Le responderemos en un día hábil. Si busca atención, comuníquese con su plan de salud o con una agencia de atención comunitaria cercana.',
  follow_up_message: 'Gracias por asistir a la demostración. Responda a este correo si tiene preguntas.', no_show_message: 'Lamentamos no haber podido verle.',
};
/** Gives an older demo page the Spanish it lacks. What someone has already written is left alone. */
export async function translateDemoPage(): Promise<void> {
  const agency = await companyAgency();
  if (agency) await query(`update o_booking_page set translations = jsonb_build_object('es', $3::jsonb || coalesce(translations->'es', '{}'::jsonb)) where agency_id = $1 and slug = $2 and deleted_at is null and not coalesce(translations->'es', '{}'::jsonb) ? 'options'`, [agency.id, DEMO_PAGE_SLUG, JSON.stringify(DEMO_PAGE_ES)]);
}

export async function ensureCompanyWorkspace(operator: Operator): Promise<{ id: string; created: boolean }> {
  let agency = await companyAgency();
  const created = !agency;
  if (!agency) {
    const made = await createAgency({ name: 'SupportSync', slug: COMPANY_SLUG });
    await patchPlatformInfo(made.id, { kind: 'production', company: true });
    agency = await loadAgency(made.id);
  }
  const id = agency.id;
  await joinCompany(id, operator.user.id);
  const at = now();
  for (const [key, options] of Object.entries({
    opportunity_pipeline: [{ value: NEW, label: 'New agency', active: true }, { value: EXISTING, label: 'Existing agency', active: true }, ...(getPicklist('opportunity_pipeline')?.options ?? [])],
    opportunity_stage: [...COMPANY_STAGES, ...(getPicklist('opportunity_stage')?.options ?? []).map((o) => (o.closed ? o : { ...o, pipelines: ['partnerships'] }))],
    ...LISTS,
  })) await query(`insert into picklist_override (agency_id, key, options, updated_at) values ($1,$2,$3,$4) on conflict (agency_id, key) do nothing`, [id, key, JSON.stringify(options), at]);
  for (const [position, [key, label, type, config, section]] of FIELDS.entries()) {
    await query(`insert into custom_field (agency_id, object, key, label, type, config, section, position, active, created_at, updated_at) values ($1,'opportunity',$2,$3,$4,$5,$6,$7,true,$8,$8) on conflict (agency_id, object, key) do nothing`,
      [id, key, label, type, JSON.stringify(config), section, position + 1, at]);
  }
  invalidateAgencySetup(id);
  const ctx = await systemCtx(id);
  const typeId = async (name: string, data: Record<string, unknown>) => {
    const [found] = await query<{ id: string }>(`select id from o_appointment_type where agency_id = $1 and name = $2 and deleted_at is null`, [id, name]);
    return found?.id ?? (await createRecord(ctx, 'appointment_type', { name, status: 'active', online_bookable: true, follow_up_on_no_show: true, [Symbol.for('supportsync.system_write')]: true, ...data }, SYS)).id;
  };
  const demo = await typeId('Product demo', { default_duration: 45, buffer_after: 15, modalities: ['video'], default_location_type: 'telehealth', telehealth_allowed: true, position: 1 });
  const call = await typeId('Discovery call', { default_duration: 30, modalities: ['phone'], default_location_type: 'phone', position: 2 });
  // Nobody can be booked without working hours: the person who sets this up starts with a normal week and changes it in Working hours.
  const [hours] = await query(`select 1 from o_staff_availability where agency_id = $1 and staff_id = $2 and deleted_at is null`, [id, operator.user.id]);
  if (!hours) await createRecord(ctx, 'staff_availability', { name: 'Working hours', staff_id: operator.user.id, status: 'active', hours: Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri'].map((d) => [d, [{ start: '09:00', end: '17:00' }]])) }, SYS);
  const [page] = await query(`select 1 from o_booking_page where agency_id = $1 and slug = $2 and deleted_at is null`, [id, DEMO_PAGE_SLUG]);
  if (!page) {
    await createRecord(ctx, 'booking_page', {
      name: 'Book a demo', slug: DEMO_PAGE_SLUG, description: 'See SupportSync with someone from our team.', staff_ids: [operator.user.id], appointment_type_ids: [demo, call], mode: 'instant', assignment: 'round_robin_equal', client_rule: 'anyone',
      window_days: 45, min_notice_minutes: 240, slot_increment: 30, languages: ['en', 'es'], translations: { es: DEMO_PAGE_ES }, ask_organization: true, offer_text_consent: true, show_staff_names: false, active: true,
      privacy_note: 'Please don’t include names or health information about the people you serve.',
      questions: [
        { key: 'c_visitor_kind', label: 'What best describes you?', type: 'dropdown', required: true, options: VISITOR_KINDS, before: true },
        { key: 'c_staff_count', label: 'How many staff do you have?', type: 'dropdown', required: false, options: STAFF_SIZE_OPTIONS, before: true },
        { key: 'c_programs', label: 'Which programs do you run?', type: 'multiselect', required: false, options: DEMO_PROGRAM_OPTIONS.map((o) => o.label) },
        { key: 'c_health_plans', label: 'Which health plans do you work with?', type: 'multiselect', required: false, options: PLANS.map((p) => p.shortName) },
        { key: 'c_current_system', label: 'What do you use today?', type: 'text', required: false },
        { key: 'topics', label: 'What would you like to see?', type: 'textarea', required: false },
      ],
      routing: { rules: [
        { when: [{ question: 'c_visitor_kind', in: [VISITOR_KINDS[3]] }], match: 'all', go: { to: 'contact' } },
        { when: [{ question: 'c_visitor_kind', in: [VISITOR_KINDS[2]] }], match: 'all', go: { to: 'type', appointment_type_id: call } },
      ], otherwise: { to: 'type', appointment_type_id: demo } },
      confirmation_message: 'Your demo is booked. The invitation has the video link.', contact_message: 'Thank you for contacting SupportSync. We will reply within one business day. If you are looking for care, please contact your health plan or a community care agency near you.',
      guest_reminders: [{ minutes: 1440, channel: 'email' }, { minutes: 60, channel: 'email' }, { minutes: 60, channel: 'sms' }],
      follow_up_hours: 2, follow_up_message: 'Thank you for joining the demo. Reply to this email with any questions.', no_show_message: 'We are sorry we missed you.',
    }, SYS);
  }
  if (created) await consoleAudit(operator, { action: 'company.create', area: 'sales', agencyId: id, summary: 'The SupportSync sales workspace was made.' });
  return { id, created };
}

/** Gives an Operator a place in the sales workspace, as its administrator. */
export async function joinCompany(agencyId: string, userId: string): Promise<void> {
  const { ensureProfiles } = await import('../../workforce/identity.js');
  await query(`insert into membership (agency_id, user_id, role_id, status, created_at, updated_at) select $1, $2, id, 'active', $3, $3 from role where agency_id = $1 and key = 'agency_admin' on conflict (agency_id, user_id) do update set status = 'active'`, [agencyId, userId, now()]);
  await ensureProfiles(agencyId);
}

// ---------- A visitor on the demo page ----------

/** The answers that match a discovery field, in the form the field stores. */
export function discoveryFrom(answers: VisitorDetails['answers']): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, , type, config] of FIELDS) {
    const values = answerValues(answers[key]);
    if (!values.length) continue;
    const list = LISTS[String(config.picklist ?? '')];
    const stored = list ? values.map((v) => list.find((o) => o.label === v)?.value).filter((v): v is string => Boolean(v)) : values;
    if (stored.length) out[key] = type === 'multipicklist' ? stored : stored.join(', ');
  }
  return out;
}

const clean = (value: string) => value || null;
async function stagePosition(agencyId: string, stage: string): Promise<number> {
  const { picklistOptions } = await import('../../../platform/engine.js');
  return (await picklistOptions(agencyId, 'opportunity_stage')).findIndex((o) => o.value === stage);
}

setVisitorHandler({
  fits: isCompany,
  async person(ctx, d, booked) {
    const agencyId = ctx.agency.id;
    const who = { first_name: d.firstName, last_name: d.lastName, email: d.email, phone: d.phone };
    // Someone who books goes on with their earlier lead, also a closed one. A question from someone whose lead is closed is a new lead, so that somebody answers it.
    let known = d.leadId ?? (await knownPerson(ctx, 'lead', who, { business: true, closedToo: booked }));
    // A sale that has ended keeps the lead it came from.
    if (known && !d.leadId && (await query(`select 1 from o_lead l join o_opportunity o on o.id = l.converted_opportunity_id where l.id = $1 and o.result in ('won', 'lost')`, [known])).length) known = null;
    const notes = d.labelled.filter((a) => answerValues(a.value).length).map((a) => `${a.label}: ${answerValues(a.value).join(', ')}`);
    const campaign = Object.entries(d.campaign).map(([k, v]) => `${k.replace('utm_', '')}: ${v}`).join(', ');
    const agreed = { sms_ok: d.okText || null, consent_to_contact: true };
    const { leadId } = await takeInquiry(ctx, {
      leadId: known, business: true, ownerId: ctx.user.id, tell: false, title: `${booked ? 'Demo booked' : 'Contact request'}: ${d.pageName}`, text: [...notes, campaign].filter(Boolean).join('\n'), meta: { campaign: d.campaign },
      facts: { ...who, ...agreed, type: 'partner', company: d.organization, source: 'demo_request', source_detail: [d.pageName, campaign].filter(Boolean).join(' · ').slice(0, 250), need: notes.join('\n'), interests: ['partnership'] },
    });
    if (!booked) return leadId;

    // The organization: the one this person already belongs to, else one with the same name, else a new one.
    const knownContact = await knownPerson(ctx, 'contact', who, { business: true });
    const contact = knownContact ? await getRecord(ctx, 'contact', knownContact, SYS) : null;
    const name = d.organization || [d.firstName, d.lastName].filter(Boolean).join(' ');
    const [org] = contact?.organization_id ? [{ id: contact.organization_id as string }] : await query<{ id: string }>(`select id from o_organization where agency_id = $1 and lower(trim(name)) = lower($2) and deleted_at is null limit 1`, [agencyId, name]);
    const organizationId = org?.id ?? (await createRecord(ctx, 'organization', { name, phone: clean(d.phone), email: clean(d.email), relationships: ['prospect'], owner_id: ctx.user.id }, SYS)).id;
    const contactId = contact?.id ?? (await createRecord(ctx, 'contact', { first_name: d.firstName, last_name: d.lastName || 'Unknown', organization_id: organizationId, email: clean(d.email), phone: clean(d.phone), ...agreed, is_primary: true, owner_id: ctx.user.id }, SYS)).id;
    if (contact) {
      const patch = await onlyMissing(contact, { ...who, ...agreed, organization_id: organizationId });
      if (Object.keys(patch).length) await updateRecord(ctx, 'contact', contact.id, patch, SYS);
    }
    const [open] = await query<{ id: string; stage: string; custom: Record<string, unknown> }>(`select id, stage, custom from o_opportunity where agency_id = $1 and organization_id = $2 and pipeline = $3 and deleted_at is null and result = 'open' order by created_at desc limit 1`, [agencyId, organizationId, NEW]);
    const found = discoveryFrom(d.answers);
    let opportunityId = open?.id;
    if (open) {
      const patch: Record<string, unknown> = Object.fromEntries(Object.entries(found).filter(([k]) => { const had = open.custom?.[k]; return had === undefined || had === null || had === ''; }));
      if ((await stagePosition(agencyId, open.stage)) < (await stagePosition(agencyId, 'demo_booked'))) patch.stage = 'demo_booked';
      if (Object.keys(patch).length) await updateRecord(ctx, 'opportunity', open.id, patch, SYS);
    } else {
      opportunityId = (await createRecord(ctx, 'opportunity', { name, organization_id: organizationId, contact_id: contactId, pipeline: NEW, stage: 'demo_booked', description: notes.join('\n') || null, next_step: 'Hold the demo', owner_id: ctx.user.id, ...found }, SYS)).id;
    }
    await updateRecord(ctx, 'lead', leadId, { status: 'converted', lost_reason: null, converted_on: agencyToday(ctx), converted_organization_id: organizationId, converted_opportunity_id: opportunityId }, SYS);
    await query(`update o_lead set first_response_at = coalesce(first_response_at, $2) where id = $1`, [leadId, now()]);
    return leadId;
  },
  async after(ctx, leadId, eventId, what, start) {
    const [lead] = await query<{ converted_opportunity_id: string | null; company: string | null; first_name: string }>(`select converted_opportunity_id, company, first_name from o_lead where id = $1 and agency_id = $2`, [leadId, ctx.agency.id]);
    const opportunityId = lead?.converted_opportunity_id;
    if (!opportunityId) return;
    if (what === 'cancelled') await followUp(ctx, opportunityId, eventId, `Rebook the demo with ${lead.company || lead.first_name}`);
    else {
      await query(`update o_calendar_event set opportunity_id = $2 where id = $1`, [eventId, opportunityId]);
      await updateRecord(ctx, 'opportunity', opportunityId, { next_step: 'Hold the demo', next_step_date: dayIn(ctx.agency.timezone, start) }, SYS);
    }
  },
});

async function followUp(ctx: Ctx, opportunityId: string, eventId: string, subject: string): Promise<void> {
  const { createTask } = await import('../../clinical/common.js');
  const [opp] = await query<{ owner_id: string | null }>(`select owner_id from o_opportunity where id = $1`, [opportunityId]);
  await createTask(ctx, { subject, assignee_id: opp?.owner_id ?? null, due_date: addDays(agencyToday(ctx), 1), source: 'sales', source_key: `demo:${eventId}`, links: { opportunity_id: opportunityId } });
}

// ---------- Moving a sale along ----------

/** What must be on file before a new agency is won. */
export function missingToWin(get: (key: string) => unknown): string[] {
  const need: Array<[string, string]> = [['organization_id', 'the organization'], ['contact_id', 'the main contact, who becomes the first administrator'], ['c_signed_order', 'the signed order reference'], ['c_signed_baa', 'the signed BAA reference']];
  return need.filter(([key]) => !String(get(key) ?? '').trim()).map(([, label]) => label);
}

onOpportunitySave(async (ctx, next, existing) => {
  if (next.result !== 'won' || existing?.result === 'won') return;
  const [agency] = await ctx.query<{ settings: Record<string, unknown> }>(`select settings from agency where id = $1`, [ctx.agencyId]);
  const pipeline = next.pipeline ?? existing?.pipeline;
  if (!agency || !isCompany(agency) || pipeline !== NEW) return;
  const missing = missingToWin((key) => (next[key] !== undefined ? next[key] : key.startsWith('c_') ? existing?.custom?.[key] : existing?.[key]));
  if (missing.length) throw badRequest(`Before this can be won, add ${missing.length > 1 ? `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}` : missing[0]}.`);
});

onRecordEvent(async ({ type, object, record, changes, ctx }) => {
  if (type !== 'updated' || !isCompany(ctx.agency)) return;
  if (object === 'opportunity' && changes.result?.to === 'won' && record.pipeline === NEW) await openRequest('agency', { opportunityId: record.id }, { id: ctx.user.id, name: ctx.user.name });
  if (object === 'calendar_event' && changes.status && record.opportunity_id) {
    const id = String(record.opportunity_id);
    const [opp] = await query<{ stage: string; name: string }>(`select stage, name from o_opportunity where id = $1 and deleted_at is null`, [id]);
    if (!opp) return;
    if (changes.status.to === 'completed' && ['ag_new', 'ag_qualified', 'demo_booked'].includes(opp.stage)) await updateRecord(ctx, 'opportunity', id, { stage: 'demo_held', next_step: 'Send the proposal or set up a demo tenant', next_step_date: addDays(agencyToday(ctx), 2) }, SYS);
    if (changes.status.to === 'no_show') await followUp(ctx, id, record.id, `Rebook the missed demo with ${opp.name}`);
  }
});

/** The sale that renews an agency's order, opened when the agency is created. */
export async function openRenewal(input: { organizationId: string; contactId: string | null; name: string; termEnd: string; ownerId: string | null }): Promise<void> {
  const company = await companyAgency();
  if (!company) return;
  const ctx = await systemCtx(company.id);
  const [has] = await query(`select 1 from o_opportunity where agency_id = $1 and organization_id = $2 and pipeline = $3 and close_date = $4 and deleted_at is null`, [company.id, input.organizationId, EXISTING, input.termEnd]);
  if (has) return;
  await createRecord(ctx, 'opportunity', { name: `${input.name} renewal`, organization_id: input.organizationId, contact_id: input.contactId, pipeline: EXISTING, stage: 'change_open', type: 'renewal', close_date: input.termEnd, next_step: 'Start the renewal', next_step_date: addDays(input.termEnd, -90), owner_id: input.ownerId }, SYS);
}
