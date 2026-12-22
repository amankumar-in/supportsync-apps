// The care side of a video visit: what staff type during the call, the visit note prefilled from the visit and linked
// both ways, the visit in the member's history, a follow-up task when the visit did not happen, and the list of all
// sessions. Follows Epic's telehealth visit (documentation beside the video) and Doxy.me's visit history.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { updateRecord, visibleIds } from '../../platform/engine.js';
import { createNote } from '../clinical/notes.js';
import { OUTCOMES, hostVisit, seatsOf, staffVisit, writeLog, type Outcome, type SeatRow, type VisitRow } from './service.js';

type CareVisit = VisitRow & { note_id: string | null; staff_notes: string | null; staff_notes_at: Date | null; staff_notes_by: string | null };

/** The note linked to a visit, if there is one the person may see. */
export async function noteOf(ctx: Ctx, visit: VisitRow): Promise<{ id: string; number: string; status: string; signedAt: string | null; author: string | null } | null> {
  const id = (visit as CareVisit).note_id;
  if (!id) return null;
  const [n] = await query<{ id: string; number: string; status: string; signed_at: Date | null; author: string | null }>(`select n.id, n.number, n.status, n.signed_at, u.name as author from o_note n left join "user" u on u.id = n.author_id where n.id = $1 and n.agency_id = $2 and n.deleted_at is null`, [id, ctx.agency.id]);
  return n ? { id: n.id, number: n.number, status: n.status, signedAt: n.signed_at ? new Date(n.signed_at).toISOString() : null, author: n.author } : null;
}

/** Saves what staff typed in the notes panel during the call. It becomes the note's narrative when the note is started. */
export async function saveStaffNotes(ctx: Ctx, id: string, text: string): Promise<{ at: string }> {
  const { visit } = await staffVisit(ctx, id);
  if (!ctx.can('note.create')) throw forbidden('Your role does not allow you to write notes.');
  if ((visit as CareVisit).note_id) throw badRequest('The note for this visit has been started. Write in the note.');
  const at = now();
  await query(`update video_visit set staff_notes = $2, staff_notes_at = $3, staff_notes_by = $4 where id = $1`, [visit.id, text.slice(0, 20000), at, ctx.user.id]);
  return { at: at.toISOString() };
}

