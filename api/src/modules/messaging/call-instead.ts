// What may not go out as a message becomes work for a person: one task for the member's care manager, with the reason and what to know before dialing.
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { query } from '../../db/client.js';
import { picklistOptions } from '../../platform/engine.js';
import type { Line } from '../../platform/task-lines.js';
import { createTask } from '../clinical/common.js';
import { safeContactProblem } from '../programs/safe-contact.js';
import { systemCtx } from '../workflow/store.js';
import type { Person } from './people.js';
import type { Check } from './rules.js';
import { isSendUse, SEND_USES } from './uses.js';
import { calledNameSql } from '../../platform/member-name.js';

interface Facts { phone: string | null; safe_phone: string | null; phone_no_calls: boolean | null; confidential_phone: boolean | null; quiet_start: string | null; quiet_end: string | null; ok_voicemail: boolean | null; spoken_language: string | null; interpreter_needed: boolean | null; best_time: string | null; safety_hold: boolean | null; care_manager_id: string | null; backup_care_manager_id: string | null }
/** A phone number as the screens show it. */
export const phoneWords = (value: string): string => { const d = value.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : value; };
/** The member's name for the subject of a task. A notice about the task gives only its number. */
export async function memberName(agencyId: string, memberId: string): Promise<string> {
  const [m] = await query<{ name: string }>(`select ${calledNameSql('o_member')} as name from o_member where agency_id = $1 and id = $2`, [agencyId, memberId]);
  return m?.name || 'the member';
}
/** The name staff call the member by. */
async function firstName(agencyId: string, memberId: string): Promise<string> {
  const [m] = await query<{ first: string | null }>(`select coalesce(nullif(preferred_name, ''), first_name) as first from o_member where agency_id = $1 and id = $2`, [agencyId, memberId]);
  return m?.first || 'The member';
}
/** Why nothing was sent, as one would tell a colleague. A check without words of its own here gives the reason the send rules gave. */
async function whyCall(agencyId: string, memberId: string, checks: Check[], reasons: string[], channel: string | null): Promise<string> {
  const who = await firstName(agencyId, memberId);
  const sms = channel === 'sms'; const address = sms ? 'phone number' : 'email address';
  const said = checks.filter((c) => !c.passed && c.effect === 'block').map((c) => {
    if (c.code === 'permission') return `${who} hasn’t agreed to ${sms ? 'texts' : 'emails'}, so nothing was sent.`;
    if (c.code === 'opt_out') return sms ? `${who} opted out of texts, so nothing was sent.` : `${who} unsubscribed from emails, so nothing was sent.`;
    if (c.code === 'address' && !c.message?.includes('safe phone')) return `There’s no ${address} on file for ${who}, so nothing was sent.`;
    if (c.code === 'ownership') return `Nobody has confirmed that the ${address} on file is ${who}’s, so nothing was sent.`;
    return null;
  });
  return said.length && said.every(Boolean) ? [...new Set(said)].join(' ') : reasons.join(' ');
}
/** What staff need before they call a member: any safety hold, the number, the language, the hours the member set and whether a voicemail may be left. */
export async function callFacts(agencyId: string, memberId: string): Promise<Line[]> {
  const [m] = await query<Facts & { timezone: string }>(`select m.phone, m.safe_phone, m.phone_no_calls, m.confidential_phone, m.quiet_start::text, m.quiet_end::text, m.ok_voicemail, m.spoken_language, m.interpreter_needed, m.best_time, m.safety_hold, a.timezone from o_member m join agency a on a.id = m.agency_id where m.agency_id = $1 and m.id = $2`, [agencyId, memberId]); if (!m) return [];
  const spoken = m.spoken_language ? (await picklistOptions(agencyId, 'language')).find((o) => o.value === m.spoken_language)?.label ?? 'Not recorded' : 'Not recorded'; const number = m.safe_phone || m.phone; const unsafe = await safeContactProblem(agencyId, memberId, dayIn(m.timezone, now()), number);
  // A number the member typed on the member website waits to be checked: whoever calls must not read "Not on file" while it is there.
  // Never beside a safety hold or a safe number: somebody who shares the member's sign-in could steer the call to their own phone.
  const [sent] = m.confidential_phone || m.safety_hold || m.safe_phone ? [] : await query<{ patch: Record<string, string | null> }>(`select patch from portal_change where agency_id = $1 and member_id = $2 and status = 'pending' order by updated_at desc limit 1`, [agencyId, memberId]); const given = sent?.patch.phone && sent.patch.phone !== number ? sent.patch.phone : null;
  const clock = (t: string) => { const [h, min] = t.split(':').map(Number) as [number, number]; return `${h % 12 || 12}:${String(min).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
  const facts: Array<Line | null | false> = [
    m.safety_hold && ['Safety hold', 'First check how to reach the member safely.'], unsafe,
    ['Phone', `${m.confidential_phone ? 'Confidential, see the member’s record' : number ? phoneWords(number) : 'Not on file'}${!m.safe_phone && m.phone_no_calls ? ' (do not call)' : ''}`],
    given ? ['Number the member gave', `${phoneWords(given)} (not checked yet)`] : null,
    ['Language', `${spoken}${m.interpreter_needed ? ', interpreter needed' : ''}`],
    m.quiet_start && m.quiet_end ? ['Don’t call', `${clock(m.quiet_start)} to ${clock(m.quiet_end)}`] : null,
    m.best_time ? ['Best time', m.best_time] : null,
    ['Voicemail', m.ok_voicemail === true ? 'Allowed' : 'Not allowed'],
  ];
  return facts.filter((x): x is Line => Boolean(x));
}

const NO_CALL = ['deceased', 'case_open', 'safety_hold', 'safe_contact', 'own_choice'];
export async function callInstead(agencyId: string, person: Person | null, use: unknown, checks: Check[], reasons: string[], about: { object: string; id: string } | null, channel: string | null = null): Promise<void> {
  if (!isSendUse(use) || !person?.memberId || person.kind !== 'member') return; const rule = SEND_USES[use];
  if (checks.some((c) => !c.passed && c.code === 'staff_assisted')) return tellInstead(agencyId, person.memberId, { what: rule.tell, key: `${about?.id ?? person.memberId}:${use}` });
  if (!('callInstead' in rule) || checks.some((c) => !c.passed && NO_CALL.includes(c.code))) return;
  const ctx = await systemCtx(agencyId);
  await createTask(ctx, { subject: `Call ${await memberName(agencyId, person.memberId)} about ${rule.tell}`, lines: [['Why a call', await whyCall(agencyId, person.memberId, checks, reasons, channel)], ...await callFacts(agencyId, person.memberId)], member_id: person.memberId, assignee_id: person.careManagerId, due_date: agencyToday(ctx), type: 'call', source: 'messaging', source_key: `call_instead:${about?.id ?? person.memberId}:${use}` });
}

/** An urgent message that could not go: somebody calls today, whatever it was about (COMM-170). The words stay in the conversation. */
export async function urgentCall(agencyId: string, person: Person | null, by: string | null, reasons: string[], key: string): Promise<void> {
  if (!person?.memberId) return; const ctx = await systemCtx(agencyId);
  await createTask(ctx, { subject: 'Call the member: an urgent message was not sent', description: `${reasons[0] ?? ''}\n\n${await callFacts(agencyId, person.memberId)}`, member_id: person.memberId, assignee_id: by ?? person.careManagerId, due_date: agencyToday(ctx), type: 'call', source: 'messaging', source_key: `urgent_call:${key}` });
}

/** The member is marked "No app: staff-assisted": whatever would have notified them is a task to tell them. The same thing is asked for once, also after the task was done. */
export async function tellInstead(agencyId: string, memberId: string, input: { /** "a document to sign". */ what: string; key: string; detail?: string | null; episodeId?: string | null; /** When there is no care manager. */ fallback?: string | null; /** The day it is about: the task is due before it. */ before?: string | null; /** Asked again once the task is done, for something that keeps coming, such as messages in one conversation. */ again?: boolean }): Promise<void> {
  const key = `tell_member:${input.key}`; const ctx = await systemCtx(agencyId); if (!input.again && (await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null limit 1`, [agencyId, key])).length) return;
  const [m] = await query<Facts & { gone: boolean }>(`select care_manager_id, backup_care_manager_id, (date_of_death is not null or status = 'deceased') as gone from o_member where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, memberId]); if (!m || m.gone) return;
  const today = agencyToday(ctx); const day = input.before && addDays(input.before, -1) > today ? addDays(input.before, -1) : today;
  await createTask(ctx, { subject: `Call ${await memberName(agencyId, memberId)} about ${input.what}`, lines: [input.detail, ['Why a call', `${await firstName(agencyId, memberId)} doesn’t use the app and doesn’t get texts or emails.`], ...await callFacts(agencyId, memberId)], member_id: memberId, episode_id: input.episodeId ?? null, assignee_id: m.care_manager_id ?? m.backup_care_manager_id ?? input.fallback ?? null, due_date: day, type: 'call', source: 'messaging', source_key: key });
}
