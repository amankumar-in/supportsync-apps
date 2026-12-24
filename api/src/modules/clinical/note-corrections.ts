// Correcting a signed note (CLIN-078 to 080). The signed text is never edited. "Correct note" opens a new draft made from it, and the signed one
// becomes Superseded when the new one is signed. "Entered in error" takes a note out of the chart, its counts and its files; it stays readable.
// Precedent: Epic's note revision and "delete signed note" with a reason. The charge follows the note it stands on.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, ifMissing } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { createRecord, getRecord, onRecordEvent } from '../../platform/engine.js';
import { isTrainee } from '../../platform/staff-roles.js';
import type { RecordRow } from '../../platform/types.js';
import { assertMaySee, closeReview, closeTask, createTask, logEvent, sysUpdate } from './common.js';
import { copyWords } from '../documents/words.js';
import { signedNoteFields, toDay } from './rules.js';

const SIGNED = ['signed', 'amended'];
async function mayCorrect(ctx: Ctx, id: string): Promise<RecordRow> {
  const note = await getRecord(ctx, 'note', id); assertMaySee(ctx, note, 'note');
  if (note.author_id !== ctx.user.id && !ctx.can('notes.cosign')) throw forbidden('Only the author or a supervisor can correct this note.'); return note;
}
const reason = (what: string) => z.string().trim().min(5, 'Reason is required.').max(500).describe(what);

defineAction({
  name: 'correct_signed_note', title: 'Correct signed note', effect: 'draft', permission: ['notes.amend_signed'], description: 'Opens a new draft made from a signed note. The signed note does not change. It is marked Superseded when the new one is signed.',
  input: z.object({ note_id: z.uuid('Note is required.').describe('The signed note.'), reason: reason('What is wrong in the signed note.') }),
  run: async (ctx, i) => {
    const note = await mayCorrect(ctx, i.note_id); if (!SIGNED.includes(String(note.status))) throw conflict(note.status === 'draft' ? 'This note is a draft. Change it directly.' : 'Only a signed note can be corrected.');
    const [open] = await query<{ id: string; number: string }>(`select id, number from o_note where agency_id = $1 and corrects_id = $2 and deleted_at is null and status in ('draft', 'pending_cosign') limit 1`, [ctx.agency.id, note.id]); if (open) return { id: open.id, number: open.number, existing: true };
    // The person who makes the correction writes and signs the new note, and stands on it as its author.
    const copy = Object.fromEntries(signedNoteFields.filter((k) => !['template_version', 'copied_from_note_id', 'group_session_id'].includes(k)).map((k) => [k, note[k] ?? null]));
    const made = await createRecord(ctx, 'note', { ...copy, sensitive: note.sensitive ?? false, status: 'draft', author_id: ctx.user.id, corrects_id: note.id, correction_reason: i.reason, template_version: note.template_version ?? null, calendar_event_id: note.calendar_event_id ?? null }, { system: true, reason: `Correction of ${String(note.number)}: ${i.reason}` });
    await copyWords(ctx, 'note', note.id, made.id, new Map());
    await logEvent(ctx, 'note', note, 'correct', `Correction ${String(made.number)} started`, i.reason); return { id: made.id, number: made.number, existing: false };
  },
});

defineAction({
  name: 'mark_note_entered_in_error', title: 'Mark note as entered in error', effect: 'final', permission: ['notes.amend_signed'], description: 'For a signed note that should not be there, such as one written for the wrong member. It leaves the chart, the counts and the files, and stays readable. Its charge is held.',
  input: z.object({ note_id: z.uuid('Note is required.').describe('The signed note.'), reason: reason('Why the note shouldn’t be in the chart.') }),
  run: async (ctx, i) => {
    const note = await mayCorrect(ctx, i.note_id); if (![...SIGNED, 'pending_cosign'].includes(String(note.status))) throw conflict(note.status === 'draft' ? 'This note is a draft. Delete it instead.' : 'This note has already been removed from the chart.');
    const saved = await sysUpdate(ctx, 'note', note.id, { status: 'entered_in_error', error_reason: i.reason, error_at: now().toISOString(), error_by: ctx.user.id }, i.reason);
    if (note.status === 'pending_cosign') await closeReview(ctx, 'note', note.id, 'cosign', 'returned', i.reason);
    await logEvent(ctx, 'note', saved, 'error', 'Marked as entered in error', i.reason); await settleCharge(ctx, saved, null, i.reason); await askAboutBenefitStart(ctx, saved); return { ok: true };
  },
});