const clock = (d: Date, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
const day = (d: Date, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);

/** When the member and a staff member were in the visit together, from the seats. */
export function timeTogether(seats: SeatRow[], endedAt: Date | null, at: Date): { start: Date | null; end: Date | null; minutes: number } {
  const span = (s: SeatRow) => (s.admitted_at ? { from: new Date(s.admitted_at), to: new Date(s.left_at ?? s.removed_at ?? endedAt ?? at) } : null);
  const members = seats.filter((s) => s.role === 'member').map(span).filter((x): x is { from: Date; to: Date } => Boolean(x));
  const staff = seats.filter((s) => s.role === 'host' || s.role === 'staff').map(span).filter((x): x is { from: Date; to: Date } => Boolean(x));
  let start: Date | null = null; let end: Date | null = null; let ms = 0;
  for (const m of members) for (const s of staff) {
    const from = new Date(Math.max(m.from.getTime(), s.from.getTime())); const to = new Date(Math.min(m.to.getTime(), s.to.getTime()));
    if (to <= from) continue;
    if (!start || from < start) start = from;
    if (!end || to > end) end = to;
  }
  // Minutes are counted once across overlapping spans: from the first moment together to the last.
  if (start && end) ms = end.getTime() - start.getTime();
  return { start, end, minutes: Math.round(ms / 60_000) };
}

const ENCOUNTER: Record<Outcome, string> = { completed: 'completed', interrupted: 'completed', cancelled: 'cancelled', abandoned: 'attempted', no_show: 'no_show', technical_failure: 'failed' };

/** What the visit knows, for the note: times, who took part and how, and the telehealth checks. */
export async function visitFacts(ctx: Ctx, visit: VisitRow) {
  const seats = (await seatsOf(visit.id)).filter((s) => s.admitted_at);
  const tz = ctx.agency.timezone || 'America/Los_Angeles';
  const together = timeTogether(seats, visit.ended_at ? new Date(visit.ended_at) : null, now());
  const attendees = seats.map((s) => ({ name: s.name, role: s.role === 'guest' ? (s.guest_role || 'Guest') : s.role === 'member' ? 'Member' : 'Staff', how: s.how === 'audio_only' ? 'Audio only' : 'Video' }));
  const location = visit.location_check as { description?: string; state?: string; atHome?: boolean } | null;
  return {
    visit_id: visit.id, modality: visit.modality, outcome: visit.outcome, started_at: visit.started_at, ended_at: visit.ended_at,
    service_date: day(together.start ?? (visit.started_at ? new Date(visit.started_at) : now()), tz), start_time: together.start ? clock(together.start, tz) : null, end_time: together.end ? clock(together.end, tz) : null, minutes: together.minutes,
    attendees, checks: {
      consent: visit.consent_check ? (visit.consent_check as { note?: string }).note ?? null : null,
      identity: visit.identity_check ? ((visit.identity_check as { identifiers?: string[] }).identifiers ?? []) : null,
      location: location ? { description: location.description ?? null, state: location.state ?? null, at_home: location.atHome === true } : null,
      callback: visit.callback_check ? (visit.callback_check as { phone?: string }).phone ?? null : null,
    },
  };
}

/** Starts the visit note, filled in from the visit, or returns the one already started. One note per visit. */
export async function startVisitNote(ctx: Ctx, id: string) {
  const { visit } = await staffVisit(ctx, id);
  const existing = await noteOf(ctx, visit);
  if (existing) return existing;
  if (!visit.member_id) throw badRequest('This visit has no member, so it has no note.');
  const facts = await visitFacts(ctx, visit);
  const [episode] = visit.episode_id ? await query<{ program_id: string | null }>(`select program_id from o_episode where id = $1 and agency_id = $2`, [visit.episode_id, ctx.agency.id]) : [];
  const audio = visit.modality === 'audio_only';
  const settings = (ctx.agency.settings?.billing ?? {}) as { posByContactMethod?: Record<string, string> };
  // Place of service: 10 when the member is at home, otherwise the agency's code for the contact method (02 by default).
  const pos = facts.checks.location?.at_home ? '10' : settings.posByContactMethod?.[audio ? 'phone' : 'video'] ?? '02';
  const { note } = await createNote(ctx, {
    member_id: visit.member_id, episode_id: visit.episode_id ?? null, program_id: episode?.program_id ?? null, type: audio ? 'phone_contact' : 'care_coordination',
    service_date: facts.service_date, start_time: facts.start_time, end_time: facts.end_time, duration_minutes: facts.minutes || null, contact_method: audio ? 'phone' : 'video', place_of_service: pos,
    member_present: facts.attendees.some((a) => a.role === 'Member'), participants: facts.attendees.map((a) => `${a.name} (${a.role}${a.how === 'Audio only' ? ', audio only' : ''})`).join('; ').slice(0, 250) || null,
    narrative: (visit as CareVisit).staff_notes ?? null, encounter_status: visit.outcome ? ENCOUNTER[visit.outcome] : 'completed',
  });
  await updateRecord(ctx, 'note', note.id, { visit_id: visit.id, visit_facts: facts }, { system: true, reason: 'Started from the video visit' });
  await query(`update video_visit set note_id = $2 where id = $1`, [visit.id, note.id]);
  await writeLog(visit, { kind: 'note_started', label: ctx.user.name, userId: ctx.user.id, detail: { note: note.number } });
  return (await noteOf(ctx, { ...visit, note_id: note.id } as VisitRow))!;
}

/** After an outcome that means the visit did not happen: one follow-up task for the host to reschedule. */
export async function followUpAfterOutcome(ctx: Ctx, visit: VisitRow, outcome: Outcome): Promise<void> {
  if (!['no_show', 'technical_failure', 'interrupted', 'abandoned'].includes(outcome) || !visit.member_id) return;
  const key = `visit:${visit.id}:follow_up`;
  const [have] = await query(`select 1 from o_task where agency_id = $1 and deleted_at is null and source_key = $2 limit 1`, [ctx.agency.id, key]);
  if (have) return;
  const { createRecord } = await import('../../platform/engine.js');
  const due = new Date(now().getTime() + 2 * 86_400_000).toISOString().slice(0, 10);
  await createRecord(ctx, 'task', { subject: `Reschedule video visit: ${OUTCOMES[outcome].toLowerCase()}`, member_id: visit.member_id, episode_id: visit.episode_id ?? null, assignee_id: visit.host_id ?? ctx.user.id, due_date: due, priority: 'normal', status: 'open', source_key: key, description: `Video visit outcome: ${OUTCOMES[outcome]}. Contact the member and book a new time.` }, { system: true });
}

export interface HistoryFilter { memberId?: string | null; staffId?: string | null; from?: string | null; to?: string | null; outcome?: string | null; q?: string | null; noteStatus?: 'none' | 'draft' | 'signed' | null }

/** Every video session the person may see, newest first, with its outcome, length and note. */
export async function sessionHistory(ctx: Ctx, filter: HistoryFilter = {}) {
  if (!ctx.can('calendar_event.view')) throw forbidden('Your role does not include appointments.');
  const where = ['v.agency_id = $1']; const params: unknown[] = [ctx.agency.id];
  const add = (sql: string, value: unknown) => { params.push(value); where.push(sql.replace(/\?/g, `$${params.length}`)); };
  if (filter.memberId) add('v.member_id = ?', filter.memberId);
  if (filter.staffId) add('(v.host_id = ? or e.staff_id = ?)', filter.staffId);
  if (filter.from) add(`coalesce(v.started_at, e.start_at) >= ?::date`, filter.from);
  if (filter.to) add(`coalesce(v.started_at, e.start_at) < (?::date + 1)`, filter.to);
  if (filter.outcome === 'none') where.push('v.outcome is null'); else if (filter.outcome) add('v.outcome = ?', filter.outcome);
  if (filter.noteStatus === 'none') where.push('v.note_id is null'); else if (filter.noteStatus === 'signed') where.push(`n.status in ('signed', 'amended')`); else if (filter.noteStatus === 'draft') where.push(`n.status in ('draft', 'pending_cosign')`);
  if (filter.q?.trim()) add(`((m.first_name || ' ' || m.last_name) ilike ? or m.number ilike ? or e.title ilike ?)`, `%${filter.q.trim()}%`);
  const rows = await query<Record<string, unknown>>(
    `select v.id, v.member_id, v.status, v.modality, v.outcome, v.started_at, v.ended_at, v.host_id, v.note_id, e.title, e.start_at, e.staff_id, m.first_name, m.last_name, m.number as member_number,
            n.number as note_number, n.status as note_status, hu.name as host_name, su.name as staff_name,
            (select count(*)::int from visit_seat s where s.visit_id = v.id and s.admitted_at is not null) as attendees
       from video_visit v join o_calendar_event e on e.id = v.event_id left join o_member m on m.id = v.member_id left join o_note n on n.id = v.note_id and n.deleted_at is null
       left join "user" hu on hu.id = v.host_id left join "user" su on su.id = e.staff_id
      where ${where.join(' and ')} order by coalesce(v.started_at, e.start_at) desc limit 300`, params);
  // Only members this person may open are listed; the engine applies the same access rules as the chart.
  const ids = [...new Set(rows.map((r) => r.member_id).filter(Boolean))] as string[];
  const allowed = ids.length ? await visibleIds(ctx, 'member', ids) : new Set<string>();
  const seats = rows.length ? await query<SeatRow>(`select * from visit_seat where visit_id = any($1::uuid[])`, [rows.map((r) => r.id)]) : [];
  const at = now();
  return {
    outcomes: Object.entries(OUTCOMES).map(([value, label]) => ({ value, label })),
    sessions: rows.filter((r) => !r.member_id || allowed.has(String(r.member_id))).map((r) => {
      const mine = seats.filter((s) => s.visit_id === r.id);
      return {
        id: r.id, title: r.title, scheduled: r.start_at, started_at: r.started_at, ended_at: r.ended_at, status: r.status, modality: r.modality, outcome: r.outcome, outcome_label: r.outcome ? OUTCOMES[r.outcome as Outcome] : null,
        member: r.member_id ? { id: r.member_id, name: `${String(r.first_name ?? '')} ${String(r.last_name ?? '')}`.trim(), number: r.member_number } : null,
        staff: (r.host_name as string) ?? (r.staff_name as string) ?? null, attendees: r.attendees, minutes: timeTogether(mine, r.ended_at ? new Date(String(r.ended_at)) : null, r.ended_at ? new Date(String(r.ended_at)) : at).minutes,
        note: r.note_id && r.note_number ? { id: r.note_id, number: r.note_number, status: r.note_status } : null,
      };
    }),
  };
}

/** A host asks another staff member (a provider, a supervisor) to join this visit. They are told, and wait to be let in like anyone else. */
export async function inviteStaff(ctx: Ctx, id: string, userId: string): Promise<{ invited: string }> {
  const { visit } = await hostVisit(ctx, id);
  if (visit.status === 'ended') throw badRequest('This visit has ended.');
  const [person] = await query<{ name: string }>(`select u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [ctx.agency.id, userId]);
  if (!person) throw badRequest('Select a user in this agency.');
  if (userId === ctx.user.id) throw badRequest('You are already in this visit.');
  await query(`insert into visit_staff_invite (visit_id, agency_id, user_id, invited_by, invited_at) values ($1,$2,$3,$4,$5) on conflict (visit_id, user_id) do update set invited_by = excluded.invited_by, invited_at = excluded.invited_at`, [visit.id, ctx.agency.id, userId, ctx.user.id, now()]);
  const { notify } = await import('../messaging/notify.js');
  // The notice names no member: it says who asked and opens the visit.
  await notify(ctx.agency.id, userId, { title: `${ctx.user.name} asked you to join a video visit`, body: 'Open the visit to join. You wait to be let in.', link: `/visits/${visit.id}` });
  await writeLog(visit, { kind: 'staff_invited', label: ctx.user.name, userId: ctx.user.id, detail: { invited: person.name } });
  return { invited: person.name };
}

// ---------- Recording and transcript, in service of the note ----------

const MAX_RECORDING = 18 * 1024 * 1024;

/** Saves the sound recording the host's browser made. The consents come from the visit log, not from the browser. */
export async function saveRecording(ctx: Ctx, id: string, input: { audio: Buffer; mime: string; seconds: number | null; startedAt: string | null }) {
  const { visit } = await hostVisit(ctx, id);
  const { visitSettings } = await import('./settings.js');
  if (!visitSettings(ctx.agency).features.recording) throw forbidden('Recording is turned off for this agency.');
  if (!input.audio.length) throw badRequest('The recording is empty.');
  if (input.audio.length > MAX_RECORDING) throw badRequest('The recording is too large to save. Record in shorter parts.');
  if (!/^audio\/(webm|ogg|mp4)/.test(input.mime)) throw badRequest('Only a sound recording can be saved.');
  // Proof of consent: the newest "recording started" entry of this visit lists who agreed and when.
  const [started] = await query<{ detail: { consents?: unknown[] } | null }>(`select detail from visit_log where visit_id = $1 and kind = 'recording_started' order by at desc, id desc limit 1`, [visit.id]);
  if (!started?.detail?.consents?.length) throw badRequest('No recording with everyone’s consent was started in this visit, so nothing can be saved.');
  const [row] = await query<{ id: string }>(
    `insert into visit_recording (visit_id, agency_id, mime, bytes, size, seconds, started_at, recorded_by, recorded_by_name, consents, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
    [visit.id, ctx.agency.id, input.mime.slice(0, 60), input.audio, input.audio.length, input.seconds, input.startedAt, ctx.user.id, ctx.user.name, JSON.stringify(started.detail.consents), now()]);
  await writeLog(visit, { kind: 'recording_saved', label: ctx.user.name, userId: ctx.user.id, detail: { seconds: input.seconds } });
  return { id: row!.id };
}

const recordingOut = (r: Record<string, unknown>) => ({ id: r.id, seconds: r.seconds, size: r.size, started_at: r.started_at, recorded_by: r.recorded_by_name, consents: r.consents ?? [], created_at: r.created_at, transcript_status: r.transcript_status ?? null, transcript_error: r.transcript_error ?? null, transcript: r.transcript ?? null, transcript_source: r.transcript_source ?? null, transcribed_at: r.transcribed_at ?? null });

export async function recordings(ctx: Ctx, id: string) {
  const { visit } = await staffVisit(ctx, id);
  const { visitSettings } = await import('./settings.js');
  const { speechStatus } = await import('./speech.js');
  const settings = visitSettings(ctx.agency);
  const rows = await query<Record<string, unknown>>(`select id, seconds, size, started_at, recorded_by_name, consents, created_at, transcript, transcript_source, transcribed_at, transcript_status, transcript_error from visit_recording where visit_id = $1 and deleted_at is null order by created_at`, [visit.id]);
  return { enabled: settings.features.recording, speech: speechStatus(ctx.agency, settings), recordings: rows.map(recordingOut) };
}

export async function recordingAudio(ctx: Ctx, id: string, recordingId: string): Promise<{ mime: string; bytes: Buffer }> {
  const { visit } = await staffVisit(ctx, id);
  const [r] = await query<{ mime: string; bytes: Buffer }>(`select mime, bytes from visit_recording where id = $1 and visit_id = $2 and deleted_at is null`, [recordingId, visit.id]);
  if (!r) throw badRequest('That recording is not available.');
  const { audit } = await import('../../platform/audit.js');
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'visit.recording_played', object: 'calendar_event', recordId: visit.event_id, recordLabel: 'Video visit', summary: 'Played the visit recording', ip: ctx.ip, userAgent: ctx.userAgent });
  return r;
}

