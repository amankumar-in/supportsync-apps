// Fills the demonstration agency with video, phone and in-person sessions: one open now, one phone call and one visit in person that are over, with their
// recording, transcript and AI note draft. Everything goes through the functions the screens use, so every check that holds in the app holds here. Only made-up people.
// Usage: SEED_SOUND=<file.webm> tsx --env-file-if-exists=.env src/scripts/seed-telehealth-demo.ts
import '../db/as-script.js';
import { readFileSync } from 'node:fs';
import '../objects/index.js';
import '../modules/billing/index.js';
import { pool, query } from '../db/client.js';
import type { AgencyRow, Ctx } from '../lib/context.js';
import { agencyToday } from '../lib/agency-date.js';
import { now, setClockOffset } from '../lib/clock.js';
import { runMigrations } from '../db/migrate.js';
import { syncObjectTables } from '../platform/ddl.js';
import { createRecord } from '../platform/engine.js';
import { runAction } from '../platform/actions.js';
import { addStarterForms, allForms, saveForm } from '../modules/consents/forms.js';
import { saveAnswer } from '../modules/platform-console/readiness/questionnaire.js';
import { isFictionalOnly } from '../modules/platform-console/tenant-info.js';
import { createDocumentFromBuffer } from '../modules/documents/files.js';
import { createEvent } from '../modules/scheduling/actions.js';
import { ensurePersonalCalendar } from '../modules/scheduling/access.js';
import '../modules/visits/actions.js';
import { saveRecording } from '../modules/visits/recordings.js';
import { settled } from '../modules/visits/scribe.js';
import { openForEvent } from '../modules/visits/service.js';

await runMigrations(); await syncObjectTables();
const [found] = await query<AgencyRow>(`select * from agency where slug = $1`, [process.env.SEED_AGENCY_SLUG ?? 'demo-agency']);
if (!found || !isFictionalOnly(found)) { console.log('No demonstration agency here; nothing was written.'); await pool.end(); process.exit(0); }
const agencyId = found.id;
/** A staff member with their real role, read again after each change of setup. */
async function staff(email: string): Promise<Ctx> {
  const [a] = await query<AgencyRow>(`select * from agency where id = $1`, [agencyId]); const [m] = await query<{ id: string; user_id: string; name: string; role_id: string; key: string; role: string; record_access: Ctx['role']['record_access']; permissions: string[] }>(
    `select m.id, m.user_id, u.name, r.id as role_id, r.key, r.name as role, r.record_access, r.permissions from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 and u.email = $2`, [agencyId, email]);
  if (!m) throw new Error(`No staff member ${email} in the demonstration agency.`); const permissions = new Set(m.permissions);
  return { user: { id: m.user_id, name: m.name, email }, agency: a!, membership: { id: m.id, role_id: m.role_id, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: m.role_id, key: m.key, name: m.role, record_access: m.record_access }, permissions, can: (p: string) => permissions.has(p), ip: '127.0.0.1', userAgent: 'seed' } as unknown as Ctx;
}
const email = process.env.SEED_ADMIN_EMAIL!; let me = await staff(email); await ensurePersonalCalendar(me);
const act = async (name: string, input: object) => { const r = await runAction(me, name, input as never); me = await staff(email); return r as Record<string, any>; };

// 1. What recording, transcripts and AI drafts need: the answer from onboarding, a consent form in use, the speech simulator, and the agency's own switches.
await saveAnswer(agencyId, 'Q21', 'yes', { name: 'ZZTEST Owner', via: 'agency', userId: me.user.id } as never); await addStarterForms(me);
const fill = (s?: string | null) => (s ?? '').replace(/\[[\p{Lu}][^\]\p{Ll}]{2,}\]/gu, 'ZZTEST text');
for (const type of ['recording', 'telehealth_video']) {
  const form = (await allForms(agencyId)).find((f) => !f.state && f.questions.some((q) => q.consent_type === type)); if (!form) continue; const t = form.wording.english!.texts;
  await saveForm(me, { form_key: form.key, name: form.name, consent_type: form.consent_type, valid_months: form.valid_months, body: fill(t.body), summary: fill(t.summary) || null, what_it_means: fill(t.what_it_means) || null, verbal_allowed: form.verbal_allowed, verbal_script: fill(t.verbal_script) || null, in_use: true, questions: form.questions.map((q) => ({ key: q.key, text: q.text, answers: q.answers, yes: q.yes, consent_type: q.consent_type })) } as never);
}
await query(`update agency set settings = jsonb_set(jsonb_set(settings, '{visits}', coalesce(settings->'visits', '{}'::jsonb)), '{visits,speechToText}', '"simulator"') where id = $1`, [agencyId]); me = await staff(email);
for (const on of [{ recording: true }, { transcription: true }, { notes: true }]) await act('save_recording_rules', on);

