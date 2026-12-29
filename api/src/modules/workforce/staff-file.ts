// The staff file: one page over the records the product keeps about a worker (credentials, documents, hiring checks, training, contacts), for the worker ("My file"), their direct
// supervisor and HR. Nothing is stored twice: the page is worked out from the records each time. Every opening is written to the audit trail.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { dayOfValue } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden, notFound } from '../../lib/errors.js';
import { count, usDay } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { logAccess } from '../documents/files.js';
import { readStored } from '../documents/storage.js';
import { clearanceFor, type Clearance } from './clearance.js';
import { hiringChecksOn } from './exclusions/flag.js';
import { HELD_SQL } from './lookups/held.js';
import { addDays, dayOf, daysBetween, matrixCell, normalizeLeadDays, requirementApplies } from './logic.js';
import { isActive, loadStaff, tell, trainingData, type StaffRow } from './service.js';
import { loadWorkforceSettings, supervisorReads, todayIn } from './settings.js';
import { fileItems, nextFor, tally, withoutHealth, type CredentialIn, type DocumentIn, type FileFacts, type FileItem, type TrainingIn } from './staff-file-rules.js';

type Row = Record<string, unknown>;
export type Reader = 'worker' | 'hr' | 'supervisor';
export interface Named { user_id: string; name: string; suffix: string | null; until?: string | null; substitute?: boolean }

/** As whom somebody reads this file, or null when it is closed to them. HR and whoever stands in for it, then the person, then the direct supervisor. */
export function readerOf(ctx: Ctx, person: Pick<StaffRow, 'user_id' | 'supervisor_id'>): Reader | null {
  if (person.user_id === ctx.user.id) return 'worker'; if (ctx.auditor) return null;
  if (ctx.can('workforce.hr') && ctx.can('credentialing.manage')) return 'hr';
  return person.supervisor_id === ctx.user.id || ctx.can('workforce.manage') || ctx.can('workforce.hr') ? 'supervisor' : null;
}
/** What a reader who is neither HR nor the person sees: the parts the agency opened to direct supervisors. Whoever manages staff reads the same, and all of its parts. */
const opens = (ctx: Ctx, reader: Reader, part: 'credentials' | 'training') => reader !== 'supervisor' || ctx.can('workforce.manage') || ctx.can('workforce.hr') || supervisorReads(ctx.agency, part);

/** The direct supervisor stands on the profile, the clinical one is the supervisor of record of today. Both by their full name, one beside the other. */
export async function clinicalSupervisors(agencyId: string, today: string, userIds?: string[]): Promise<Map<string, Named>> {
  const rows = await query<{ supervisee_id: string; user_id: string; name: string; suffix: string | null; end_date: unknown; is_substitute: boolean | null }>(`select distinct on (s.supervisee_id) s.supervisee_id, s.supervisor_id as user_id, u.name, p.credential_suffix as suffix, s.end_date, s.is_substitute
    from o_supervision_assignment s join "user" u on u.id = s.supervisor_id left join o_staff_profile p on p.agency_id = s.agency_id and p.user_id = s.supervisor_id and p.deleted_at is null
    where s.agency_id = $1 and s.deleted_at is null and s.start_date <= $2::date and (s.end_date is null or s.end_date >= $2::date) and ($3::text[] is null or s.supervisee_id = any($3::text[]))
    order by s.supervisee_id, coalesce(s.is_substitute, false) desc, s.is_primary is not false desc, s.start_date desc`, [agencyId, today, userIds ?? null]);
  return new Map(rows.map((r) => [r.supervisee_id, { user_id: r.user_id, name: r.name, suffix: r.suffix, until: r.is_substitute ? dayOf(r.end_date) : null, substitute: r.is_substitute === true }]));
}