/** Makes the transcript of one recording with the speech-to-text service this agency may use. */
export async function transcribe(ctx: Ctx, id: string, recordingId: string) {
  const { visit } = await hostVisit(ctx, id);
  const { visitSettings } = await import('./settings.js');
  const { speechAdapter } = await import('./speech.js');
  const adapter = speechAdapter(ctx.agency, visitSettings(ctx.agency));
  if (!adapter) throw badRequest('No speech-to-text service is connected, so a transcript cannot be made.');
  const [r] = await query<{ mime: string; bytes: Buffer; seconds: number | null }>(`select mime, bytes, seconds from visit_recording where id = $1 and visit_id = $2 and deleted_at is null`, [recordingId, visit.id]);
  if (!r) throw badRequest('That recording is not available.');
  // A long recording takes minutes on a small GPU, so the work goes on after this answer; the screen asks again.
  const [claimed] = await query<{ id: string }>(`update visit_recording set transcript_status = 'running', transcript_error = null where id = $1 and coalesce(transcript_status, '') <> 'running' returning id`, [recordingId]);
  if (!claimed) throw badRequest('A transcript is already being made.');
  const user = { id: ctx.user.id, name: ctx.user.name };
  const work = (async () => {
    try {
      const segments = await adapter.transcribe(r.bytes, r.mime, r.seconds);
      await query(`update visit_recording set transcript = $2, transcript_source = $3, transcribed_at = $4, transcribed_by = $5, transcript_status = 'done' where id = $1 and deleted_at is null`, [recordingId, JSON.stringify(segments), adapter.key, now(), user.id]);
      await writeLog(visit, { kind: 'transcript_made', label: user.name, userId: user.id, detail: { source: adapter.label } });
    } catch (error) {
      await query(`update visit_recording set transcript_status = 'failed', transcript_error = $2 where id = $1`, [recordingId, (error instanceof Error ? error.message : 'The transcript could not be made.').slice(0, 300)]);
    }
  })();
  // The simulator answers at once; a real model may not. Wait briefly so a short recording comes back finished.
  await Promise.race([work, new Promise((resolve) => setTimeout(resolve, adapter.test ? 5000 : 1500))]);
  return recordings(ctx, id);
}