/** The charge of a note that no longer stands. Not on a claim: it is taken out, and a corrected note makes its own. On a claim: billing decides what the plan is told. */
export async function settleCharge(ctx: Ctx, old: RecordRow, replacement: RecordRow | null, why: string): Promise<{ onClaim: string | null }> {
  const [line] = await query<{ id: string; number: string; claim_id: string | null; status: string }>(`select id, number, claim_id, status from o_service_line where agency_id = $1 and note_id = $2 and deleted_at is null and voided_at is null order by created_at desc limit 1`, [ctx.agency.id, old.id]); if (!line) return { onClaim: null };
  if (!line.claim_id) { const { voidChargeOfNote } = await import('../billing/lines.js'); await voidChargeOfNote(ctx, line.id, replacement ? `Replaced by the corrected note ${String(replacement.number)}` : `Note ${String(old.number)} was entered in error`, why); return { onClaim: null }; }
  const [claim] = await query<{ number: string }>(`select number from o_claim where id = $1`, [line.claim_id]); const [biller] = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and r.key = 'billing_specialist' and m.status = 'active' order by m.created_at limit 1`, [ctx.agency.id]);
  await createTask(ctx, { subject: replacement ? `Compare claim ${claim?.number ?? ''} with the corrected note` : `Void or correct claim ${claim?.number ?? ''}: its note was entered in error`, assignee_id: biller?.user_id ?? null, due_date: agencyToday(ctx), priority: 'high', member_id: old.member_id as string, episode_id: (old.episode_id as string | null) ?? null, source: 'Notes', source_key: `note:${old.id}:claim`, description: replacement ? `Note ${String(old.number)} was corrected by ${String(replacement.number)}. If the code, units, date or place changed, send a replacement claim.` : `Note ${String(old.number)}, behind charge ${line.number}, was entered in error.` });
  return { onClaim: line.id };
}
async function askAboutBenefitStart(ctx: Ctx, note: RecordRow): Promise<void> {
  if (!note.episode_id) return; const e = await getRecord(ctx, 'episode', String(note.episode_id), { system: true }).catch(ifMissing(null)); if (!e || !e.benefit_start || toDay(e.benefit_start) !== toDay(note.service_date)) return;
  const { firstEcmService } = await import('../casework/gates.js'); const first = await firstEcmService(query, ctx.agency.id, e.id); if (first?.service_date === toDay(note.service_date)) return;
  await createTask(ctx, { subject: `Check the benefit start date of case ${String(e.number)}`, assignee_id: (e.care_manager_id as string | null) ?? null, due_date: agencyToday(ctx), priority: 'high', member_id: note.member_id as string, episode_id: e.id, source: 'Notes', source_key: `note:${note.id}:benefit`, description: `The date came from note ${String(note.number)}, which was entered in error.${first ? ` The first signed ECM service is now ${first.number} on ${first.service_date}.` : ' No other ECM service is signed.'}` });
}

// The corrected note is final: the one it corrects steps back.
onRecordEvent(async ({ ctx, object, record, changes }) => {
  if (object !== 'note' || !record.corrects_id || !SIGNED.includes(String(changes.status?.to ?? '')) || SIGNED.includes(String(changes.status?.from ?? ''))) return;
  const old = await getRecord(ctx, 'note', String(record.corrects_id), { system: true }).catch(ifMissing(null)); if (!old || !SIGNED.includes(String(old.status))) return;
  await sysUpdate(ctx, 'note', old.id, { status: 'superseded', superseded_by_id: record.id }, `Corrected by ${String(record.number)}`); await logEvent(ctx, 'note', old, 'supersede', `Corrected by ${String(record.number)}`);
});

/** Called before a corrected note makes its charge. Returns the charge on a claim that already stands for this service, if there is one. */
export async function chargeOfCorrected(ctx: Ctx, note: RecordRow): Promise<string | null> {
  if (!note.corrects_id) return null; const old = await getRecord(ctx, 'note', String(note.corrects_id), { system: true }); return (await settleCharge(ctx, old, note, `Corrected by ${String(note.number)}: ${String(note.correction_reason ?? '')}`)).onClaim;
}

/** Notes waiting for a co-signature past the agency's target: the supervisor first, then an administrator (CLIN-269). */
export async function remindLateCosigns(ctx: Ctx, days: number | null): Promise<number> {
  if (!days) return 0;
  const late = await query<{ id: string; number: string; member_id: string; episode_id: string | null; cosigner_id: string | null; age: number }>(`select id, number, member_id, episode_id, cosigner_id, floor(extract(epoch from ($2::timestamptz - signed_at)) / 86400)::int as age from o_note where agency_id = $1 and deleted_at is null and status = 'pending_cosign' and signed_at < $2::timestamptz - make_interval(days => $3)`, [ctx.agency.id, now(), days]);
  const [admin] = late.length ? await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key = 'agency_admin' order by m.created_at limit 1`, [ctx.agency.id]) : [];
  for (const n of late) {
    const make = (who: string | null, step: string, subject: string) => createTask(ctx, { subject, assignee_id: who, due_date: agencyToday(ctx), priority: 'high', member_id: n.member_id, episode_id: n.episode_id, source: 'Co-signature', source_key: `note:${n.id}:${step}` });
    await make(n.cosigner_id ?? admin?.user_id ?? null, 'cosign_late', `Co-sign note ${n.number}`); if (n.age >= days * 2 && admin) await make(admin.user_id, 'cosign_escalated', `Note ${n.number} has waited ${n.age} days for a co-signature`);
  }
  return late.length;
}
onRecordEvent(async ({ ctx, object, record, changes }) => { if (object === 'note' && changes.status?.from === 'pending_cosign') for (const s of ['cosign_late', 'cosign_escalated']) await closeTask(ctx, `note:${record.id}:${s}`); });