interface Built { person: StaffRow; clearance: Clearance | undefined; items: FileItem[]; earlier: FileItem[] }
/** The files of several people at once, whole: what this reader may see of them is taken out afterwards (`shown`). */
async function build(ctx: Ctx, people: StaffRow[]): Promise<{ today: string; built: Built[]; done: Map<string, number> }> {
  const settings = await loadWorkforceSettings(ctx.agency.id); const today = todayIn(settings.timezone); const lead = Math.max(...normalizeLeadDays(settings.reminderDays)); const ids = people.map((p) => p.user_id); const a = [ctx.agency.id, ids];
  const [clearance, creds, docs, training] = await Promise.all([
    clearanceFor(ctx.agency.id, ids),
    query<Row>(`select c.id, c.user_id, c.type, c.name, c.expiry_date, c.verification_status, c.document_id, (c.document_id is not null or coalesce(c.evidence_note, '') <> '') as proof, c.cleared_to_start, c.return_reason, c.created_at, c.license_type, c.license_standing, ${HELD_SQL} as held from o_staff_credential c where c.agency_id = $1 and c.user_id = any($2::text[]) and c.deleted_at is null`, a),
    query<Row>(`select id, user_id, title, category, document_id, expires_on, status, return_reason, hr_only, created_at from o_staff_document where agency_id = $1 and user_id = any($2::text[]) and deleted_at is null`, a),
    trainingData(ctx.agency.id),
  ]);
  const courses = new Map(training.courses.map((c) => [String(c.id), c])); const done = new Map<string, number>(); for (const c of training.completions) if (c.status === 'verified' && c.passed !== false) done.set(c.user_id, (done.get(c.user_id) ?? 0) + 1);
  const built = people.map((person): Built => {
    const trainings = training.assignments.filter((t) => t.user_id === person.user_id && ['assigned', 'in_progress'].includes(String(t.status))).map((t): TrainingIn => {
      const reqs = training.requirements.filter((r) => r.course_id === String(t.course_id) && r.label !== 'ce' && requirementApplies(r, training.scopeOf(person))); const course = courses.get(String(t.course_id)); const cell = matrixCell(reqs, training.completions.filter((c) => c.user_id === person.user_id), String(t.course_id), dayOf(t.due_date), today);
      return { key: String(t.id), title: String(course?.title ?? t.course_title ?? 'Course'), due: dayOf(t.due_date), blocking: course?.category === 'hipaa_privacy_and_security', pending: cell.status === 'pending_verification' };
    });
    const cleared = clearance.get(person.user_id);
    return { person, clearance: cleared, ...fileItems({ today, lead, clearance: cleared?.needed ? cleared.items : [], trainings,
      credentials: creds.filter((c) => c.user_id === person.user_id).map((c): CredentialIn => ({ id: String(c.id), type: c.type as string | null, name: String(c.name ?? ''), expiry_date: dayOf(c.expiry_date), verification_status: c.verification_status as string | null, document_id: c.document_id as string | null, proof: c.proof === true, held: c.held as CredentialIn['held'], cleared_to_start: c.cleared_to_start as boolean | null, return_reason: c.return_reason as string | null, created_on: dayOfValue(ctx.agency.timezone, c.created_at), license_type: c.license_type as string | null, license_standing: c.license_standing as string | null })),
      documents: docs.filter((d) => d.user_id === person.user_id).map((d): DocumentIn => ({ id: String(d.id), title: String(d.title ?? ''), category: d.category as string | null, document_id: d.document_id as string | null, expires_on: dayOf(d.expires_on), status: d.status as string | null, return_reason: d.return_reason as string | null, hr_only: d.hr_only !== false, created_on: dayOfValue(ctx.agency.timezone, d.created_at) })) }) };
  });
  return { today, built, done };
}
/** What this reader sees of the items. A supervisor reads no health item, no paper that only HR and the person read, no match on a list, and no reason that HR wrote. The person learns of a possible match from HR, not from a page. */
function shown(ctx: Ctx, reader: Reader, items: FileItem[]): FileItem[] {
  if (reader === 'hr') return items;
  if (reader === 'worker') return items.map((i) => (i.state === 'match' ? { ...i, words: 'HR is checking' } : i));
  const open = items.filter((i) => (i.kind === 'training' ? opens(ctx, reader, 'training') : i.kind === 'document' ? !i.hr_only : opens(ctx, reader, 'credentials')));
  return withoutHealth(open).map((i) => (i.kind === 'check' && i.state !== 'ok' ? { ...i, state: 'waiting' as const, words: 'Waiting for HR', move: 'hr' as const } : i.state === 'returned' ? { ...i, words: 'Sent back' } : i));
}
const findPerson = async (ctx: Ctx, userId: string): Promise<{ person: StaffRow; staff: StaffRow[] }> => { const staff = await loadStaff(ctx.agency.id); const person = staff.find((s) => s.user_id === userId); if (!person) throw notFound('Person'); return { person, staff }; };
const nameOf = (staff: StaffRow[], id: string | null): Named | null => { const s = id ? staff.find((x) => x.user_id === id) : null; return s ? { user_id: s.user_id, name: s.name, suffix: s.credential_suffix } : null; };

