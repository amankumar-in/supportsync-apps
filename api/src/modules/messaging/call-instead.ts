// A message that matters and may not go out becomes a call: one task for the member's care manager, with the reason. Nothing is asked when a call would be wrong too.
import { agencyToday } from '../../lib/agency-date.js';
import { createTask } from '../clinical/common.js';
import { systemCtx } from '../workflow/store.js';
import type { Person } from './people.js';
import type { Check } from './rules.js';
import { isSendUse, SEND_USES } from './uses.js';

const NO_CALL = ['deceased', 'case_open', 'safety_hold', 'safe_contact'];
export async function callInstead(agencyId: string, person: Person | null, use: unknown, checks: Check[], reasons: string[], about: { object: string; id: string } | null): Promise<void> {
  if (!isSendUse(use) || !person?.memberId || person.kind !== 'member') return; const rule = SEND_USES[use]; if (!('callInstead' in rule) || checks.some((c) => !c.passed && NO_CALL.includes(c.code))) return;
  const ctx = await systemCtx(agencyId);
  await createTask(ctx, { subject: `Call the member: ${rule.label.toLowerCase()} message not sent`, description: reasons.join(' '), member_id: person.memberId, assignee_id: person.careManagerId, due_date: agencyToday(ctx), type: 'call', source: 'messaging', source_key: `call_instead:${about?.id ?? person.memberId}:${use}` });
}
