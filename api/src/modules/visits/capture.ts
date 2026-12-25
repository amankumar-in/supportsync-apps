// When a session may be recorded, put into words or drafted from, and what happens to it afterwards.
//
// One place answers "may this session be captured": the agency (its onboarding answer, an approved consent form, approved services, its
// switches), the kind of session (program, role, note type), the member (safety hold, sensitive records, who may agree) and the consents.
// Nothing overrides a missing item, and every refusal leaves the way by hand open. Precedents: Abridge and Nuance DAX (consent before
// capture), Epic (Haiku ambient), Zoom for Healthcare (recording question to everyone). Requirements: docs/requirements, TELE-070 to 094.
import { noteTypeFor } from '../scheduling/note-type.js';
import { memberPaused } from '../ai/gate.js';
import { membersOn } from './who.js';
import { randomUUID } from 'node:crypto';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { audit } from '../../platform/audit.js';
import type { SensitiveTag } from '../../platform/sensitive.js';
import { pointsToSigner } from '../documents/who-signs.js';
import { consentInForce, withClosedConsents } from '../clinical/consents.js';
import { ageOn, consentStatus, toDay } from '../clinical/rules.js';
import { allForms, draftAllowed, wordingProblem } from '../consents/forms.js';
import { openFor, sealFor } from '../migration/agency-key.js';
import { processorProblem } from '../platform-console/processors.js';
import { currentAnswers } from '../platform-console/readiness/questionnaire.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import type { VisitRow } from './service.js';
import { CAPTURES, TAGS, visitSettings, type Capture, type KeepRule, type Tag, type VisitSettings } from './settings.js';

/** One thing that stands in the way. `to` is the screen where somebody solves it. */
export interface Stop { key: string; text: string; to?: string | null }
export type Gate = Record<Capture, Stop[]>;
const gate = (): Gate => ({ recording: [], transcription: [], notes: [] });
const day = (agency: Pick<AgencyRow, 'timezone'>, at: Date = now()) => dayIn(agency.timezone, at);

// ---------- The agency ----------

/** What must exist before an agency can turn each one on. A switch, a package or a release flag never replaces a missing item. */
export async function prerequisites(agency: AgencyRow): Promise<Gate> {
  const out = gate(); const settings = visitSettings(agency);
  const answer = (await currentAnswers(agency.id)).get('Q21');
  const all: Stop[] = [];
  if (answer?.value !== 'yes' || !answer.byName?.trim() || !answer.at) all.push({ key: 'answer', text: answer?.value === 'no' ? 'Your agency answered no to recording and AI in the onboarding questionnaire.' : 'The onboarding question about recording and AI is not answered with yes.', to: null });
  // One form asks for both permissions. Its English wording must be ready to give; a draft is enough only where nobody is real.
  const draft = draftAllowed(agency, {}); const forms = (await allForms(agency.id)).filter((f) => !f.state);
  const asks = (type: string) => forms.filter((f) => f.active && (f.consent_type === type || f.questions.some((q) => q.consent_type === type)));
  const formStop = (type: string, what: string): Stop | null => {
    const found = asks(type); if (!found.length) return { key: `form_${type}`, text: `No consent form in use asks for ${what}.`, to: '/admin/consent-forms' };
    const problems = found.map((f) => wordingProblem(f, 'english', draft)); return problems.some((p) => !p) ? null : { key: `form_${type}`, text: problems[0]!, to: '/admin/consent-forms' };
  };
  const recording = formStop('recording', 'recording'); const ai = formStop('ai_assistance', 'AI note-taking');
  out.recording.push(...all, ...(recording ? [recording] : []));
  out.transcription.push(...all, ...(recording ? [recording] : []), ...(ai && ai.text !== recording?.text ? [ai] : []));
  const { speechAdapter } = await import('./speech.js'); const speech = speechAdapter(agency, settings);
  const speechStop = speech ? await processorProblem(agency, 'speech', speech.key) : 'No speech-to-text service is connected.';
  if (speechStop) out.transcription.push({ key: 'speech', text: speechStop, to: null });
  out.notes.push(...out.transcription);
  const { processor, providerReady } = await import('../assistant/provider.js'); const p = processor();
  const aiStop = !providerReady() ? 'No AI service is connected.' : await processorProblem(agency, 'ai', p.name.toLowerCase()) ?? (!isFictionalOnly(agency) && !p.approvedForMemberData ? `The AI service (${p.name}) is not approved for members’ information.` : null);
  if (aiStop) out.notes.push({ key: 'ai', text: aiStop, to: null });
  return out;
}

