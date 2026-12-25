// SupportSync's own sales, worked in the same CRM every agency gets. The sales team has an agency workspace of its own,
// marked as the company's: its opportunities have pipelines for new and existing agencies, a demo booking makes the lead,
// organization, contact and opportunity, and a sale cannot be won before its order and BAA are on file.
import { randomBytes } from 'node:crypto';
import { query } from '../../../db/client.js';
import { addDays, agencyToday, dayIn } from '../../../lib/agency-date.js';
import { createAgency } from '../../../lib/agencies.js';
import { now } from '../../../lib/clock.js';
import type { Ctx } from '../../../lib/context.js';
import { badRequest } from '../../../lib/errors.js';
import { createRecord, getRecord, invalidateAgencySetup, onRecordEvent, updateRecord } from '../../../platform/engine.js';
import { across } from '../../../db/scope.js';
import type { PicklistOption } from '../../../platform/types.js';
import { getPicklist } from '../../../platform/registry.js';
import { knownPerson, onlyMissing, takeInquiry } from '../../crm/inquiries.js';
import type { FormConfig } from '../../crm/forms.js';
import { onOpportunitySave } from '../../crm/pipelines.js';
import { crmSettings } from '../../crm/settings.js';
import { entitlementsOf } from '../entitlements.js';
import { setVisitorHandler, type VisitorDetails } from '../../scheduling/booking.js';
import { planSale } from './onboarding-plan.js';
import { ensureSalesReports } from './reports.js';
import { answerValues } from '../../scheduling/booking-routing.js';
import { systemCtx } from '../../workflow/store.js';
import { formatWhen } from '../../scheduling/message-language.js';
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
  ['c_staff_count', 'Number of staff', 'picklist', { picklist: 'custom.staff_size' }, 'Discovery'], ['c_care_staff', 'Care managers and coordinators', 'number', {}, 'Discovery'], ['c_clinical_staff', 'Clinicians', 'number', {}, 'Discovery'],
  ['c_office_staff', 'Administrative and billing staff', 'number', {}, 'Discovery'], ['c_sites', 'Number of sites', 'number', {}, 'Discovery'], ['c_legal_entities', 'Legal entities', 'text', {}, 'Discovery'],
  ['c_current_system', 'Current system', 'text', {}, 'Discovery'], ['c_migration_needs', 'Records to move', 'textarea', {}, 'Discovery'], ['c_claims_needs', 'Claims, billing and eligibility needs', 'textarea', {}, 'Discovery'],
  ['c_go_live_wanted', 'Go-live date wanted', 'date', {}, 'Discovery'],
  ['c_go_live_signers', 'Go-live signers', 'text', {}, 'Discovery'], ['c_first_contact_on', 'First contact', 'date', {}, 'Dates'], ['c_demo_booked_on', 'Demo booked', 'date', {}, 'Dates'], ['c_demo_held_on', 'Demo held', 'date', {}, 'Dates'], ['c_signed_on', 'Signed', 'date', {}, 'Dates'],
  ['c_term_start', 'Term start', 'date', {}, 'Order'], ['c_term_end', 'Term end', 'date', {}, 'Order'],
  ['c_seats', 'Seats ordered', 'number', {}, 'Order'], ['c_storage_gb', 'Storage ordered (GB)', 'number', {}, 'Order'], ['c_addons', 'Add-ons ordered', 'text', {}, 'Order'],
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
  // The discovery checklist stands on the lead and on the opportunity, and goes along at conversion.
  for (const object of ['lead', 'opportunity']) for (const [position, [key, label, type, config, section]] of FIELDS.entries()) {
    if (object === 'lead' && section !== 'Discovery' && !['c_first_contact_on', 'c_demo_booked_on'].includes(key)) continue;
    await query(`insert into custom_field (agency_id, object, key, label, type, config, section, position, active, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,true,$9,$9) on conflict (agency_id, object, key) do nothing`,
      [id, object, key, label, type, JSON.stringify(config), section, position + 1, at]);
  }
  // Signed papers are attached as documents, so the typed references of older workspaces are put away.
  await query(`update custom_field set active = false where agency_id = $1 and object = 'opportunity' and key in ('c_signed_order', 'c_signed_baa')`, [id]);
  const pairs = FIELDS.filter((f) => f[4] === 'Discovery').map(([key]) => ({ from: key, to: key }));
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{crm}', coalesce(settings->'crm', '{}'::jsonb) || jsonb_build_object('field_map', jsonb_build_object('opportunity', $2::jsonb))) where id = $1 and settings #> '{crm,field_map,opportunity}' is null`, [id, JSON.stringify(pairs)]);
  await query(`insert into lead_form (agency_id, name, token, config, active, created_by, created_at) select $1, 'Contact us', $2, $3, true, $4, $5 where not exists (select 1 from lead_form where agency_id = $1)`,
    [id, randomBytes(18).toString('base64url'), JSON.stringify({ kind: 'partner', heading: 'Contact us', intro: 'Please don’t include names or health information about the people you serve.', source: 'website_form', ownerId: operator.user.id,
      questions: [{ key: 'last_name' }, { key: 'company', label: 'Organization' }, { key: 'email', required: true }, { key: 'phone' }, { key: 'need', label: 'Message' }] } satisfies FormConfig), operator.user.id, at]);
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
  await ensureSalesReports({ ...ctx, user: { id: operator.user.id, name: operator.user.name, email: operator.user.email } });
  if (created) await consoleAudit(operator, { action: 'company.create', area: 'sales', agencyId: id, summary: 'The SupportSync sales workspace was created.' });
  return { id, created };
}

