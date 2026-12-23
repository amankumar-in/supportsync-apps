// Sessions outside the video room: a visit in person or by phone, recorded with the microphone of the staff device, and the spoken consent
// to telehealth. The same rules decide as in the room (capture.ts); staff write down what each person said, and nothing starts before it.
// Precedent: Abridge and Nuance DAX on the clinician's phone. Requirements: docs/requirements, TELE-048, 049, 052, 075 to 082.
import { membersOn } from './who.js';
import { query } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { consentInForce } from '../clinical/consents.js';
import { recordVerbal, requestDetail } from '../documents/esign.js';
import { askerOf, capturesOf, pauseCapture, resumeCapture, sessionGate, startCapture, stopCapture, type Agreed, type CaptureRow } from './capture.js';
import { settleWithdrawn } from './recordings.js';
import { consentTypeOf, hostVisit, visitView, writeLog, type VisitRow } from './service.js';
import { visitSettings } from './settings.js';

export interface Said { name: string; role: string; agreed: boolean }
const running = async (visitId: string): Promise<CaptureRow | null> => (await capturesOf(visitId)).find((c) => !c.ended_at) ?? null;
const paused = (c: CaptureRow) => c.pauses.some((p) => !p.to);
const answers = (list: Said[]): Agreed[] => list.map((p) => ({ name: p.name.trim().slice(0, 80), role: p.role.trim().slice(0, 60), agreed: p.agreed, at: now().toISOString(), spoken: true })).filter((p) => p.name);
const actor = (ctx: Ctx) => ({ id: ctx.user.id, name: ctx.user.name, device: ctx.userAgent, ip: ctx.ip });

