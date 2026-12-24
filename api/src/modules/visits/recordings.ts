// What was recorded in a session and the words of it: saving, listening, correcting, exporting, sharing, and deleting on time.
// Sound and words are sealed with the agency's own key (capture.ts) and follow the access rules of the member, the case and the note.
// A person who cannot open those is not told that a recording exists. Precedents: Abridge and Nuance DAX (words beside the sound),
// Zoom (transcript with speakers, permissions for download and sharing). Requirements: docs/requirements, TELE-084 to 102.
import { isTrainee } from '../../platform/staff-roles.js';
import { logSpeech } from './speech-log.js';
import { active, covers, heldAbout, sayHeld } from '../../platform/holds.js';
import { query, transaction } from '../../db/client.js';
import { inAgency, openTags } from '../../db/scope.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, ifMissing, notFound } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { NEVER_TRAINEE } from '../../platform/default-roles.js';
import { getRecord } from '../../platform/engine.js';
import { mayOpenTags, rowOpened } from '../../platform/sensitive.js';
import { askerOf, byHand, captureOf, capturesOf, dueAt, keepRule, openBytes, openJson, sealBytes, sessionTags, sealJson, secondsIn, sessionGate, type Agreed, type CaptureRow } from './capture.js';
import { startVisitNote } from './care.js';
import { agencyOf, hostVisit, staffVisit, writeLog, type VisitRow } from './service.js';
import { visitSettings } from './settings.js';
import { speechAdapter, speechStatus, type Segment } from './speech.js';

const MAX_RECORDING = 18 * 1024 * 1024;
interface Recording {
  id: string; visit_id: string; agency_id: string; mime: string; size: number; seconds: number | null; started_at: Date | null; recorded_by: string; recorded_by_name: string | null; consents: Agreed[] | null; created_at: Date;
  transcript_status: string | null; transcript_error: string | null; capture_id: string | null; sealed: boolean; audio_deleted_at: Date | null; deleted_at: Date | null;
}
const COLUMNS = `r.id, r.visit_id, r.agency_id, r.mime, r.size, r.seconds, r.started_at, r.recorded_by, r.recorded_by_name, r.consents, r.created_at, r.transcript_status, r.transcript_error, r.capture_id, r.sealed, r.audio_deleted_at, r.deleted_at`;
const may = (ctx: Ctx, key: (typeof NEVER_TRAINEE)[number]) => ctx.can(key) && !(isTrainee(ctx) && NEVER_TRAINEE.includes(key));
const trail = (ctx: Ctx, visit: Pick<VisitRow, 'event_id'>, action: string, summary: string) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: `visit.${action}`, object: 'calendar_event', recordId: visit.event_id, recordLabel: 'Session', summary, ip: ctx.ip, userAgent: ctx.userAgent });

/** Whether this person may open what the session belongs to: the member, and the note when it is written. */
async function opens(ctx: Ctx, visit: VisitRow): Promise<boolean> { return (await opensChart(ctx, visit)) && rowOpened({ sensitive_tags: await sessionTags(visit), member_id: visit.member_id, id: visit.event_id }); }
async function opensChart(ctx: Ctx, visit: VisitRow): Promise<boolean> {
  const ok = (object: string, id: string | null) => (id ? getRecord(ctx, object, id, { audit: false }).then(() => true).catch(ifMissing(false)) : Promise.resolve(true));
  if (!ctx.can('member.view') || !(await ok('member', visit.member_id))) return false;
  const [n] = visit.note_id ? await query(`select 1 from o_note where id = $1 and agency_id = $2 and deleted_at is null`, [visit.note_id, ctx.agency.id]) : [];
  return n ? ctx.can('note.view') && ok('note', visit.note_id) : true;
}
/** A session about a sensitive service: what was recorded opens like the rest of that record, with a reason and only where the record may be read. This says what to open, to somebody who may. */
const toOpen = async (ctx: Ctx, visit: VisitRow) => { const tags = await sessionTags(visit); return tags.length && visit.member_id && !rowOpened({ sensitive_tags: tags, member_id: visit.member_id, id: visit.event_id }) && await mayOpenTags(ctx, tags) ? { member_id: visit.member_id } : null; };
/** A visit whose page did not open: the calendar entry to open with a reason, for somebody approved for its tags. Everybody else gets the answer for a visit that does not exist. */
export async function restrictedVisit(ctx: Ctx, id: string): Promise<{ record_id: string | null }> {
  const [visit] = await query<VisitRow>(`select * from video_visit where id = $1 and agency_id = $2`, [id, ctx.agency.id]); const tags = visit ? await sessionTags(visit) : [];
  return { record_id: visit && tags.length && await mayOpenTags(ctx, tags) ? visit.event_id : null };
}
/** The recording, for somebody who may hear it: staff of the session, or a colleague it was shared with. Anybody else learns nothing. */
async function reach(ctx: Ctx, visitId: string, recordingId: string): Promise<{ visit: VisitRow; rec: Recording }> {
  const [rec] = await query<Recording>(`select ${COLUMNS} from visit_recording r where r.id = $1 and r.visit_id = $2 and r.agency_id = $3 and r.deleted_at is null`, [recordingId, visitId, ctx.agency.id]);
  const [visit] = await query<VisitRow>(`select * from video_visit where id = $1 and agency_id = $2`, [visitId, ctx.agency.id]);
  if (!rec || !visit || !(await opens(ctx, visit))) throw notFound('Recording');
  const [shared] = await query(`select 1 from visit_recording_share where recording_id = $1 and user_id = $2`, [recordingId, ctx.user.id]);
  if (!shared) await staffVisit(ctx, visitId).catch((e) => { throw ifMissing(notFound('Recording'))(e); });
  if (await waitsForMember(rec)) throw conflict('The member withdrew consent. Record what they want done with this part first.');
  return { visit, rec };
}
const runOf = (rec: Pick<Recording, 'capture_id' | 'visit_id'>) => (rec.capture_id ? captureOf(rec.visit_id, rec.capture_id) : Promise.resolve(null));
const waitsForMember = async (rec: Pick<Recording, 'capture_id' | 'visit_id'>) => { const run = await runOf(rec); return Boolean(run?.withdrawn && !run.withdrawn.choice); };