/** Gives an Operator a place in the sales workspace, as its administrator. */
export async function joinCompany(agencyId: string, userId: string, roleKey = 'agency_admin'): Promise<void> {
  const { ensureProfiles } = await import('../../workforce/identity.js');
  await query(`insert into membership (agency_id, user_id, role_id, status, created_at, updated_at) select $1, $2, id, 'active', $3, $3 from role where agency_id = $1 and key = $4 on conflict (agency_id, user_id) do update set status = 'active'`, [agencyId, userId, now(), roleKey]);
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
      leadId: known, business: true, ownerId: ctx.user.id, tell: false, title: `${booked ? 'Demo booked' : 'Contact request'}: ${d.pageName}`, text: [...notes, campaign].filter(Boolean).join('\n'), meta: { campaign: d.campaign, ...(booked ? {} : { ask: true }) },
      facts: { ...who, ...agreed, type: 'partner', company: d.organization, source: 'demo_request', source_detail: [d.pageName, campaign].filter(Boolean).join(' · ').slice(0, 250), need: notes.join('\n') },
    });
    const answered = await onlyMissing(await getRecord(ctx, 'lead', leadId, SYS), discoveryFrom(d.answers));
    if (Object.keys(answered).length) await updateRecord(ctx, 'lead', leadId, answered, SYS);
    const today = agencyToday(ctx);
    const first = await getRecord(ctx, 'lead', leadId, SYS);
    const stamps = await onlyMissing(first, { c_first_contact_on: today, ...(booked ? { c_demo_booked_on: today } : {}) });
    if (Object.keys(stamps).length) await updateRecord(ctx, 'lead', leadId, stamps, SYS);
    if (!booked) return leadId;
    const firstContact = String((first.custom as Record<string, unknown> | undefined)?.c_first_contact_on ?? first.c_first_contact_on ?? today).slice(0, 10);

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
    const found = { ...discoveryFrom(d.answers), c_first_contact_on: firstContact, c_demo_booked_on: today };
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
    // The meeting stands on the lead's timeline with its day, also when it is cancelled.
    await query(`insert into activity (agency_id, object, record_id, type, subject, meta, occurred_at, user_id, created_at, updated_at) values ($1,'lead',$2,'meeting',$3,$4,$5,null,$5,$5)`,
      [ctx.agency.id, leadId, `Demo ${what === 'cancelled' ? 'cancelled' : 'booked'}: ${formatWhen(start, ctx.agency.timezone, false, 'en', true).text}`, JSON.stringify({ event_id: eventId }), now()]);
    const opportunityId = lead?.converted_opportunity_id;
    if (!opportunityId) return;
    if (what === 'cancelled') await followUp(ctx, opportunityId, eventId, `Rebook the demo with ${lead.company || lead.first_name}`, 'Rebook the demo');
    else {
      await query(`update o_calendar_event set opportunity_id = $2 where id = $1`, [eventId, opportunityId]);
      await updateRecord(ctx, 'opportunity', opportunityId, { next_step: 'Hold the demo', next_step_date: dayIn(ctx.agency.timezone, start) }, SYS);
    }
  },
});

