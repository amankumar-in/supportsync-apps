// The name of a program, for the person who asks. A program can carry a sensitive tag (`record_tag`, objects/care.ts): beside a member its name says as much as the tagged record itself, so an authorization, a
// charge or an appointment in it reads "Restricted" until that person opened the member's tagged records with a reason. Every query that shows, filters, groups or sorts by a program asks here;
// test/platform/program-name.test.ts refuses one that reads the name directly. Setup, where a program stands for itself and beside nobody, is on the short list in that test.
// Precedent: Epic keeps the department of a sensitive encounter out of lists for people without that access, and still bills it.
import { query } from '../db/client.js';
import { openedFor, scopeNow, tagsOf } from '../db/scope.js';

/** What stands in place of a name this person may not read. */
export const RESTRICTED = 'Restricted';

/** Made at start-up, after the tables (platform/ddl.ts). `ss_program` gives back the program when it may be named beside this member, and nothing otherwise. */
export const PROGRAM_FUNCTIONS = `create or replace function ss_program(program uuid, member uuid) returns uuid language sql stable parallel safe as $f$
  select case when exists (select 1 from public.o_program sp where sp.id = program and sp.record_tag is not null and not public.ss_tags_open(member, array[sp.record_tag])) then null else program end $f$;`;

/** Its name in SQL. `program`: the alias of o_program. `member`: the column with the member it stands beside. `row`: the alias of a record that can be tagged itself; when such a row is at hand, it was opened. */
export function programNameSql(program: string, member: string, row?: string, column: 'name' | 'code' = 'name'): string {
  return `(case when ${program}.record_tag is null or ss_tags_open(${member}, array[${program}.record_tag])${row ? ` or ${row}.sensitive_tags is not null` : ''} then ${program}.${column} when ${program}.id is not null then '${RESTRICTED}' end)`;
}
/** The few programs with a tag, looked up once per question and not once per row: 200,000 charges are grouped in 170 ms this way, in 450 ms with the function alone and in 20 ms without any rule. */
const TAGGED = `array(select tp.id from o_program tp where tp.record_tag is not null)`;
/** Which program it is, to filter, group, sort or count by: nothing where it may not be named, as if the field were empty. `id`: the column with the program. */
export const programIdSql = (id: string, member: string, row?: string): string => `(case when ${id} = any(${TAGGED})${row ? ` and ${row}.sensitive_tags is null` : ''} then ss_program(${id}, ${member}) else ${id} end)`;
/** How a case is called where a person chooses one: its number and its program. A tagged case that was not opened is not in the answer at all. */
export const caseNameSql = (episode: string, program: string): string => `concat_ws(' · ', ${episode}.number, ${programNameSql(program, `${episode}.member_id`, episode)})`;
/** For words that others read as well, such as a task, a notice or an email: a tagged program is never named there, whoever is at work. */
export const programWordSql = (program: string, instead = 'a restricted program'): string => `(case when ${program}.record_tag is null then ${program}.name when ${program}.id is not null then '${instead.replace(/'/g, "''")}' end)`;

/** May a program with this tag be named beside these members? For work that has the program's row at hand. */
export function mayNameProgram(tag: string | null | undefined, members: Array<string | null | undefined>): boolean {
  if (!tag) return true; const at = scopeNow(); if (at && tagsOf(at) === '*') return true;
  const about = members.filter((m): m is string => Boolean(m)); return about.length > 0 && about.every((m) => openedFor(m).includes(tag));
}
/** The name of one program beside one member. Null when there is no such program. */
export async function programName(agencyId: string, programId: string | null | undefined, memberId: string | null | undefined): Promise<string | null> {
  if (!programId) return null;
  const [p] = await query<{ name: string | null }>(`select ${programNameSql('p', '$3::uuid')} as name from o_program p where p.agency_id = $1 and p.id = $2`, [agencyId, programId, memberId ?? null]); return p?.name ?? null;
}
