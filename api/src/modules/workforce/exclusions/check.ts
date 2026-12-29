// The exclusion check of one person or of everybody: looks in the shared lists, saves the result and its proof at once, holds whoever may be on a list until HR decided, and repeats by itself.
// Precedent: ProviderTrust and Streamline Verify: one press checks every list, a possible match waits for a person with the authority to resolve it, and the certificate is filed without a second step.
import { atOnce, query } from '../../../db/client.js';
import { inAgency } from '../../../db/scope.js';
import { agencyToday, dayIn } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import type { Ctx } from '../../../lib/context.js';
import { badRequest, fieldError, forbidden, logFailure, notFound } from '../../../lib/errors.js';
import { every, inBackground } from '../../../lib/jobs.js';
import { usDay } from '../../../lib/words.js';
import { audit } from '../../../platform/audit.js';
import { holdersOf } from '../../../platform/by-role.js';
import { registerDdl } from '../../../platform/ddl.js';
import { createRecord, updateRecord } from '../../../platform/engine.js';
import { closeTask, createTask, notify } from '../../clinical/common.js';
import { INTERNAL } from '../objects-people.js';
import { dayOf, daysBetween } from '../logic.js';
import { isActive, loadStaff, type StaffRow } from '../service.js';
import { loadWorkforceSettings } from '../settings.js';
import { keepProof, openProof, proofsOf, type Page, type ProofRow } from './files.js';
import { hiringChecksOn } from './flag.js';
import { APP_LIST, checkPerson, LIST_TITLE, ListProblem, loadList, makeList, namesOf, recordCode, SOURCES, sourceOf, tokens, type FormerName, type ListAnswer, type ListFile, type Match, type Person, type Source } from './lists.js';
import { checkPdf, fullProof, listDateWords, type ProofFile } from './proof.js';
import { hiringStatus, needsPage, needsReview, whyNotHandCheck, whyNotReview, type HiringStatus, type SavedCheck } from './rules.js';
import { currentVersions, listsFor, listTrouble } from './store.js';

registerDdl(
  // The name and date of birth that the lists are searched with. Only for whoever runs the checks, so it is not on the staff profile, which colleagues read.
  `create table if not exists exclusion_person (
     agency_id uuid not null references agency(id) on delete cascade, user_id text not null, first_name text not null, middle_name text, last_name text not null, former_names jsonb not null default '[]', birth_date date,
     confirmed_by text not null, confirmed_at timestamptz not null, primary key (agency_id, user_id))`,
  // What stands behind an entry of the screening log. The people compared are strangers, so they are here and in the proof, and never in the log itself, which the staff member reads.
  `create table if not exists exclusion_check (
     agency_id uuid not null references agency(id) on delete cascade, screening_id uuid not null, user_id text not null, source text not null, automatic boolean not null, names jsonb not null, version jsonb, compared jsonb not null default '[]',
     checked_at timestamptz not null, primary key (agency_id, screening_id))`,
  `create index if not exists exclusion_check_person on exclusion_check (agency_id, user_id, source)`,
  `create table if not exists exclusion_run (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, started_by text, started_at timestamptz not null, touched_at timestamptz not null, finished_at timestamptz, user_ids text[] not null, results jsonb not null default '{}')`,
  `create unique index if not exists exclusion_run_open on exclusion_run (agency_id) where finished_at is null`,
);

const own = (values: Record<string, unknown>) => ({ ...values, [INTERNAL]: true }); const SYS = { system: true } as const;
export const DIRECTORS = ['executive_director', 'agency_admin'];
export const mayRead = (ctx: Ctx) => ctx.can('credentialing.manage') || ctx.can('credentialing.read');
export function assertManage(ctx: Ctx): void { if (!ctx.can('credentialing.manage')) throw forbidden('You need the credentialing permission to run exclusion checks.'); }
export function assertRead(ctx: Ctx): void { if (!mayRead(ctx)) throw forbidden('You need the credentialing permission to see exclusion checks and their proof.'); }

