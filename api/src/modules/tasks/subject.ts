// A person writing a task for a colleague names the member. What the app writes says "the member"; this puts the name there.
// A notice about a task gives only its number (tasks/access.ts), and a restricted case keeps the neutral words.
import { quietCase } from '../clinical/common.js';

/** Not "the member website" or "the member app", which are things and not a person. */
const MEMBER = /\b[Tt]he (member|participant)(’s)?(?! (?:website|app)\b)(?![\w-])/;

/** The words as the app wrote them, before the name went in: a rule that looks for its own sentence compares with these. */
export function unnamedSubject(subject: string, name: string | null | undefined): string {
  const at = name ? subject.indexOf(name) : -1; return at < 0 ? subject : `${subject.slice(0, at)}${at === 0 ? 'The' : 'the'} member${subject.slice(at + name!.length)}`;
}

export async function namedSubject(ctx: { agencyId: string; query: <T>(sql: string, params: unknown[]) => Promise<T[]> }, task: Record<string, unknown>): Promise<string> {
  const subject = String(task.subject);
  if (!MEMBER.test(subject) || (Array.isArray(task.sensitive_tags) && task.sensitive_tags.length)) return subject;
  if (typeof task.episode_id === 'string' && await quietCase(ctx.agencyId, task.episode_id)) return subject;
  const [m] = await ctx.query<{ name: string }>(`select trim(concat_ws(' ', first_name, last_name)) as name from o_member where agency_id = $1 and id = $2`, [ctx.agencyId, task.member_id]);
  return m?.name ? subject.replace(MEMBER, (_all, _who, owns) => `${m.name}${owns ?? ''}`).slice(0, 250) : subject;
}