/** What was said during the visit, from live captions (kept only while the visit was being recorded). */
export async function liveTranscript(ctx: Ctx, id: string) {
  const { visit } = await staffVisit(ctx, id);
  const lines = await query<{ id: string; at: Date; speaker: string; role: string | null; language: string | null; text: string }>(`select id, at, speaker, role, language, text from visit_caption where visit_id = $1 order by at, id limit 5000`, [visit.id]);
  return { lines };
}

/** Adds the live transcript to the visit note's narrative, under a heading that says a machine wrote it. The note must be a draft. */
export async function liveTranscriptToNote(ctx: Ctx, id: string) {
  const { lines } = await liveTranscript(ctx, id);
  if (!lines.length) throw badRequest('This visit has no live transcript.');
  const note = await startVisitNote(ctx, id);
  if (note.status !== 'draft') throw badRequest('The note is signed. Add an amendment in the note instead.');
  const { saveDraft } = await import('../clinical/notes.js');
  const [current] = await query<{ narrative: string | null }>(`select narrative from o_note where id = $1`, [note.id]);
  const block = `Live transcript (machine-made, check before signing)\n${lines.map((l) => `${l.speaker}: ${l.text}`).join('\n')}`;
  await saveDraft(ctx, note.id, { narrative: [current?.narrative?.trim(), block].filter(Boolean).join('\n\n').slice(0, 60000) });
  return note;
}

