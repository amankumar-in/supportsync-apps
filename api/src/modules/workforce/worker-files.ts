// The file of a person who gives community health worker, doula or asthma services: how they qualify, under whom, and what is open (PROG-152, 164, 171).
// Certificates, CPR, training and enrollments are read from where they are kept; the file adds the pathway, the hours and the supervising provider.
// Read by the staff page, the assignment dialog and the charge check, so that all three say the same.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { onRecordEvent } from '../../platform/engine.js';
import { benefitOf, type Benefit } from '../benefits/rules.js';
import { closeTask, createTask, supervisorOf } from '../clinical/common.js';
import { licenseOf } from './license.js';
import { addDays, dayOf } from './logic.js';
import { trainingFrom, WORKER_LABEL, evaluateWorker, type Proof, type WorkerAnswer } from './worker-rules.js';

type Row = Record<string, any>;
export interface WorkerFile extends WorkerAnswer { id: string; benefit: Benefit; label: string; pathway: string | null; supervisor: string | null; first_visit: string | null; notes: string | null; document_id: string | null }
const proof = (r: Row | undefined): Proof | null => (r ? { verified: r.verification_status === 'verified', issued: dayOf(r.issue_date), expires: dayOf(r.expiry_date) } : null);

/** The files of the people asked about on one day, by person. Someone without a file is not in the answer. */
export async function workerFiles(ctx: Pick<Ctx, 'agency'>, userIds: string[], on: string, benefit?: Benefit): Promise<Map<string, WorkerFile[]>> {
  const out = new Map<string, WorkerFile[]>(); if (!userIds.length) return out; const a = ctx.agency.id;
  const files = await query<Row>(`select q.*, s.name as supervisor from o_program_qualification q left join "user" s on s.id = q.supervisor_id where q.agency_id = $1 and q.user_id = any($2::text[]) and q.deleted_at is null and (q.ended_on is null or q.ended_on >= $3::date) and ($4::text is null or q.benefit = $4) order by q.benefit`, [a, userIds, on, benefit ?? null]);
  if (!files.length) return out; const ids = [...new Set(files.map((f) => String(f.user_id)))];
  const [creds, visits, courses, state] = await Promise.all([
    query<Row>(`select id, user_id, type, issue_date, expiry_date, verification_status from o_staff_credential where agency_id = $1 and user_id = any($2::text[]) and deleted_at is null and (type in ('cpr', 'medi_cal_enrollment') or id = any($3::uuid[]))`, [a, ids, files.map((f) => f.credential_id).filter(Boolean)]),
    query<{ user_id: string; first: string }>(`select l.rendering_user_id as user_id, min(l.service_date)::text as first from o_service_line l join o_program p on p.id = l.program_id where l.agency_id = $1 and l.rendering_user_id = any($2::text[]) and l.deleted_at is null and l.voided_at is null and p.type = 'chw' group by 1`, [a, ids]),
    query<Row>(`select t.user_id, t.completed_on, t.expires_on, coalesce(t.hours, c.credit_hours, c.hours)::float as hours, c.category, c.counts_for from o_training_completion t join o_training_course c on c.id = t.course_id and c.agency_id = t.agency_id where t.agency_id = $1 and t.user_id = any($2::text[]) and t.deleted_at is null and t.status = 'verified' and t.passed is not false`, [a, ids]),
    query<{ user_id: string | null }>(`select distinct case when e.kind = 'individual' then e.user_id end as user_id from o_payer_enrollment e join o_payer p on p.id = e.payer_id where e.agency_id = $1 and e.deleted_at is null and p.type = 'medi_cal_ffs' and e.status = 'approved' and e.effective_date <= $2::date and (e.end_date is null or e.end_date >= $2::date)`, [a, on]),
  ]);
  for (const f of files) {
    const user = String(f.user_id); const b = f.benefit as Benefit; const mine = creds.filter((c) => c.user_id === user); const good = (type: string) => mine.filter((c) => c.type === type).sort((x, y) => Number(y.verification_status === 'verified') - Number(x.verification_status === 'verified') || String(dayOf(y.expiry_date) ?? '9').localeCompare(String(dayOf(x.expiry_date) ?? '9')))[0];
    const done = courses.filter((c) => c.user_id === user && dayOf(c.completed_on)! <= on); const from = trainingFrom(b, on); const enrolled = proof(good('medi_cal_enrollment'));
    const recorded = dayOf(f.first_visit_on); const seen = b === 'chw' ? visits.find((v) => v.user_id === user)?.first ?? null : null; const first = [recorded, seen].filter((x): x is string => Boolean(x)).sort()[0] ?? null;
    const supervisor = (f.supervisor as string | null) ?? (f.supervisor_name as string | null) ?? null; const pathway = (f[`${b}_pathway`] as string | null) ?? null; const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
    const answer = evaluateWorker({
      benefit: b, pathway, certificate: proof(creds.find((c) => c.id === f.credential_id)), hours: n(f.hours_worked), hoursFrom: dayOf(f.hours_from), hoursTo: dayOf(f.hours_to), trainingHours: n(f.training_hours), births: n(f.births_supported), years: n(f.years_experience), letters: n(f.letters), contactHours: n(f.contact_hours),
      skills: f.skills_training === true, livedExperience: f.lived_experience === true, firstVisit: first, supervisor, licenseProblem: b === 'asthma' && pathway === 'license' ? (await licenseOf(ctx, user, { on })).problem : null, cpr: proof(good('cpr')),
      privacyTraining: done.some((c) => c.category === 'hipaa_privacy_and_security' && (!c.expires_on || dayOf(c.expires_on)! >= on)), stateEnrollment: state.some((s) => s.user_id === null || s.user_id === user) || (enrolled !== null && enrolled.verified && (!enrolled.issued || enrolled.issued <= on) && (!enrolled.expires || enrolled.expires >= on)),
      ceHours: Math.round(done.filter((c) => Array.isArray(c.counts_for) && c.counts_for.includes(b) && dayOf(c.completed_on)! > from).reduce((s, c) => s + Number(c.hours ?? 0), 0) * 100) / 100,
    }, on);
    out.set(user, [...(out.get(user) ?? []), { id: f.id, benefit: b, label: WORKER_LABEL[b], pathway, supervisor, first_visit: first, notes: f.notes ?? null, document_id: f.document_id ?? null, ...answer }]);
  }
  return out;
}