// ---------- Saving ----------

/** Saves the sound the host's device made. Who agreed comes from the server's own record of the recording, not from the browser. */
export async function saveRecording(ctx: Ctx, id: string, input: { audio: Buffer; mime: string; seconds: number | null; captureId?: string | null }) {
  const { visit } = await hostVisit(ctx, id);
  if (!input.audio.length) throw badRequest('The recording is empty.');
  if (input.audio.length > MAX_RECORDING) throw badRequest('The recording is too large to save. Record in shorter parts.');
  if (!/^audio\/(webm|ogg|mp4)/.test(input.mime)) throw badRequest('Only an audio recording can be saved.');
  const run = input.captureId ? await captureOf(visit.id, input.captureId) : (await capturesOf(visit.id)).at(-1) ?? null;
  if (!run?.consents.length) throw badRequest('No recording with everyone’s consent was started in this visit, so nothing can be saved.');
  if (run.withdrawn?.choice === 'delete') { await writeLog(visit, { kind: 'recording_discarded', label: ctx.user.name, userId: ctx.user.id, detail: { reason: 'consent withdrawn' } }); return { id: null, discarded: true }; }
  const [row] = await query<{ id: string }>(
    `insert into visit_recording (visit_id, agency_id, mime, bytes, size, seconds, started_at, recorded_by, recorded_by_name, consents, created_at, capture_id, sealed) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,true) returning id`,
    [visit.id, ctx.agency.id, input.mime.slice(0, 60), await sealBytes(ctx.agency.id, input.audio), input.audio.length, input.seconds, run.started_at, ctx.user.id, ctx.user.name, JSON.stringify(run.consents), now(), run.id]);
  await writeLog(visit, { kind: 'recording_saved', label: ctx.user.name, userId: ctx.user.id, detail: { seconds: input.seconds } });
  // Where the gate allows it, the words are made at once, so the draft of the note is ready when the visit is over.
  const gate = await sessionGate(ctx.agency, visit, await askerOf(ctx.agency.id, ctx.user.id));
  if (!gate.transcription.length && !(await waitsForMember({ capture_id: run.id, visit_id: visit.id }))) await transcribe(ctx, id, row!.id).catch((e) => { console.error('Transcript of a new recording:', (e as Error).message); });
  return { id: row!.id, discarded: false };
}

/** The member's answer after taking their agreement back: keep the part already recorded, or delete it. */
export async function settleWithdrawn(visit: VisitRow, captureId: string, choice: 'keep' | 'delete', who: { id: string | null; name: string }): Promise<void> {
  const [done] = await query(`update visit_capture set withdrawn = withdrawn || $3::jsonb where id = $1 and visit_id = $2 and withdrawn is not null and withdrawn->>'choice' is null returning id`, [captureId, visit.id, JSON.stringify({ choice, by: who.name })]);
  if (!done) throw conflict('This was already answered.');
  if (choice === 'delete') {
    await query(`delete from visit_caption where visit_id = $1 and capture_id = $2`, [visit.id, captureId]);
    for (const r of await query<{ id: string }>(`select id from visit_recording where visit_id = $1 and capture_id = $2 and deleted_at is null`, [visit.id, captureId])) await wipe(r.id, 'all', who.id, 'The member withdrew recording consent');
  }
  await writeLog(visit, { kind: choice === 'delete' ? 'withdrawn_deleted' : 'withdrawn_kept', label: who.name, userId: who.id });
  await audit({ agencyId: visit.agency_id, userId: who.id, userName: who.name, action: 'visit.recording_withdrawn', object: 'calendar_event', recordId: visit.event_id, recordLabel: 'Session', summary: choice === 'delete' ? 'Consent withdrawn: the part already recorded was deleted' : 'Consent withdrawn: the part already recorded is kept', ip: 'visit' });
}
export async function recordWithdrawnAnswer(ctx: Ctx, id: string, captureId: string, choice: 'keep' | 'delete') {
  const { visit } = await hostVisit(ctx, id); await settleWithdrawn(visit, captureId, choice, ctx.user); return recordings(ctx, id);
}

// ---------- Words ----------