// ---------- The person ----------
interface NameRow { user_id: string; first_name: string; middle_name: string | null; last_name: string; former_names: FormerName[]; birth_date: unknown }
export interface Names { first: string; middle: string; last: string; former: string[]; birth_date: string | null; /** Somebody confirmed how the name is parted, or it has two words and cannot be parted wrongly. */ confirmed: boolean }
const namesFrom = (staff: Pick<StaffRow, 'name' | 'legal_name'>, row: NameRow | undefined): Names => {
  if (row) return { first: row.first_name, middle: row.middle_name ?? '', last: row.last_name, former: row.former_names.map((f) => [f.first, f.last].filter(Boolean).join(' ')), birth_date: dayOf(row.birth_date), confirmed: true };
  const words = (staff.legal_name || staff.name).replace(/,.*$/, '').trim().split(/\s+/); return { first: words[0] ?? '', middle: '', last: words.slice(1).join(' '), former: [], birth_date: null, confirmed: words.length === 2 };
};
const personOf = (n: Names, npi: string | null, former: FormerName[]): Person => ({ first: n.first, middle: n.middle || null, last: n.last, dob: n.birth_date, npi, formerNames: former });

export interface Subject { staff: StaffRow; names: Names; person: Person }
async function subjects(agencyId: string, userIds?: string[]): Promise<Subject[]> {
  const [staff, rows] = await Promise.all([loadStaff(agencyId), query<NameRow>(`select user_id, first_name, middle_name, last_name, former_names, birth_date from exclusion_person where agency_id = $1`, [agencyId])]);
  return staff.filter((s) => (userIds ? userIds.includes(s.user_id) : isActive(s))).map((s) => { const row = rows.find((r) => r.user_id === s.user_id); const names = namesFrom(s, row); return { staff: s, names, person: personOf(names, s.npi, row?.former_names ?? []) }; });
}
export async function subject(agencyId: string, userId: string): Promise<Subject> { const [one] = await subjects(agencyId, [userId]); if (!one) throw notFound('Staff member'); return one; }

export interface NamesInput { first: string; middle?: string | null; last: string; former: string[]; birth_date?: string | null }
export async function saveNames(ctx: Ctx, userId: string, i: NamesInput): Promise<Names> {
  assertManage(ctx); await subject(ctx.agency.id, userId); if (userId === ctx.user.id) throw badRequest('You can’t change the name you are searched by. Another staff member must do it.');
  if (!tokens(i.first).length) throw fieldError('first', 'First name is required.'); if (!tokens(i.last).length) throw fieldError('last', 'Last name is required.');
  if (i.birth_date && (i.birth_date > agencyToday(ctx) || i.birth_date < '1900-01-01')) throw fieldError('birth_date', 'Enter the date of birth.');
  // "Lake" is a last name. "Nia Lake" gives the first name of that time too.
  const former = i.former.map((f) => f.trim()).filter((f) => tokens(f).length).map((f): FormerName => { const w = f.split(/\s+/); return w.length === 2 ? { first: w[0]!, last: w[1]! } : { last: f }; });
  await query(`insert into exclusion_person (agency_id, user_id, first_name, middle_name, last_name, former_names, birth_date, confirmed_by, confirmed_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
    on conflict (agency_id, user_id) do update set first_name = excluded.first_name, middle_name = excluded.middle_name, last_name = excluded.last_name, former_names = excluded.former_names, birth_date = excluded.birth_date, confirmed_by = excluded.confirmed_by, confirmed_at = excluded.confirmed_at`,
  [ctx.agency.id, userId, i.first.trim(), i.middle?.trim() || null, i.last.trim(), JSON.stringify(former), i.birth_date ?? null, ctx.user.id, now()]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'staff_profile', recordId: userId, summary: 'Changed the names or date of birth used for exclusion checks', ip: ctx.ip, userAgent: ctx.userAgent });
  return (await subject(ctx.agency.id, userId)).names;
}

