// The member's own details in the member app: what to call them, how to reach them, where they live and who to call in an
// emergency. Precedent: MyChart (Personal Information). The name to use, pronouns and emergency contact are saved at once. Phone,
// email and addresses wait for staff to verify them (changes.ts), because plan forms are filled from the record (PORT-088).
import { optionsIn, screenLanguage } from '../setup/translations.js';
import { query } from '../../db/client.js';
import { badRequest, HttpError } from '../../lib/errors.js';
import { createRecord, picklistOptions, updateRecord } from '../../platform/engine.js';
import { checking, holdChange } from './changes.js';
import { followUp, loadMember, logEvent, NEUTRAL, portalCtx, type View } from './service.js';

export const PROFILE_FIELDS = ['preferred_name', 'pronouns', 'phone', 'email', 'street', 'unit', 'city', 'state', 'zip', 'mailing_street', 'mailing_unit', 'mailing_city', 'mailing_state', 'mailing_zip'] as const;
type Field = (typeof PROFILE_FIELDS)[number];
const HOME_FIELDS = ['street', 'unit', 'city', 'state', 'zip'];
// Phone and email are always checked first: they are how an account is recovered. For the rest the agency chooses (PORT-051).
export const DIRECT_CHOICES = ['preferred_name', 'pronouns', 'home_address', 'mailing_address'] as const;
const FIELDS_OF: Record<(typeof DIRECT_CHOICES)[number], string[]> = { preferred_name: ['preferred_name'], pronouns: ['pronouns'], home_address: HOME_FIELDS, mailing_address: ['mailing_street', 'mailing_unit', 'mailing_city', 'mailing_state', 'mailing_zip'] };
const FIELD_NAMES: Record<Field, string> = { preferred_name: 'Preferred name', pronouns: 'Pronouns', phone: 'Phone', email: 'Email', street: 'Home address', unit: 'Home address', city: 'Home address', state: 'Home address', zip: 'Home address', mailing_street: 'Mailing address', mailing_unit: 'Mailing address', mailing_city: 'Mailing address', mailing_state: 'Mailing address', mailing_zip: 'Mailing address' };
export interface EmergencyContact { first_name: string; last_name: string; relationship: string | null; phone: string }
export type ProfileInput = Partial<Record<Field, string | null>> & { emergency?: EmergencyContact };

const own = (view: View) => { if (!view.self) throw new HttpError(403, 'nothing_to_show', NEUTRAL); };
const contactOf = async (view: View) => (await query<EmergencyContact & { id: string }>(`select id, first_name, last_name, relationship, phone from o_member_contact where agency_id = $1 and member_id = $2 and is_emergency and deleted_at is null and revoked_on is null order by updated_at desc limit 1`, [view.agency.id, view.member.id]))[0] ?? null;
const choices = async (view: View, key: string) => (await optionsIn(view.agency.id, key, screenLanguage(view.lang))).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label, own: o.own }));

export async function getProfile(view: View) {
  own(view);
  const [[row], contact, pronouns, relationships] = await Promise.all([
    query<Record<Field, string | null> & { confidential_address: boolean | null }>(`select ${PROFILE_FIELDS.join(', ')}, confidential_address from o_member where agency_id = $1 and id = $2`, [view.agency.id, view.member.id]), contactOf(view), choices(view, 'pronouns'), choices(view, 'relationship'),
  ]);
  const waiting = await checking(view.agency.id, view.member.id);
  // The member sees what they sent, marked as being checked.
  // An address marked confidential is never shown back, here or anywhere the website prints: the mailing address is the one that stands for it (PORT-052).
  const { confidential_address, ...kept } = row!; const shown: Record<string, string | null> = { ...kept, ...waiting.patch };
  if (confidential_address) for (const key of HOME_FIELDS) shown[key] = null;
  return { name: `${view.member.first_name} ${view.member.last_name}`, date_of_birth: view.member.date_of_birth, ...(shown as Record<Field, string | null>), address_private: confidential_address === true, checking: Object.keys(waiting.patch), declined: waiting.declined, emergency: contact && { first_name: contact.first_name, last_name: contact.last_name, relationship: contact.relationship, phone: contact.phone }, choices: { pronouns, relationships } };
}