/** Where the recording of a session outside the room stands, for the staff screen. */
export async function hereState(visitId: string) {
  const run = await running(visitId);
  return run ? { id: run.id, state: paused(run) ? 'paused' as const : 'on' as const, started_at: run.started_at, by: run.started_by_name, consents: run.consents } : null;
}
async function refuse(ctx: Ctx, visit: VisitRow, name: string): Promise<void> {
  await query(`update video_visit set capture_declined = $2 where id = $1`, [visit.id, JSON.stringify({ name, at: now().toISOString() })]);
  await writeLog(visit, { kind: 'recording_declined', label: name, detail: { spoken: true, by: ctx.user.name } });
}
/** Starts recording with the staff device, after every person there said yes. A no is kept, and ends the question for this session. */
export async function startHere(ctx: Ctx, id: string, said: Said[]) {
  const { visit } = await hostVisit(ctx, id);
  if (visit.place === 'video') throw badRequest('Start the recording in the video visit, where each person answers on their own screen.');
  if (visit.status !== 'open') throw conflict('Start the session first.');
  if (await running(visit.id)) throw conflict('This session is already being recorded.');
  const list = answers(said); const others = (visit.people ?? []).filter((p) => p.name !== ctx.user.name);
  if (!list.length) throw fieldError('people', 'Record the answer of each person who is there.');
  const unasked = others.filter((p) => !list.some((a) => a.name === p.name)); if (unasked.length) throw fieldError('people', `Record the answer of ${unasked.map((p) => p.name).join(', ')}.`);
  const gate = await sessionGate(ctx.agency, visit, await askerOf(ctx.agency.id, ctx.user.id));
  if (gate.recording.length) throw conflict(gate.recording[0]!.text);
  const no = list.find((a) => !a.agreed);
  if (no) { await refuse(ctx, visit, no.name); return { recording: null, declined: no.name }; }
  const all: Agreed[] = [{ name: ctx.user.name, role: 'host', agreed: true, at: now().toISOString() }, ...list.filter((a) => a.name !== ctx.user.name)];
  await startCapture(visit, actor(ctx), all);
  await writeLog(visit, { kind: 'recording_started', label: ctx.user.name, userId: ctx.user.id, detail: { consents: all, spoken: true } });
  return { recording: await hereState(visit.id), declined: null };
}
export async function pauseHere(ctx: Ctx, id: string) {
  const { visit } = await hostVisit(ctx, id); const run = visit.place === 'video' ? null : await running(visit.id); if (!run) throw conflict('This session is not being recorded.');
  if (!paused(run)) { await pauseCapture(visit, run.id, actor(ctx), 'paused by the host'); await writeLog(visit, { kind: 'recording_paused', label: ctx.user.name, userId: ctx.user.id }); }
  return { recording: await hereState(visit.id) };
}
/** Goes on after a pause. A person who came in meanwhile answers first; after a no, recording stays paused while they are there. */
export async function resumeHere(ctx: Ctx, id: string, said: Said[]) {
  const { visit } = await hostVisit(ctx, id); const run = visit.place === 'video' ? null : await running(visit.id); if (!run) throw conflict('This session is not being recorded.');
  const merged = new Map(run.consents.map((c) => [c.name, c])); for (const a of answers(said)) merged.set(a.name, a);
  const there = (visit.people ?? []).filter((p) => p.name !== ctx.user.name);
  const open = there.filter((p) => !merged.has(p.name)); if (open.length) throw fieldError('people', `Record the answer of ${open.map((p) => p.name).join(', ')}.`);
  const consents = [...merged.values()]; await query(`update visit_capture set consents = $2 where id = $1`, [run.id, JSON.stringify(consents)]);
  const no = there.find((p) => merged.get(p.name)?.agreed === false);
  if (no) { await writeLog(visit, { kind: 'recording_declined', label: no.name, detail: { spoken: true, by: ctx.user.name } }); return { recording: await hereState(visit.id), declined: no.name }; }
  if (paused(run)) { await resumeCapture(visit, run.id, actor(ctx), consents); await writeLog(visit, { kind: 'recording_resumed', label: ctx.user.name, userId: ctx.user.id }); }
  return { recording: await hereState(visit.id), declined: null };
}
export async function stopHere(ctx: Ctx, visit: VisitRow, why: string): Promise<void> {
  const run = visit.place === 'video' ? null : await running(visit.id); if (!run) return;
  await stopCapture(visit, run.id, actor(ctx), why); await writeLog(visit, { kind: 'recording_stopped', label: ctx.user.name, userId: ctx.user.id, detail: { reason: why } });
}
/** Somebody there took their agreement back. Recording ends at once; the agency's setting or the person decides about the part already recorded. */
export async function withdrawHere(ctx: Ctx, id: string, name: string) {
  const { visit } = await hostVisit(ctx, id); const run = visit.place === 'video' ? null : await running(visit.id); if (!run) throw conflict('This session is not being recorded.');
  if (!run.consents.some((c) => c.name === name && c.agreed)) throw fieldError('name', 'Select a person who agreed to the recording.');
  await stopCapture(visit, run.id, actor(ctx), 'agreement taken back', { name, at: now().toISOString(), choice: null });
  await query(`update video_visit set capture_declined = $2 where id = $1`, [visit.id, JSON.stringify({ name, at: now().toISOString() })]);
  await writeLog(visit, { kind: 'recording_stopped', label: name, detail: { reason: 'agreement taken back' } });
  const rule = visitSettings(ctx.agency).capture.onWithdraw; if (rule !== 'ask') await settleWithdrawn(visit, run.id, rule, ctx.user);
  return { ask: rule === 'ask', capture_id: run.id };
}
/** A person came into a session that is being recorded: it pauses until they answer. */
export async function newcomersHere(ctx: Ctx, visit: VisitRow, added: Array<{ name: string }>): Promise<void> {
  const run = visit.place === 'video' ? null : await running(visit.id); const fresh = run ? added.filter((p) => !run.consents.some((c) => c.name === p.name && c.agreed)) : [];
  if (run && fresh.length && !paused(run)) { const who = fresh.map((p) => p.name).join(', '); await pauseCapture(visit, run.id, actor(ctx), `${who} joined`); await writeLog(visit, { kind: 'recording_paused', label: ctx.user.name, userId: ctx.user.id, detail: { reason: `${who} joined` } }); }
}