async function followUp(ctx: Ctx, opportunityId: string, eventId: string, subject: string, short: string): Promise<void> {
  const { createTask } = await import('../../clinical/common.js');
  const [opp] = await query<{ owner_id: string | null }>(`select owner_id from o_opportunity where id = $1`, [opportunityId]);
  await createTask(ctx, { subject, short, about: subject.split(' with ').slice(1).join(' with ') || null, assignee_id: opp?.owner_id ?? null, due_date: addDays(agencyToday(ctx), 1), source: 'sales', source_key: `demo:${eventId}`, links: { opportunity_id: opportunityId } });
}

// ---------- Moving a sale along ----------

export const SIGNED_PAPERS = [['order_form', 'the signed order form'], ['baa', 'the signed BAA']] as const;
/** The order form and BAA of an opportunity that were signed here by somebody on each side (SCRM-234, 235). */
export async function signedPapers(agencyId: string, opportunityId: string, run: <T>(sql: string, params: unknown[]) => Promise<T[]> = query as never): Promise<Set<string>> {
  const rows = await run<{ category: string }>(`select r.category from o_signature_request r where r.agency_id = $1 and r.related_object = 'opportunity' and r.related_id = $2 and r.status = 'completed' and r.deleted_at is null
    and exists (select 1 from sig_signer s where s.request_id = r.id and s.kind = 'staff' and s.status = 'signed') and exists (select 1 from sig_signer s where s.request_id = r.id and s.kind <> 'staff' and s.status = 'signed')`, [agencyId, opportunityId]);
  return new Set(rows.map((r) => r.category));
}
/** A sale's paper counts only with a signature from each side, so it does not go out without somebody of each to sign it. */
export function bothSidesProblem(agency: { settings?: Record<string, unknown> | null }, category: string | null, signers: Array<{ kind: string; role: string }>): string | null {
  if (!isCompany(agency) || !SIGNED_PAPERS.some(([c]) => c === category)) return null;
  const signing = signers.filter((s) => s.role === 'signer' || s.role === 'in_person');
  return signing.some((s) => s.kind === 'staff') && signing.some((s) => s.kind !== 'staff') ? null : 'Both sides sign this paper. Add one of your own staff and the customer’s signer.';
}

