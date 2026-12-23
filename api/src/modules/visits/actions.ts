// What people do with sessions, their recordings and their words, as named server actions for the screens and the assistant.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { assertCan, type Ctx } from '../../lib/context.js';
import { conflict } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { invalidateAgencySetup } from '../../platform/engine.js';
import { listProcessors } from '../platform-console/processors.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { prerequisites } from './capture.js';
import * as here from './here.js';
import * as rec from './recordings.js';
import * as visits from './service.js';
import * as share from './share.js';
import { TAGS, visitSettings, type CaptureSettings, type Tag } from './settings.js';

const visit = z.uuid('Visit is required.').describe('The session, from the list of visits.'); const recording = z.uuid('Recording is required.').describe('The recording of that session.');
const reason = z.string().trim().min(3, 'Reason is required.').max(300).describe('Why, in a few words.');
const people = z.array(z.object({ name: z.string().trim().min(1, 'Name is required.').max(80).describe('Name of the person.'), role: z.string().trim().min(1, 'Role is required.').max(60).describe('Role, for example Member, Mother, Interpreter.') })).max(12).describe('Everyone who takes part besides the staff member.');
const said = z.array(z.object({ name: z.string().trim().min(1, 'Name is required.').max(80).describe('Name of the person.'), role: z.string().trim().min(1, 'Role is required.').max(60).describe('Role of the person.'), agreed: z.boolean().describe('What this person said.') })).max(12).describe('What each person answered when staff asked aloud. Never enter an answer nobody gave.');
const askConsent = z.boolean().optional().describe('True when staff ask for spoken telehealth consent as the first thing in the session.');

defineAction({ name: 'start_session', title: 'Start session', effect: 'change', permission: ['calendar_event.view'], description: 'Starts a phone or in-person session of an appointment and records who takes part.', input: z.object({ visit_id: visit, people, ask_consent: askConsent }), run: (ctx, i) => visits.startSession(ctx, i.visit_id, i) });
defineAction({ name: 'set_session_people', title: 'Change who takes part', effect: 'change', permission: ['calendar_event.view'], description: 'Changes the list of people in a phone or in-person session. A running recording pauses until a new person has answered.', input: z.object({ visit_id: visit, people }), run: (ctx, i) => visits.setPeople(ctx, i.visit_id, i.people) });
defineAction({ name: 'end_session', title: 'End session', effect: 'change', permission: ['calendar_event.view'], description: 'Ends a phone or in-person session. The outcome is recorded after it.', input: z.object({ visit_id: visit }), run: (ctx, i) => visits.endSession(ctx, i.visit_id) });
defineAction({
  name: 'enter_phone_visit', title: 'Enter phone visit', effect: 'change', permission: ['calendar_event.view'], description: 'Records a phone visit that was dialed on another phone. It is marked as entered by hand.',
  input: z.object({ visit_id: visit, started_at: z.iso.datetime({ offset: true, error: 'Start time is required.' }).describe('When the call began, with its time zone.'), minutes: z.number({ error: 'Duration is required.' }).int().min(1, 'Duration is required.').max(600).describe('Length of the call in minutes.'), phone: z.string().trim().min(1, 'Phone number is required.').max(40).describe('The number that was called.'), people, ask_consent: askConsent }),
  run: (ctx, i) => visits.enterCall(ctx, i.visit_id, i),
});
defineAction({
  name: 'record_spoken_telehealth_consent', title: 'Record spoken consent', effect: 'final', permission: ['calendar_event.view', 'consent.create', 'signature_request.create'], description: 'Records the member’s spoken consent to telehealth on the agency’s own form, heard by a second person. Only what the member said.',
  input: z.object({ visit_id: visit, member_id: z.uuid().nullish().describe('The member, when the visit has several.'), agrees_video: z.boolean().describe('The member agrees to video visits.'), agrees_audio: z.boolean().describe('The member agrees to phone visits.'), witness: z.string().trim().min(1, 'Witness is required.').max(160).describe('Name of the second person who heard it.'), script_read: z.boolean().describe('The script was read aloud first.'), note: z.string().trim().max(500).nullish().describe('Anything to add.') }),
  run: (ctx, i) => here.spokenConsent(ctx, i.visit_id, i),
});

