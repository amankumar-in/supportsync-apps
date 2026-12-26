// "Make available offline": the person chooses one visit, and the device keeps only what that visit needs (NFR-172). The pack ends after 24 hours, at sign-out and when the device is removed.
// What never goes into it: tagged and restricted records, a confidential address or phone number, signed copies, billing and the audit trail (NFR-170, PLAT-159, COMP-155). A visit with a member who has a safety
// hold or a confidential address is not left out in silence: the pack tells its time and that the member must be checked online first, and nothing else. Precedent: Epic Rover and Salesforce Briefcase.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { closedTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, ifMissing } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { getRecord, listRecords, picklistOptions } from '../../platform/engine.js';
import { mostSensitive, type MemberContact } from '../scheduling/notify.js';
import { formToStart } from '../clinical/forms.js';
import { getEvent } from '../scheduling/queries.js';
import { addressLines, memberReach } from '../members/contact-use.js';
import { safeContactProblem } from '../programs/safe-contact.js';
import { agencyToday } from '../../lib/agency-date.js';
import { assertMayKeep, deviceInput, myDevice } from './devices.js';

export const PACK_HOURS = 24;
export const CHECK_ONLINE = 'Check this member online before the visit.';
type Rec = Record<string, unknown>;
const text = (v: unknown): string | null => { const t = String(v ?? '').trim(); return t || null; };

/** What the device keeps for one visit. Everything is asked with the person's own rights and with tagged records closed, also when the person has them open on the screen. */
export async function buildPack(ctx: Ctx, eventId: string, occurrence: string | null, formIds: string[] = []) {
  return closedTags(async () => {
    const { event } = await getEvent(ctx, eventId, occurrence); const e = event as Rec; const time = { time_zone: ctx.agency.timezone, event_id: eventId, occurrence, start_at: e.start_at as string, end_at: e.end_at as string };
    if (e.access !== 'details' || e.kind !== 'appointment') throw badRequest('Only an appointment you can open can be made available offline.');
    if (typeof e.member_id !== 'string') throw badRequest('This appointment has no member, so there’s nothing to make available offline.');
    if (Date.parse(String(e.end_at)) < now().getTime() - PACK_HOURS * 3_600_000 || Date.parse(String(e.start_at)) > now().getTime() + PACK_HOURS * 3_600_000) throw badRequest('Make a visit available offline within 24 hours of its start.');
    const m = (await getRecord(ctx, 'member', e.member_id)) as Rec;
    if (m.safety_hold === true || mostSensitive(m as unknown as MemberContact) || (await safeContactProblem(ctx.agency.id, String(m.id), agencyToday(ctx)))) return { member_id: String(m.id), content: { ...time, check_online: CHECK_ONLINE } };
    const reach = memberReach(m, 'plan_file'); const list = async (object: string, fields: string[], filters: Array<{ field: string; op: string; value: unknown }>) => (ctx.can(`${object}.view`)
      ? (await listRecords(ctx, object, { pageSize: 100, filters: [{ field: 'member_id', op: 'eq', value: m.id }, ...filters] } as never)).records.filter((r) => (r as Rec).sensitive !== true).map((r) => Object.fromEntries(['id', ...fields].map((f) => [f, (r as Rec)[f] ?? null]))) : null);
    // The forms the person chose, in the edition that counts today. A form that cannot be started for this member is refused now, not at the visit.
    const episode_id = typeof e.episode_id === 'string' ? e.episode_id : null; const forms = [];
    for (const formId of ctx.can('form_response.create') ? formIds : []) { const f = await formToStart(ctx, { formId, memberId: String(m.id), episodeId: episode_id }); forms.push({ id: formId, name: String(f.formRecord.name), definition: f.def, facts: { member: { age: f.age, sex_at_birth: m.sex_at_birth ?? null } } }); }
    const options = async (key: string) => (await picklistOptions(ctx.agency.id, key)).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
    // With a safe number on file it is the only one the device gets.
    const safe = text(m.safe_phone);
    const content = {
      ...time, title: text(e.title), location: text(e.address) && m.confidential_address !== true ? text(e.address) : null, location_type: text(e.location_type), location_notes: text(e.location_notes), interpreter_needed: e.interpreter_needed === true || m.interpreter_needed === true,
      member: {
        id: String(m.id), name: String(m._name ?? ''), preferred_name: text(m.preferred_name), pronouns: text(m.pronouns), date_of_birth: text(m.date_of_birth), language: (await options('language')).find((o) => o.value === m.spoken_language)?.label ?? null,
        phone: reach.phone && safe ? safe : reach.phone, phone_no_calls: !safe && m.phone_no_calls === true, ok_voicemail: m.ok_voicemail === true, phone_alt: safe ? null : reach.phoneAlt, phone_alt_no_calls: m.phone_alt_no_calls === true, phone_why: reach.phoneWhy ?? null,
        address: reach.address ? addressLines(reach.address) : null, address_why: reach.addressWhy ?? null, location_notes: reach.address ? text(m.location_notes) : null, safety_flags: (m.safety_flags as string[] | null) ?? [], safety_notes: text(m.safety_notes),
      },
      allergies: await list('allergy', ['allergen', 'reaction', 'severity'], [{ field: 'status', op: 'eq', value: 'active' }]), medications: await list('medication', ['name', 'dose', 'frequency'], [{ field: 'status', op: 'eq', value: 'active' }]),
      episode_id, forms, // Only the goals of a plan that counts: a draft's are not agreed yet.
      goals: await list('care_plan', [], [{ field: 'status', op: 'eq', value: 'active' }]).then((plans) => (plans?.length ? list('care_plan_goal', ['goal', 'status', 'target_date'], [{ field: 'care_plan_id', op: 'in', value: plans.map((p) => p.id) as never }]) : [])).catch(ifMissing(null)),
      may: { outreach: ctx.can('outreach_attempt.create'), note: ctx.can('note.create'), form: ctx.can('form_response.create'), photo: ctx.can('document.create') },
      options: { note_type: await options('note_type'), outreach_method: (await options('outreach_method')).filter((o) => o.value !== 'mass'), outreach_outcome: await options('outreach_outcome'), place_of_service: await options('place_of_service'), safety_flag: await options('safety_flag') },
    };
    return { member_id: String(m.id), content };
  });
}

