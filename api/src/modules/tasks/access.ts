// Who may see what a task is about (requirements 07: TASK-010, TASK-016, TASK-189). A task is given only to people
// who can open every record it links to, and someone who cannot is told nothing about it.
import { usDay } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { fieldError } from '../../lib/errors.js';
import { isRestricted } from '../intake/restricted.js';
import { openTags } from '../../db/scope.js';
import { todayAt } from '../../lib/agency-date.js';
import { approvedStaff } from '../../platform/sensitive.js';

const LINKS = [['member_id', 'member', 'member'], ['episode_id', 'episode', 'episode'], ['referral_id', 'referral', 'referral'], ['authorization_id', 'authorization', 'authorization'], ['claim_id', 'claim', 'claim'], ['lead_id', 'lead', 'lead'], ['contact_id', 'contact', 'contact'], ['opportunity_id', 'opportunity', 'opportunity']] as const;

/** The first linked record this person may not open, or null when they may open all of them. */
export async function closedLink(agencyId: string, userId: string, task: Record<string, unknown>): Promise<{ field: string; noun: string } | null> {
  const linked = LINKS.filter(([field]) => typeof task[field] === 'string' && task[field]);
  if (!linked.length) return null;
  const [{ ctxForUser }, { visibleIds }] = await Promise.all([import('../reports/store.js'), import('../../platform/engine.js')]);
  const person = await ctxForUser(agencyId, userId);
  if (!person) return { field: linked[0]![0], noun: linked[0]![2] };
  for (const [field, object, noun] of linked) {
    const id = String(task[field]);
    // A task about a restricted referral or lead says only which one, and only somebody approved gets it (intake/restricted.ts).
    if ((object === 'referral' || object === 'lead') && await isRestricted(agencyId, object, id)) continue;
    // The person who gives the work may not have opened a restricted case: whether the other one could open it is a question of their approval.
    if (object === 'episode') { const [e] = await openTags('follow-up', () => query<{ tags: string[] }>(`select sensitive_tags as tags from o_episode where agency_id = $1 and id = $2 and sensitive_tags is not null`, [agencyId, id])); if (e) { if (!(await approvedStaff(agencyId, e.tags, await todayAt(query, agencyId))).has(userId)) return { field, noun }; continue; } }
    if (!(await visibleIds(person, object, [id])).has(id)) return { field, noun };
  }
  return null;
}

/** May this person be told about this task? */
export const mayHear = async (agencyId: string, userId: string, task: Record<string, unknown>): Promise<boolean> => (await closedLink(agencyId, userId, task)) === null;

/** Refuses a person on a task about a record they cannot open. `field` is the person field being filled. */
export async function refuseOutsider(agencyId: string, userId: string, task: Record<string, unknown>, field: 'assignee_id' | 'backup_assignee_id', actorId: string): Promise<void> {
  const closed = await closedLink(agencyId, userId, task);
  if (!closed) return;
  // About themselves, the person is told the caseload rule, on the field they filled.
  if (userId === actorId && closed.noun === 'member') throw fieldError(closed.field, 'Member: this member is outside your caseload.');
  const [person] = await query<{ name: string }>(`select name from "user" where id = $1`, [userId]);
  throw fieldError(field, `${person?.name ?? 'This person'} cannot open this ${closed.noun}, so the task cannot be given to them.`);
}

/** The words a notice may carry. A subject is typed by a person, so for a task about anyone only its number is said:
 *  notices show on lock screens. */
/** A notice names no member, so a task about somebody gives its number, and beside it what can be said without a name: the kind of work, the day it is due and a high priority. */
export const noticeWords = (task: Record<string, unknown>): string => {
  if (!LINKS.some(([field]) => task[field])) return String(task.subject ?? 'A task');
  const due = task.due_date instanceof Date ? task.due_date.toISOString().slice(0, 10) : typeof task.due_date === 'string' ? task.due_date.slice(0, 10) : null; const kind = typeof task.type === 'string' && task.type !== 'to_do' ? task.type.replace(/_/g, ' ') : null;
  return [`Task ${String(task.number ?? '').replace(/^T-0*/, 'T-')}`.trim(), kind, due && /^\d{4}-\d{2}-\d{2}$/.test(due) ? `due ${usDay(due)}` : null, ['high', 'urgent'].includes(String(task.priority)) ? `${String(task.priority)} priority` : null].filter(Boolean).join(', ');
};
export const aboutSomeone = (task: Record<string, unknown>): boolean => LINKS.some(([field]) => task[field]);
