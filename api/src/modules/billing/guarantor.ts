// Who answers for a member's bills: the one place that statements, payment links and payment plans ask (MEMB-047). The primary guarantor, the only one there is,
// or the member. With several and none marked as primary nobody is chosen: a person decides on the member's Family tab.
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { addressLines, memberReach } from '../members/contact-use.js';
import { rows, today, type Row } from './store.js';
import { helperLimitedSql } from '../compliance/limits.js';

export type BillTo = { kind: 'member' } | { kind: 'guarantor'; contact: Row; name: string } | { kind: 'ask'; why: string };
const text = (v: unknown) => String(v ?? '').trim(); const same = (a: unknown, b: unknown) => Boolean(text(a)) && text(a).toLowerCase() === text(b).toLowerCase();
/** A member can be on the list as their own guarantor. Then their own record says how to reach them: it knows a new number, a confidential address and a hold. */
const isMember = (c: Row, m: Row) => c.linked_member_id === m.id || (same(c.first_name, m.first_name) && same(c.last_name, m.last_name) && (same(c.phone, m.phone) || same(c.email, m.email) || same(c.street, m.street)));

export async function billTo(ctx: Ctx, member: Row): Promise<BillTo> {
  const all = await rows(ctx, 'member_contact', `t.member_id = $2 and t.is_guarantor and t.revoked_on is null and (t.valid_from is null or t.valid_from <= $3::date) and (t.valid_until is null or t.valid_until >= $3::date) and not ${helperLimitedSql('t')}`, [member.id, today(ctx)], 'order by t.created_at');
  const one = all.find((c) => c.is_primary_guarantor) ?? (all.length === 1 ? all[0]! : null);
  if (!one) return all.length ? { kind: 'ask', why: `${all.length} guarantors are on file and none is the primary one. Choose the primary guarantor under Family and helpers on the member’s record.` } : { kind: 'member' };
  return isMember(one, member) ? { kind: 'member' } : { kind: 'guarantor', contact: one, name: `${text(one.first_name)} ${text(one.last_name)}`.trim() };
}

/** For a message: the person to write to, or a refusal that says what is to be decided. */
export async function billRecipient(ctx: Ctx, member: Row): Promise<{ to: { memberId: string } | { helperId: string }; name: string | null }> {
  const who = await billTo(ctx, member); if (who.kind === 'ask') throw badRequest(who.why);
  return who.kind === 'guarantor' ? { to: { helperId: String(who.contact.id) }, name: who.name } : { to: { memberId: String(member.id) }, name: null };
}

/** The envelope of a statement. A safety hold covers a guarantor too, unless a named person set them apart from it. */
export async function envelopeOf(ctx: Ctx, member: Row): Promise<{ mail_to: { lines: string[] } | null; mail_note: string | null }> {
  const none = (mail_note: string) => ({ mail_to: null, mail_note }); const who = await billTo(ctx, member); if (who.kind === 'ask') return none(who.why);
  const name = `${text(member.first_name)} ${text(member.last_name)}`; const c = who.kind === 'guarantor' ? who.contact : null; const to = c ? [who.kind === 'guarantor' ? who.name : name, `For ${name}`] : [name];
  if (member.safety_hold && !c?.outside_safety_hold) return none('A safety hold is on this member, so no statement is mailed.');
  if (c?.street && (c.city || c.zip)) return { mail_to: { lines: [...to, ...addressLines({ street: text(c.street), unit: text(c.unit), city: text(c.city), state: text(c.state), zip: text(c.zip), from: 'home' })] }, mail_note: null };
  const reach = memberReach(member, 'mail');
  if (reach.address) return { mail_to: { lines: [...to, ...addressLines(reach.address)] }, mail_note: member.confidential_address ? 'The member’s home address is confidential. The statement goes to the mailing address on file.' : null };
  return none(member.safety_hold ? `A safety hold is on this member. Add ${who.kind === 'guarantor' ? who.name : 'the guarantor'}’s own address to mail this statement.` : member.confidential_address ? 'The member’s address is confidential and no other mailing address is on file, so this statement cannot be mailed.' : 'No mailing address is on file.');
}