defineAction({
  name: 'make_visit_available_offline', title: 'Make a visit available offline', effect: 'change', permission: ['offline.use'], description: 'Prepares what one visit needs for the person’s own device, for 24 hours at most. For a member who must be checked first it holds only the time of the visit.',
  input: z.object({ ...deviceInput, event_id: z.uuid().describe('The appointment.'), occurrence: z.string().max(40).nullish().describe('The day of a repeating appointment.'), form_ids: z.array(z.uuid()).max(10, 'Choose at most 10 forms.').optional().describe('Blank forms to take along.') }),
  run: async (ctx, i) => {
    assertMayKeep(ctx); const d = await myDevice(ctx, i.device_id, i.device_token); const { member_id, content } = await buildPack(ctx, i.event_id, i.occurrence ?? null, i.form_ids); const at = now(); const ends = new Date(at.getTime() + PACK_HOURS * 3_600_000);
    await query(`update offline_pack set ended_at = $4 where device_id = $1 and event_id = $2 and occurrence is not distinct from $3 and ended_at is null`, [d.id, i.event_id, i.occurrence ?? null, at]);
    const [p] = await query<{ id: string }>(`insert into offline_pack (agency_id, device_id, user_id, event_id, occurrence, member_id, made_at, expires_at) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`, [ctx.agency.id, d.id, ctx.user.id, i.event_id, i.occurrence ?? null, member_id, at, ends]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'member', recordId: member_id, recordLabel: null, summary: `Made a visit available offline on ${d.name} until ${ends.toISOString()}`, ip: ctx.ip });
    return { id: p!.id, expires_at: ends.toISOString(), content };
  },
});

defineAction({
  name: 'end_offline_visits', title: 'Remove visits from this device', effect: 'change', permission: [], description: 'Ends one visit kept offline by the person, or all of them at sign-out, before the 24 hours are over.', input: z.object({ id: z.uuid().optional().describe('One kept visit. Without it, all of them.') }),
  run: async (ctx, i) => ({ ended: await endPacks(ctx.agency.id, ctx.user.id, i.id) }),
});

/** At sign-out every kept visit ends; what was not sent yet stays, encrypted, for the next sign-in. */
export const endPacks = async (agencyId: string, userId: string, only?: string): Promise<number> => (await query(`update offline_pack set ended_at = $3 where agency_id = $1 and user_id = $2 and ended_at is null and ($4::uuid is null or id = $4) returning id`, [agencyId, userId, now(), only ?? null])).length;