// ---------- What is on file ----------
interface Row { id: string; number: string; user_id: string; list: string; result: string; checked_on: unknown; created_at: Date; reviewed_by: string | null; reviewed_at: Date | null; review_note: string | null; source: string | null; evidence: string | null; checked_by_name: string | null; reviewed_by_name: string | null; checked_at: Date | null; ruled: boolean; automatic: boolean | null; names: string[] | null; version: { sourceDate: string } | null; compared: Match[] | null }
const rowsOf = (agencyId: string, userId?: string): Promise<Row[]> => query<Row>(
  `select e.id, e.number, e.user_id, e.list, e.result, e.checked_on, e.created_at, e.reviewed_by, e.reviewed_at, e.review_note, e.source, e.evidence, a.name as checked_by_name, b.name as reviewed_by_name, c.checked_at, c.screening_id is not null as ruled, c.automatic, c.names, c.version, ${userId ? 'c.compared' : 'null::jsonb as compared'}
     from o_exclusion_screening e left join exclusion_check c on c.agency_id = e.agency_id and c.screening_id = e.id left join "user" a on a.id = e.checked_by left join "user" b on b.id = e.reviewed_by
    where e.agency_id = $1 and e.deleted_at is null and ($2::text is null or e.user_id = $2) and e.list = any($3::text[]) order by e.checked_on desc, e.created_at desc, e.id`, [agencyId, userId ?? null, Object.values(APP_LIST)]);

export type ListState = 'never' | 'no_match' | 'not_a_match' | 'possible_match' | 'confirmed_match' | 'missing_proof';
export interface ListStanding { list: Source; state: ListState; checked_on: string | null; due: boolean; screening_id: string | null; /** The list a check used, in words. */ list_date: string | null }
export interface Standing { status: HiringStatus; lists: ListStanding[] }
const RESULTS: Record<string, SavedCheck['result']> = { clear: 'no_match', no_match: 'no_match', possible_match: 'possible_match', confirmed_match: 'confirmed_match', not_a_match: 'not_a_match' };
const savedResult = (r: Row): SavedCheck['result'] => { const known = RESULTS[r.result]; if (!known) throw new Error(`Unknown screening result: ${r.result}`); return known; };

function standing(rows: Row[], proofs: ProofRow[], lists: Source[], today: string, everyDays: number): Standing {
  const proofOf = new Map(proofs.map((p) => [p.screening_id, p.id])); const at = (r: Row) => (r.checked_at ?? r.created_at).toISOString();
  const saved = rows.map((r): SavedCheck => ({ list: sourceOf(r.list)!, result: savedResult(r), proofId: proofOf.get(r.id) ?? null, checkedAt: `${dayOf(r.checked_on)}T${at(r).slice(11)}`, reviewedBy: r.reviewed_by, note: r.review_note }));
  return {
    status: hiringStatus(saved.filter((c) => lists.includes(c.list)), lists),
    lists: lists.map((list): ListStanding => {
      const mine = rows.filter((r) => sourceOf(r.list) === list); const newest = mine[0]; const held = mine.find((r) => r.result === 'confirmed_match') ?? mine.find((r) => r.result === 'possible_match'); const shown = held ?? newest; const on = newest ? dayOf(newest.checked_on) : null;
      const state: ListState = !shown ? 'never' : held ? (held.result as ListState) : !proofOf.has(shown.id) ? 'missing_proof' : (savedResult(shown) as ListState);
      return { list, state, checked_on: on, due: !on || daysBetween(on, today) >= everyDays, screening_id: shown?.id ?? null, list_date: shown?.version ? listDateWords(list, shown.version.sourceDate) : null };
    }),
  };
}
const listsAsked = (settings: { screeningLists: string[] }): Source[] => SOURCES.filter((s) => settings.screeningLists.includes(APP_LIST[s]));

export async function overview(ctx: Ctx) {
  assertRead(ctx); const agencyId = ctx.agency.id; const [settings, people, rows, proofs, versions, run] = await Promise.all([loadWorkforceSettings(agencyId), subjects(agencyId), rowsOf(agencyId), proofsOf(agencyId), currentVersions(), lastRun(agencyId)]);
  const lists = listsAsked(settings); const today = agencyToday(ctx);
  return {
    everyDays: settings.screeningEveryDays, today, me: ctx.user.id, mayManage: ctx.can('credentialing.manage'), run,
    lists: lists.map((s) => ({ list: s, title: LIST_TITLE[s], date: versions[s] ? listDateWords(s, versions[s].sourceDate) : null, records: versions[s]?.records ?? null, trouble: listTrouble(s, versions[s]) })),
    people: people.map(({ staff, names }) => ({ user_id: staff.user_id, name: staff.name, title: staff.job_title, image: staff.photo_url ?? staff.image, start_date: staff.start_date, names_confirmed: names.confirmed, ...standing(rows.filter((r) => r.user_id === staff.user_id), proofs.filter((p) => p.user_id === staff.user_id), lists, today, settings.screeningEveryDays) })),
  };
}