interface Version { version: number; source: string; made_at: Date; made_by_name: string | null; sealed: Buffer }
const versionsOf = (recordingId: string) => query<Version>(`select version, source, made_at, made_by_name, sealed from visit_transcript where recording_id = $1 order by version`, [recordingId]);
export interface Words { version: number; source: string; made_at: Date; by: string | null; corrected: boolean; segments: Segment[] }
export async function wordsOf(agencyId: string, recordingId: string, version?: number): Promise<Words | null> {
  const all = await versionsOf(recordingId); const v = version ? all.find((x) => x.version === version) : all.at(-1);
  return v ? { version: v.version, source: v.source, made_at: v.made_at, by: v.made_by_name, corrected: v.version > 1, segments: await openJson<Segment[]>(agencyId, v.sealed) } : null;
}
const addVersion = async (rec: Pick<Recording, 'id' | 'agency_id'>, source: string, segments: Segment[], who: { id: string; name: string } | null) => {
  const sealed = await sealJson(rec.agency_id, segments);
  await query(`insert into visit_transcript (recording_id, agency_id, version, source, sealed, made_at, made_by, made_by_name) select $1, $2, coalesce(max(version), 0) + 1, $3, $4, $5, $6, $7 from visit_transcript where recording_id = $1`, [rec.id, rec.agency_id, source, sealed, now(), who?.id ?? null, who?.name ?? null]);
};

/** What each person's own device heard during a recording, in order, placed in the sound of that recording. */
export async function linesOf(visit: Pick<VisitRow, 'id' | 'agency_id'>, run: CaptureRow | null): Promise<Array<Segment & { id: string; when: Date }>> {
  const rows = await query<{ id: string; at: Date; seconds: number | null; speaker: string; role: string | null; language: string | null; text: string; sealed: Buffer | null }>(`select id, at, seconds, speaker, role, language, text, sealed from visit_caption where visit_id = $1 and ($2::uuid is null or capture_id = $2) order by at, id limit 5000`, [visit.id, run?.id ?? null]);
  return Promise.all(rows.map(async (r) => { const end = run ? secondsIn(run, new Date(r.at)) : 0; return { id: r.id, when: r.at, at: Math.round(Math.max(0, end - (r.seconds ?? 0))), end: Math.round(end), speaker: r.speaker, role: r.role, language: r.language, text: r.sealed ? (await openBytes(visit.agency_id, r.sealed)).toString('utf8') : r.text }; }));
}
/** Puts names to the passages of the final transcript: who was heard speaking, on their own device, at that moment. */
export function withSpeakers(segments: Segment[], heard: Segment[]): Segment[] {
  return segments.map((s) => {
    if (s.speaker || !heard.length) return s;
    const from = s.at; const to = Math.max(s.end ?? s.at, s.at + 1); let best: Segment | null = null; let most = -2; // up to two seconds apart still counts
    for (const h of heard) { const overlap = Math.min(to, Math.max(h.end ?? h.at, h.at + 1)) - Math.max(from, h.at); if (overlap > most) { most = overlap; best = h; } }
    return best ? { ...s, speaker: best.speaker, role: best.role ?? null, language: s.language ?? best.language ?? null } : s;
  });
}

/** Makes the transcript of one recording, when everything it needs is there. Nothing is sent anywhere otherwise. */
export async function transcribe(ctx: Ctx, id: string, recordingId: string) {
  await hostVisit(ctx, id); const { visit, rec } = await reach(ctx, id, recordingId);
  const stops = (await sessionGate(ctx.agency, visit, await askerOf(ctx.agency.id, ctx.user.id))).transcription;
  if (stops.length) throw conflict(byHand(`${stops[0]!.text} Nothing was sent.`));
  if (rec.audio_deleted_at) throw badRequest('The audio of this recording was deleted.');
  const settings = visitSettings(ctx.agency); const adapter = speechAdapter(ctx.agency, settings)!;
  if ((await versionsOf(rec.id)).some((v) => v.source === 'corrected')) throw conflict('This transcript was corrected, so it can’t be created again.');
  const [claimed] = await query<{ bytes: Buffer }>(`update visit_recording set transcript_status = 'running', transcript_error = null where id = $1 and coalesce(transcript_status, '') <> 'running' returning bytes`, [rec.id]);
  if (!claimed) throw badRequest('A transcript is already being made.');
  const user = { id: ctx.user.id, name: ctx.user.name };
  // Each use of a speech model is in the AI activity log and counted by feature, like every other AI call (TELE-252).
  await logSpeech(ctx.agency.id, user.id, ctx.role.key, 'transcription', adapter.label);
  // A long recording takes minutes on a small GPU, so the work goes on after this answer; the screen asks again.
  const work = (async () => {
    try {
      const audio = rec.sealed ? await openBytes(rec.agency_id, claimed.bytes) : claimed.bytes;
      const made = await adapter.transcribe(audio, rec.mime, rec.seconds, { vocabulary: settings.capture.vocabulary, language: settings.speechLanguage });
      if (!made.length) throw new Error('No speech was detected in this recording. Listen to it, or write the note yourself.');
      const run = await runOf(rec);
      const segments = adapter.test ? named(made, run) : withSpeakers(made, run ? await linesOf(visit, run) : []);
      const [still] = await query(`select 1 from visit_recording where id = $1 and deleted_at is null`, [rec.id]); if (!still) return;
      await query(`delete from visit_transcript where recording_id = $1`, [rec.id]);
      await addVersion(rec, adapter.key, segments, null);
      await query(`update visit_recording set transcript_status = 'done' where id = $1`, [rec.id]);
      await writeLog(visit, { kind: 'transcript_made', label: user.name, userId: user.id, detail: { source: adapter.label } });
      await import('./scribe.js').then((m) => m.afterSession(visit.id)).catch((e) => console.error('Note draft after a transcript:', (e as Error).message));
    } catch (error) {
      await query(`update visit_recording set transcript_status = 'failed', transcript_error = $2 where id = $1`, [rec.id, (error instanceof Error ? error.message : 'The transcript could not be made.').slice(0, 300)]);
    }
  })();
  // The simulator answers at once; a real model may not. Wait briefly so a short recording comes back finished.
  await Promise.race([work, new Promise((resolve) => setTimeout(resolve, adapter.test ? 5000 : 1500))]);
  return recordings(ctx, id);
}
/** The simulator's made-up talk gets the names of the people who were there. */
const named = (made: Segment[], run: CaptureRow | null): Segment[] => { const who = (staff: boolean) => run?.consents.find((c) => (['host', 'staff'].includes(c.role)) === staff && c.agreed)?.name; return made.map((s) => (s.role ? { ...s, speaker: who(s.role === 'staff') ?? s.speaker } : s)); };