// 2. Members with their consents, and the sessions.
const members = await query<{ id: string; full_name: string }>(`select id, first_name || ' ' || last_name as full_name from o_member where agency_id = $1 and deleted_at is null order by created_at limit 3`, [agencyId]);
/** The scan of a made-up paper form, so the consent stands on a document as a real one does. */
const scan = (m: { id: string; full_name: string }, type: string) => createDocumentFromBuffer(me, Buffer.from(`ZZTEST scan of a signed form: ${type}, ${m.full_name}. Made up for the demonstration.`), { name: `ZZTEST signed form ${type.replace(/_/g, ' ')}.txt`, mime: 'text/plain', memberId: m.id, links: [{ object: 'member', recordId: m.id }], category: 'consent' });
for (const m of members) for (const type of ['telehealth_video', 'telehealth_audio', 'recording', 'ai_assistance']) {
  const [has] = await query(`select 1 from o_consent where agency_id = $1 and member_id = $2 and type = $3 and deleted_at is null`, [agencyId, m.id, type]);
  if (!has) await createRecord(me, 'consent', { member_id: m.id, type, method: 'written', signed_on: agencyToday(me), signers: ['member'], signer_name: m.full_name, document_id: (await scan(m, type)).id }, { system: true });
}
// One document that waits for the member's signature, so that it can be sent during a visit.
{ const m = members[1 % members.length]!; const esign = await import('../modules/documents/esign.js'); const [open] = await query(`select 1 from o_signature_request where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('sent', 'viewed', 'partly_signed') limit 1`, [agencyId, m.id]);
  if (!open) { const r = await esign.createRequest(me, { memberId: m.id, name: 'ZZTEST release of information', text: { title: 'ZZTEST release of information', body: 'ZZTEST I agree that this made-up agency shares made-up information.', footer: 'ZZTEST' }, signers: [{ kind: 'member', name: m.full_name, member_id: m.id }] } as never); await esign.sendRequest(me, r.id, { quiet: true }); } }
const base = Number(process.env.SEED_AHEAD ?? 5);
const book = async (member: string, minutesAhead: number, place: string, title: string) => { const at = new Date(now().getTime() + minutesAhead * 60_000); return String((await createEvent(me, { title, kind: 'appointment', member_id: member, staff_id: me.user.id, start_at: at.toISOString(), end_at: new Date(at.getTime() + 30 * 60_000).toISOString(), location_type: place }, { override_reason: 'Demonstration data' } as never)).event!.id); };
// SEED_OPEN=1: only sessions that wait to be started: a phone visit, a visit in person and a group session by video.
if (process.env.SEED_OPEN) {
  for (const [i, place] of (['phone', 'site'] as const).entries()) console.log(place, (await openForEvent(me, await book(members[i % members.length]!.id, 1, place, place === 'phone' ? 'Check-in call' : 'Care plan review'))).id);
  const at = now().getTime() + 60_000; const group = await createEvent(me, { title: 'Healthy cooking group', kind: 'appointment', is_group: true, capacity: 6, roster: members.map((m) => ({ member_id: m.id, status: 'enrolled', attendance: null, added_at: now().toISOString() })), staff_id: me.user.id, start_at: new Date(at).toISOString(), end_at: new Date(at + 45 * 60_000).toISOString(), location_type: 'telehealth' } as never, { override_reason: 'Demonstration data' } as never);
  console.log('group', (await openForEvent(me, String(group.event!.id))).id); await pool.end(); process.exit(0);
}
/** Any short webm sound. Without it the sessions are made without a recording. */
const sound = process.env.SEED_SOUND ? readFileSync(process.env.SEED_SOUND) : null;
for (const [i, place] of (['phone', 'site'] as const).entries()) {
  const m = members[i % members.length]!; const back = (3 - i) * 3600_000; setClockOffset(-back);
  const { id } = await openForEvent(me, await book(m.id, 0, place, place === 'phone' ? 'Check-in call' : 'Care plan review')); await act('start_session', { visit_id: id, people: [{ name: m.full_name, role: 'Member' }] });
  await act('start_session_recording', { visit_id: id, people: [{ name: m.full_name, role: 'Member', agreed: true }] }); const [run] = await query<{ id: string }>(`select id from visit_capture where visit_id = $1 order by started_at desc limit 1`, [id]);
  setClockOffset(-back + 4 * 60_000); await act('stop_session_recording', { visit_id: id }); if (sound) await saveRecording(me, id, { audio: sound, mime: 'audio/webm', seconds: 240, captureId: run!.id }); await act('end_session', { visit_id: id }); await settled();
  const d = await act('get_note_draft', { visit_id: id }); console.log(place, id, 'draft:', d.draft?.status ?? 'none', d.draft?.problem ?? '', JSON.stringify(d.stops ?? []));
}
setClockOffset(0); for (const [i, minutes] of [base, 90].entries()) { const m = members[(i + 1) % members.length]!; const { id } = await openForEvent(me, await book(m.id, minutes, 'telehealth', 'Video check-in')); console.log('video', id); }
await pool.end(); process.exit(0);