/** One person with every saved check, its proof, and for a match the people it was compared with. */
export async function personChecks(ctx: Ctx, userId: string) {
  assertRead(ctx); const agencyId = ctx.agency.id; const [settings, who, rows, proofs, versions, directors] = await Promise.all([loadWorkforceSettings(agencyId), subject(agencyId, userId), rowsOf(agencyId, userId), proofsOf(agencyId, userId), currentVersions(), holdersOf(agencyId, DIRECTORS)]);
  const lists = listsAsked(settings); const mayManage = ctx.can('credentialing.manage');
  return {
    user_id: userId, name: who.staff.name, npi: who.staff.npi, names: who.names, searched: namesOf(who.person), mayManage, self: userId === ctx.user.id, director: directors.some((d) => d.user_id === ctx.user.id),
    trouble: Object.fromEntries(lists.map((s) => [s, listTrouble(s, versions[s])])), ...standing(rows, proofs, lists, agencyToday(ctx), settings.screeningEveryDays),
    checks: rows.map((r) => {
      const list = sourceOf(r.list)!; const compared = r.compared ?? [];
      return { id: r.id, number: r.number, list, result: savedResult(r), checked_on: dayOf(r.checked_on), checked_by: r.automatic || !r.checked_by_name ? 'SupportSync' : r.checked_by_name, automatic: r.automatic, ruled: r.ruled, names: r.names ?? [], list_date: r.version ? listDateWords(list, r.version.sourceDate) : null,
        decision: r.reviewed_by ? { note: r.review_note, by: r.reviewed_by_name, at: r.reviewed_at } : null, compared, needs_page: r.ruled || r.result === 'possible_match' ? needsPage(list, compared) : false,
        files: proofs.filter((p) => p.screening_id === r.id).map((p) => ({ id: p.id, kind: p.kind, name: p.name, mime: p.mime, by: p.added_by_name, at: p.added_at })) };
    }),
  };
}

// ---------- Checking ----------
export interface Outcome { list: Source; state: ListState | 'could_not_check'; reason?: string; matches: number; screening_id: string | null }
const heldResults = ['possible_match', 'confirmed_match'];

async function save(ctx: Ctx, who: Subject, a: ListAnswer, extra: { ownFile?: boolean } = {}): Promise<Outcome> {
  const list = a.source; if (a.result === 'could_not_check' || !a.version) return { list, state: 'could_not_check', reason: a.reason, matches: 0, screening_id: null };
  const { user_id: userId, name } = who.staff; const before = (await rowsOf(ctx.agency.id, userId)).filter((r) => r.list === APP_LIST[list]);
  const codes = a.matches.map((m) => recordCode(m.record)); const codesOf = (r: Row) => (r.compared ?? []).map((m) => recordCode(m.record));
  // The same entries already wait for HR, or HR already confirmed one: a second hold would only have to be settled twice.
  const waiting = before.find((r) => heldResults.includes(r.result) && codes.length > 0 && r.compared?.length && codes.every((c) => codesOf(r).includes(c)));
  if (waiting) return { list, state: waiting.result as ListState, matches: a.matches.length, screening_id: waiting.id };
  const decided = before.filter((r) => r.result === 'not_a_match' && r.compared?.length); const settled = new Set(decided.flatMap(codesOf)); const review = a.matches.length > 0 && needsReview(a.matches, codes, settled);
  const earlier = a.matches.length && !review ? decided[0]! : null; const at = now(); const system = ctx.user.id.startsWith('system'); const result = review ? 'possible_match' : earlier ? 'not_a_match' : 'clear';
  const made = await createRecord(ctx, 'exclusion_screening', own({
    user_id: userId, list: APP_LIST[list], checked_on: agencyToday(ctx), checked_by: system ? null : ctx.user.id, result, list_date: listDateWords(list, a.version.sourceDate), source: 'Checked by SupportSync', evidence: `${LIST_TITLE[list]}, ${a.version.records.toLocaleString('en-US')} records`,
    // How many, never who: the staff member and their supervisor read this line.
    match_detail: a.matches.length ? `${a.matches.length} similar ${a.matches.length === 1 ? 'name' : 'names'} on the list` : null,
    ...(earlier ? { reviewed_by: earlier.reviewed_by, reviewed_at: earlier.reviewed_at?.toISOString(), review_note: earlier.review_note } : {}),
  }), SYS);
  await query(`insert into exclusion_check (agency_id, screening_id, user_id, source, automatic, names, version, compared, checked_at) values ($1,$2,$3,$4,true,$5,$6,$7,$8)`, [ctx.agency.id, made.id, userId, list, JSON.stringify(a.namesSearched), JSON.stringify(a.version), JSON.stringify(a.matches), at]);
  const bytes = await checkPdf(ctx, { person: name, source: list, names: a.namesSearched, result: a.matches.length ? 'possible_match' : 'no_match', matches: a.matches, version: a.version, at: at.toISOString(), by: system ? 'automatically' : `started by ${ctx.user.name}`, ownFile: extra.ownFile,
    decision: earlier ? { result: 'not_a_match', note: `${earlier.review_note} (the same entries as decided on ${usDay(dayOf(earlier.checked_on)!)})`, by: earlier.reviewed_by_name ?? 'HR', at: (earlier.reviewed_at ?? at).toISOString() } : null });
  await keepProof(ctx, { screeningId: made.id, userId, kind: 'record', name: `${LIST_TITLE[list]}.pdf`, mime: 'application/pdf', bytes });
  return { list, state: result === 'clear' ? 'no_match' : (result as ListState), matches: a.matches.length, screening_id: made.id };
}

