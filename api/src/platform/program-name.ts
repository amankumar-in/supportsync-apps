// The name of a program, for the person who asks. A program can carry a sensitive tag (`record_tag`, objects/care.ts): beside a member its name says as much as the tagged record itself, so an authorization, a
// charge or an appointment in it reads "Restricted" until that person opened the member's tagged records with a reason. Every query that shows, filters, groups or sorts by a program asks here;
// test/platform/program-name.test.ts refuses one that reads the name directly. Setup, where a program stands for itself and beside nobody, is on the short list in that test.
// Precedent: Epic keeps the department of a sensitive encounter out of lists for people without that access, and still bills it.
import { query } from '../db/client.js';
import { openedFor, openedTags, scopeNow, tagsOf } from '../db/scope.js';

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
/** What says as much as the name (`withProgram`), read only where the program may be named. Billing reads it always: a claim cannot be made or answered without its codes. */
export const besideProgramSql = (column: string, id: string, member: string, row?: string): string => `(case when ${id} is null or ${programIdSql(id, member, row)} is not null then ${column} end)`;
export const seesCodes = (ctx: { can(permission: string): boolean; api?: unknown }): boolean => !ctx.api && ctx.can('service_line.view');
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

// ----- On the way out -----
// Beside "Restricted" the ID says as much as the name: anybody can match it with the program list. The product itself needs it (a charge finds its rates by it), so it stays in the row
// and is taken out of the answer, whichever screen, list or named action it comes from (`app.ts`).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** What says that a row is about a member, also when it does not carry the member's ID. A row without any of it is setup, where a program stands for itself. */
const ABOUT = ['member_id', 'member_ids', 'member_name', 'episode_id', 'authorization_id', 'claim_id', 'service_line_id', 'charge_id', 'cin', 'roster'];
/** What a code is called in the answers of the product. */
const CODES = new Set(['service_code', 'service_codes', 'procedure_code', 'modifiers', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'revenue_code', 'diagnosis_code', 'diagnosis_codes']);
type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => Boolean(v) && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && !Buffer.isBuffer(v);
interface Beside { members: string[]; /** The row itself carries tags: it is only at hand when it was opened. */ opened: boolean }
function besideOf(row: Row, outer: Beside | null): Beside | null {
  const labels = isRow(row._labels) ? row._labels : null; const member = isRow(row.member) ? row.member : null;
  if (!member && !labels?.member_id && !ABOUT.some((k) => row[k] != null && row[k] !== '')) return Array.isArray(row.sensitive_tags) && row.sensitive_tags.length && outer ? { ...outer, opened: true } : outer;
  const ids = [row.member_id, member?.id, ...(Array.isArray(row.member_ids) ? row.member_ids : []), ...(Array.isArray(row.roster) ? row.roster.map((r) => (isRow(r) ? r.member_id : null)) : [])].filter((v): v is string => typeof v === 'string' && UUID.test(v));
  return { members: ids.length ? ids : outer?.members ?? [], opened: Array.isArray(row.sensitive_tags) && row.sensitive_tags.length > 0 };
}
/** True when some value beside a member could be a program's ID; most answers hold none and cost no question. */
function mayHold(v: unknown, beside: Beside | null, depth = 0): boolean {
  if (depth > 12) return false; if (typeof v === 'string') return beside !== null && UUID.test(v); if (Array.isArray(v)) return v.some((x) => mayHold(x, beside, depth + 1));
  if (!isRow(v)) return false; const here = besideOf(v, beside); return Object.values(v).some((x) => mayHold(x, here, depth + 1));
}
/** An answer without the IDs of programs that this person may not see named beside the member. A record says so in `_masked`, as for every hidden field. */
export async function hideProgramIds<T>(payload: T, billing: () => Promise<boolean> = async () => false): Promise<T> {
  const at = scopeNow(); if (!at?.agency || tagsOf(at) === '*' || !mayHold(payload, null)) return payload;
  const tagged = await taggedPrograms(at.agency); if (!tagged.size) return payload;
  const codes = !(await billing());
  const closed = (v: unknown, b: Beside | null): boolean => { const tag = typeof v === 'string' ? tagged.get(v.toLowerCase()) : undefined; return Boolean(tag && b && !b.opened && !(b.members.length ? mayNameProgram(tag, b.members) : openedTags().includes(tag))); };
  const walk = (v: unknown, outer: Beside | null, depth: number, quiet = false): unknown => {
    if (depth > 12) return v; if (Array.isArray(v)) return v.filter((x) => !closed(x, outer)).map((x) => walk(x, outer, depth + 1, quiet));
    if (!isRow(v)) return v; const b = besideOf(v, outer); const hidden: string[] = [];
    // A program in a list to choose from names itself; it belongs to nobody.
    const itself = typeof v.name === 'string' && v.name !== RESTRICTED;
    const told = codes && b !== null && (quiet || Object.entries(v).some(([k, x]) => (k !== 'id' && closed(x, b)) || (x === RESTRICTED && /^program/.test(k))) || (isRow(v._labels) && v._labels.program_id === RESTRICTED));
    const out = Object.fromEntries(Object.entries(v).map(([k, x]) => { if ((closed(x, b) && !(k === 'id' && itself)) || (told && CODES.has(k) && x != null && x !== '')) { hidden.push(k); return [k, null]; } return [k, walk(x, b, depth + 1, told)]; }));
    return hidden.length && ('_masked' in v || '_labels' in v) ? { ...out, _masked: [...new Set([...((v._masked as string[] | undefined) ?? []), ...hidden])] } : out;
  };
  return walk(payload, null, 0) as T;
}
/** The programs with a tag, by ID. */
export const taggedPrograms = async (agencyId: string): Promise<Map<string, string>> => new Map((await query<{ id: string; tag: string }>(`select id, record_tag as tag from o_program where agency_id = $1 and record_tag is not null`, [agencyId])).map((p) => [p.id, p.tag]));
/** The programs with a tag that this request did not open. For lines of history, which name one member's record at a time. */
export const closedPrograms = async (agencyId: string): Promise<Set<string>> => { const open = openedTags(); return new Set([...await taggedPrograms(agencyId)].filter(([, tag]) => !open.includes(tag)).map(([id]) => id)); };
/** What a person sends back of a hidden program is no change: their form never had it. Another program is refused in words, because the one on file would be lost unseen. */
export async function keptProgram(agencyId: string, existing: Row, sent: unknown): Promise<'open' | 'same' | 'refuse'> {
  const [p] = existing.program_id ? await query<{ tag: string | null }>(`select record_tag as tag from o_program where agency_id = $1 and id = $2`, [agencyId, existing.program_id]) : [];
  if (!p?.tag || (Array.isArray(existing.sensitive_tags) && existing.sensitive_tags.length) || mayNameProgram(p.tag, [existing.member_id as string | null])) return 'open';
  return sent === undefined || sent === null || sent === '' || sent === existing.program_id ? 'same' : 'refuse';
}
