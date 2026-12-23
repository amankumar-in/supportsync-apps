// The member's own details in the member app: what to call them, how to reach them, where they live and who to call in an
// emergency. Precedent: MyChart (Personal Information). A change is saved on the member's record at once, marked as made by the
// member, and staff get one follow-up a day that names what changed so the plan and any authorizations can be checked.
import { query } from '../../db/client.js';
import { badRequest, HttpError } from '../../lib/errors.js';
import { createRecord, picklistOptions, updateRecord } from '../../platform/engine.js';
import { followUp, loadMember, logEvent, NEUTRAL, portalCtx, type View } from './service.js';

export const PROFILE_FIELDS = ['preferred_name', 'pronouns', 'phone', 'email', 'street', 'unit', 'city', 'state', 'zip', 'mailing_street', 'mailing_unit', 'mailing_city', 'mailing_state', 'mailing_zip'] as const;
type Field = (typeof PROFILE_FIELDS)[number];
const FIELD_NAMES: Record<Field, string> = { preferred_name: 'Preferred name', pronouns: 'Pronouns', phone: 'Phone', email: 'Email', street: 'Home address', unit: 'Home address', city: 'Home address', state: 'Home address', zip: 'Home address', mailing_street: 'Mailing address', mailing_unit: 'Mailing address', mailing_city: 'Mailing address', mailing_state: 'Mailing address', mailing_zip: 'Mailing address' };
export interface EmergencyContact { first_name: string; last_name: string; relationship: string | null; phone: string }
export type ProfileInput = Partial<Record<Field, string | null>> & { emergency?: EmergencyContact };

const own = (view: View) => { if (!view.self) throw new HttpError(403, 'nothing_to_show', NEUTRAL); };
const contactOf = async (view: View) => (await query<EmergencyContact & { id: string }>(`select id, first_name, last_name, relationship, phone from o_member_contact where agency_id = $1 and member_id = $2 and is_emergency and deleted_at is null and revoked_on is null order by updated_at desc limit 1`, [view.agency.id, view.member.id]))[0] ?? null;
const choices = async (view: View, key: string) => (await picklistOptions(view.agency.id, key)).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));

export async function getProfile(view: View) {
  own(view);
  const [[row], contact, pronouns, relationships] = await Promise.all([
    query<Record<Field, string | null>>(`select ${PROFILE_FIELDS.join(', ')} from o_member where agency_id = $1 and id = $2`, [view.agency.id, view.member.id]), contactOf(view), choices(view, 'pronouns'), choices(view, 'relationship'),
  ]);
  return { name: `${view.member.first_name} ${view.member.last_name}`, date_of_birth: view.member.date_of_birth, ...row!, emergency: contact && { first_name: contact.first_name, last_name: contact.last_name, relationship: contact.relationship, phone: contact.phone }, choices: { pronouns, relationships } };
}

const tidy = (value: string | null | undefined, max = 120) => (value ?? '').trim().slice(0, max) || null;
const tenDigits = (value: string | null) => { const d = (value ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); if (d.length !== 10) throw badRequest('Enter a 10-digit phone number.'); return d; };

export async function saveProfile(view: View, input: ProfileInput) {
  own(view); if (view.preview) throw badRequest('The preview is read-only.');
  const before = await getProfile(view); const patch: Record<string, unknown> = {}; const changed = new Set<string>();
  for (const key of PROFILE_FIELDS) {
    if (input[key] === undefined) continue;
    let value = tidy(input[key]);
    if (key === 'phone' && value) value = tenDigits(value);
    if (key === 'email' && value && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) throw badRequest('Enter your email address.');
    if ((key === 'zip' || key === 'mailing_zip') && value && !/^\d{5}(-\d{4})?$/.test(value)) throw badRequest('Enter a 5-digit ZIP code.');
    const had = key === 'phone' ? (before.phone ?? '').replace(/\D/g, '').slice(-10) || null : before[key];
    if (value !== had) { patch[key] = value; changed.add(FIELD_NAMES[key]); }
  }
  const ctx = portalCtx(view.agency, 'Member (member website)', view.ip, view.member.care_manager_id);
  const reason = 'Changed by the member in the member website';
  let person: EmergencyContact | null = null;
  if (input.emergency) {
    const e = input.emergency; const first = tidy(e.first_name); const last = tidy(e.last_name);
    if (!first || !last || !tidy(e.phone)) throw badRequest('Enter the first name, last name and phone number of your emergency contact.');
    person = { first_name: first, last_name: last, relationship: tidy(e.relationship), phone: tenDigits(e.phone) };
  }
  if (Object.keys(patch).length) await updateRecord(ctx, 'member', view.member.id, patch, { system: true, reason });
  if (person) {
    const had = await contactOf(view); const same = had && had.first_name.toLowerCase() === person.first_name.toLowerCase() && had.last_name.toLowerCase() === person.last_name.toLowerCase();
    if (!same || had.phone?.replace(/\D/g, '').slice(-10) !== person.phone || had.relationship !== person.relationship) {
      // A new name is a new person: whatever the last contact was allowed to see or sign stays with the last contact.
      if (same) await updateRecord(ctx, 'member_contact', had.id, { phone: person.phone, relationship: person.relationship }, { system: true, reason });
      else {
        if (had) await updateRecord(ctx, 'member_contact', had.id, { is_emergency: false }, { system: true, reason });
        await createRecord(ctx, 'member_contact', { ...person, member_id: view.member.id, is_emergency: true }, { system: true });
      }
      changed.add('Emergency contact');
    }
  }
  if (changed.size) {
    const what = [...changed].join(', ');
    await followUp(view, 'Check the details the member changed', `Changed in the member website: ${what}. The record already shows the new details. Check whether the health plan needs them.`, 'follow_up', `profile_change:${view.member.id}:${view.today}:${what}`);
    await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: 'member', actorName: view.actorName, action: 'profile_changed', detail: { fields: [...changed] } });
  }
  return getProfile({ ...view, member: (await loadMember(view.agency.id, view.member.id))! });
}