/** Looks one person up in every list the agency checks and saves what came back, with its proof, in one step: either all of it is on file or none. */
export async function runCheck(ctx: Ctx, userId: string): Promise<Outcome[]> {
  const who = await subject(ctx.agency.id, userId); if (!who.names.confirmed) throw badRequest('Confirm the first and last name first.');
  const [settings, lists] = await Promise.all([loadWorkforceSettings(ctx.agency.id), listsFor(who.person)]);
  const answers = checkPerson(who.person, lists, now(), listsAsked(settings));
  return atOnce(async () => { const out: Outcome[] = []; for (const a of answers) out.push(await save(ctx, who, a)); return out; });
}
export async function checkOne(ctx: Ctx, userId: string): Promise<Outcome[]> { assertManage(ctx); return runCheck(ctx, userId); }

/** While the shared Medi-Cal list is missing or too old: the agency brings the state's file for this one person. The shared copy stays as it is. */
export async function checkWithFile(ctx: Ctx, userId: string, file: ListFile): Promise<Outcome> {
  assertManage(ctx); const last = (await currentVersions()).medical; if (!listTrouble('medical', last)) throw badRequest('The Medi-Cal list is up to date. Run the check instead.');
  const who = await subject(ctx.agency.id, userId); if (!who.names.confirmed) throw badRequest('Confirm the first and last name first.');
  let read; try { read = loadList('medical', file, { importedBy: ctx.user.name, importedAt: now().toISOString(), lastCount: last?.records }); } catch (e) { if (e instanceof ListProblem) throw badRequest(e.message); throw e; }
  const [answer] = checkPerson(who.person, { medical: makeList('medical', read.records, read.version) }, now(), ['medical']); if (answer!.result === 'could_not_check') throw badRequest(answer!.reason ?? 'The list could not be searched.');
  return atOnce(() => save(ctx, who, answer!, { ownFile: true }));
}