const NAMES: Record<Capture, string> = { recording: 'Recording', transcription: 'Transcription', notes: 'AI note drafts' };
export async function agencyGate(agency: AgencyRow, settings: VisitSettings): Promise<Gate> {
  const out = await prerequisites(agency); const c = settings.capture;
  const on = { recording: settings.features.recording, transcription: c.transcription, notes: c.notes };
  for (const k of CAPTURES) if (!on[k]) out[k].unshift({ key: 'off', text: `${NAMES[k]} is turned off for this agency.`, to: '/admin/video-visits' });
  if (c.stopped) for (const k of CAPTURES) out[k].unshift({ key: 'stopped', text: `The Privacy Officer stopped recording and AI notes for the whole agency. ${c.stopped.reason}`.trim(), to: null });
  const { switchedOff } = await import('../platform-console/switches.js'); 
  for (const [k, feature] of [['transcription', 'transcripts'], ['notes', 'notes']] as const) { const off = await switchedOff('ai', agency.id, feature); if (off) out[k].unshift({ key: 'switch', text: off.message, to: null }); }
  return out;
}

// ---------- The member ----------

interface Person { id: string; safety_hold: boolean | null; is_minor_consent: boolean | null; date_of_birth: unknown }
/** The sensitive records a session is tied to: the member's own marks, and restricted notes of the visit or its case. */
export async function tagsOf(agencyId: string, members: Person[], episodeId: string | null, noteId: string | null): Promise<Tag[]> {
  const tags = new Set<Tag>();
  if (members.some((m) => m.safety_hold)) tags.add('safety_hold');
  if (members.some((m) => m.is_minor_consent)) tags.add('minor_consent');
  const notes = episodeId || noteId ? await query<{ reason: string | null }>(`select distinct restriction_reason as reason from o_note where agency_id = $1 and deleted_at is null and sensitive is true and (episode_id = $2 or id = $3)`, [agencyId, episodeId, noteId]) : [];
  for (const n of notes) tags.add(n.reason === 'part2' ? 'part2' : n.reason === 'minor_consent' ? 'minor_consent' : n.reason === 'safety' ? 'safety_hold' : 'restricted');
  return [...tags];
}

/** Who may agree for this member. A child or a represented adult is recorded only on their representative's recorded authority and consent. */
async function basisStop(agency: AgencyRow, m: Person, today: string): Promise<Stop | null> {
  const to = `/o/member/${m.id}?tab=consents`;
  const dob = toDay(m.date_of_birth);
  if (!dob) return { key: 'basis', text: 'The member’s date of birth is not on file, so it is not known who may agree to recording.', to: `/o/member/${m.id}` };
  const minor = ageOn(dob, today) < 18;
  if (minor && m.is_minor_consent) return null; // a service the minor may consent to alone; the sensitive mark decides about recording
  const helpers = await query<{ relationship: string | null; is_guardian: boolean | null; may_sign: boolean | null; authority_basis: string | null; authority_verified_on: string | null; valid_until: string | null; revoked_on: string | null }>(
    `select relationship, is_guardian, may_sign, authority_basis, authority_verified_on::text, valid_until::text, revoked_on::text from o_member_contact where agency_id = $1 and member_id = $2 and deleted_at is null`, [agency.id, m.id]);
  const named = helpers.filter((h) => !h.revoked_on || h.revoked_on > today); const live = named.filter((h) => !h.valid_until || h.valid_until >= today);
  if (!minor && !named.some(pointsToSigner)) return null;
  if (!live.some((h) => h.may_sign && h.authority_basis?.trim() && h.authority_verified_on)) return { key: 'basis', text: `${minor ? 'The member is under 18' : 'Somebody on file may decide for the member'}, and no representative with checked authority to sign is on file.`, to: `/o/member/${m.id}?tab=contacts` };
  if (!(await consentInForce(agency.id, m.id, 'recording', today))) return { key: 'basis', text: 'The representative’s consent to recording is not on file.', to };
  return null;
}

