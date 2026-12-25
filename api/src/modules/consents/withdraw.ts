// Electronic consent taken back through staff. Apart from agreement.ts, which the signing engine itself reads.
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { assertCan, type Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import { createTask } from '../clinical/common.js';
import { revokeConsent } from '../clinical/consents.js';
import { notifyUsers } from '../scheduling/notify.js';
import { agreementOf } from './agreement.js';

export interface Withdrawal { memberId: string; givenBy: string; how: 'in_person' | 'phone' | 'writing'; on: string; note?: string | null }
const HOW = { in_person: 'in person', phone: 'by phone', writing: 'in writing' };
/** The member told staff they want paper (FORM-186): logged as staff-recorded, with who, when and how. What is already signed stays signed. */
export async function recordWithdrawal(ctx: Ctx, input: Withdrawal) {
  assertCan(ctx, 'consent.edit');
  const member = await getRecord(ctx, 'member', input.memberId);
  const have = await agreementOf(ctx.agency, member.id);
  if (have.state !== 'given') throw badRequest('This member has no agreement to electronic documents on file.');
  if (!input.givenBy.trim()) throw fieldError('given_by', 'Given by is required.');
  if (input.on > dayIn(ctx.agency.timezone, now())) throw fieldError('on', 'Date cannot be in the future.');
  const notes = `Withdrawn by ${input.givenBy.trim()} ${HOW[input.how]}, recorded by ${ctx.user.name}.${input.note?.trim() ? ` ${input.note.trim()}` : ''}`;
  // Also one that its words closed with a case: what the member took back must end.
  await openTags('consent check', () => revokeConsent(ctx, have.id!, { signedOn: input.on, receivedOn: input.on, method: input.how === 'writing' ? 'written' : 'verbal', notes }));
  // Requests already out stop taking a screen signature from now (documents/esign.ts asks the agreement at every door); their senders are told.
  const waiting = await query<{ id: string; number: string; owner_id: string | null }>(`select distinct r.id, r.number, r.owner_id from o_signature_request r join sig_signer s on s.request_id = r.id where r.agency_id = $1 and r.member_id = $2 and r.deleted_at is null and r.status in ('sent','viewed','partly_signed') and s.kind = 'member' and s.status <> 'signed'`, [ctx.agency.id, member.id]);
  for (const r of waiting) await notifyUsers(ctx.agency.id, [r.owner_id], { kind: 'action', title: 'A signer now takes documents on paper', body: `Request ${r.number}`, link: `/documents/signing/${r.id}` });
  await createTask(ctx, { subject: 'Send the member paper documents', short: 'Send paper documents', type: 'follow_up', due_date: dayIn(ctx.agency.timezone, now()), assignee_id: (member.care_manager_id as string | null) ?? ctx.user.id, member_id: member.id, source: 'Consent', source_key: `consent_change:electronic:${member.id}`, description: 'The member took back their agreement to electronic documents. Print anything that still needs a signature.' });
  return { ok: true, on: input.on };
}