/** What a person read on the official site, with the page that shows it. */
export async function handCheck(ctx: Ctx, userId: string, i: { list: Source; result: string }, pages: Page[]): Promise<Outcome> {
  assertManage(ctx); const who = await subject(ctx.agency.id, userId); const names = namesOf(who.person); const { list } = i;
  const settings = await loadWorkforceSettings(ctx.agency.id); if (!listsAsked(settings).includes(list)) throw badRequest('Your agency does not check this list.');
  const [rows, proofs] = await Promise.all([rowsOf(ctx.agency.id, userId), proofsOf(ctx.agency.id, userId)]); const now_ = standing(rows, proofs, [list], agencyToday(ctx), settings.screeningEveryDays).lists[0]!;
  const passed = (now_.state === 'no_match' || now_.state === 'not_a_match') && !now_.due;
  // An extra page beside a check that already passed takes one page. A check that rests on the pages needs one for each name.
  const why = whyNotHandCheck({ list, result: i.result, personId: userId, checkerId: ctx.user.id, names: passed ? 1 : names.length, pages: pages.length }); if (why) throw badRequest(why);
  const keep = async (screeningId: string) => { for (const p of pages) await keepProof(ctx, { screeningId, userId, kind: 'page', ...p }); };
  return atOnce(async () => {
    if (passed && i.result === 'no_match') { await keep(now_.screening_id!); return { list, state: now_.state, matches: 0, screening_id: now_.screening_id }; }
    const made = await createRecord(ctx, 'exclusion_screening', own({ user_id: userId, list: APP_LIST[list], checked_on: agencyToday(ctx), checked_by: ctx.user.id, result: i.result === 'no_match' ? 'clear' : 'possible_match', source: 'Looked up on the official site', evidence: `Saved page of ${LIST_TITLE[list]}` }), SYS);
    await query(`insert into exclusion_check (agency_id, screening_id, user_id, source, automatic, names, checked_at) values ($1,$2,$3,$4,false,$5,$6)`, [ctx.agency.id, made.id, userId, list, JSON.stringify(names), now()]);
    await keep(made.id); return { list, state: i.result as ListState, matches: 0, screening_id: made.id };
  });
}

// ---------- HR decides ----------
/** Whether this entry was made under these rules. It then stays under them, also when the agency no longer has the checks. */
export const underRules = async (agencyId: string, screeningId: string): Promise<boolean> => (await query(`select 1 from exclusion_check where agency_id = $1 and screening_id = $2`, [agencyId, screeningId])).length > 0;

