// The number to call a member on, and what to know before calling it. The member's own contact answers decide: a number marked "do not call" or found unsafe in a
// safety check is not offered. Which numbers may be shown is memberReach's rule, and whether one is safe is safeContactProblem's. In an emergency the caller sees the numbers on file from the member's record, never from here.
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { memberReach } from '../members/contact-use.js';
import { safeContactProblem } from '../programs/safe-contact.js';

/** The fields of a member that answer this. */
export const CALL_FIELDS = 'phone, phone_alt, phone_no_calls, phone_alt_no_calls, ok_voicemail, phone_alt_ok_voicemail, confidential_phone, safety_hold';
export interface CallNumber { phone: string | null; notes: string[]; why: string | null }

/**
 * `byStaff`: a staff member places the call (the visit's screen, a group visit, the agency's line pressed by them). With a safe number on file they are
 * offered that one, as the call tasks are (messaging/call-instead.ts). Calls that the product places by itself (voice reminders, the signing check) do not
 * pass it and choose as before: whether a safe number alone changes those is not decided.
 */
export async function numberToCall(ctx: Ctx, member: Record<string, unknown> & { id?: unknown }, how: { byStaff?: boolean } = {}): Promise<CallNumber> {
  const reach = memberReach(member, 'screen'); const reasons = new Set<string>();
  const safe = how.byStaff && typeof member.safe_phone === 'string' && member.safe_phone.trim() ? member.safe_phone : null;
  if (safe) {
    const unsafe = await safeContactProblem(ctx.agency.id, String(member.id), agencyToday(ctx), safe);
    return unsafe ? { phone: null, notes: [], why: unsafe } : { phone: safe, notes: ['Safe number', member.ok_voicemail === false && 'No voicemail', member.safety_hold === true && 'Safety hold'].filter((x): x is string => Boolean(x)), why: null };
  }
  for (const [phone, noCalls, voicemail] of [[reach.phone, member.phone_no_calls === true, member.ok_voicemail], [reach.phoneAlt, member.phone_alt_no_calls === true, member.phone_alt_ok_voicemail]] as const) {
    if (!phone) continue; if (noCalls) { reasons.add('Don’t call the number on file.'); continue; }
    const unsafe = await safeContactProblem(ctx.agency.id, String(member.id), agencyToday(ctx), phone); if (unsafe) { reasons.add(unsafe); continue; }
    return { phone, notes: [voicemail === false && 'No voicemail', member.confidential_phone === true && 'Confidential', member.safety_hold === true && 'Safety hold'].filter((x): x is string => Boolean(x)), why: null };
  }
  return { phone: null, notes: [], why: [...reasons][0] ?? 'No phone number is on file.' };
}