defineAction({ name: 'start_session_recording', title: 'Record session', effect: 'change', permission: ['note.create'], description: 'Starts recording a phone or in-person session with the staff device, with the spoken answer of every person there.', input: z.object({ visit_id: visit, people: said }), run: (ctx, i) => here.startHere(ctx, i.visit_id, i.people) });
defineAction({ name: 'pause_session_recording', title: 'Pause recording', effect: 'change', permission: ['note.create'], description: 'Pauses the recording of a phone or in-person session.', input: z.object({ visit_id: visit }), run: (ctx, i) => here.pauseHere(ctx, i.visit_id) });
defineAction({ name: 'resume_session_recording', title: 'Resume recording', effect: 'change', permission: ['note.create'], description: 'Resumes a paused recording, with the answers of people who came in meanwhile.', input: z.object({ visit_id: visit, people: said }), run: (ctx, i) => here.resumeHere(ctx, i.visit_id, i.people) });
defineAction({ name: 'stop_session_recording', title: 'Stop recording', effect: 'change', permission: ['note.create'], description: 'Stops the recording of a phone or in-person session.', input: z.object({ visit_id: visit }), run: async (ctx, i) => { const { visit: v } = await visits.hostVisit(ctx, i.visit_id); await here.stopHere(ctx, v, 'stopped by the host'); return { ok: true }; } });
defineAction({ name: 'withdraw_recording_agreement', title: 'Agreement taken back', effect: 'change', permission: ['note.create'], description: 'Records that a person in a phone or in-person session took back their agreement. Recording stops at once.', input: z.object({ visit_id: visit, name: z.string().trim().min(1, 'Name is required.').max(80).describe('Who took it back.') }), run: (ctx, i) => here.withdrawHere(ctx, i.visit_id, i.name) });
defineAction({ name: 'record_withdrawn_choice', title: 'Keep or delete the recorded part', effect: 'final', permission: ['note.create'], description: 'Records what the person who took back their agreement wants done with the part already recorded. Delete cannot be undone.', input: z.object({ visit_id: visit, capture_id: z.uuid().describe('The recording run.'), choice: z.enum(['keep', 'delete'], { error: 'Choice is required.' }).describe('What the person asked for.') }), run: (ctx, i) => rec.recordWithdrawnAnswer(ctx, i.visit_id, i.capture_id, i.choice) });

defineAction({
  name: 'correct_session_transcript', title: 'Correct transcript', effect: 'change', permission: ['note.edit'], description: 'Corrects words or the speaker of passages in a transcript. The machine’s own text is kept as the first version.',
  input: z.object({ visit_id: visit, recording_id: recording, version: z.number().int().min(1).describe('The version that was read.'), changes: z.array(z.object({ index: z.number().int().min(0).describe('Number of the passage, from 0.'), text: z.string().trim().min(1, 'Text is required.').max(4000).optional().describe('The corrected words.'), speaker: z.string().trim().min(1).max(80).optional().describe('Who said it.') })).min(1).max(500).describe('The passages to change.') }),
  run: (ctx, i) => rec.correctTranscript(ctx, i.visit_id, i.recording_id, i),
});
defineAction({ name: 'list_transcript_versions', title: 'See transcript versions', effect: 'read', permission: ['note.view'], description: 'Every version of a transcript with who made it and when.', input: z.object({ visit_id: visit, recording_id: recording }), run: (ctx, i) => rec.transcriptVersions(ctx, i.visit_id, i.recording_id) });
defineAction({ name: 'share_session_recording', title: 'Share recording', effect: 'final', permission: ['recordings.share'], description: 'Lets one more staff member, who can already open the member, hear a recording and read its transcript.', input: z.object({ visit_id: visit, recording_id: recording, user_id: z.string().min(1, 'Staff member is required.').max(80).describe('The staff member.'), reason }), run: (ctx, i) => rec.shareRecording(ctx, i.visit_id, i.recording_id, i.user_id, i.reason) });
defineAction({ name: 'get_session_recording', title: 'Open recording', effect: 'read', permission: ['member.view'], description: 'One recording with its transcript, for staff of the session and colleagues it was shared with.', input: z.object({ visit_id: visit, recording_id: recording }), run: (ctx, i) => rec.oneRecording(ctx, i.visit_id, i.recording_id) });