/** Spoken consent to telehealth, taken with the agency's own form: the script is read, a second person hears it, and the form's record is kept on the chart. */
export async function spokenConsent(ctx: Ctx, id: string, input: { member_id?: string | null; agrees_video: boolean; agrees_audio: boolean; witness: string; script_read: boolean; note?: string | null }) {
  const { visit } = await hostVisit(ctx, id); const type = consentTypeOf(visit); const memberId = input.member_id ?? visit.member_id;
  if (!type) throw badRequest('A visit in person needs no telehealth consent.');
  if (!memberId) throw badRequest('This visit has no member.');
  const [event] = await query<{ member_id: string | null; member_ids: unknown; roster: unknown }>(`select member_id, member_ids, roster from o_calendar_event where id = $1 and agency_id = $2`, [visit.event_id, ctx.agency.id]);
  if (!membersOn(event).includes(memberId)) throw fieldError('member_id', 'Select a member of this visit.');
  const { allForms } = await import('../consents/forms.js'); const { consentOptions, sendConsents } = await import('../consents/send.js');
  const form = (await allForms(ctx.agency.id)).find((f) => !f.state && f.active && (f.consent_type === type || f.questions.some((q) => q.consent_type === type)));
  if (!form) throw badRequest('No consent form in use asks about telehealth. Add it under Consent forms.');
  if (!form.verbal_allowed) throw badRequest(`${form.name} does not allow spoken consent. Send it to sign instead.`);
  const waiting = (await consentOptions(ctx, memberId)).waiting.find((w) => w.form_key === form.key);
  const requestId = waiting?.id ?? (await sendConsents(ctx, { member_id: memberId, forms: [form.key], signers: [{ kind: 'member' }], english_if_missing: true, delivery: 'in_person' })).requests[0]!.id;
  const detail = await requestDetail(ctx, requestId) as { signers: Array<{ id: string; status: string }>; fields: Array<{ id: string; signer_id: string; type: string; choice: string | null }> };
  const signer = detail.signers.find((s) => !['signed', 'declined'].includes(s.status))!;
  // The box of each answer is found through the form's own question, by the consent it decides.
  const [stored] = await query<{ payload: { questions?: Payload } }>(`select payload from o_signature_request where id = $1 and agency_id = $2`, [requestId, ctx.agency.id]);
  const ticked: string[] = [];
  for (const q of stored?.payload.questions ?? []) {
    const about = form.questions.find((x) => x.key === q.key)?.consent_type ?? null; const yes = about === 'telehealth_video' ? input.agrees_video : about === 'telehealth_audio' ? input.agrees_audio : null;
    if (yes === null) throw badRequest(`${form.name} asks more than spoken consent to telehealth can answer. Send it to sign instead.`);
    const def = form.questions.find((x) => x.key === q.key)!; const answer = yes ? def.yes : def.answers.findIndex((_, i) => i !== def.yes);
    const boxes = detail.fields.filter((f) => f.signer_id === signer.id && f.type === 'checkbox' && f.choice === q.text); if (boxes[answer]) ticked.push(boxes[answer]!.id);
  }
  await recordVerbal(ctx, requestId, signer.id, { witness: input.witness, script_read: input.script_read, note: input.note ?? null, recording_reference: null, ticked });
  const agreed = type === 'telehealth_video' ? input.agrees_video : input.agrees_audio;
  if (agreed && !(await consentInForce(ctx.agency.id, memberId, type, dayIn(ctx.agency.timezone, now())))) throw conflict('The answer was recorded on the form, but the consent did not reach the chart. Open the form on the Consents tab.');
  await writeLog(visit, { kind: agreed ? 'consent_spoken' : 'consent_refused', label: ctx.user.name, userId: ctx.user.id, detail: { type, witness: input.witness.trim() } });
  return visitView(ctx, id);
}
type Payload = Array<{ key: string; text: string }>;