// ---------- Every opening is kept ----------
const TOGETHER = 10; // Minutes in which one person's looks at one file are one opening: a page asks again by itself when its window comes back.
/** Writes down that somebody opened this file. Whatever answers with a part of it calls this before it answers. */
export async function keepOpening(ctx: Ctx, person: Pick<StaffRow, 'user_id' | 'name'>): Promise<void> {
  const [again] = await query(`select 1 from audit_log where agency_id = $1 and object = 'staff_file' and record_id = $2 and user_id = $3 and action = 'view' and at > $4 limit 1`, [ctx.agency.id, person.user_id, ctx.user.id, new Date(now().getTime() - TOGETHER * 60_000)]); if (again) return;
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'staff_file', recordId: person.user_id, recordLabel: person.name, summary: person.user_id === ctx.user.id ? 'Opened their own staff file' : 'Opened a staff file', ip: ctx.ip, userAgent: ctx.userAgent });
}

export async function staffFile(ctx: Ctx, userId: string) {
  const { person, staff } = await findPerson(ctx, userId); const reader = readerOf(ctx, person); if (!reader) throw forbidden('A staff file opens to the person, their direct supervisor and HR.');
  await keepOpening(ctx, person);
  const { today, built, done } = await build(ctx, [person]); const b = built[0]!; const self = reader === 'worker'; const hr = reader === 'hr'; const a = [ctx.agency.id, userId]; const items = shown(ctx, reader, b.items);
  const [clinical, contacts, personal, equipment, checkins, supervises, right] = await Promise.all([
    clinicalSupervisors(ctx.agency.id, today, [userId]).then((m) => m.get(userId) ?? null),
    query<{ n: number }>(`select count(*)::int as n from o_staff_emergency_contact where agency_id = $1 and user_id = $2 and deleted_at is null`, a).then((r) => r[0]!.n), query(`select 1 from o_staff_personal_contact where agency_id = $1 and user_id = $2 and deleted_at is null limit 1`, a).then((r) => r.length > 0),
    query<{ n: number }>(`select count(*)::int as n from o_staff_equipment where agency_id = $1 and user_id = $2 and deleted_at is null`, a).then((r) => r[0]!.n),
    query<{ n: number }>(`select count(*)::int as n from o_staff_checkin where agency_id = $1 and user_id = $2 and deleted_at is null and ($3 or (author_id = $4 and $4 <> $2) or ($4 = $2 and shared_with_staff is true))`, [...a, hr, ctx.user.id]).then((r) => r[0]!.n),
    query<{ name: string }>(`select distinct u.name from o_supervision_assignment s join "user" u on u.id = s.supervisee_id where s.agency_id = $1 and s.supervisor_id = $2 and s.deleted_at is null and s.start_date <= $3::date and (s.end_date is null or s.end_date >= $3::date) order by 1`, [...a, today]).then((r) => r.map((x) => x.name)),
    query<{ license: string | null; set_by: string | null; set_at: Date | null }>(`select supervising_license as license, can_supervise_set_by as set_by, can_supervise_set_at as set_at from o_staff_profile where agency_id = $1 and user_id = $2 and deleted_at is null`, a).then((r) => r[0]),
  ]);
  const reads = (part: 'personal_contact' | 'emergency_contacts') => self || ctx.can('workforce.hr') || (person.supervisor_id === ctx.user.id && supervisorReads(ctx.agency, part));
  // What the person gives about themselves is asked of them once, as the last of their own steps.
  if (reads('emergency_contacts') && !contacts) items.push({ key: 'contact:emergency', kind: 'contact', type: 'emergency', title: 'Emergency contact', state: 'missing', words: 'Not given yet', move: 'worker', expires: null, needed: false, id: null, document_id: null });
  const kept = items.flatMap((i) => (i.document_id ? [i.document_id] : [])); const papers = kept.length ? await query<{ id: string; name: string; mime: string }>(`select id::text as id, name, mime from o_document where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null`, [ctx.agency.id, kept]) : [];
  for (const i of items) { const d = papers.find((x) => x.id === i.document_id); if (d) Object.assign(i, { file_name: d.name, file_type: d.mime }); }
  if (reader !== 'supervisor') {
    const more = await query<{ id: string } & FileFacts>(`select id::text as id, identifier as number, issuing_body as issued_by, license_type, license_standing, completed_on::text as done_on, verification_source as source from o_staff_credential where agency_id = $1 and user_id = $2 and deleted_at is null`, a);
    for (const i of items) { const m = i.kind === 'credential' && i.id ? more.find((x) => x.id === i.id) : null; if (m) i.facts = { number: m.number, issued_by: m.issued_by, license_type: m.license_type, license_standing: m.license_standing, done_on: m.done_on, source: m.source }; }
  }
  const c = b.clearance; const open = c?.needed ? c.missing.length : 0;
  return {
    today, reader, guided: await hiringChecksOn(ctx.agency.id),
    person: { user_id: person.user_id, profile_id: person.profile_id, name: person.name, suffix: person.credential_suffix, preferred_name: person.preferred_name, job_title: person.job_title ?? person.role_name, start_date: person.start_date, image: person.photo_url ?? person.image, active: isActive(person) },
    direct: nameOf(staff, person.supervisor_id), clinical,
    /** The right to be a clinical supervisor, given to this one person. */ clinical_right: { on: person.can_supervise, license: right?.license ?? null, set_by: right?.set_by ?? null, set_on: right?.set_at ? dayOfValue(ctx.agency.timezone, right.set_at) : null, supervises },
    clearance: c?.needed ? { cleared: c.cleared, enforced: c.enforced, missing: open } : null,
    items, earlier: reader === 'supervisor' ? [] : shown(ctx, reader, b.earlier), next: nextFor(items, reader), done_trainings: opens(ctx, reader, 'training') ? done.get(userId) ?? 0 : 0,
    has: { contacts, personal, equipment, checkins }, sees: { personal: reads('personal_contact'), emergency: reads('emergency_contacts'), openings: hr, checkins: reader !== 'worker' || checkins > 0 },
    may: { add: self || hr, decide: hr, name_supervisor: hr && ctx.can('supervision_assignment.create'), give_right: hr, edit_profile: ctx.can('staff_profile.edit') && !self },
  };
}