// ---------- The agency's rules ----------

const save = async (ctx: Ctx, change: (c: Record<string, unknown>) => void, summary: string, why: string | null) => {
  const [row] = await query<{ visits: Record<string, unknown> | null }>(`select settings->'visits' as visits from agency where id = $1`, [ctx.agency.id]);
  const all = { ...(row?.visits ?? {}) }; const capture = { ...((all.capture as Record<string, unknown>) ?? {}) }; change(capture); all.capture = capture;
  await query(`update agency set settings = jsonb_set(settings, '{visits}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(all), now()]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary, reason: why, ip: ctx.ip, userAgent: ctx.userAgent }); invalidateAgencySetup(ctx.agency.id);
  ctx.agency = { ...ctx.agency, settings: { ...ctx.agency.settings, visits: all } };
};
export async function captureRules(ctx: Ctx) {
  const settings = visitSettings(ctx.agency);
  return { recording: settings.features.recording, capture: settings.capture, missing: await prerequisites(ctx.agency), tags: Object.entries(TAGS).map(([key, label]) => ({ key, label })), storage: await rec.storage(ctx), can: { edit: ctx.can('setup.customize'), stop: ctx.can('compliance.manage'), tags: ctx.can('privacy.grant_sensitive') },
    services: (await listProcessors()).map((p) => ({ id: p.id, service: p.service, name: p.name, purpose: p.purpose, countries: p.countries, agreement: p.baa_reference ? p.baa_signed_on : null, approved: Boolean(p.approved_at) })), fictional: isFictionalOnly(ctx.agency) };
}
defineAction({ name: 'get_recording_rules', title: 'See recording rules', effect: 'read', permission: ['calendar_event.view'], description: 'When sessions may be recorded, transcribed and drafted from, what is still missing for each, how long recordings are kept, and how much is stored.', input: z.object({}), run: (ctx) => { if (!ctx.can('setup.customize') && !ctx.can('compliance.manage') && !ctx.can('privacy.grant_sensitive')) assertCan(ctx, 'setup.customize'); return captureRules(ctx); } });

const ids = z.array(z.uuid()).max(200); const except = z.object({ programs: ids.describe('Programs where it is off.'), roles: ids.describe('Roles for which it is off.'), noteTypes: z.array(z.string().max(60)).max(100).describe('Note types for which it is off.') });
defineAction({
  name: 'save_recording_rules', title: 'Save recording rules', effect: 'final', permission: ['setup.customize'], description: 'Turns recording, transcription and AI note drafts on or off, with exceptions by program, role and note type, and sets what happens after a withdrawal and how long things are kept.',
  input: z.object({
    recording: z.boolean().optional().describe('Sessions may be recorded.'), transcription: z.boolean().optional().describe('Recordings become text.'), notes: z.boolean().optional().describe('AI drafts notes from the text.'),
    except: z.object({ recording: except.optional(), transcription: except.optional(), notes: except.optional() }).optional().describe('Where each one stays off.'), onWithdraw: z.enum(['ask', 'keep', 'delete']).optional().describe('What happens to the recorded part when somebody takes their agreement back.'),
    keep: z.array(z.object({ what: z.enum(['audio', 'transcript']).describe('Sound or words.'), from: z.enum(['signed', 'made']).describe('Counted from the signing of the note or from the recording.'), days: z.number({ error: 'Days are required.' }).int().min(0).max(3650).describe('Days it is kept.'), program: z.uuid().nullable().describe('Only this program.'), noteType: z.string().max(60).nullable().describe('Only this note type.') })).max(60).optional().describe('How long things are kept.'),
    draftDays: z.number().int().min(1).max(365).optional().describe('Days an AI draft nobody approved is kept.'), vocabulary: z.array(z.string().trim().min(1).max(60)).max(200).optional().describe('Words the speech service should expect. Never a member’s name.'),
  }).strict(),
  run: async (ctx, i) => {
    const before = visitSettings(ctx.agency); const missing = await prerequisites(ctx.agency);
    const on = { recording: before.features.recording, transcription: before.capture.transcription, notes: before.capture.notes }; const next = { recording: i.recording ?? on.recording, transcription: i.transcription ?? on.transcription, notes: i.notes ?? on.notes };
    for (const k of ['recording', 'transcription', 'notes'] as const) if (next[k] && !on[k] && missing[k].length) throw fieldError(k, missing[k].map((m) => m.text).join(' '));
    if (next.transcription && !next.recording) throw fieldError('transcription', 'Transcription needs recording.'); if (next.notes && !next.transcription) throw fieldError('notes', 'AI note drafts need transcription.');
    if (i.vocabulary?.length) {
      const [named] = await query<{ name: string }>(`select w as name from unnest($2::text[]) w where exists (select 1 from o_member m where m.agency_id = $1 and m.deleted_at is null and lower(w) in (lower(m.first_name || ' ' || m.last_name), lower(coalesce(m.preferred_name, m.first_name) || ' ' || m.last_name), lower(m.last_name || ', ' || m.first_name))) limit 1`, [ctx.agency.id, i.vocabulary]);
      if (named) throw fieldError('vocabulary', `“${named.name}” is the name of a member. Leave members’ names out.`);
    }
    if (i.recording !== undefined) { const [row] = await query<{ visits: { features?: object } | null }>(`select settings->'visits' as visits from agency where id = $1`, [ctx.agency.id]); const visitsNow = { ...(row?.visits ?? {}), features: { ...before.features, recording: i.recording } }; await query(`update agency set settings = jsonb_set(settings, '{visits}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(visitsNow), now()]); }
    const { recording: _r, except: ex, ...rest } = i;
    await save(ctx, (c) => { Object.assign(c, Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined))); if (ex) c.except = { ...before.capture.except, ...ex }; }, `Changed recording rules: ${Object.keys(i).join(', ')}`, null);
    return captureRules(ctx);
  },
});
defineAction({
  name: 'stop_all_recording', title: 'Stop recording and AI notes', effect: 'final', permission: ['compliance.manage'], duty: true, description: 'Stops recording, transcription and AI note drafts for the whole agency at once, including sessions running now.', input: z.object({ reason }),
  run: async (ctx, i) => {
    if (visitSettings(ctx.agency).capture.stopped) throw conflict('Recording and AI notes are already stopped.');
    await save(ctx, (c) => { c.stopped = { by: ctx.user.name, at: now().toISOString(), reason: i.reason } satisfies NonNullable<CaptureSettings['stopped']>; }, 'Stopped recording and AI notes for the whole agency', i.reason);
    const { stopAgencyRecordings } = await import('./hub.js'); let ended = await stopAgencyRecordings(ctx.agency.id, ctx.user);
    const { stopCapture } = await import('./capture.js');
    for (const r of await query<{ id: string; visit_id: string }>(`select id, visit_id from visit_capture where agency_id = $1 and ended_at is null`, [ctx.agency.id])) { const v = await visits.refreshVisit(r.visit_id); if (v) { await stopCapture(v, r.id, ctx.user, 'stopped for the whole agency'); ended++; } }
    return { ...(await captureRules(ctx)), ended };
  },
});
defineAction({ name: 'allow_recording_again', title: 'Allow recording again', effect: 'final', permission: ['compliance.manage'], description: 'Takes back the stop for the whole agency. The agency’s switches count again.', input: z.object({ reason }), run: async (ctx, i) => { if (!visitSettings(ctx.agency).capture.stopped) throw conflict('Recording and AI notes are not stopped.'); await save(ctx, (c) => { c.stopped = null; }, 'Allowed recording and AI notes again', i.reason); return captureRules(ctx); } });
defineAction({
  name: 'allow_recording_for_tag', title: 'Allow recording of sensitive records', effect: 'final', permission: ['privacy.grant_sensitive'], description: 'Decides whether sessions tied to one kind of sensitive record may be recorded, and whether AI may work on the words.',
  input: z.object({ tag: z.enum(Object.keys(TAGS) as [Tag, ...Tag[]]).describe('The kind of record.'), recording: z.boolean().describe('Sessions may be recorded.'), ai: z.boolean().describe('Transcription and AI may be used.'), lawyer: z.string().trim().max(160).nullish().describe('For substance use treatment records: the lawyer who confirmed that the services may receive them.'), reason }),
  run: async (ctx, i) => {
    if (i.ai && !i.recording) throw fieldError('ai', 'AI works only on a recorded session.'); if (i.tag === 'part2' && i.ai && !i.lawyer?.trim()) throw fieldError('lawyer', 'Name the lawyer who confirmed this.');
    await save(ctx, (c) => { c.tags = { ...((c.tags as object) ?? {}), [i.tag]: { recording: i.recording, ai: i.ai, by: ctx.user.name, at: now().toISOString(), lawyer: i.lawyer?.trim() || null } }; }, `${TAGS[i.tag]}: recording ${i.recording ? 'allowed' : 'not allowed'}, AI ${i.ai ? 'allowed' : 'not allowed'}`, i.reason);
    return captureRules(ctx);
  },
});