/** Corrects words, or who said them. The machine's own text stays as the first version. */
export async function correctTranscript(ctx: Ctx, id: string, recordingId: string, input: { version: number; changes: Array<{ index: number; text?: string; speaker?: string }> }) {
  if (!ctx.can('note.edit')) throw forbidden('Your role does not allow you to correct transcripts.');
  const { visit, rec } = await reach(ctx, id, recordingId); const words = await wordsOf(rec.agency_id, rec.id);
  if (!words) throw badRequest('This recording has no transcript yet.');
  if (words.version !== input.version) throw conflict(`${words.by ?? 'Someone'} corrected this transcript in the meantime. Load it again.`);
  const segments = words.segments.map((s) => ({ ...s })); let n = 0;
  for (const c of input.changes) {
    const s = segments[c.index]; if (!s) throw fieldError('changes', 'That passage is not in the transcript.');
    const text = c.text?.trim(); const speaker = c.speaker?.trim();
    if (c.text !== undefined && !text) throw fieldError('changes', 'Text is required.');
    if (text && text !== s.text) { s.text = text; n++; }
    if (speaker && speaker !== s.speaker) { const same = segments.find((x) => x.speaker === speaker); s.speaker = speaker; s.role = same?.role ?? null; n++; }
  }
  if (!n) return recordings(ctx, id);
  await addVersion(rec, 'corrected', segments, ctx.user);
  await trail(ctx, visit, 'transcript_corrected', `Corrected the transcript (${n} ${n === 1 ? 'change' : 'changes'})`);
  return recordings(ctx, id);
}
export async function transcriptVersions(ctx: Ctx, id: string, recordingId: string) {
  const { rec } = await reach(ctx, id, recordingId); const out = [];
  for (const v of await versionsOf(rec.id)) out.push({ version: v.version, source: v.source, made_at: v.made_at, by: v.made_by_name, segments: await openJson<Segment[]>(rec.agency_id, v.sealed) });
  return { versions: out };
}

// ---------- Seeing and hearing ----------

/** Everything recorded in a session that this person may know about. */
export async function recordings(ctx: Ctx, id: string) {
  const { visit } = await staffVisit(ctx, id); const settings = visitSettings(ctx.agency); const gate = await sessionGate(ctx.agency, visit, await askerOf(ctx.agency.id, ctx.user.id));
  const base = { enabled: settings.features.recording, gate, on_withdraw: settings.capture.onWithdraw, speech: speechStatus(ctx.agency, settings), can: { download: may(ctx, 'recordings.download'), share: may(ctx, 'recordings.share'), export: may(ctx, 'transcripts.export'), correct: ctx.can('note.edit') } };
  if (!(await opens(ctx, visit))) return { ...base, recordings: [], captures: [], open_with: await toOpen(ctx, visit) };
  const rows = await query<Recording>(`select ${COLUMNS} from visit_recording r where r.visit_id = $1 and r.deleted_at is null order by r.created_at`, [visit.id]);
  const runs = await capturesOf(visit.id); const facts = await keepFacts(visit); const out = [];
  for (const r of rows) {
    const run = runs.find((x) => x.id === r.capture_id); const words = run?.withdrawn && !run.withdrawn.choice ? null : await wordsOf(r.agency_id, r.id);
    out.push({
      id: r.id, seconds: r.seconds, size: r.size, started_at: r.started_at, recorded_by: r.recorded_by_name, consents: run?.consents ?? r.consents ?? [], created_at: r.created_at, capture_id: r.capture_id, has_audio: !r.audio_deleted_at,
      waits_for_member: Boolean(run?.withdrawn && !run.withdrawn.choice), withdrawn: run?.withdrawn ?? null, pauses: run?.pauses ?? [],
      transcript_status: r.transcript_status, transcript_error: r.transcript_error, transcript: words?.segments ?? null, transcript_source: words?.source ?? null, transcript_version: words?.version ?? null, transcribed_at: words?.made_at ?? null, corrected_by: words?.corrected ? words.by : null,
      audio_due: r.audio_deleted_at ? null : dueAt(keepRule(settings.capture.keep, 'audio', facts.program, facts.noteType), r.created_at, facts.signedAt), transcript_due: words ? dueAt(keepRule(settings.capture.keep, 'transcript', facts.program, facts.noteType), r.created_at, facts.signedAt) : null, held: facts.held,
      shared_with: await query(`select u.name, s.reason, s.shared_at from visit_recording_share s join "user" u on u.id = s.user_id where s.recording_id = $1 order by s.shared_at`, [r.id]),
    });
  }
  return { ...base, recordings: out, captures: runs.filter((x) => x.withdrawn && !x.withdrawn.choice).map((x) => ({ id: x.id, name: x.withdrawn!.name, at: x.withdrawn!.at })) };
}