/** The list of files for HR and for direct supervisors: each person with the one thing that presses most. */
export async function staffFiles(ctx: Ctx) {
  const staff = await loadStaff(ctx.agency.id); const people = staff.filter((p) => isActive(p) && p.user_id !== ctx.user.id && readerOf(ctx, p)); if (!people.length) return { reader: 'supervisor' as Reader, files: [] };
  const { today, built } = await build(ctx, people); const clinical = await clinicalSupervisors(ctx.agency.id, today);
  const files = built.map(({ person, clearance, items }) => {
    const reader = readerOf(ctx, person)!; const mine = shown(ctx, reader, items); const first = nextFor(mine, reader) ?? mine.find((i) => i.state !== 'ok') ?? null;
    return { user_id: person.user_id, name: person.name, suffix: person.credential_suffix, job_title: person.job_title ?? person.role_name, image: person.photo_url ?? person.image, start_date: person.start_date, direct: nameOf(staff, person.supervisor_id), clinical: clinical.get(person.user_id) ?? null,
      cleared: clearance?.needed ? clearance.cleared : null, first: first && { title: first.title, words: first.words, state: first.state, move: first.move }, ...tally(mine) };
  });
  const weight = (f: (typeof files)[number]) => (f.first ? ['match', 'blocked', 'decide', 'waiting', 'returned', 'expired', 'missing', 'overdue', 'expiring', 'due'].indexOf(f.first.state) : 99);
  return { reader: (ctx.can('workforce.hr') && ctx.can('credentialing.manage') ? 'hr' : 'supervisor') as Reader, files: files.sort((x, y) => weight(x) - weight(y) || x.name.localeCompare(y.name)) };
}

/** One paper of this file, for whoever reads it here. It does not ask for the right to the agency's documents, which a person who is not cleared yet lacks. */
export async function openPaper(ctx: Ctx, userId: string, documentId: string): Promise<{ name: string; mime: string; bytes: Buffer }> {
  const { person } = await findPerson(ctx, userId); const reader = readerOf(ctx, person); if (!reader) throw forbidden('A staff file opens to the person, their direct supervisor and HR.');
  const [d] = await query<{ id: string; name: string; mime: string; sha256: string }>(`select d.id, d.name, d.mime, d.sha256 from o_document d where d.agency_id = $1 and d.id = $3 and d.deleted_at is null and (exists (select 1 from o_staff_document s where s.agency_id = d.agency_id and s.user_id = $2 and s.document_id = d.id and s.deleted_at is null and ($4 or s.hr_only is false))
    or ($4 and exists (select 1 from o_staff_credential c where c.agency_id = d.agency_id and c.user_id = $2 and c.document_id = d.id and c.deleted_at is null)))`, [ctx.agency.id, person.user_id, documentId, reader !== 'supervisor']); if (!d) throw notFound('Document');
  await logAccess(ctx, d, 'view', 'Opened from a staff file'); return { name: d.name, mime: d.mime, bytes: await readStored(ctx.agency.id, d.sha256) };
}