/** The member's own answer about AI note-taking: agreed, said no (or took it back), or never asked. */
export async function aiChoice(agency: Pick<AgencyRow, 'id' | 'timezone'>, memberId: string): Promise<{ state: 'agreed' | 'declined' | 'not_asked'; on: string | null }> {
  const rows = await withClosedConsents('ai_assistance', () => query<Record<string, unknown>>(`select * from o_consent where agency_id = $1 and member_id = $2 and type = 'ai_assistance' and deleted_at is null order by coalesce(signed_on, declined_on) desc nulls last, created_at desc`, [agency.id, memberId]));
  const last = rows[0]; if (!last) return { state: 'not_asked', on: null };
  const status = consentStatus(last as never, dayIn(agency.timezone, now()));
  if (['active', 'expiring'].includes(status)) return { state: 'agreed', on: toDay(last.signed_on) };
  return ['declined', 'revoked'].includes(status) ? { state: 'declined', on: toDay(last.declined_on ?? last.revocation_received_on ?? last.revocation_signed_on) } : { state: 'not_asked', on: null };
}

/** Whether the case, the note or the calendar entry of a session has a sensitive tag. Then no AI hears it, writes from it or translates it, whatever was allowed for the member (COMP-175). */
export const sessionTagged = async (visit: SessionRow): Promise<boolean> => (await sessionTags(visit, true)).length > 0;
type SessionRow = Pick<VisitRow, 'agency_id' | 'event_id' | 'episode_id' | 'note_id'>;
/** The sensitive tags of a session, from its case, its note and its calendar entry: what must be open before a person gets the sound or the words of it. With `allNotes` also those of the
 *  other notes of the case. For deciding, never for showing. */
export const sessionTags = (visit: SessionRow, allNotes = false): Promise<SensitiveTag[]> => openTags('ai check', async () => (await query<{ tag: SensitiveTag }>(
  `select distinct unnest(tags) as tag from (select sensitive_tags as tags from o_episode where agency_id = $1 and id = $2 union all select sensitive_tags from o_calendar_event where agency_id = $1 and id = $4
    union all select sensitive_tags from o_note where agency_id = $1 and deleted_at is null and (id = $3 or ($5 and episode_id = $2))) x`, [visit.agency_id, visit.episode_id, visit.note_id, visit.event_id, allNotes])).map((r) => r.tag));
export const AI_CLOSED = 'AI can’t be used for this session. Write the note yourself.';

export interface Session { tagged: boolean; visit: VisitRow; programId: string | null; noteType: string; members: Person[]; tags: Tag[] }
/** What the rules need to know about a session. */
export async function sessionOf(visit: VisitRow): Promise<Session> {
  const noteId = visit.note_id;
  const [row] = await openTags('ai check', () => query<{ program_id: string | null; note_type: string | null; member_ids: string[] | null; roster: unknown; location_type: string | null; is_group: boolean | null; booked_as: string | null }>(
    `select coalesce(n.program_id, e.program_id, p.program_id) as program_id, n.type as note_type, e.member_ids, e.roster, e.location_type, e.is_group, t.note_type as booked_as from o_calendar_event e left join o_appointment_type t on t.id = e.appointment_type_id and t.agency_id = $2 left join o_note n on n.id = $3 and n.agency_id = $2 left join o_episode p on p.id = $4 and p.agency_id = $2 where e.id = $1 and e.agency_id = $2`,
    [visit.event_id, visit.agency_id, noteId, visit.episode_id]));
  const ids = membersOn({ ...row, member_id: visit.member_id }); const closing = await sessionTags(visit);
  const members = ids.length ? await query<Person>(`select id, safety_hold, is_minor_consent, date_of_birth::text as date_of_birth from o_member where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null`, [visit.agency_id, ids]) : [];
  return { tagged: await sessionTagged(visit), visit, programId: row?.program_id ?? null, noteType: row?.note_type ?? noteTypeFor({ note_type: row?.booked_as, is_group: row?.is_group, location_type: visit.place === 'phone' ? 'phone' : row?.location_type }), members, tags: [...new Set([...(await tagsOf(visit.agency_id, members, visit.episode_id, noteId)), ...closing.map((t): Tag => (t === 'part2' || t === 'minor_consent' ? t : 'restricted'))])] };
}