/** The sound itself, to listen to in the app or, with the permission, to download. Each time is in the audit trail. */
export async function recordingAudio(ctx: Ctx, id: string, recordingId: string, download = false): Promise<{ mime: string; bytes: Buffer }> {
  const { visit, rec } = await reach(ctx, id, recordingId);
  if (download && !may(ctx, 'recordings.download')) throw forbidden('Your role does not allow you to download recordings.');
  if (rec.audio_deleted_at) throw badRequest('The audio of this recording was deleted.');
  const [r] = await query<{ bytes: Buffer }>(`select bytes from visit_recording where id = $1`, [rec.id]);
  await trail(ctx, visit, download ? 'recording_downloaded' : 'recording_played', download ? 'Downloaded the session recording' : 'Played the session recording');
  return { mime: rec.mime, bytes: rec.sealed ? await openBytes(rec.agency_id, r!.bytes) : r!.bytes };
}

/** Lets one more colleague listen. They must be able to open the member already: sharing never widens who sees a chart. */
export async function shareRecording(ctx: Ctx, id: string, recordingId: string, userId: string, reason: string) {
  if (!may(ctx, 'recordings.share')) throw forbidden('Your role does not allow you to share recordings.');
  const { visit, rec } = await reach(ctx, id, recordingId);
  if (userId === ctx.user.id) throw fieldError('user_id', 'Select another staff member.');
  const { ctxForUser } = await import('../reports/store.js'); const other = await ctxForUser(ctx.agency.id, userId);
  if (!other) throw fieldError('user_id', 'Select a staff member of this agency.');
  if (!(await opensChart(other, visit)) || !(await mayOpenTags(other, await sessionTags(visit)))) throw fieldError('user_id', `${other.user.name} cannot open this member’s record.`);
  await query(`insert into visit_recording_share (recording_id, agency_id, user_id, shared_by, reason, shared_at) values ($1,$2,$3,$4,$5,$6) on conflict (recording_id, user_id) do update set shared_by = excluded.shared_by, reason = excluded.reason, shared_at = excluded.shared_at`, [rec.id, ctx.agency.id, userId, ctx.user.id, reason.trim(), now()]);
  await trail(ctx, visit, 'recording_shared', `Shared the session recording with ${other.user.name}: ${reason.trim()}`);
  const { notify } = await import('../messaging/notify.js');
  await notify(ctx.agency.id, userId, { title: `${ctx.user.name} shared a session recording with you`, body: 'Open it to listen.', link: `/visits/${visit.id}/recordings/${rec.id}` });
  return recordings(ctx, id);
}
/** One recording on its own page, for a colleague it was shared with. */
export async function oneRecording(ctx: Ctx, id: string, recordingId: string) {
  const { visit, rec } = await reach(ctx, id, recordingId); const words = await wordsOf(rec.agency_id, rec.id); const member = visit.member_id ? await getRecord(ctx, 'member', visit.member_id) : null;
  return { visit_id: visit.id, member: member ? { id: member.id, name: [member.first_name, member.last_name].filter(Boolean).join(' ') } : null, id: rec.id, seconds: rec.seconds, started_at: rec.started_at, recorded_by: rec.recorded_by_name, has_audio: !rec.audio_deleted_at, transcript: words?.segments ?? null, transcript_source: words?.source ?? null, transcript_version: words?.version ?? null, can: { download: may(ctx, 'recordings.download'), export: may(ctx, 'transcripts.export') } };
}

// ---------- Taking the words out ----------

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const xml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
export async function exportTranscript(ctx: Ctx, id: string, recordingId: string, format: 'txt' | 'docx' | 'pdf'): Promise<{ name: string; mime: string; data: Buffer }> {
  if (!may(ctx, 'transcripts.export')) throw forbidden('Your role does not allow you to export transcripts.');
  const { visit, rec } = await reach(ctx, id, recordingId); const words = await wordsOf(rec.agency_id, rec.id);
  if (!words) throw badRequest('This recording has no transcript yet.');
  const { assertNotOff } = await import('../platform-console/switches.js'); await assertNotOff('exports', ctx.agency.id);
  const day = dayIn(ctx.agency.timezone, new Date(rec.started_at ?? rec.created_at));
  const head = ['Machine transcript. Not a clinical record.', ...(words.source === 'simulator' ? ['Simulated text: it does not come from the recording.'] : []), ...(words.corrected ? [`Corrected by ${words.by ?? 'staff'}.`] : []), `Session of ${day}, ${ctx.agency.name}`];
  const lines = words.segments.map((s) => `[${mmss(s.at)}] ${s.speaker ? `${s.speaker}: ` : ''}${s.text}`);
  await trail(ctx, visit, 'transcript_exported', `Exported the session transcript (${format.toUpperCase()})`);
  const name = `transcript-${day}.${format}`;
  if (format === 'txt') return { name, mime: 'text/plain; charset=utf-8', data: Buffer.from([...head, '', ...lines].join('\r\n'), 'utf8') };
  if (format === 'pdf') { const { textToPdf } = await import('../documents/pdf.js'); return { name, mime: 'application/pdf', data: Buffer.from(await textToPdf({ title: 'Session transcript', body: [...head.map((h) => `**${h}**`), '', ...lines].join('\n'), agencyName: ctx.agency.name, footer: head[0] })) }; }
  const { buildZip } = await import('../documents/zip.js'); const p = (t: string, bold = false) => `<w:p><w:r>${bold ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t xml:space="preserve">${xml(t)}</w:t></w:r></w:p>`; const f = (name: string, text: string) => ({ name, data: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${text}`, 'utf8') });
  return { name, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: buildZip([
    f('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    f('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    f('word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${head.map((h) => p(h, true)).join('')}${p('')}${lines.map((l) => p(l)).join('')}</w:body></w:document>`),
  ], now()) };
}