// ---------- Inside a visit ----------
defineAction({ name: 'get_my_video_room', title: 'See my video link', effect: 'read', permission: ['calendar_event.view'], description: 'The person’s own video link, which stays the same for every visit, when the agency allows personal links.', input: z.object({}), run: (ctx) => visits.myRoom(ctx) });
defineAction({ name: 'renew_my_video_room', title: 'Make a new video link', effect: 'final', permission: ['calendar_event.view'], description: 'Makes a new personal video link. The old one stops working at once.', input: z.object({}), run: (ctx) => visits.myRoom(ctx, true) });
defineAction({ name: 'list_visit_member_tasks', title: 'See what the member can do now', effect: 'read', permission: ['calendar_event.view'], description: 'Documents waiting for the member’s signature and the amount they owe, which can be put on their screen during the visit.', input: z.object({ visit_id: visit }), run: (ctx, i) => share.memberTasks(ctx, i.visit_id) });
defineAction({ name: 'give_visit_task', title: 'Show to the member', effect: 'final', permission: ['calendar_event.view'], description: 'Puts a document to sign or a payment on the member’s own screen during the video visit. The member signs or pays.', input: z.object({ visit_id: visit, seat: z.uuid('Person is required.').describe('The person in the visit.'), request_id: z.uuid().nullish().describe('Signature request.'), signer_id: z.uuid().nullish().describe('The signer in it.'), amount: z.number().positive().max(100_000).nullish().describe('Amount to pay, in dollars.') }), run: (ctx, i) => share.giveTask(ctx, i.visit_id, i) });
defineAction({ name: 'ask_visit_interpreter', title: 'Ask for an interpreter', effect: 'final', permission: ['calendar_event.view'], description: 'Asks the agency’s interpreter service for somebody now, with the language and a one-time link. Names no member.', input: z.object({ visit_id: visit, language: z.string().trim().min(1, 'Language is required.').max(60).describe('Language needed.') }), run: (ctx, i) => share.askInterpreter(ctx, i.visit_id, i.language) });