/** Who asks: their role decides about exceptions, and only staff who may see sensitive records read why a session is refused. */
export interface Asker { roleId: string | null; roleKey: string | null; seesTags: boolean }
export async function askerOf(agencyId: string, userId: string | null): Promise<Asker> {
  const [r] = userId ? await query<{ id: string; key: string; permissions: string[] }>(`select r.id, r.key, held_permissions(m.agency_id, m.user_id) as permissions from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [agencyId, userId]) : [];
  return { roleId: r?.id ?? null, roleKey: r?.key ?? null, seesTags: r?.permissions.includes('phi.sensitive') ?? false };
}
/** A reason with what to do instead, said once: some reasons already say it. */
export const byHand = (why: string): string => (/write the note/i.test(why) ? why : `${why} Write the note yourself.`);
const NEUTRAL = 'This session can’t be recorded. Write the note yourself.';

/** What stops a draft from words that staff dictated themselves. Nobody is recorded, so no recording agreement is asked for; the services and the member's no still count. */
export async function dictationStops(agency: AgencyRow, memberId: string | null, who: Asker): Promise<Stop[]> {
  const settings = visitSettings(agency); const out = (await agencyGate(agency, settings)).notes.filter((s) => !s.key.startsWith('form_') && s.key !== 'answer');
  if (who.roleId && settings.capture.except.notes.roles.includes(who.roleId)) out.push({ key: 'role', text: `${NAMES.notes} is turned off for your role.` }); if (!memberId) return out;
  const [m] = await query<Person>(`select id, safety_hold, is_minor_consent, date_of_birth from o_member where id = $1 and agency_id = $2 and deleted_at is null`, [memberId, agency.id]); if (!m) return [{ key: 'member', text: 'That member is not on file.' }];
  const paused = await memberPaused(agency.id, m.id, 'notes'); if (paused) out.push({ key: 'switch', text: paused, to: null });
  if ((await aiChoice(agency, m.id)).state === 'declined') out.push({ key: 'ai_consent', text: 'The member said no to AI note-taking.', to: `/o/member/${m.id}?tab=consents` });
  const closed = (await tagsOf(agency.id, [m], null, null)).filter((t) => { const a = settings.capture.tags[t]; return !a?.ai || (t === 'part2' && !a.lawyer); }); if (closed.length) out.push({ key: 'sensitive', text: who.seesTags ? `The Privacy Officer has not allowed this for: ${closed.map((t) => TAGS[t]).join(', ')}.` : 'AI can’t be used for this member. Write the note yourself.' });
  return out;
}

/** May this session be recorded, transcribed, drafted from? An empty list means yes. */
export async function sessionGate(agency: AgencyRow, visit: VisitRow, who: Asker): Promise<Gate> {
  const settings = visitSettings(agency); const c = settings.capture; const today = day(agency);
  const [out, s] = [await agencyGate(agency, settings), await sessionOf(visit)];
  for (const k of CAPTURES) {
    const x = c.except[k];
    if (s.programId && x.programs.includes(s.programId)) out[k].push({ key: 'program', text: `${NAMES[k]} is turned off for this program.` });
    if (who.roleId && x.roles.includes(who.roleId)) out[k].push({ key: 'role', text: `${NAMES[k]} is turned off for your role.` });
    if (x.noteTypes.includes(s.noteType)) out[k].push({ key: 'note_type', text: `${NAMES[k]} is turned off for this type of note.` });
  }
  // Recording first, then what the AI may do with it.
  const closed = (what: 'recording' | 'ai') => s.tags.filter((t) => { const a = c.tags[t]; return !a?.[what] || (t === 'part2' && what === 'ai' && !a.lawyer); });
  const refuse = (keys: Capture[], tags: Tag[]) => { if (tags.length) for (const k of keys) out[k].push({ key: 'sensitive', text: who.seesTags ? `The Privacy Officer has not allowed this for: ${tags.map((t) => TAGS[t]).join(', ')}.` : NEUTRAL }); };
  refuse(['recording'], closed('recording')); refuse(['transcription', 'notes'], closed('ai'));
  if (s.tagged) for (const k of ['transcription', 'notes'] as const) out[k].push({ key: 'sensitive', text: AI_CLOSED });
  if (!s.members.length) out.recording.push({ key: 'member', text: 'This session has no member.' });
  for (const m of s.members) {
    for (const [k, feature] of [['transcription', 'transcripts'], ['notes', 'notes']] as const) { const paused = await memberPaused(agency.id, m.id, feature); if (paused) out[k].push({ key: 'switch', text: paused, to: null }); }
    const basis = await basisStop(agency, m, today); if (basis) for (const k of CAPTURES) out[k].push(basis);
    const choice = await aiChoice(agency, m.id);
    if (choice.state !== 'agreed') for (const k of ['transcription', 'notes'] as const) out[k].push({ key: 'ai_consent', text: choice.state === 'declined' ? 'The member said no to AI note-taking.' : 'The member’s consent to AI note-taking is not on file.', to: `/o/member/${m.id}?tab=consents` });
  }
  if (visit.private) for (const k of CAPTURES) out[k].push({ key: 'private', text: 'End-to-end encryption is on, so this session can’t be recorded, captioned, or transcribed.' });
  const no = visit.capture_declined;
  if (no) for (const k of CAPTURES) out[k].push({ key: 'declined', text: `${no.name} declined recording, so this session isn’t recorded. Write the note yourself.` });
  // Words come from the recording, and a draft from the words: what stops the first stops the rest.
  const add = (to: Capture, from: Capture) => { for (const stop of out[from]) if (!out[to].some((x) => x.text === stop.text || x.key === stop.key)) out[to].push(stop); };
  add('transcription', 'recording'); add('notes', 'transcription');
  return out;
}

// ---------- One recording, from start to stop ----------

export interface Agreed { name: string; role: string; agreed: boolean; at: string; /** Said aloud and written down by the host. */ spoken?: boolean }
export interface CaptureRow { id: string; visit_id: string; agency_id: string; started_at: Date; ended_at: Date | null; ended_reason: string | null; started_by: string | null; started_by_name: string | null; consents: Agreed[]; pauses: Array<{ from: string; to: string | null; why: string }>; withdrawn: { name: string; at: string; choice: 'keep' | 'delete' | null; by?: string | null } | null }
interface Actor { id: string | null; name: string; device?: string | null; ip?: string | null }
const trail = (visit: VisitRow, who: Actor, action: string, summary: string) => audit({ agencyId: visit.agency_id, userId: who.id, userName: who.name, action: `visit.${action}`, object: 'calendar_event', recordId: visit.event_id, recordLabel: 'Session', summary, ip: who.ip ?? 'visit', userAgent: who.device ?? 'visit' });
const people = (list: Agreed[]) => list.filter((a) => a.agreed).map((a) => `${a.name} (${a.role})`).join(', ');

export async function startCapture(visit: VisitRow, who: Actor, consents: Agreed[]): Promise<string> {
  const id = randomUUID();
  await query(`insert into visit_capture (id, visit_id, agency_id, started_at, started_by, started_by_name, consents) values ($1,$2,$3,$4,$5,$6,$7)`, [id, visit.id, visit.agency_id, now(), who.id, who.name, JSON.stringify(consents)]);
  await trail(visit, who, 'recording_start', `Recording started. Agreed: ${people(consents)}`);
  return id;
}
export const captureOf = (visitId: string, id: string) => query<CaptureRow>(`select * from visit_capture where id = $1 and visit_id = $2`, [id, visitId]).then((r) => r[0] ?? null);
export const capturesOf = (visitId: string) => query<CaptureRow>(`select * from visit_capture where visit_id = $1 order by started_at`, [visitId]);
// A pause and the going on after it can come right behind each other. They are written in the order in which they happened, or the second pause would find the first one still open and be lost, and with it the place of every word after it.
const lines = new Map<string, Promise<unknown>>();
function inOrder<T>(id: string, work: () => Promise<T>): Promise<T> {
  const next = (lines.get(id) ?? Promise.resolve()).catch(() => undefined).then(work); lines.set(id, next);
  const done = () => { if (lines.get(id) === next) lines.delete(id); }; next.then(done, done); return next;
}
export async function pauseCapture(visit: VisitRow, id: string, who: Actor, why: string): Promise<void> {
  const from = now().toISOString();
  await inOrder(id, () => query(`update visit_capture set pauses = pauses || $2::jsonb where id = $1 and ended_at is null and not exists (select 1 from jsonb_array_elements(pauses) p where p->>'to' is null)`, [id, JSON.stringify([{ from, to: null, why }])]));
  await trail(visit, who, 'recording_pause', `Recording paused: ${why}`);
}
const closePause = (q: typeof query, id: string, at: Date) => q(`update visit_capture set pauses = (select coalesce(jsonb_agg(case when p->>'to' is null then p || jsonb_build_object('to', $2::text) else p end order by n), '[]') from jsonb_array_elements(pauses) with ordinality x(p, n)) where id = $1`, [id, at.toISOString()]);
export async function resumeCapture(visit: VisitRow, id: string, who: Actor, consents: Agreed[]): Promise<void> {
  const at = now(); await inOrder(id, () => closePause(query, id, at));
  await query(`update visit_capture set consents = $2 where id = $1`, [id, JSON.stringify(consents)]);
  await trail(visit, who, 'recording_resume', `Recording resumed. Agreed: ${people(consents)}`);
}
export async function stopCapture(visit: VisitRow, id: string, who: Actor, why: string, withdrawn: CaptureRow['withdrawn'] = null): Promise<void> {
  const at = now(); await inOrder(id, () => closePause(query, id, at));
  const done = await query(`update visit_capture set ended_at = $2, ended_reason = $3, withdrawn = coalesce($4, withdrawn) where id = $1 and ended_at is null returning id`, [id, at, why, withdrawn ? JSON.stringify(withdrawn) : null]);
  if (done.length) await trail(visit, who, 'recording_stop', `Recording stopped: ${why}`);
}
/** Where in the sound a moment of the session is, in seconds: time spent paused is not in the file. */
export function secondsIn(run: Pick<CaptureRow, 'started_at' | 'pauses'>, at: Date): number {
  const start = new Date(run.started_at).getTime(); const t = at.getTime(); let ms = t - start;
  for (const p of run.pauses) { const from = new Date(p.from).getTime(); const to = p.to ? new Date(p.to).getTime() : t; if (from < t) ms -= Math.min(to, t) - from; }
  return Math.max(0, ms / 1000);
}

// ---------- Sealed with the agency's own key ----------

export const sealBytes = async (agencyId: string, data: Buffer) => sealFor(agencyId, 'visit', data);
export const openBytes = (agencyId: string, data: Buffer) => openFor(agencyId, 'visit', data);
export const sealJson = (agencyId: string, value: unknown) => sealBytes(agencyId, Buffer.from(JSON.stringify(value)));
export const openJson = async <T>(agencyId: string, data: Buffer): Promise<T> => JSON.parse((await openBytes(agencyId, data)).toString('utf8')) as T;

// ---------- How long it is kept ----------

/** The rule that counts: program and note type, then either of them, then the agency's own; of two equal ones the shorter. */
export function keepRule(rules: KeepRule[], what: KeepRule['what'], program: string | null, noteType: string | null): KeepRule | null {
  const fits = rules.filter((r) => r.what === what && (!r.program || r.program === program) && (!r.noteType || r.noteType === noteType));
  const weight = (r: KeepRule) => (r.program ? 1 : 0) + (r.noteType ? 1 : 0);
  return fits.sort((a, b) => weight(b) - weight(a) || a.days - b.days)[0] ?? null;
}
/** The moment something may be deleted; null while it is kept (no rule, or the note is not signed yet). */
export function dueAt(rule: KeepRule | null, madeAt: Date, signedAt: Date | null): Date | null {
  const from = !rule ? null : rule.from === 'made' ? madeAt : signedAt;
  return from && rule ? new Date(from.getTime() + rule.days * 86_400_000) : null;
}
