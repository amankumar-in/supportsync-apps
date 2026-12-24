// Who a message goes to: members, their helpers, outside contacts and leads, read from their records
// together with what each has agreed to, whether the phone or email was confirmed as theirs, and
// whether the number or address opted out.
import { query } from '../../db/client.js';
import { normalizePhone } from '../../platform/engine.js';
import { part2ModeSql } from '../security/part2-mode.js';
import { memberReach } from '../members/contact-use.js';
import { readsMessages } from '../portal/reads-messages.js';
import type { MergeData, RecipientKind, SendInput } from './rules.js';

export type PersonObject = 'member' | 'member_contact' | 'contact' | 'lead' | 'care_team_member';
export const PERSON_OBJECTS: PersonObject[] = ['member', 'member_contact', 'contact', 'lead', 'care_team_member'];
export const kindOf = (object: string): RecipientKind => (object === 'member' ? 'member' : object === 'member_contact' ? 'helper' : object === 'contact' ? 'contact' : object === 'lead' ? 'lead' : 'unknown');

export interface Person {
  object: PersonObject; id: string; kind: RecipientKind; name: string; firstName: string; lastName: string; preferredName: string | null;
  phone: string | null; email: string | null; language: string | null; okText: boolean | null; okEmail: boolean | null;
  quietStart: string | null; quietEnd: string | null; timeZone: string | null; appAccess: boolean;
  /** The member this is about: the member themself, or the member a helper acts for. */
  memberId: string | null; memberName: string | null; safetyHold: boolean; deceased: boolean; /** The only number for a “Please call us” text. */ safePhone?: string | null; unsafeToText?: boolean; /** Wants notices that say nothing, or has a safety hold (discreet.ts). */ discreet?: boolean; /** Marked “No app: staff-assisted”. */ staffAssisted?: boolean; /** Kinds of notices the member turned off (picklist notice_choice). */ noticesOff?: string[]; careManagerId: string | null;
  helper: SendInput['helper'];
  /** For a helper: why the member's own rule closes this number or address, whatever stands on the helper's record (COMP-163). */ memberRule?: { sms: string | null; email: string | null };
  /** Nobody may write to or call this person. */
  doNotContact?: boolean;
  /** Why this person is left out of lists and sequences, though one message by a person may go. */
  noBulk?: string | null;
}

const day = (value: unknown) => (value ? (value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10)) : null);
const clock = (value: unknown) => (value ? String(value).slice(0, 5) : null);

const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '').slice(-10);
/** A number or address that a helper shares with the member follows what the member said about it. */
function memberRule(h: Record<string, unknown>): { sms: string | null; email: string | null } {
  const phone = digits(h.phone); const mine = phone.length === 10 && phone === digits(h.m_phone); const other = phone.length === 10 && phone === digits(h.m_phone_alt);
  const noText = (mine && (h.m_ok_text !== true || h.m_unsafe === true || h.m_confidential === true)) || (other && (h.m_alt_ok_text !== true || h.m_unsafe === true));
  const noEmail = Boolean(h.email) && String(h.email).trim().toLowerCase() === String(h.m_email ?? '').trim().toLowerCase() && h.m_ok_email !== true;
  return { sms: noText ? 'This is the member’s own number, and the member’s record does not allow texts to it.' : null, email: noEmail ? 'This is the member’s own email address, and the member’s record does not allow email to it.' : null };
}