const list = (f: WorkerFile) => f.open.filter((i) => i.level === 'must').map((i) => `${i.label.toLowerCase().replace(/^chw/, 'CHW').replace(/^hipaa/, 'HIPAA').replace(/^medi-cal/, 'Medi-Cal').replace('cpr', 'CPR')} (${i.note[0]!.toLowerCase()}${i.note.slice(1)})`).join('; ');
/** Why a person does not qualify for a benefit, in one sentence, or null. `file` is false when nothing about their qualification is recorded. */
export async function workerProblem(ctx: Pick<Ctx, 'agency'>, userId: string, benefit: Benefit, on: string): Promise<{ file: boolean; problem: string | null }> {
  const f = (await workerFiles(ctx, [userId], on, benefit)).get(userId)?.[0];
  if (!f) return { file: false, problem: benefit === 'asthma' ? 'No asthma qualification is on file. Qualifying as a community health worker is not enough.' : `No ${benefit === 'chw' ? 'community health worker' : 'doula'} qualification is on file.` };
  return { file: true, problem: f.qualified ? null : `${f.label} qualification is not complete: ${list(f)}.` };
}
/** The same for everybody in an assignment list: who has something open, and what. Empty for a program without such rules. */
export async function workerWarnings(ctx: Pick<Ctx, 'agency'>, userIds: string[], programId: string | null, on: string): Promise<Map<string, string>> {
  const out = new Map<string, string>(); if (!programId || !userIds.length) return out; const [p] = await query<{ type: string | null }>(`select type from o_program where agency_id = $1 and id = $2`, [ctx.agency.id, programId]); const benefit = benefitOf(p?.type ?? null); if (!benefit) return out;
  const files = await workerFiles(ctx, userIds, on, benefit);
  for (const id of userIds) { const f = files.get(id)?.[0]; if (!f) out.set(id, `No ${benefit === 'chw' ? 'community health worker' : benefit} qualification is on file.`); else if (!f.qualified) out.set(id, `${f.label} qualification is not complete: ${list(f)}.`); }
  return out;
}