// ---------- Into the note ----------

async function putInNote(ctx: Ctx, id: string, block: string) {
  const note = await startVisitNote(ctx, id);
  if (note.status !== 'draft') throw badRequest('The note is signed. Add an amendment in the note instead.');
  const { saveDraft } = await import('../clinical/notes.js');
  const [current] = await query<{ narrative: string | null }>(`select narrative from o_note where id = $1`, [note.id]);
  await saveDraft(ctx, note.id, { narrative: [current?.narrative?.trim(), block].filter(Boolean).join('\n\n').slice(0, 60000) });
  return note;
}
/** Adds the transcript to the visit note's narrative, under a heading that says where it came from. The note must be a draft. */
export async function transcriptToNote(ctx: Ctx, id: string, recordingId: string) {
  const { rec } = await reach(ctx, id, recordingId); const words = await wordsOf(rec.agency_id, rec.id);
  if (!words?.segments.length) throw badRequest('This recording has no transcript yet.');
  const heading = words.source === 'simulator' ? 'Transcript (simulated, not from the recording)' : 'Automated transcript. Check it against the recording.';
  return putInNote(ctx, id, `${heading}\n${words.segments.map((s) => (s.speaker ? `${s.speaker}: ${s.text}` : s.text)).join('\n')}`);
}
/** What was heard live while the visit was being recorded. */
export async function liveTranscript(ctx: Ctx, id: string) {
  const { visit } = await staffVisit(ctx, id); if (!(await opens(ctx, visit))) return { lines: [] };
  const waiting = new Set((await capturesOf(visit.id)).filter((r) => r.withdrawn && !r.withdrawn.choice).map((r) => r.id)); const lines = [];
  const runs = await capturesOf(visit.id);
  for (const run of runs.length ? runs : [null]) if (!run || !waiting.has(run.id)) for (const l of await linesOf(visit, run)) lines.push({ id: l.id, at: l.when, speaker: l.speaker, role: l.role ?? null, language: l.language ?? null, text: l.text });
  return { lines };
}
export async function liveTranscriptToNote(ctx: Ctx, id: string) {
  const { lines } = await liveTranscript(ctx, id);
  if (!lines.length) throw badRequest('This visit has no live transcript.');
  return putInNote(ctx, id, `Automated live transcript. Check before signing.\n${lines.map((l) => `${l.speaker}: ${l.text}`).join('\n')}`);
}
export async function deleteLiveTranscript(ctx: Ctx, id: string, reason: string) {
  const { visit } = await hostVisit(ctx, id);
  if (!reason.trim()) throw badRequest('Reason is required.');
  const holds = await holdsOf(visit); if (holds.length) throw conflict(sayHeld(ctx, holds));
  const gone = await query(`delete from visit_caption where visit_id = $1 returning id`, [visit.id]);
  if (gone.length) await writeLog(visit, { kind: 'live_transcript_deleted', label: ctx.user.name, userId: ctx.user.id, detail: { lines: gone.length, reason: reason.trim().slice(0, 300) } });
  return liveTranscript(ctx, id);
}
/** The words of a member's recent sessions that this person may read, for a plan or a summary written with AI. The member must have agreed to AI. */
export async function sessionWords(ctx: Ctx, memberId: string, limit: number): Promise<Array<{ started_at: Date; text: string }>> {
  if (!ctx.can('note.view')) return []; const { aiChoice } = await import('./capture.js'); if ((await aiChoice(ctx.agency, memberId)).state !== 'agreed') return []; const out: Array<{ started_at: Date; text: string }> = [];
  const rows = await query<Recording>(`select ${COLUMNS} from visit_recording r join video_visit v on v.id = r.visit_id where r.agency_id = $1 and v.member_id = $2 and r.deleted_at is null and exists (select 1 from visit_transcript t where t.recording_id = r.id) order by r.started_at desc nulls last limit 10`, [ctx.agency.id, memberId]);
  for (const r of rows) {
    if (out.length >= limit) break; const [visit] = await query<VisitRow>(`select * from video_visit where id = $1`, [r.visit_id]);
    if (!visit || !(await opens(ctx, visit)) || await waitsForMember(r) || (await sessionGate(ctx.agency, visit, await askerOf(ctx.agency.id, ctx.user.id))).transcription.some((s) => ['sensitive', 'stopped', 'answer'].includes(s.key))) continue;
    const words = await wordsOf(r.agency_id, r.id); if (words) out.push({ started_at: r.started_at ?? r.created_at, text: words.segments.map((s) => `${s.speaker ? `${s.speaker}: ` : ''}${s.text}`).join('\n') });
  }
  return out;
}

// ---------- Deleting ----------