export async function loadPerson(agencyId: string, object: string, id: string): Promise<Person | null> {
  if (object === 'member') {
    const [m] = await query<Record<string, unknown>>(
      `select id, first_name, last_name, preferred_name, phone, email, ok_text, ok_email, quiet_start, quiet_end, written_language, safety_hold, care_manager_id, custom->>'time_zone' as time_zone, phone_alt, safe_phone, unsafe_to_text, (coalesce(discreet_notices, false) or ${part2ModeSql('o_member.agency_id')}) as discreet_notices, staff_assisted, notices_off, (date_of_death is not null or status = 'deceased') as deceased
         from o_member where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, id]);
    if (!m) return null;
    const name = `${m.first_name ?? ''} ${m.last_name ?? ''}`.trim();
    return {
      object: 'member', id, kind: 'member', name, firstName: String(m.first_name ?? ''), lastName: String(m.last_name ?? ''), preferredName: (m.preferred_name as string | null) ?? null,
      phone: memberReach(m, 'screen').phone, email: (m.email as string | null) ?? null, language: (m.written_language as string | null) ?? null, okText: m.ok_text === true, okEmail: m.ok_email === true,
      quietStart: clock(m.quiet_start), quietEnd: clock(m.quiet_end), timeZone: (m.time_zone as string | null) ?? null, appAccess: await readsMessages(agencyId, { object: 'member', id }),
      memberId: id, memberName: name, safetyHold: m.safety_hold === true, deceased: m.deceased === true, safePhone: (m.safe_phone as string | null) ?? null, unsafeToText: m.unsafe_to_text === true, discreet: m.discreet_notices === true || m.safety_hold === true, staffAssisted: m.staff_assisted === true, noticesOff: Array.isArray(m.notices_off) ? (m.notices_off as string[]) : [], careManagerId: (m.care_manager_id as string | null) ?? null, helper: null,
    };
  }
  // A professional on a care team, outside the agency: written to about the member, never treated as the member (MEMB-168).
  if (object === 'care_team_member') {
    const [t] = await query<{ name: string; email: string | null; phone: string | null }>(`select name, email, phone from o_care_team_member where agency_id = $1 and id = $2 and deleted_at is null and kind = 'outside'`, [agencyId, id]);
    if (!t) return null;
    const [firstName = '', ...rest] = t.name.split(' ');
    return { object: 'care_team_member', id, kind: 'contact', name: t.name, firstName, lastName: rest.join(' '), preferredName: null, phone: t.phone, email: t.email, language: null, okText: false, okEmail: true,
      quietStart: null, quietEnd: null, timeZone: null, appAccess: false, memberId: null, memberName: null, safetyHold: false, deceased: false, careManagerId: null, helper: null };
  }
  if (object === 'member_contact') {
    const [h] = await query<Record<string, unknown>>(
      `select h.id, h.first_name, h.last_name, h.phone, h.email, h.language, h.may_receive_messages, h.valid_from, h.valid_until, h.revoked_on, h.member_id, ${part2ModeSql('h.agency_id')} as part2,
              m.phone as m_phone, m.phone_alt as m_phone_alt, m.email as m_email, m.ok_text as m_ok_text, m.phone_alt_ok_text as m_alt_ok_text, m.ok_email as m_ok_email, m.unsafe_to_text as m_unsafe, m.confidential_phone as m_confidential, m.discreet_notices as m_discreet, m.first_name as m_first, m.last_name as m_last, m.safety_hold, m.care_manager_id, m.quiet_start, m.quiet_end, (m.date_of_death is not null or m.status = 'deceased') as deceased
         from o_member_contact h left join o_member m on m.id = h.member_id and m.agency_id = h.agency_id where h.agency_id = $1 and h.id = $2 and h.deleted_at is null`, [agencyId, id]);
    if (!h) return null;
    const allowed = h.may_receive_messages === true;
    return {
      object: 'member_contact', id, kind: 'helper', name: `${h.first_name ?? ''} ${h.last_name ?? ''}`.trim(), firstName: String(h.first_name ?? ''), lastName: String(h.last_name ?? ''), preferredName: null,
      phone: (h.phone as string | null) ?? null, email: (h.email as string | null) ?? null, language: (h.language as string | null) ?? null, okText: allowed, okEmail: allowed,
      quietStart: null, quietEnd: null, timeZone: null, appAccess: await readsMessages(agencyId, { object: 'member_contact', id }), memberId: (h.member_id as string | null) ?? null, memberName: h.member_id ? `${h.m_first ?? ''} ${h.m_last ?? ''}`.trim() : null,
      safetyHold: h.safety_hold === true, discreet: h.part2 === true || h.m_discreet === true, memberRule: memberRule(h), deceased: h.deceased === true, careManagerId: (h.care_manager_id as string | null) ?? null,
      helper: { mayReceiveMessages: allowed, validFrom: day(h.valid_from), validUntil: day(h.valid_until), revokedOn: day(h.revoked_on) },
    };
  }
  if (object === 'contact') {
    const [c] = await query<Record<string, unknown>>(`select id, first_name, last_name, phone, mobile, email, language, email_opt_out, sms_ok, consent_to_contact, do_not_contact, owner_id from o_contact where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, id]);
    if (!c) return null;
    return {
      object: 'contact', id, kind: 'contact', name: `${c.first_name ?? ''} ${c.last_name ?? ''}`.trim(), firstName: String(c.first_name ?? ''), lastName: String(c.last_name ?? ''), preferredName: null,
      phone: ((c.mobile ?? c.phone) as string | null) ?? null, email: (c.email as string | null) ?? null, language: (c.language as string | null) ?? null,
      // Texting needs a yes. A business email address may be written to unless the person said no; someone who came as a lead without agreeing has not said yes.
      okText: c.sms_ok === true, okEmail: c.email_opt_out !== true && c.consent_to_contact !== false,
      quietStart: null, quietEnd: null, timeZone: null, appAccess: false, memberId: null, memberName: null, safetyHold: false, deceased: false, careManagerId: (c.owner_id as string | null) ?? null, helper: null, doNotContact: c.do_not_contact === true,
    };
  }
  if (object === 'lead') {
    const [l] = await query<Record<string, unknown>>(`select id, first_name, last_name, phone, email, language, consent_to_contact, sms_ok, do_not_contact, other_ecm, owner_id, (sensitive_tags is not null or ${part2ModeSql('o_lead.agency_id')}) as part2 from o_lead where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, id]);
    if (!l) return null;
    return {
      object: 'lead', id, kind: 'lead', name: `${l.first_name ?? ''} ${l.last_name ?? ''}`.trim(), firstName: String(l.first_name ?? ''), lastName: String(l.last_name ?? ''), preferredName: null,
      phone: (l.phone as string | null) ?? null, email: (l.email as string | null) ?? null, language: (l.language as string | null) ?? null, okText: l.sms_ok === true, okEmail: l.consent_to_contact === true,
      quietStart: null, quietEnd: null, timeZone: null, appAccess: false, memberId: null, memberName: null, discreet: l.part2 === true, safetyHold: false, deceased: false, careManagerId: (l.owner_id as string | null) ?? null, helper: null, doNotContact: l.do_not_contact === true,
      noBulk: l.other_ecm === 'reported' ? 'This person may already have another ECM provider. A supervisor must review this first.' : null,
    };
  }
  return null;
}

export const normalizeAddress = (channel: string, value: string | null | undefined): string | null => {
  if (!value) return null;
  return channel === 'sms' ? normalizePhone(value) : value.trim().toLowerCase() || null;
};
export const addressOf = (person: Pick<Person, 'phone' | 'email'>, channel: string) => normalizeAddress(channel, channel === 'sms' ? person.phone : channel === 'email' ? person.email : null);

export interface AddressState { verified: boolean; optedOut: boolean; sharedWith: number }
export async function addressState(agencyId: string, channel: string, address: string | null, person?: { object: string; id: string } | null): Promise<AddressState> {
  if (!address) return { verified: false, optedOut: false, sharedWith: 0 };
  const [out, verified, shared] = await Promise.all([
    query(`select 1 from msg_optout where agency_id = $1 and channel = $2 and address = $3`, [agencyId, channel, address]),
    person ? query(`select 1 from msg_address where agency_id = $1 and channel = $2 and address = $3 and person_object = $4 and person_id = $5 and verified_at is not null`, [agencyId, channel, address, person.object, person.id]) : Promise.resolve([]),
    channel === 'sms' ? peopleOnAddress(agencyId, 'sms', address) : Promise.resolve([]),
  ]);
  return { verified: verified.length > 0, optedOut: out.length > 0, sharedWith: Math.max(0, shared.length - 1) };
}

/** Everyone whose record carries this phone number or email (a phone is often shared by a household). Not a restricted lead: a message from its number arrives as one from an unknown number, or in the conversation that is there. */
export async function peopleOnAddress(agencyId: string, channel: 'sms' | 'email', address: string): Promise<Array<{ object: PersonObject; id: string; name: string; member_id: string | null }>> {
  const sms = channel === 'sms';
  return query(
    `select 'member' as object, id, trim(coalesce(first_name,'') || ' ' || coalesce(last_name,'')) as name, id as member_id from o_member where agency_id = $1 and deleted_at is null and ${sms ? '(phone = $2 or phone_alt = $2)' : 'lower(email) = $2'}
     union all select 'member_contact', id, trim(coalesce(first_name,'') || ' ' || coalesce(last_name,'')), member_id from o_member_contact where agency_id = $1 and deleted_at is null and ${sms ? 'phone = $2' : 'lower(email) = $2'}
     union all select 'contact', id, trim(coalesce(first_name,'') || ' ' || coalesce(last_name,'')), null from o_contact where agency_id = $1 and deleted_at is null and ${sms ? '(mobile = $2 or phone = $2)' : 'lower(email) = $2'}
     union all select 'lead', id, trim(coalesce(first_name,'') || ' ' || coalesce(last_name,'')), null from o_lead where agency_id = $1 and deleted_at is null and sensitive_tags is null and ${sms ? 'phone = $2' : 'lower(email) = $2'}`,
    [agencyId, address]);
}

/** Texts already sent or waiting for a number: last 24 hours and last 7 days. Answers to what the person just did or asked for do not count, nor do opt-out confirmations. */
export async function recentCount(agencyId: string, channel: string, address: string | null, at: Date, excludeOutboxId?: string | null): Promise<{ day: number; week: number }> {
  if (!address) return { day: 0, week: 0 };
  const [row] = await query<{ day: number; week: number }>(
    `select count(*) filter (where coalesce(sent_at, created_at) > $4)::int as day, count(*)::int as week from outbox_message
      where agency_id = $1 and channel = $2 and coalesce(to_address, "to") = $3 and status in ('queued','sent','delivered') and coalesce(sent_at, created_at) > $5
        and coalesce(kind, '') not in ('optout_confirmation', 'help_reply') and coalesce(meta->>'answer', '') <> 'true' and ($6::uuid is null or id <> $6)`,
    [agencyId, channel, address, new Date(at.getTime() - 86400_000), new Date(at.getTime() - 7 * 86400_000), excludeOutboxId ?? null]);
  return { day: row?.day ?? 0, week: row?.week ?? 0 };
}

export function mergeData(person: Person | null, extra: { agency: { name: string; phone: string | null }; me?: { name: string; title?: string | null } | null; link?: string | null; member?: { firstName: string; lastName: string; name: string } | null }): MergeData {
  const p = person ? { first_name: person.firstName, last_name: person.lastName, preferred_name: person.preferredName || person.firstName, name: person.name } : {};
  const member = extra.member ? { first_name: extra.member.firstName, last_name: extra.member.lastName, name: extra.member.name, preferred_name: extra.member.firstName } : person?.kind === 'member' ? p : {};
  return {
    person: p, contact: p, lead: p, member,
    agency: { name: extra.agency.name, phone: extra.agency.phone ?? '' },
    me: extra.me ? { name: extra.me.name, first_name: extra.me.name.split(/\s+/)[0] ?? '', title: extra.me.title ?? '' } : {},
    link: { secure: extra.link ?? '' },
  };
}

export const MERGE_FIELDS: Array<{ key: string; label: string; group: 'person' | 'sender' | 'agency' | 'appointment' }> = [
  { key: 'person.first_name', label: 'First name', group: 'person' }, { key: 'person.preferred_name', label: 'Preferred name', group: 'person' }, { key: 'person.last_name', label: 'Last name', group: 'person' },
  { key: 'member.first_name', label: 'Member’s first name', group: 'person' }, { key: 'agency.name', label: 'Agency name', group: 'agency' }, { key: 'agency.phone', label: 'Agency phone', group: 'agency' },
  { key: 'link.secure', label: 'Link to the member website', group: 'agency' },
  { key: 'me.first_name', label: 'Sender’s first name', group: 'sender' }, { key: 'me.name', label: 'Sender’s full name', group: 'sender' }, { key: 'me.title', label: 'Sender’s job title', group: 'sender' },
  // Filled in only by the messages about an appointment ("Sent for" on the template).
  { key: 'appointment.date', label: 'Date', group: 'appointment' }, { key: 'appointment.time', label: 'Time', group: 'appointment' }, { key: 'appointment.staff', label: 'Staff member', group: 'appointment' }, { key: 'appointment.location', label: 'Place', group: 'appointment' },
  { key: 'link.appointment', label: 'Link to the appointment', group: 'appointment' }, { key: 'link.video', label: 'Link to the video visit', group: 'appointment' }, { key: 'link.feedback', label: 'Link to the question after a visit', group: 'appointment' },
];