/** The same words for everybody whose contact details only staff change now. They never say why. */
export const callToChange = (lang: string) => (lang === 'es' ? 'Llame a su equipo de atención para cambiar sus datos de contacto.' : 'Call your care team to change your contact information.');
const tidy = (value: string | null | undefined, max = 120) => (value ?? '').trim().slice(0, max) || null;
const tenDigits = (value: string | null) => { const d = (value ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); if (d.length !== 10) throw badRequest('Enter a 10-digit phone number.'); return d; };

export async function saveProfile(view: View, input: ProfileInput) {
  own(view); if (view.preview) throw badRequest('The preview is read-only.');
  const before = await getProfile(view); const patch: Record<string, unknown> = {}; const changed = new Set<string>();
  for (const key of PROFILE_FIELDS) {
    if (input[key] === undefined || (before.address_private && HOME_FIELDS.includes(key))) continue;
    let value = tidy(input[key]);
    if (key === 'phone' && value) value = tenDigits(value);
    if (key === 'email' && value && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) throw badRequest('Enter your email address.');
    if ((key === 'zip' || key === 'mailing_zip') && value && !/^\d{5}(-\d{4})?$/.test(value)) throw badRequest('Enter a 5-digit ZIP code.');
    const had = key === 'phone' ? (before.phone ?? '').replace(/\D/g, '').slice(-10) || null : before[key];
    if (value !== had) { patch[key] = value; changed.add(FIELD_NAMES[key]); }
  }
  // Under a safety hold, nothing that reaches the member or stands for them is changed here: staff can tell that it is the member asking (COMP-145, PLAT-161).
  if (view.member.safety_hold && (input.emergency || Object.keys(patch).some((k) => k !== 'preferred_name' && k !== 'pronouns'))) throw badRequest(callToChange(view.lang));
  const ctx = portalCtx(view.agency, 'Member (member website)', view.ip, view.member.care_manager_id);
  const reason = 'Changed by the member in the member website';
  let person: EmergencyContact | null = null;
  if (input.emergency) {
    const e = input.emergency; const first = tidy(e.first_name); const last = tidy(e.last_name);
    if (!first || !last || !tidy(e.phone)) throw badRequest('Enter the first name, last name and phone number of your emergency contact.');
    person = { first_name: first, last_name: last, relationship: tidy(e.relationship), phone: tenDigits(e.phone) };
  }
  const direct = new Set((view.settings.review_skip ?? ['preferred_name', 'pronouns']).flatMap((c) => FIELDS_OF[c as keyof typeof FIELDS_OF] ?? []));
  const now_ = Object.fromEntries(Object.entries(patch).filter(([k]) => direct.has(k)));
  const held = Object.fromEntries(Object.entries(patch).filter(([k]) => !direct.has(k))) as Record<string, string | null>;
  if (Object.keys(now_).length) await updateRecord(ctx, 'member', view.member.id, now_, { system: true, reason });
  const changeId = Object.keys(held).length ? await holdChange(view, held) : null;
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
    await followUp(view, ['Check the details the member changed', 'Check the changed details'], `Changed in the member website: ${what}. Phone, email, and address changes are pending until you verify them. Check whether the health plan needs the new details.`, 'follow_up', changeId ? `portal_change:${changeId}` : `profile_change:${view.member.id}:${view.today}:${what}`);
    await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: 'member', actorName: view.actorName, action: 'profile_changed', detail: { fields: [...changed] } });
  }
  return getProfile({ ...view, member: (await loadMember(view.agency.id, view.member.id))! });
}