/** Removes the live transcript of a visit. The log keeps that it existed and who removed it. */
export async function deleteLiveTranscript(ctx: Ctx, id: string, reason: string) {
  const { visit } = await hostVisit(ctx, id);
  if (!reason.trim()) throw badRequest('Reason is required.');
  const gone = await query(`delete from visit_caption where visit_id = $1 returning id`, [visit.id]);
  if (gone.length) await writeLog(visit, { kind: 'live_transcript_deleted', label: ctx.user.name, userId: ctx.user.id, detail: { lines: gone.length, reason: reason.trim().slice(0, 300) } });
  return liveTranscript(ctx, id);
}

/** Adds the transcript to the visit note's narrative, under a heading that says where it came from. The note must be a draft. */
export async function transcriptToNote(ctx: Ctx, id: string, recordingId: string) {
  const { visit } = await staffVisit(ctx, id);
  const [r] = await query<{ transcript: Array<{ speaker: string; text: string }> | null; transcript_source: string | null }>(`select transcript, transcript_source from visit_recording where id = $1 and visit_id = $2 and deleted_at is null`, [recordingId, visit.id]);
  if (!r?.transcript?.length) throw badRequest('This recording has no transcript yet.');
  const note = await startVisitNote(ctx, id);
  if (note.status !== 'draft') throw badRequest('The note is signed. Add an amendment in the note instead.');
  const { saveDraft } = await import('../clinical/notes.js');
  const [current] = await query<{ narrative: string | null }>(`select narrative from o_note where id = $1`, [note.id]);
  const heading = r.transcript_source === 'simulator' ? 'Transcript (simulated, not from the recording)' : 'Transcript (machine-made, check against the recording)';
  const block = `${heading}\n${r.transcript.map((s) => (s.speaker ? `${s.speaker}: ${s.text}` : s.text)).join('\n')}`;
  await saveDraft(ctx, note.id, { narrative: [current?.narrative?.trim(), block].filter(Boolean).join('\n\n').slice(0, 60000) });
  return note;
}

/** Deletes a recording (the sound and its transcript). The fact that it existed and who deleted it stays in the log. */
export async function deleteRecording(ctx: Ctx, id: string, recordingId: string, reason: string) {
  const { visit } = await hostVisit(ctx, id);
  if (!reason.trim()) throw badRequest('Reason is required.');
  const done = await query(`update visit_recording set deleted_at = $3, deleted_by = $4, delete_reason = $5, bytes = ''::bytea, transcript = null where id = $1 and visit_id = $2 and deleted_at is null returning id`, [recordingId, visit.id, now(), ctx.user.id, reason.trim().slice(0, 300)]);
  if (!done.length) throw badRequest('That recording is not available.');
  await writeLog(visit, { kind: 'recording_deleted', label: ctx.user.name, userId: ctx.user.id, detail: { reason: reason.trim().slice(0, 300) } });
  return recordings(ctx, id);
}