const READS = ['credentialing.manage', 'credentialing.read', 'workforce.manage', 'workforce.hr'];
defineAction({
  name: 'get_program_qualifications', title: 'Get program qualifications', effect: 'read', permission: [], description: 'How a staff member qualifies for community health worker, doula or asthma services: each requirement, what is open, the supervising provider and when a certificate is due.',
  input: z.object({ user_id: z.string().min(1).describe('The staff member.') }),
  run: async (ctx, i) => {
    if (i.user_id !== ctx.user.id && !READS.some((p) => ctx.can(p)) && !(await query(`select 1 from o_staff_profile where agency_id = $1 and user_id = $2 and supervisor_id = $3 and deleted_at is null`, [ctx.agency.id, i.user_id, ctx.user.id])).length) throw forbidden('You cannot read this person’s qualifications.');
    const today = agencyToday(ctx); const files = (await workerFiles(ctx, [i.user_id], today)).get(i.user_id) ?? [];
    return { files, offered: await offered(ctx), can_edit: ctx.can('credentialing.manage') };
  },
});
/** The benefits the agency gives: those with a program. */
async function offered(ctx: Ctx): Promise<Benefit[]> { const rows = await query<{ type: string }>(`select distinct type from o_program where agency_id = $1 and deleted_at is null and type in ('chw', 'doula', 'asthma')`, [ctx.agency.id]); return rows.map((r) => r.type as Benefit); }

// The certificate that work experience only postpones: a task for the person, due on its day, until the certificate is on file.
async function certificateTask(ctx: Ctx, userId: string) {
  const files = (await workerFiles(ctx, [userId], agencyToday(ctx), 'chw')).get(userId) ?? []; const key = `worker:${userId}:certificate`; const due = files[0]?.certificate_due;
  if (!due) return closeTask(ctx, key);
  await createTask(ctx, { subject: 'Get a community health worker certificate', short: 'Get the certificate', assignee_id: userId, due_date: due, source: 'Staff', source_key: key });
}
onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  if (object === 'program_qualification' && record.benefit === 'chw') return certificateTask(ctx, String(record.user_id));
  if (object === 'staff_credential' && record.type === 'certification' && record.user_id) return certificateTask(ctx, String(record.user_id));
  if (object === 'service_line' && type === 'created' && record.rendering_user_id) { const [has] = await query(`select 1 from o_program_qualification where agency_id = $1 and user_id = $2 and benefit = 'chw' and chw_pathway = 'experience' and deleted_at is null`, [ctx.agency.id, record.rendering_user_id]); if (has) await certificateTask(ctx, String(record.rendering_user_id)); return; }
  // A case goes to somebody whose qualification is open: whoever supervises the case hears it, whichever way it was assigned.
  if (object !== 'episode' || type === 'deleted' || !record.care_manager_id || (type !== 'created' && !changes.care_manager_id)) return;
  const today = agencyToday(ctx); const who = String(record.care_manager_id); const key = `worker:${record.id}:${who}`; const found = (await workerWarnings(ctx, [who], (record.program_id as string | null) ?? null, today)).get(who);
  if (!found) return closeTask(ctx, key);
  const to = await supervisorOf(ctx, who, String(record.id)); if (!to || to === who) return; const [u] = await query<{ name: string }>(`select name from "user" where id = $1`, [who]);
  await createTask(ctx, { subject: `Check the qualification of ${u?.name ?? 'a staff member'} for the assigned case`, short: 'Check a qualification', about: u?.name ?? null, assignee_id: to, due_date: addDays(today, 1), source: 'Staff', source_key: key });
});