type Whose = Pick<VisitRow, 'agency_id' | 'member_id' | 'episode_id' | 'event_id'>;
/** The holds over a session's recordings, by its member, its Episode and its day. */
const holdsOf = async (v: Whose) => heldAbout(v.agency_id, { memberId: v.member_id, episodeId: v.episode_id, day: (await openTags('keeping', () => query<{ start: Date }>(`select start_at as start from o_calendar_event where id = $1 and agency_id = $2`, [v.event_id, v.agency_id])))[0]?.start ?? null });
export type Part = 'audio' | 'transcript' | 'all';
/** Takes the sound, the words or both away for good. That they existed, and who deleted them, stays in the log. */
async function wipe(recordingId: string, part: Part, by: string | null, reason: string): Promise<void> {
  await transaction(async (q) => {
    if (part !== 'transcript') await q(`update visit_recording set bytes = ''::bytea, audio_deleted_at = coalesce(audio_deleted_at, $2) where id = $1`, [recordingId, now()]);
    if (part !== 'audio') {
      const [r] = await q<{ visit_id: string; capture_id: string | null }>(`update visit_recording set transcript = null, transcript_status = null where id = $1 returning visit_id, capture_id`, [recordingId]);
      await q(`delete from visit_transcript where recording_id = $1`, [recordingId]);
      if (r?.capture_id) await q(`delete from visit_caption where visit_id = $1 and capture_id = $2`, [r.visit_id, r.capture_id]);
      // A draft holds the words it rests on, so it goes with them.
      if (r) await q(`update visit_scribe set sealed = null, status = case when status in ('ready', 'making') or (kind = 'summary' and sent_at is null) then 'expired' else status end, problem = null where visit_id = $1 and dictation_id is null and status in ('ready', 'making', 'approved', 'failed')`, [r.visit_id]);
    }
    await q(`update visit_recording r set deleted_at = $2, deleted_by = $3, delete_reason = $4 where id = $1 and deleted_at is null and ($5 or (audio_deleted_at is not null and not exists (select 1 from visit_transcript t where t.recording_id = r.id)))`, [recordingId, now(), by, reason.slice(0, 300), part === 'all']);
  });
}
export async function deleteRecording(ctx: Ctx, id: string, recordingId: string, reason: string, part: Part = 'all') {
  const { visit } = await hostVisit(ctx, id);
  if (!reason.trim()) throw badRequest('Reason is required.');
  const [rec] = await query<Recording>(`select ${COLUMNS} from visit_recording r where r.id = $1 and r.visit_id = $2 and r.deleted_at is null`, [recordingId, visit.id]);
  if (!rec || !(await opens(ctx, visit))) throw notFound('Recording');
  const holds = await holdsOf(visit); if (holds.length) throw conflict(sayHeld(ctx, holds));
  await wipe(rec.id, part, ctx.user.id, reason.trim());
  await writeLog(visit, { kind: part === 'transcript' ? 'transcript_deleted' : 'recording_deleted', label: ctx.user.name, userId: ctx.user.id, detail: { part, reason: reason.trim().slice(0, 300) } });
  await trail(ctx, visit, 'recording_deleted', `Deleted ${{ all: 'a session recording and its transcript', audio: 'the audio of a session recording', transcript: 'a session transcript' }[part]}: ${reason.trim()}`);
  return recordings(ctx, id);
}

interface KeepFacts { program: string | null; noteType: string | null; signedAt: Date | null; held: boolean }
async function keepFacts(visit: Pick<VisitRow, 'agency_id' | 'event_id' | 'note_id' | 'member_id' | 'episode_id'>): Promise<KeepFacts> {
  const [r] = await query<{ program: string | null; type: string | null; signed_at: Date | null; status: string | null }>(`select coalesce(n.program_id, e.program_id, p.program_id) as program, n.type, n.signed_at, n.status from o_calendar_event e left join o_note n on n.id = $3 and n.agency_id = $2 left join o_episode p on p.id = $4 and p.agency_id = $2 where e.id = $1 and e.agency_id = $2`, [visit.event_id, visit.agency_id, visit.note_id, visit.episode_id]);
  return { program: r?.program ?? null, noteType: r?.type ?? null, signedAt: r?.signed_at && ['signed', 'amended'].includes(String(r.status)) ? new Date(r.signed_at) : null, held: (await holdsOf(visit)).length > 0 };
}
/** Deletes what is past its time. A legal hold stops it until the hold is lifted. */
export async function deleteDue(agency: AgencyRow, at: Date = now()): Promise<{ audio: number; transcripts: number }> {
  const rules = visitSettings(agency).capture.keep; const out = { audio: 0, transcripts: 0 }; if (!rules.length) return out;
  const rows = await query<Recording>(`select ${COLUMNS} from visit_recording r where r.agency_id = $1 and r.deleted_at is null`, [agency.id]);
  for (const r of rows) {
    const [visit] = await query<VisitRow>(`select * from video_visit where id = $1`, [r.visit_id]); const facts = await keepFacts(visit!); if (facts.held) continue;
    const past = (what: 'audio' | 'transcript') => { const due = dueAt(keepRule(rules, what, facts.program, facts.noteType), r.created_at, facts.signedAt); return Boolean(due && due <= at); };
    const words = (await versionsOf(r.id)).length > 0;
    for (const [what, there] of [['audio', !r.audio_deleted_at], ['transcript', words]] as const) if (there && past(what)) {
      await wipe(r.id, what, null, 'Deleted on schedule'); out[what === 'audio' ? 'audio' : 'transcripts']++;
      await writeLog(visit!, { kind: what === 'audio' ? 'recording_deleted' : 'transcript_deleted', label: 'System', detail: { part: what, reason: 'Deleted on schedule' } });
    }
  }
  return out;
}
/** Rows from before sound and words were kept sealed. */
export async function sealOld(agencyId: string): Promise<number> {
  let n = 0;
  for (const r of await query<{ id: string }>(`select id from visit_recording where agency_id = $1 and sealed = false limit 200`, [agencyId])) await transaction(async (q) => {
    const [row] = await q<{ bytes: Buffer; transcript: Segment[] | null; transcript_source: string | null; transcribed_at: Date | null; deleted_at: Date | null }>(`select bytes, transcript, transcript_source, transcribed_at, deleted_at from visit_recording where id = $1 and sealed = false for update`, [r.id]); if (!row) return;
    if (row.transcript?.length && !row.deleted_at) await q(`insert into visit_transcript (recording_id, agency_id, version, source, sealed, made_at) values ($1,$2,1,$3,$4,$5) on conflict do nothing`, [r.id, agencyId, row.transcript_source ?? 'self_hosted', await sealJson(agencyId, row.transcript), row.transcribed_at ?? now()]);
    await q(`update visit_recording set bytes = $2, transcript = null, sealed = true where id = $1`, [r.id, row.bytes.length ? await sealBytes(agencyId, row.bytes) : row.bytes]); n++;
  });
  for (const c of await query<{ id: string; text: string }>(`select id, text from visit_caption where agency_id = $1 and sealed is null limit 5000`, [agencyId])) { await query(`update visit_caption set sealed = $2, text = '' where id = $1`, [c.id, await sealBytes(agencyId, Buffer.from(c.text))]); n++; }
  return n;
}
/** The hourly work on recordings of every agency. */
export async function tendRecordings(): Promise<void> {
  // A run whose visit ended without a stop, for example after a restart of the server.
  await query(`update visit_capture c set ended_at = v.ended_at, ended_reason = 'the visit ended' from video_visit v where v.id = c.visit_id and c.ended_at is null and v.status = 'ended'`);
  for (const a of await query<{ agency_id: string }>(`select distinct agency_id from video_visit`)) { const agency = await agencyOf(a.agency_id); if (agency) await inAgency(agency.id, async () => { await sealOld(agency.id); await deleteDue(agency); }).catch((e) => console.error('Recordings of an agency:', e)); }
}

