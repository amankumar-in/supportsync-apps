// Where a member can be reached, and whether it may be shown or printed. Every letter, statement, plan form and plan file asks here,
// so that a confidential address, a confidential phone number or a safety hold is kept the same way everywhere.

import { agreementFacts } from '../messaging/agreements.js';
import { normalizeAddress } from '../messaging/people.js';

/** print: on a paper or form that leaves the desk. mail: where to send an envelope. plan_file: data for the health plan. screen: staff at work. */
export type ContactUse = 'print' | 'mail' | 'plan_file' | 'screen';

export interface PostalAddress { street: string; unit: string; city: string; state: string; zip: string; from: 'home' | 'mailing' }
export interface MemberReach {
  address: PostalAddress | null; phone: string | null; phoneAlt: string | null;
  /** Why it is left out, in words for staff. */
  addressWhy?: string; phoneWhy?: string;
}

type Fields = Record<string, unknown>;
const text = (v: unknown) => String(v ?? '').trim();

export const SAFETY_HOLD_WHY = 'A safety hold is on this member, so contact details are not printed. Write them by hand only if it is safe.';
export const CONFIDENTIAL_ADDRESS_WHY = 'The address is marked confidential, so it is not printed.';
export const CONFIDENTIAL_PHONE_WHY = 'The phone numbers are marked confidential, so they are not printed.';

function addressFrom(m: Fields, prefix: '' | 'mailing_'): PostalAddress | null {
  const street = text(m[`${prefix}street`]); if (!street && !text(m[`${prefix}city`])) return null;
  return { street, unit: text(m[`${prefix}unit`]), city: text(m[`${prefix}city`]), state: text(m[`${prefix}state`]), zip: text(m[`${prefix}zip`]), from: prefix ? 'mailing' : 'home' };
}

export function memberReach(member: Fields, use: ContactUse): MemberReach {
  const phone = text(member.phone) || null; const phoneAlt = text(member.phone_alt) || null;
  const home = member.no_fixed_address === true ? null : addressFrom(member, '');
  // On screen the address that stands for a confidential one is shown; the real one has its own step (address-reveal.ts).
  if (use === 'screen') return { address: (member.confidential_address === true ? null : home) ?? addressFrom(member, 'mailing_'), phone, phoneAlt };
  const hold = member.safety_hold === true;
  const mailing = addressFrom(member, 'mailing_');
  // An envelope needs a street or box and a place: a city alone is no address.
  const whole = (a: PostalAddress | null) => (a && a.street && (a.city || a.zip) ? a : null); const homeMail = member.confidential_address === true ? null : home;
  // A confidential home address is never given. An envelope still goes to the mailing address when there is one.
  const address = hold ? null : use === 'mail' ? whole(mailing) ?? whole(homeMail)
    : use === 'print' && mailing && member.confidential_address === true ? mailing : member.confidential_address === true ? null : home;
  const addressWhy = address ? undefined : hold ? SAFETY_HOLD_WHY : member.confidential_address === true ? CONFIDENTIAL_ADDRESS_WHY : member.no_fixed_address === true ? 'No fixed address.' : use === 'mail' && (mailing ?? homeMail) ? 'The mailing address on file has no street.' : undefined;
  const hidePhone = hold || member.confidential_phone === true;
  return {
    address, addressWhy,
    phone: hidePhone ? null : phone, phoneAlt: hidePhone ? null : phoneAlt,
    phoneWhy: hidePhone ? (hold ? SAFETY_HOLD_WHY : CONFIDENTIAL_PHONE_WHY) : undefined,
  };
}

export const addressLines = (a: PostalAddress): string[] => [[a.street, a.unit].filter(Boolean).join(' '), [a.city, [a.state, a.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')].filter(Boolean);

/** Kept on an outreach attempt that was made a way the member had not agreed to: it happened, so it is on record, but it is no outreach attempt. */
export const NO_CONSENT = 'no_contact_consent';

/**
 * What the member's answers rule out about a contact someone made. Such a contact is recorded only with the reason it took place.
 * counts: whether it still counts as an outreach attempt (a call that was allowed, where only the message left was not).
 */
export async function consentGap(agencyId: string, member: Fields, method: unknown, outcome: unknown): Promise<{ why: string; counts: boolean } | null> {
  if (method === 'text' || method === 'email') {
    // The same answers that decide whether a message may be sent, so that logging a contact and sending one never disagree.
    const sms = method === 'text';
    if (sms && member.unsafe_to_text === true) return { why: 'The member is marked “Unsafe to text”.', counts: false };
    if ((sms ? member.ok_text : member.ok_email) !== true) return { why: `The member has not agreed to ${sms ? 'texting' : 'email'}.`, counts: false };
    const channel = sms ? 'sms' as const : 'email' as const; const address = normalizeAddress(channel, text(sms ? member.phone : member.email));
    if (address && (await agreementFacts(agencyId, { object: 'member', id: String(member.id), memberId: String(member.id) }, channel, address)).basis === null) return { why: `The member’s agreement is for another ${sms ? 'number' : 'address'}.`, counts: false };
    return null;
  }
  if (method !== 'phone') return null;
  const numbers = [[member.phone, member.phone_no_calls], [member.phone_alt, member.phone_alt_no_calls]].filter(([n]) => text(n));
  if (numbers.length && numbers.every(([, no]) => no === true)) return { why: 'The member’s phone numbers are marked do not call.', counts: false };
  if (outcome === 'left_message' && member.ok_voicemail !== true) return { why: 'The member has not agreed to voicemail.', counts: true };
  return null;
}
