// Which of a member's contact details may be written into anything made about them: letters and filled forms.
// The one statement of the rule; it reads nothing, so every writer can share it.

export interface ContactFlags { safety_hold?: unknown; confidential_address?: unknown; ok_email?: unknown; email?: unknown }
/** Why each kind of contact detail is held back. A kind that is absent may be written. */
export interface HeldContact { phone?: string; address?: string; email?: string }

export function heldContact(member: ContactFlags): HeldContact {
  const unsafe = member.safety_hold ? 'A safety hold is on this member, so contact details are not printed. Write them by hand only if it is safe.' : undefined;
  const address = unsafe ?? (member.confidential_address ? 'The address is marked confidential, so it is not printed.' : undefined);
  const email = unsafe ?? (member.email && member.ok_email !== true ? 'The member has not agreed to contact by email, so the email address is not printed.' : undefined);
  return { ...(unsafe ? { phone: unsafe } : {}), ...(address ? { address } : {}), ...(email ? { email } : {}) };
}