export type PaperState = 'none' | 'not_sent' | 'draft' | 'waiting' | 'one_side' | 'declined' | 'expired' | 'signed';
export interface SalePaper {
  category: string; signed: boolean; state: PaperState; request_id: string | null; file: { document_id: string; name: string } | null;
  /** While waiting, who has not signed; after one side only, who has. */ who: string[];
}
/** Where the order form and BAA of a sale stand. A paper signed by both sides shows its signed copy; otherwise the newest file counts, with its latest request. */
export async function salePapers(agencyId: string, opportunityId: string): Promise<SalePaper[]> {
  const signed = await signedPapers(agencyId, opportunityId);
  return Promise.all(SIGNED_PAPERS.map(async ([category]): Promise<SalePaper> => {
    if (signed.has(category)) {
      const [done] = await query<{ request_id: string; document_id: string; name: string }>(
        `select r.id as request_id, d.id as document_id, d.name from o_signature_request r join o_document d on d.id = r.signed_document_id and d.agency_id = r.agency_id and d.deleted_at is null
          where r.agency_id = $1 and r.related_object = 'opportunity' and r.related_id = $2 and r.category = $3 and r.status = 'completed' and r.deleted_at is null
            and exists (select 1 from sig_signer s where s.request_id = r.id and s.kind = 'staff' and s.status = 'signed') and exists (select 1 from sig_signer s where s.request_id = r.id and s.kind <> 'staff' and s.status = 'signed')
          order by r.completed_at desc limit 1`, [agencyId, opportunityId, category]);
      return { category, signed: true, state: 'signed', request_id: done?.request_id ?? null, file: done ? { document_id: done.document_id, name: done.name } : null, who: [] };
    }
    const [found] = await query<{ document_id: string; name: string; request_id: string | null; status: string | null }>(
      `select d.id as document_id, d.name, r.id as request_id, r.status from doc_link l join o_document d on d.id = l.document_id and d.agency_id = l.agency_id and d.deleted_at is null and d.kind <> 'signed'
         left join o_signature_request r on r.agency_id = l.agency_id and r.document_id = d.id and r.deleted_at is null and r.status <> 'voided'
        where l.agency_id = $1 and l.object = 'opportunity' and l.record_id = $2 and d.category = $3 order by d.created_at desc, r.created_at desc nulls last limit 1`, [agencyId, opportunityId, category]);
    if (!found) return { category, signed: false, state: 'none', request_id: null, file: null, who: [] };
    const state: PaperState = !found.request_id ? 'not_sent' : found.status === 'draft' ? 'draft' : found.status === 'completed' ? 'one_side' : found.status === 'declined' ? 'declined' : found.status === 'expired' ? 'expired' : 'waiting';
    const who = state === 'waiting' || state === 'one_side'
      ? (await query<{ name: string }>(`select name from sig_signer where request_id = $1 and role in ('signer', 'in_person', 'approver', 'witness') and ${state === 'waiting' ? `status not in ('signed', 'skipped')` : `status = 'signed'`} order by position`, [found.request_id])).map((s) => s.name)
      : [];
    return { category, signed: false, state, request_id: found.request_id, file: { document_id: found.document_id, name: found.name }, who };
  }));
}
/** What must be on file before a new agency is won. */
export function missingToWin(get: (key: string) => unknown, signed: Set<string>): string[] {
  const need: Array<[string, string]> = [['organization_id', 'the organization'], ['contact_id', 'the main contact, who becomes the first administrator']];
  return [...need.filter(([key]) => !String(get(key) ?? '').trim()).map(([, label]) => label), ...SIGNED_PAPERS.filter(([category]) => !signed.has(category)).map(([, label]) => label)];
}

onOpportunitySave(async (ctx, next, existing) => {
  if (next.result !== 'won' || existing?.result === 'won') return;
  const [agency] = await ctx.query<{ settings: Record<string, unknown> }>(`select settings from agency where id = $1`, [ctx.agencyId]);
  const pipeline = next.pipeline ?? existing?.pipeline;
  if (!agency || !isCompany(agency) || pipeline !== NEW) return;
  const signed = existing?.id ? await signedPapers(ctx.agencyId, String(existing.id), ctx.query) : new Set<string>();
  const missing = missingToWin((key) => (next[key] !== undefined ? next[key] : existing?.[key]), signed);
  if (!missing.length) next.c_signed_on = dayIn((await ctx.query<{ timezone: string }>(`select timezone from agency where id = $1`, [ctx.agencyId]))[0]!.timezone, now());
  if (missing.length) throw badRequest(`Before marking this as won, add ${missing.length > 1 ? `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}` : missing[0]}.`);
});