/** A trainee without an active supervisor starts no new note, form or care plan about a member (CLIN-268). An administrator is asked to assign one. */
export async function assertTraineeSupervised(ctx: Ctx): Promise<void> {
  if (!isTrainee(ctx)) return;
  const [s] = await query<{ ok: boolean }>(`select exists (select 1 from staff_account a join membership m on m.agency_id = a.agency_id and m.user_id = a.supervisor_user_id and m.status = 'active' where a.agency_id = $1 and a.user_id = $2 and a.supervisor_user_id is not null) as ok`, [ctx.agency.id, ctx.user.id]); if (s?.ok) return;
  const [admin] = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key = 'agency_admin' order by m.created_at limit 1`, [ctx.agency.id]);
  await createTask(ctx, { subject: `Assign a supervisor to ${ctx.user.name}`, assignee_id: admin?.user_id ?? null, due_date: agencyToday(ctx), priority: 'high', source: 'Supervision', source_key: `staff:${ctx.user.id}:supervisor` });
  throw badRequest('You have no supervisor on file, so you can’t start notes, forms or care plans about members. Your administrator has been asked to assign one.');
}

/** True when the author cannot sign any more: the person has no access here, or no seat. */
export const authorGone = async (agencyId: string, author: string | null): Promise<boolean> => !author || !(await query(`select 1 from membership m where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and not (exists (select 1 from pc_seat s where s.agency_id = m.agency_id and s.user_id = m.user_id and s.reason = 'Released') and not exists (select 1 from pc_seat s where s.agency_id = m.agency_id and s.user_id = m.user_id and s.released_at is null))`, [agencyId, author])).length;

/** A draft whose author left can no longer be signed. A supervisor closes it: the text stays readable, it is not part of the signed record and nothing is billed from it. */
defineAction({
  name: 'close_unsigned_note', title: 'Close unsigned note', effect: 'final', permission: ['notes.cosign'], description: 'For a draft whose author can no longer sign, because the person left or has no seat. The draft stays readable as "Closed, never signed" and is never billed. If the service must be documented, somebody who was there writes a note of their own.',
  input: z.object({ note_id: z.uuid('Note is required.').describe('The draft.'), reason: reason('Why the note was never signed.') }),
  run: async (ctx, i) => {
    const note = await getRecord(ctx, 'note', i.note_id); assertMaySee(ctx, note, 'note'); if (note.status !== 'draft') throw conflict('Only a draft can be closed without a signature.'); if (note.author_id === ctx.user.id) throw conflict('This is your own note. Sign it or delete it.');
    if (!(await authorGone(ctx.agency.id, note.author_id as string | null))) throw conflict('The author still works here. Ask them to sign or delete the note.');
    const saved = await sysUpdate(ctx, 'note', note.id, { status: 'closed_unsigned', billable: false, error_reason: i.reason, error_at: now().toISOString(), error_by: ctx.user.id }, i.reason); await logEvent(ctx, 'note', saved, 'closed_unsigned', 'Closed without a signature', i.reason); return { ok: true };
  },
});