/** How much is kept, by program and by age, and what the schedule deletes in the next 30 days. */
export async function storage(ctx: Ctx) {
  const rules = visitSettings(ctx.agency).capture.keep; const soon = new Date(now().getTime() + 30 * 86_400_000);
  const rows = await openTags('keeping', () => query<{ id: string; member_id: string | null; tagged: boolean; size: number; created_at: Date; audio: boolean; words: boolean; program: string | null; program_name: string | null; type: string | null; signed_at: Date | null; status: string | null; held: boolean }>(
    `select r.id, v.member_id, g.record_tag is not null as tagged, r.size, r.created_at, r.audio_deleted_at is null as audio, exists (select 1 from visit_transcript t where t.recording_id = r.id) as words, coalesce(n.program_id, e.program_id, p.program_id) as program, g.name as program_name, n.type, n.signed_at, n.status,
            exists (select 1 from o_legal_hold h where h.agency_id = r.agency_id and ${active('h')} and ${covers('h', { members: 'array_remove(array[v.member_id::text], null)', episode: 'v.episode_id::text', days: 'array_remove(array[agency_day(r.agency_id, e.start_at)], null)' })}) as held
       from visit_recording r join video_visit v on v.id = r.visit_id join o_calendar_event e on e.id = v.event_id left join o_note n on n.id = v.note_id left join o_episode p on p.id = v.episode_id left join o_program g on g.id = coalesce(n.program_id, e.program_id, p.program_id)
      where r.agency_id = $1 and r.deleted_at is null`, [ctx.agency.id]));
  // A total of one member's recordings would say in which restricted program that member is.
  const alone = (r: (typeof rows)[number]) => r.tagged && new Set(rows.filter((x) => x.program === r.program).map((x) => x.member_id)).size < 2;
  const AGES: Array<[string, number]> = [['Up to 30 days', 30], ['31 to 90 days', 90], ['91 to 365 days', 365], ['Over 1 year', Infinity]];
  const group = (key: (r: (typeof rows)[number]) => string) => { const m = new Map<string, { label: string; count: number; bytes: number }>(); for (const r of rows) { const k = key(r); const g = m.get(k) ?? { label: k, count: 0, bytes: 0 }; g.count++; if (r.audio) g.bytes += r.size; m.set(k, g); } return [...m.values()]; };
  const due = (r: (typeof rows)[number], what: 'audio' | 'transcript') => { const d = dueAt(keepRule(rules, what, r.program, r.type), new Date(r.created_at), r.signed_at && ['signed', 'amended'].includes(String(r.status)) ? new Date(r.signed_at) : null); return Boolean(d && d <= soon); };
  const age = (r: (typeof rows)[number]) => AGES.find(([, days]) => now().getTime() - new Date(r.created_at).getTime() <= days * 86_400_000)![0];
  return {
    count: rows.length, bytes: rows.reduce((n, r) => n + (r.audio ? r.size : 0), 0), transcripts: rows.filter((r) => r.words).length, by_program: group((r) => (alone(r) ? 'Restricted' : r.program_name ?? 'No program')).sort((a, b) => b.bytes - a.bytes), by_age: AGES.flatMap(([label]) => group(age).filter((g) => g.label === label)),
    due: { audio: rows.filter((r) => r.audio && !r.held && due(r, 'audio')).length, transcripts: rows.filter((r) => r.words && !r.held && due(r, 'transcript')).length }, held: rows.filter((r) => r.held).length,
  };
}