onRecordEvent(async ({ type, object, record, changes, ctx }) => {
  if (type !== 'updated' || !isCompany(ctx.agency)) return;
  if (object === 'opportunity' && changes.result?.to === 'won' && record.pipeline === NEW) {
    await planSale(ctx, record);
    // The requests are the console's list, which an agency's own request cannot write: the sales way, as for a demo request.
    await across('sales', () => openRequest('agency', { opportunityId: record.id }, { id: ctx.user.id, name: ctx.user.name }));
  }
  if (object === 'calendar_event' && changes.status && record.opportunity_id) {
    const id = String(record.opportunity_id);
    const [opp] = await query<{ stage: string; name: string }>(`select stage, name from o_opportunity where id = $1 and deleted_at is null`, [id]);
    if (!opp) return;
    if (changes.status.to === 'completed' && ['ag_new', 'ag_qualified', 'demo_booked'].includes(opp.stage)) await updateRecord(ctx, 'opportunity', id, { c_demo_held_on: agencyToday(ctx), stage: 'demo_held', next_step: 'Send the proposal or set up a demo tenant', next_step_date: addDays(agencyToday(ctx), 2) }, SYS);
    if (changes.status.to === 'no_show') await followUp(ctx, id, record.id, `Rebook the missed demo with ${opp.name}`, 'Rebook the missed demo');
  }
});

/** What sales learned, handed to the onboarding project of the new agency (SCRM-237). */
export async function handoverOf(opportunityId: string): Promise<{ opportunityId: string; organization: string | null; items: Array<[string, string]> } | null> {
  const [opp] = await query<{ custom: Record<string, unknown> | null; organization: string | null }>(`select o.custom, g.name as organization from o_opportunity o left join o_organization g on g.id = o.organization_id where o.id = $1`, [opportunityId]);
  if (!opp) return null;
  const items = FIELDS.filter((f) => f[4] === 'Discovery').flatMap(([key, label, , config]) => {
    const list = LISTS[String(config.picklist ?? '')] ?? getPicklist(String(config.picklist ?? ''))?.options;
    const said = [opp.custom?.[key]].flat().filter((v) => v !== null && v !== undefined && v !== '').map((v) => list?.find((o) => o.value === v)?.label ?? String(v));
    return said.length ? [[label, said.join(', ')] as [string, string]] : [];
  });
  return { opportunityId, organization: opp.organization, items };
}

/** Once a day: opens the renewal of each production agency whose package ends within the days the sales team set (SCRM-239). */
export async function runRenewals(at: Date = now()): Promise<number> {
  const company = await companyAgency();
  const days = company ? crmSettings(company.settings).renewal_days : null;
  if (!company || !days) return 0;
  const until = addDays(dayIn(company.timezone, at), days);
  const sales = await query<{ organization_id: string; contact_id: string | null; name: string; owner_id: string | null; settings: Record<string, unknown> }>(
    `select o.organization_id, o.contact_id, o.name, o.owner_id, a.settings from pc_request r join o_opportunity o on o.id = r.opportunity_id join agency a on a.id = r.tenant_id where r.kind = 'agency' and r.status = 'done' and o.organization_id is not null and a.status <> 'closed'`);
  let opened = 0;
  for (const sale of sales) {
    const termEnd = Object.values(entitlementsOf({ settings: sale.settings })?.modules ?? {}).map((g) => g.to).filter((d): d is string => Boolean(d)).sort().at(-1);
    if (termEnd && termEnd <= until && (await openRenewal({ organizationId: sale.organization_id, contactId: sale.contact_id, name: sale.name, termEnd, ownerId: sale.owner_id }))) opened++;
  }
  return opened;
}

/** The sale that renews an agency's order, opened when the agency is created. */
export async function openRenewal(input: { organizationId: string; contactId: string | null; name: string; termEnd: string; ownerId: string | null }): Promise<boolean> {
  const company = await companyAgency();
  if (!company) return false;
  const ctx = await systemCtx(company.id);
  const [has] = await query(`select 1 from o_opportunity where agency_id = $1 and organization_id = $2 and pipeline = $3 and close_date = $4 and deleted_at is null`, [company.id, input.organizationId, EXISTING, input.termEnd]);
  if (has) return false;
  await createRecord(ctx, 'opportunity', { name: `${input.name} renewal`, organization_id: input.organizationId, contact_id: input.contactId, pipeline: EXISTING, stage: 'change_open', type: 'renewal', close_date: input.termEnd, next_step: 'Start the renewal', next_step_date: addDays(input.termEnd, -90), owner_id: input.ownerId }, SYS);
  return true;
}
