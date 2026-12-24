// What may not go out as a message becomes work for a person: one task for the member's care manager, with the reason and what to know before dialing.
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { query } from '../../db/client.js';
import { picklistOptions } from '../../platform/engine.js';
import { createTask } from '../clinical/common.js';
import { safeContactProblem } from '../programs/safe-contact.js';
import { systemCtx } from '../workflow/store.js';
import type { Person } from './people.js';
import type { Check } from './rules.js';
import { isSendUse, SEND_USES } from './uses.js';

interface Facts { phone: string | null; safe_phone: string | null; phone_no_calls: boolean | null; confidential_phone: boolean | null; quiet_start: string | null; quiet_end: string | null; ok_voicemail: boolean | null; spoken_language: string | null; interpreter_needed: boolean | null; best_time: string | null; safety_hold: boolean | null; care_manager_id: string | null; backup_care_manager_id: string | null }
/** What staff need before they call a member: the number, the hours the member set, whether a voicemail may be left, the language, and any safety hold. */
export async function callFacts(agencyId: string, memberId: string): Promise<string> {
  const [m] = await query<Facts & { timezone: string }>(`select m.phone, m.safe_phone, m.phone_no_calls, m.confidential_phone, m.quiet_start::text, m.quiet_end::text, m.ok_voicemail, m.spoken_language, m.interpreter_needed, m.best_time, m.safety_hold, a.timezone from o_member m join agency a on a.id = m.agency_id where m.agency_id = $1 and m.id = $2`, [agencyId, memberId]); if (!m) return '';
  const spoken = m.spoken_language ? (await picklistOptions(agencyId, 'language')).find((o) => o.value === m.spoken_language)?.label ?? 'Not recorded' : 'Not recorded'; const number = m.safe_phone || m.phone; const unsafe = await safeContactProblem(agencyId, memberId, dayIn(m.timezone, now()), number);
  const clock = (t: string) => { const [h, min] = t.split(':').map(Number) as [number, number]; return `${h % 12 || 12}:${String(min).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
  return [m.safety_hold ? 'Safety hold: first check how to safely reach the member.' : null, unsafe,
    `Phone: ${m.confidential_phone ? 'Confidential, see the member’s record' : number ?? 'Not on file'}${!m.safe_phone && m.phone_no_calls ? ' (marked “Do not call”)' : ''}`, `Spoken language: ${spoken}${m.interpreter_needed ? ', interpreter needed' : ''}`, `Hours: ${m.quiet_start && m.quiet_end ? `Do not call between ${clock(m.quiet_start)} and ${clock(m.quiet_end)}` : 'No quiet hours set'}${m.best_time ? `. Best time: ${m.best_time}` : ''}`,
    `Voicemail: ${m.ok_voicemail === true ? 'Allowed' : 'Do not leave voicemail'}`].filter(Boolean).join('\n');
}

const NO_CALL = ['deceased', 'case_open', 'safety_hold', 'safe_contact', 'own_choice'];
export async function callInstead(agencyId: string, person: Person | null, use: unknown, checks: Check[], reasons: string[], about: { object: string; id: string } | null): Promise<void> {
  if (!isSendUse(use) || !person?.memberId || person.kind !== 'member') return; const rule = SEND_USES[use];
  if (checks.some((c) => !c.passed && c.code === 'staff_assisted')) return tellInstead(agencyId, person.memberId, { what: rule.tell, key: `${about?.id ?? person.memberId}:${use}` });
  if (!('callInstead' in rule) || checks.some((c) => !c.passed && NO_CALL.includes(c.code))) return;
  const ctx = await systemCtx(agencyId);
  await createTask(ctx, { subject: `Call the member: ${rule.label.toLowerCase()} message not sent`, description: `${reasons.join(' ')}\n\n${await callFacts(agencyId, person.memberId)}`, member_id: person.memberId, assignee_id: person.careManagerId, due_date: agencyToday(ctx), type: 'call', source: 'messaging', source_key: `call_instead:${about?.id ?? person.memberId}:${use}` });
}

/** An urgent message that could not go: somebody calls today, whatever it was about (COMM-170). The words stay in the conversation. */
export async function urgentCall(agencyId: string, person: Person | null, by: string | null, reasons: string[], key: string): Promise<void> {
  if (!person?.memberId) return; const ctx = await systemCtx(agencyId);
  await createTask(ctx, { subject: 'Call the member: an urgent message was not sent', description: `${reasons.join(' ')}\n\n${await callFacts(agencyId, person.memberId)}`, member_id: person.memberId, assignee_id: by ?? person.careManagerId, due_date: agencyToday(ctx), type: 'call', source: 'messaging', source_key: `urgent_call:${key}` });
}

/** The member is marked "No app: staff-assisted": whatever would have notified them is a task to tell them. The same thing is asked for once, also after the task was done. */
export async function tellInstead(agencyId: string, memberId: string, input: { /** "a document to sign". */ what: string; key: string; detail?: string | null; episodeId?: string | null; /** When there is no care manager. */ fallback?: string | null; /** The day it is about: the task is due before it. */ before?: string | null; /** Asked again once the task is done, for something that keeps coming, such as messages in one conversation. */ again?: boolean }): Promise<void> {
  const key = `tell_member:${input.key}`; const ctx = await systemCtx(agencyId); if (!input.again && (await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null limit 1`, [agencyId, key])).length) return;
  const [m] = await query<Facts & { gone: boolean }>(`select care_manager_id, backup_care_manager_id, (date_of_death is not null or status = 'deceased') as gone from o_member where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, memberId]); if (!m || m.gone) return;
  const today = agencyToday(ctx); const day = input.before && addDays(input.before, -1) > today ? addDays(input.before, -1) : today;
  await createTask(ctx, { subject: `Tell the member: ${input.what}`, description: [input.detail, 'The member is marked “No app: staff-assisted”, so no text or email was sent.', '', await callFacts(agencyId, memberId)].filter((x) => x !== null && x !== undefined).join('\n'), member_id: memberId, episode_id: input.episodeId ?? null, assignee_id: m.care_manager_id ?? m.backup_care_manager_id ?? input.fallback ?? null, due_date: day, type: 'call', source: 'messaging', source_key: key });
}
