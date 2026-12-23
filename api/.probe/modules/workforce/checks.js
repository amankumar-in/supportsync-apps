// Questions other modules ask the workforce module before they let something happen.
//
//   credentialGate(agencyId, userId, 'schedule' | 'sign', onDate?)
//     Scheduling calls it before booking a person, clinical notes before a signature. `allowed` is false
//     only when the agency chose a blocking rule for the expired credential's type; otherwise show `message`
//     as a warning and continue.
//
//   trainingGate(agencyId, userId, programId?)
//     Call before assigning a person members of a program, or before opening member records when the
//     agency switched the training gate on. `allowed` is false while a confirmed, gate-blocking, Privacy
//     Officer-approved requirement is not complete. Safety functions must never be put behind this gate.
//
// Both read only workforce tables, never throw for an unknown person (they answer "allowed"), and write nothing.
import { dayOfValue } from '../../lib/agency-date.js';
import { badRequest } from '../../lib/errors.js';
import { query } from '../../db/client.js';
import { dayOf, evaluateCredentialGate, evaluateTrainingGate, readableDay } from './logic.js';
import { loadWorkforceSettings, todayIn } from './settings.js';
export async function credentialGate(agencyId, userId, action, onDate) {
    const settings = await loadWorkforceSettings(agencyId);
    const rows = await query(`select id, type, name, expiry_date, essential from o_staff_credential where agency_id = $1 and user_id = $2 and deleted_at is null and essential is true and expiry_date is not null`, [agencyId, userId]);
    const creds = rows.map((r) => ({ id: String(r.id), type: r.type, name: r.name, expiry_date: dayOf(r.expiry_date), essential: true }));
    return evaluateCredentialGate(creds, settings.credentialRules, action, onDate?.slice(0, 10) ?? todayIn(settings.timezone));
}
export async function requirementRows(agencyId) {
    const rows = await query(`select r.* from o_training_requirement r join o_training_course c on c.id = r.course_id and c.deleted_at is null and c.status = 'active' where r.agency_id = $1 and r.deleted_at is null and r.active is not false`, [agencyId]);
    return rows.map(toRequirement);
}
export function toRequirement(r) {
    return {
        id: String(r.id), course_id: String(r.course_id), label: r.candidate_required === true && r.label !== 'required' ? 'required' : r.label, roles: r.roles ?? [],
        program_id: r.program_id ?? null, source_type: r.source_type, source_title: r.source_title, source_section: r.source_section,
        source_url: r.source_url, source_checked_on: dayOf(r.source_checked_on), source_checked_by: r.source_checked_by, source_verified_by: r.source_verified_by,
        source_verified_on: dayOf(r.source_verified_on), source_changed: r.source_changed === true, gate_blocking: r.gate_blocking === true, gate_approved_by: r.gate_approved_by,
        due_days: r.due_days == null ? null : Number(r.due_days), active: r.active !== false,
    };
}
export const toCompletion = (r, zone) => ({
    id: String(r.id), user_id: String(r.user_id), course_id: String(r.course_id ?? ''), completed_on: dayOf(r.completed_on) ?? '', status: r.status, expires_on: dayOf(r.expires_on),
    passed: r.passed, created_at: dayOfValue(zone, r.created_at),
});
export async function trainingGate(agencyId, userId, programId) {
    const settings = await loadWorkforceSettings(agencyId);
    const [person] = await query(`select r.key as role_key, p.program_ids from membership m join role r on r.id = m.role_id left join o_staff_profile p on p.agency_id = m.agency_id and p.user_id = m.user_id and p.deleted_at is null where m.agency_id = $1 and m.user_id = $2`, [agencyId, userId]);
    if (!person)
        return { allowed: true, missing: [], grace: [], enforced: settings.trainingGateOn, missingCourses: [], message: null };
    const [requirements, completions] = await Promise.all([
        requirementRows(agencyId),
        query(`select * from o_training_completion where agency_id = $1 and user_id = $2 and deleted_at is null`, [agencyId, userId]),
    ]);
    const scope = { roleKey: person.role_key, programIds: Array.isArray(person.program_ids) ? person.program_ids : [] };
    const result = evaluateTrainingGate(requirements, completions.map((c) => toCompletion(c, settings.timezone)), scope, todayIn(settings.timezone), settings.pendingCertificateGraceDays, programId);
    const ids = [...new Set(result.missing.map((m) => m.courseId))];
    const courses = ids.length ? await query(`select id, title, link from o_training_course where agency_id = $1 and id = any($2::uuid[])`, [agencyId, ids]) : [];
    const missingCourses = result.missing.map((m) => { const c = courses.find((x) => x.id === m.courseId); return { courseId: m.courseId, title: c?.title ?? 'Training', link: c?.link ?? null, reason: m.reason === 'pending_verification' ? 'Certificate pending verification' : 'Not completed' }; });
    return { ...result, enforced: settings.trainingGateOn, missingCourses, message: result.allowed ? null : `Training to finish first: ${missingCourses.map((c) => c.title).join('; ')}.` };
}
/** Refuses a person who may not be given a case: an essential credential has expired under a blocking rule, or a training the agency requires first is not finished. */
export async function assertAssignable(agencyId, userId, programId) {
    const credential = await credentialGate(agencyId, userId, 'schedule');
    if (!credential.allowed)
        throw badRequest(`This person cannot be assigned the case: ${credential.blocks.map((b) => `${b.name} expired on ${readableDay(b.expiredOn)}`).join('; ')}.`);
    const training = await trainingGate(agencyId, userId, programId);
    if (training.enforced && !training.allowed)
        throw badRequest(`This person cannot be assigned the case yet. ${training.message ?? ''}`.trim());
}
