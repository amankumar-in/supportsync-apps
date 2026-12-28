// Questions other modules ask the workforce module before they let something happen.
//
//   credentialGate(agencyId, userId, 'schedule' | 'sign', onDate?)
//     Scheduling calls it before booking a person, clinical notes before a signature. `allowed` is false
//     only when the agency chose a blocking rule for the expired credential's type; otherwise show `message`
//     as a warning and continue.
//
//   trainingGate(agencyId, userId, programId?, payerIds?)
//     Call before assigning a person members of a program, or before opening member records when the
//     agency switched the training gate on. `allowed` is false while a confirmed, gate-blocking, Privacy
//     Officer-approved requirement is not complete. Safety functions must never be put behind this gate.
//
// Both read only workforce tables, never throw for an unknown person (they answer "allowed"), and write nothing.
import { dayOfValue } from '../../lib/agency-date.js';
import { badRequest } from '../../lib/errors.js';
import { query } from '../../db/client.js';
import { dayOf, evaluateCredentialGate, evaluateTrainingGate, readableDay, type CompletionLike, type CredentialLike, type GateResult, type RequirementLike, type TrainingGateResult } from './logic.js';
import { loadWorkforceSettings, todayIn } from './settings.js';
import { planScopes } from './training-scope.js';
import { clearanceFor, notClearedWords } from './clearance.js';
import { HELD_SQL } from './lookups/held.js';

export async function credentialGate(agencyId: string, userId: string, action: 'schedule' | 'sign', onDate?: string): Promise<GateResult> {
  const settings = await loadWorkforceSettings(agencyId);
  const rows = await query<Record<string, unknown>>(
    `select id, type, name, expiry_date, essential, ${HELD_SQL} as held from o_staff_credential c where agency_id = $1 and user_id = $2 and deleted_at is null and essential is true`,
    [agencyId, userId],
  );
  const creds: CredentialLike[] = rows.map((r) => ({ id: String(r.id), type: r.type as string | null, name: r.name as string | null, expiry_date: dayOf(r.expiry_date), essential: true }));
  const held = rows.filter((r) => r.held); if (held.length) return { allowed: false, blocks: [], warnings: [], message: `This person cannot ${action === 'schedule' ? 'be scheduled' : 'sign'}: ${held.map((r) => `${String(r.name)} ${r.held === 'no' ? 'was not cleared by HR' : 'is on hold for HR'}`).join('; ')}.` };
  return evaluateCredentialGate(creds, settings.credentialRules, action, onDate?.slice(0, 10) ?? todayIn(settings.timezone));
}

export interface TrainingGateAnswer extends TrainingGateResult { missingCourses: Array<{ courseId: string; title: string; link: string | null; reason: string }>; message: string | null }

export async function requirementRows(agencyId: string): Promise<RequirementLike[]> {
  const rows = await query<Record<string, unknown>>(
    `select r.* from o_training_requirement r join o_training_course c on c.id = r.course_id and c.deleted_at is null and c.status = 'active' where r.agency_id = $1 and r.deleted_at is null and r.active is not false`,
    [agencyId],
  );
  return rows.map(toRequirement);
}

export function toRequirement(r: Record<string, unknown>): RequirementLike {
  return {
    id: String(r.id), course_id: String(r.course_id), label: r.candidate_required === true && r.label !== 'required' ? 'required' : (r.label as string | null), roles: (r.roles as string[] | null) ?? [],
    program_id: (r.program_id as string | null) ?? null, payer_id: (r.payer_id as string | null) ?? null, recurrence_months: r.recurrence_months == null ? null : Number(r.recurrence_months), proof_types: (r.proof_types as string[] | null) ?? [], source_type: r.source_type as string | null, source_title: r.source_title as string | null, source_section: r.source_section as string | null,
    source_url: r.source_url as string | null, source_checked_on: dayOf(r.source_checked_on), source_checked_by: r.source_checked_by as string | null, source_verified_by: r.source_verified_by as string | null,
    source_verified_on: dayOf(r.source_verified_on), source_changed: r.source_changed === true, gate_blocking: r.gate_blocking === true, gate_approved_by: r.gate_approved_by as string | null,
    due_days: r.due_days == null ? null : Number(r.due_days), active: r.active !== false,
  };
}

export const toCompletion = (r: Record<string, unknown>, zone: string): CompletionLike & { id: string; user_id: string } => ({
  id: String(r.id), user_id: String(r.user_id), course_id: String(r.course_id ?? ''), completed_on: dayOf(r.completed_on) ?? '', status: r.status as string | null, expires_on: dayOf(r.expires_on),
  passed: r.passed as boolean | null, proof_type: r.proof_type as string | null, created_at: dayOfValue(zone, r.created_at),
});

export async function trainingGate(agencyId: string, userId: string, programId?: string | null, payerIds: string[] = []): Promise<TrainingGateAnswer> {
  const settings = await loadWorkforceSettings(agencyId);
  const [person] = await query<{ role_key: string; roles: string[]; program_ids: unknown }>(
    `select r.key as role_key, held_role_keys(m.agency_id, m.user_id) as roles, p.program_ids from membership m join role r on r.id = m.role_id left join o_staff_profile p on p.agency_id = m.agency_id and p.user_id = m.user_id and p.deleted_at is null where m.agency_id = $1 and m.user_id = $2`,
    [agencyId, userId],
  );
  if (!person) return { allowed: true, missing: [], grace: [], missingCourses: [], message: null };
  const [requirements, completions] = await Promise.all([
    requirementRows(agencyId),
    query<Record<string, unknown>>(`select * from o_training_completion where agency_id = $1 and user_id = $2 and deleted_at is null`, [agencyId, userId]),
  ]);
  const today = todayIn(settings.timezone); const programIds = Array.isArray(person.program_ids) ? (person.program_ids as string[]) : [];
  const scope = { roleKey: person.role_key, roles: person.roles, programIds, ...(await planScopes(agencyId, today, userId)).of(userId, programIds) };
  const result = evaluateTrainingGate(requirements, completions.map((c) => toCompletion(c, settings.timezone)), scope, today, settings.pendingCertificateGraceDays, programId, payerIds);
  const ids = [...new Set(result.missing.map((m) => m.courseId))];
  const courses = ids.length ? await query<{ id: string; title: string; link: string | null }>(`select id, title, link from o_training_course where agency_id = $1 and id = any($2::uuid[])`, [agencyId, ids]) : [];
  const missingCourses = result.missing.map((m) => { const c = courses.find((x) => x.id === m.courseId); return { courseId: m.courseId, title: c?.title ?? 'Training', link: c?.link ?? null, reason: m.reason === 'pending_verification' ? 'Certificate pending verification' : 'Not completed' }; });
  return { ...result, missingCourses, message: result.allowed ? null : `Required training is missing: ${missingCourses.map((c) => c.title).join('; ')}.` };
}

/** Refuses a person who may not be given a case: an essential credential has expired under a blocking rule. Missing training is said to whoever assigns and never stops them, so that no member goes without a care manager. */
export async function assertAssignable(agencyId: string, userId: string): Promise<void> {
  const words = notClearedWords((await clearanceFor(agencyId, [userId])).get(userId));
  if (words) throw badRequest(`This person cannot be assigned members. ${words}`);
  const credential = await credentialGate(agencyId, userId, 'schedule');
  if (!credential.allowed) throw badRequest(`This person cannot be assigned the case: ${credential.blocks.map((b) => `${b.name} expired on ${readableDay(b.expiredOn)}`).join('; ')}.`);
}