export async function decide(ctx: Ctx, id: string, i: { result: 'not_a_match' | 'confirmed_match'; note: string }, pages: Page[]): Promise<{ status: HiringStatus }> {
  const agencyId = ctx.agency.id; const [at] = await query<{ user_id: string; list: string }>(`select user_id, list from o_exclusion_screening where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, id]); const list = at && sourceOf(at.list); if (!at || !list) throw notFound('Screening entry');
  const [who, directors] = await Promise.all([subject(agencyId, at.user_id), holdersOf(agencyId, DIRECTORS)]);
  await atOnce(async () => {
    await query(`select 1 from o_exclusion_screening where agency_id = $1 and id = $2 for update`, [agencyId, id]); const row = (await rowsOf(agencyId, at.user_id)).find((r) => r.id === id)!; const matches = row.compared ?? [];
    const why = whyNotReview({ list, personId: at.user_id, result: savedResult(row) }, { result: i.result, note: i.note, reviewerId: ctx.user.id, canManage: ctx.can('credentialing.manage'), isDirector: directors.some((d) => d.user_id === ctx.user.id), matches, pages: pages.length }); if (why) throw badRequest(why);
    const when = now(); const note = i.note.trim(); const earlier = row.review_note ? `${note}\nEarlier: ${row.review_note} (${row.reviewed_by_name ?? 'HR'}, ${usDay(dayIn(ctx.agency.timezone, row.reviewed_at ?? when))})` : note;
    await updateRecord(ctx, 'exclusion_screening', id, own({ result: i.result, review_note: earlier, reviewed_by: ctx.user.id, reviewed_at: when.toISOString() }), SYS);
    for (const p of pages) await keepProof(ctx, { screeningId: id, userId: at.user_id, kind: 'answer', ...p });
    const [c] = await query<{ names: string[]; version: Parameters<typeof checkPdf>[1]['version'] | null; checked_at: Date }>(`select names, version, checked_at from exclusion_check where agency_id = $1 and screening_id = $2`, [agencyId, id]);
    if (c?.version) await keepProof(ctx, { screeningId: id, userId: at.user_id, kind: 'decision', name: `${LIST_TITLE[list]}, decision.pdf`, mime: 'application/pdf', bytes: await checkPdf(ctx, { person: who.staff.name, source: list, names: c.names, result: 'possible_match', matches, version: c.version, at: c.checked_at.toISOString(), by: 'by SupportSync', decision: { result: i.result, note, by: ctx.user.name, at: when.toISOString() } }) });
    const key = `exclusion:${id}:confirmed`;
    if (i.result === 'not_a_match') await closeTask(ctx, key, 'The match was corrected');
    else {
      const tell = directors.filter((d) => d.user_id !== at.user_id); const link = `/workforce/credentials?tab=screening&person=${encodeURIComponent(at.user_id)}`;
      if (tell[0]) await createTask(ctx, { subject: `Decide what to do about a confirmed exclusion list match, screening ${row.number}`, assignee_id: tell[0].user_id, due_date: agencyToday(ctx), priority: 'high', source: 'system', source_key: key, lines: [{ open: 'Open the exclusion checks', to: link }] });
      for (const d of tell) await notify(ctx, d.user_id, 'An exclusion list match was confirmed', 'The staff member stays on hold and can’t start work.', link);
    }
  });
  const settings = await loadWorkforceSettings(agencyId); const [rows, proofs] = await Promise.all([rowsOf(agencyId, at.user_id), proofsOf(agencyId, at.user_id)]);
  return { status: standing(rows, proofs, listsAsked(settings), agencyToday(ctx), settings.screeningEveryDays).status };
}

// ---------- Everything that cleared a person, in one file ----------
const STATE_WORDS: Record<ListState, string> = { never: 'Never checked', no_match: 'No match', not_a_match: 'Not the same person', possible_match: 'Possible match', confirmed_match: 'Confirmed match', missing_proof: 'Missing proof' };
export async function proofBundle(ctx: Ctx, userId: string): Promise<{ name: string; bytes: Buffer }> {
  const p = await personChecks(ctx, userId); const files: ProofFile[] = []; const rows = [];
  for (const l of p.lists) {
    const c = p.checks.find((x) => x.id === l.screening_id); rows.push({ list: LIST_TITLE[l.list], result: STATE_WORDS[l.state], checked: c?.checked_on ? usDay(c.checked_on) : '', by: c?.checked_by ?? '' }); if (!c) continue;
    // The record with the decision stands for the one before it.
    const shown = c.files.some((f) => f.kind === 'decision') ? c.files.filter((f) => f.kind !== 'record') : c.files;
    for (const f of shown) { const o = await openProof(ctx, f.id, 'Opened the full proof of the exclusion checks'); files.push({ title: o.name, mime: o.mime, bytes: o.bytes }); }
  }
  return { name: `Exclusion checks, ${p.name}.pdf`, bytes: await fullProof(ctx, p.name, rows, files) };
}

// ---------- Everybody ----------
export interface Run { id: string; started_at: string; finished_at: string | null; total: number; done: number; results: Record<string, { status: HiringStatus | 'needs_name' | 'could_not_check'; why: string | null }>; user_ids: string[] }
interface RunRow { id: string; started_by: string | null; started_at: Date; finished_at: Date | null; user_ids: string[]; results: Run['results'] }
const runOf = (r: RunRow): Run => ({ id: r.id, started_at: r.started_at.toISOString(), finished_at: r.finished_at?.toISOString() ?? null, user_ids: r.user_ids, total: r.user_ids.length, done: Object.keys(r.results).length, results: r.results });
export async function lastRun(agencyId: string): Promise<Run | null> { const [r] = await query<RunRow>(`select id, started_by, started_at, finished_at, user_ids, results from exclusion_run where agency_id = $1 order by started_at desc limit 1`, [agencyId]); return r ? runOf(r) : null; }

async function makeRun(agencyId: string, userIds: string[], by: string | null): Promise<string | null> {
  const [r] = await query<{ id: string }>(`insert into exclusion_run (agency_id, started_by, started_at, touched_at, user_ids) values ($1,$2,$3,$3,$4) on conflict (agency_id) where finished_at is null do nothing returning id`, [agencyId, by, now(), userIds]); return r?.id ?? null;
}
/** Checks everybody in the background. Pressed twice, it is still one round. */
export async function checkEveryone(ctx: Ctx): Promise<Run> {
  assertManage(ctx); const people = await subjects(ctx.agency.id); const id = await makeRun(ctx.agency.id, people.map((p) => p.staff.user_id), ctx.user.id);
  if (id) inBackground(inAgency(ctx.agency.id, () => work(ctx, id)).catch(logFailure('Exclusion checks of everybody')));
  return (await lastRun(ctx.agency.id))!;
}
/** One person after the other, each written down as it is done, so a round that a restart stopped goes on where it was. */
async function work(ctx: Ctx, id: string): Promise<void> {
  const agencyId = ctx.agency.id;
  for (;;) {
    const [r] = await query<RunRow>(`update exclusion_run set touched_at = $3 where agency_id = $1 and id = $2 and finished_at is null returning id, started_by, started_at, finished_at, user_ids, results`, [agencyId, id, now()]); if (!r) return;
    const next = r.user_ids.find((u) => !r.results[u]); if (!next) break; let done: Run['results'][string];
    try {
      const out = await runCheck(ctx, next); const failed = out.find((o) => o.state === 'could_not_check');
      const settings = await loadWorkforceSettings(agencyId); const [rows, proofs] = await Promise.all([rowsOf(agencyId, next), proofsOf(agencyId, next)]); const s = standing(rows, proofs, listsAsked(settings), agencyToday(ctx), settings.screeningEveryDays);
      done = failed && s.status !== 'blocked' && s.status !== 'on_hold' ? { status: 'could_not_check', why: `${LIST_TITLE[failed.list]}: ${failed.reason}` } : { status: s.status, why: null };
    } catch (e) { const missing = e instanceof Error && /Confirm the first and last name/.test(e.message); if (!missing) logFailure('Exclusion check')(e); done = { status: missing ? 'needs_name' : 'could_not_check', why: missing ? null : 'The check stopped. Try again.' }; }
    await query(`update exclusion_run set results = results || jsonb_build_object($3::text, $4::jsonb) where agency_id = $1 and id = $2`, [agencyId, id, next, JSON.stringify(done)]);
  }
  const [r] = await query<RunRow>(`update exclusion_run set finished_at = $3 where agency_id = $1 and id = $2 and finished_at is null returning id, started_by, started_at, finished_at, user_ids, results`, [agencyId, id, now()]); if (!r?.started_by) return;
  const open = Object.values(r.results).filter((x) => x.status !== 'clear').length; const sys = await (await import('../../workflow/store.js')).systemCtx(agencyId);
  await notify(sys, r.started_by, 'The exclusion checks are done', open ? `${open} of ${r.user_ids.length} need attention.` : `All ${r.user_ids.length} passed.`, '/workforce/credentials?tab=screening');
}

/** Every day: whoever was checked and is due again is checked by itself. HR hears only of what needs them, through the review task of a possible match. */
export async function recheckDue(): Promise<void> {
  const { queryAs } = await import('../../../db/client.js'); const { systemCtx } = await import('../../workflow/store.js');
  for (const a of await queryAs<{ id: string }>('jobs', `select id from agency`)) if (await hiringChecksOn(a.id)) await inAgency(a.id, async () => {
    const ctx = await systemCtx(a.id); const stopped = await query<{ id: string }>(`select id from exclusion_run where agency_id = $1 and finished_at is null and touched_at < $2`, [a.id, new Date(now().getTime() - 5 * 60_000)]);
    if (stopped[0]) { await work(ctx, stopped[0].id); return; }
    const settings = await loadWorkforceSettings(a.id); const lists = listsAsked(settings); const versions = await currentVersions(); if (lists.some((l) => listTrouble(l, versions[l]))) return; // SupportSync is told (lists-work.ts); tomorrow is soon enough.
    const [people, rows] = await Promise.all([subjects(a.id), rowsOf(a.id)]); const today = agencyToday(ctx);
    const due = people.filter((p) => p.names.confirmed && lists.some((l) => { const on = dayOf(rows.find((r) => r.user_id === p.staff.user_id && r.list === APP_LIST[l])?.checked_on); return on !== null && daysBetween(on, today) >= settings.screeningEveryDays; })).map((p) => p.staff.user_id); if (!due.length) return;
    const id = await makeRun(a.id, due, null); if (id) await work(ctx, id);
  }).catch(logFailure('Exclusion rechecks'));
}
every(recheckDue, 60 * 60_000);