defineAction({
  name: 'list_staff_file_openings', title: 'See who opened a staff file', effect: 'read', permission: ['workforce.hr'], description: 'Every opening of one staff file and of the papers in it, newest first: who, when and what.',
  input: z.object({ user_id: z.string().min(1, 'Staff member is required.').max(80).describe('Whose file, from find_staff.'), limit: z.number().int().min(1).max(500).optional().describe('How many, 100 unless said.') }),
  run: async (ctx, i) => {
    const { person } = await findPerson(ctx, i.user_id); const a = [ctx.agency.id, person.user_id];
    const papers = await query<{ id: string; title: string }>(`select document_id::text as id, title from o_staff_document where agency_id = $1 and user_id = $2 and document_id is not null union select document_id::text, name from o_staff_credential where agency_id = $1 and user_id = $2 and document_id is not null`, a); const title = new Map(papers.map((p) => [p.id, p.title]));
    const rows = await query<{ id: string; at: Date; user_id: string | null; user_name: string | null; object: string; action: string; record_id: string }>(`select id, at, user_id, user_name, object, action, record_id from audit_log where agency_id = $1 and ((object = 'staff_file' and record_id = $2 and action = 'view')
      or (object = 'document' and record_id = any($3::text[]) and action in ('view', 'document_download', 'document_print')) or (object = 'exclusion_screening' and action = 'view' and record_id in (select id::text from o_exclusion_screening where agency_id = $1 and user_id = $2))) order by at desc, id desc limit $4`, [...a, papers.map((p) => p.id), i.limit ?? 100]);
    const did: Record<string, string> = { view: 'Opened', document_download: 'Downloaded', document_print: 'Printed' };
    return { openings: rows.map((r) => ({ id: String(r.id), at: new Date(r.at).toISOString(), user_id: r.user_id, name: r.user_name ?? 'SupportSync', own: r.user_id === person.user_id, what: r.object === 'staff_file' ? 'Opened the file' : r.object === 'document' ? `${did[r.action] ?? 'Opened'} ${title.get(r.record_id) ?? 'a document'}` : 'Opened the proof of an exclusion check' })) };
  },
});

// ---------- Reminders ----------
/** A reminder about a staff file: that something is due and whose file it is in. Never what it is, because a notice is read on a lock screen and by whoever stands beside it. */
export function fileReminder(r: { mine: boolean; person: string | null; left: number; expiry: string; userId: string | null }): [title: string, body: string, link: string] {
  const where = r.mine ? 'your staff file' : r.person ? `the staff file of ${r.person}` : 'the agency’s credentials';
  return [r.left < 0 ? `An item in ${where} has expired` : `An item in ${where} expires in ${count(r.left, 'day')}`, `Date: ${usDay(r.expiry)}. ${r.mine ? 'Open your file to see it and add the new one.' : 'Open it to see what it is.'}`, r.mine ? '/workforce/my-file' : r.userId ? `/workforce/staff/${r.userId}?tab=file` : '/workforce/credentials'];
}
/** Documents with an end date had no reminder at all. The person is told, and HR when it has run out. Credentials have their own (`runWorkforceReminders`). */
export async function remindFiles(agencyId: string, today: string, lead: number[], once: (agencyId: string, kind: string, id: string, marker: string) => Promise<boolean>): Promise<number> {
  let sent = 0; const { hrPeople } = await import('./hr.js'); const longest = Math.max(...normalizeLeadDays(lead));
  const rows = await query<Row>(`select d.id, d.user_id, d.expires_on, u.name as person from o_staff_document d join membership m on m.agency_id = d.agency_id and m.user_id = d.user_id and m.status <> 'deactivated' join "user" u on u.id = d.user_id where d.agency_id = $1 and d.deleted_at is null and d.expires_on <= $2::date and coalesce(d.status, 'accepted') = 'accepted'
    and not exists (select 1 from o_staff_document n where n.agency_id = d.agency_id and n.user_id = d.user_id and n.deleted_at is null and n.id <> d.id and n.category = d.category and lower(trim(n.title)) = lower(trim(d.title)) and coalesce(n.status, 'accepted') <> 'returned' and (n.expires_on is null or n.expires_on > d.expires_on))`, [agencyId, addDays(today, longest)]);
  for (const d of rows) {
    const expiry = dayOf(d.expires_on)!; const left = daysBetween(today, expiry); const step = left < 0 ? 0 : [...lead].sort((x, y) => x - y).find((n) => left <= n); if (step === undefined || !(await once(agencyId, 'staff_document', String(d.id), `${expiry}:${step}`))) continue;
    const user = String(d.user_id); const say = async (who: string) => { await tell(agencyId, who, ...fileReminder({ mine: who === user, person: String(d.person), left, expiry, userId: user })); sent += 1; };
    await say(user); if (left < 0) for (const who of await hrPeople(agencyId, user)) await say(who);
  }
  return sent;
}
