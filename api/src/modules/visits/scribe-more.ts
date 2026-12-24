// Beside the draft of a session: notes that staff dictate, a summary the member can read, the brief before a session, and the figures about both.
// Precedents: Dragon Medical One (dictation into the chart), Abridge (patient summary beside the note), Epic's "since last visit" view.
// Requirements: docs/requirements, TELE-105, 118, 120, 121, 125, 254.
import { active, covers, heldAbout, sayHeld } from '../../platform/holds.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { addDays, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { getRecord } from '../../platform/engine.js';
import { closedToAi, generate, readerOf } from '../ai/generate.js';
import { memberFor, newNumbers, notesOf, planOf } from '../ai/write.js';
import { processor } from '../assistant/provider.js';
import { askerOf, byHand, dictationStops, openBytes, openJson, sealBytes, sealJson, sessionOf, tagsOf, type Stop } from './capture.js';
import { contentOf, draftFromDictation, draftTemplates, factsFor, openFor, passagesOf, shownDraft, thin, trail, wishesOf, type DraftRow } from './scribe.js';
import { passagesFrom, SCRIBE_VERSION, writeDraft, type Content, type Look } from './scribe-write.js';
import { hostVisit, writeLog, type VisitRow } from './service.js';
import { visitSettings } from './settings.js';
import { speechAdapter, type Segment } from './speech.js';

const DAY = 86_400_000;

// ---------- Dictation ----------

interface Dictation { id: string; agency_id: string; owner_id: string; owner_name: string; member_id: string | null; visit_id: string | null; name: string; mime: string; size: number; seconds: number | null; status: 'listening' | 'waiting' | 'failed' | 'used'; problem: string | null; simulated: boolean; made_at: Date; matched_at: Date | null }
const COLUMNS = `id, agency_id, owner_id, owner_name, member_id, visit_id, name, mime, size, seconds, status, problem, simulated, made_at, matched_at`;
/** Whether this person can dictate at all: the menu leaves the page out when not. */
export const dictationOff = async (ctx: Ctx): Promise<boolean> => (await stopsFor(ctx, null)).length > 0;
const stopsFor = async (ctx: Ctx, memberId: string | null): Promise<Stop[]> => (ctx.can('note.create') ? dictationStops(ctx.agency, memberId, await askerOf(ctx.agency.id, ctx.user.id)) : [{ key: 'role', text: 'Your role does not allow you to write notes.' }]);
async function mine(ctx: Ctx, id: string): Promise<Dictation> { const [d] = await query<Dictation>(`select ${COLUMNS} from visit_dictation where id = $1 and agency_id = $2 and owner_id = $3 and deleted_at is null`, [id, ctx.agency.id, ctx.user.id]); if (!d) throw notFound('Dictation'); if (d.member_id) await getRecord(ctx, 'member', d.member_id, { audit: false }); return d; }
const wordsFor = async (d: Pick<Dictation, 'id' | 'agency_id'>): Promise<Segment[]> => { const [r] = await query<{ words: Buffer | null }>(`select words from visit_dictation where id = $1`, [d.id]); return r?.words ? openJson<Segment[]>(d.agency_id, r.words) : []; };
const listening = new Map<string, Promise<void>>();
export const heard = () => Promise.allSettled([...listening.values()]);

/** Sound that staff spoke after a session, or a file they had already. It waits for its member when none is chosen yet. */
export async function addDictation(ctx: Ctx, i: { name: string; mime: string; audio: Buffer; seconds: number | null; memberId: string | null; visitId: string | null; template?: string | null }) {
  if (!i.audio.length) throw badRequest('The file is empty.'); if (!/^(audio|video)\//.test(i.mime)) throw badRequest('Select an audio file, such as MP3, M4A, or WAV.');
  let member = i.memberId; if (i.visitId) { const { visit } = await hostVisit(ctx, i.visitId); if ((await sessionOf(visit)).members.length > 1) throw badRequest('Dictate a group session as one file for each member.'); member = visit.member_id; } if (member) await getRecord(ctx, 'member', member, { audit: false });
  const stop = (await stopsFor(ctx, member))[0]; if (stop) throw conflict(byHand(stop.text));
  const [d] = await query<Dictation>(`insert into visit_dictation (agency_id, owner_id, owner_name, member_id, visit_id, name, mime, size, seconds, sealed, status, made_at, matched_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'listening',$11,$12) returning ${COLUMNS}`,
    [ctx.agency.id, ctx.user.id, ctx.user.name, member, i.visitId, i.name.trim().slice(0, 160) || 'Dictation', i.mime.slice(0, 80), i.audio.length, i.seconds, await sealBytes(ctx.agency.id, i.audio), now(), member ? now() : null]);
  await listen(ctx, d!, i.template); return oneDictation(ctx, d!.id);
}
async function listen(ctx: Ctx, d: Dictation, template?: string | null): Promise<void> {
  const work = (async () => {
    try {
      const settings = visitSettings(ctx.agency); const adapter = speechAdapter(ctx.agency, settings); if (!adapter) throw new HttpError(409, 'speech', 'No speech-to-text service is connected.');
      const [r] = await query<{ sealed: Buffer }>(`select sealed from visit_dictation where id = $1`, [d.id]); const made = await adapter.transcribe(await openBytes(d.agency_id, r!.sealed), d.mime, d.seconds, { vocabulary: settings.capture.vocabulary, language: settings.speechLanguage });
      const words: Segment[] = made.map((s) => ({ ...s, speaker: s.speaker === 'Simulator' ? s.speaker : d.owner_name, role: s.speaker === 'Simulator' ? null : 'host' })); if (!passagesFrom([{ recording: null, segments: words }]).length) throw new HttpError(409, 'no_speech', thin([], 0)!);
      const [ok] = await query<Dictation>(`update visit_dictation set words = $2, status = 'waiting', problem = null, simulated = $3 where id = $1 and deleted_at is null returning ${COLUMNS}`, [d.id, await sealJson(d.agency_id, words), adapter.test]); if (ok?.member_id) await write(ctx, ok, template);
    } catch (e) { if (!(e instanceof HttpError)) console.error('Dictation:', e); await query(`update visit_dictation set status = 'failed', problem = $2 where id = $1`, [d.id, e instanceof HttpError ? e.message : 'The audio couldn’t be transcribed. It’s saved. Try again, or write the note by hand.']); }
  })().finally(() => listening.delete(d.id)); listening.set(d.id, work); await Promise.race([work, new Promise((r) => setTimeout(r, 1500))]);
}
async function write(ctx: Ctx, d: Dictation, template?: string | null, look: Partial<Look> = {}): Promise<void> {
  const visit = d.visit_id ? (await hostVisit(ctx, d.visit_id)).visit : null; const words = await wordsFor(d);
  await draftFromDictation(ctx, { dictation: d.id, visit, member: d.member_id!, template, ...look, words: async () => ({ passages: passagesFrom([{ recording: null, segments: words }]), simulated: d.simulated, seconds: d.seconds ?? 0 }) }); await query(`update visit_dictation set status = 'used' where id = $1`, [d.id]);
}
export async function matchDictation(ctx: Ctx, id: string, i: { member_id: string; template_form_id?: string | null } & Partial<Look>) {
  const d = await mine(ctx, id); await getRecord(ctx, 'member', i.member_id, { audit: false }); if (d.status === 'listening') throw conflict('The transcription is still in progress.'); if (d.visit_id && d.member_id !== i.member_id) throw conflict('This dictation belongs to a session of another member.');
  if ((await query(`select 1 from visit_scribe where dictation_id = $1 and status = 'approved'`, [d.id])).length) throw conflict('The note from this dictation is already approved.'); const stop = (await stopsFor(ctx, i.member_id))[0]; if (stop) throw conflict(byHand(stop.text)); if (!(await wordsFor(d)).length) throw conflict('There is no transcript yet. Retry the transcription first.');
  const [m] = await query<Dictation>(`update visit_dictation set member_id = $2, matched_at = $3 where id = $1 returning ${COLUMNS}`, [d.id, i.member_id, now()]); await write(ctx, m!, i.template_form_id, i); return oneDictation(ctx, d.id);
}
export async function retryDictation(ctx: Ctx, id: string) { const d = await mine(ctx, id); const stop = (await stopsFor(ctx, d.member_id))[0]; if (stop) throw conflict(stop.text); const [ok] = await query<Dictation>(`update visit_dictation set status = 'listening', problem = null where id = $1 and status = 'failed' returning ${COLUMNS}`, [d.id]); if (!ok) throw conflict('This dictation has already been transcribed.'); await listen(ctx, ok); return oneDictation(ctx, d.id); }
export async function dictationSound(ctx: Ctx, id: string): Promise<{ mime: string; bytes: Buffer }> { const d = await mine(ctx, id); const [r] = await query<{ sealed: Buffer | null }>(`select sealed from visit_dictation where id = $1`, [d.id]); if (!r?.sealed) throw notFound('Sound'); return { mime: d.mime, bytes: await openBytes(d.agency_id, r.sealed) }; }
export async function dropDictation(ctx: Ctx, id: string) {
  const d = await mine(ctx, id); const holds = await heldAbout(ctx.agency.id, { memberId: d.member_id, day: d.made_at }); if (holds.length) throw conflict(sayHeld(ctx, holds));
  await query(`update visit_dictation set sealed = null, words = null, deleted_at = $2 where id = $1`, [d.id, now()]); await query(`update visit_scribe set status = 'rejected', sealed = null, decided_at = $2 where dictation_id = $1 and status in ('ready', 'making', 'failed')`, [d.id, now()]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'visit.dictation_deleted', object: d.member_id ? 'member' : null, recordId: d.member_id, summary: 'Deleted a dictation', ip: ctx.ip, userAgent: ctx.userAgent }); return { ok: true };
}
const memberName = async (ctx: Ctx, id: string | null) => (id ? (await query<{ name: string }>(`select trim(coalesce(nullif(preferred_name, ''), first_name) || ' ' || last_name) as name from o_member where id = $1 and agency_id = $2`, [id, ctx.agency.id]))[0]?.name ?? null : null);
const draftFor = async (ctx: Ctx, dictation: string) => (await query<DraftRow>(`select * from visit_scribe where dictation_id = $1 and agency_id = $2 and owner_id = $3 and kind = 'note' and status <> 'replaced' order by created_at desc limit 1`, [dictation, ctx.agency.id, ctx.user.id]))[0] ?? null;
export async function oneDictation(ctx: Ctx, id: string) {
  const d = await mine(ctx, id); const row = await draftFor(ctx, d.id); const words = await wordsFor(d);
  return { id: d.id, name: d.name, seconds: d.seconds, status: d.status, problem: d.problem, simulated: d.simulated, made_at: d.made_at, visit_id: d.visit_id, member: d.member_id ? { id: d.member_id, name: await memberName(ctx, d.member_id) } : null, words: passagesFrom([{ recording: null, segments: words }]), draft: row ? await shownDraft(ctx, row) : null, templates: await draftTemplates(ctx), wishes: wishesOf(ctx), reasons: visitSettings(ctx.agency).scribe.reasons };
}
/** The person's own dictations: those that wait for a member first. */
export async function myDictations(ctx: Ctx) {
  const rows = await query<Dictation & { draft: string | null; note_id: string | null; member: string | null }>(`select d.id, d.name, d.seconds, d.status, d.problem, d.made_at, d.visit_id, d.member_id, s.status as draft, s.note_id, trim(coalesce(nullif(m.preferred_name, ''), m.first_name) || ' ' || m.last_name) as member
    from visit_dictation d left join o_member m on m.id = d.member_id left join lateral (select status, note_id from visit_scribe s where s.dictation_id = d.id and s.status <> 'replaced' order by created_at desc limit 1) s on true where d.agency_id = $1 and d.owner_id = $2 and d.deleted_at is null order by (d.member_id is null) desc, d.made_at desc limit 200`, [ctx.agency.id, ctx.user.id]);
  return { stops: await stopsFor(ctx, null), templates: await draftTemplates(ctx), dictations: rows, waiting: rows.filter((r) => !r.member_id && r.status !== 'failed').length };
}
/** The sound is kept as long as an unapproved draft. Its text goes with it once the note is written. */
export async function tendDictations(): Promise<void> {
  for (const a of await query<{ agency_id: string; settings: Record<string, unknown> }>(`select distinct d.agency_id, a.settings from visit_dictation d join agency a on a.id = d.agency_id where d.deleted_at is null`)) {
    const days = visitSettings({ settings: a.settings } as never).capture.draftDays;
    await query(`update visit_dictation d set sealed = null, words = null, deleted_at = $2 where d.agency_id = $1 and d.deleted_at is null and d.made_at < $3 and not exists (select 1 from visit_scribe s where s.dictation_id = d.id and s.status = 'ready') and not exists (select 1 from o_legal_hold h where h.agency_id = d.agency_id and ${active('h')} and ${covers('h', { members: 'array_remove(array[d.member_id::text], null)', episode: 'null::text', days: 'array[agency_day(d.agency_id, d.made_at)]' })})`, [a.agency_id, now(), new Date(now().getTime() - days * DAY)]);
  }
  await query(`update visit_dictation set status = 'failed', problem = 'This was interrupted. Try again.' where status = 'listening' and made_at < $1::timestamptz - interval '30 minutes'`, [now()]);
}

// ---------- A summary for the member ----------

const mayReview = (ctx: Ctx) => visitSettings(ctx.agency).scribe.spanishReviewers.includes(ctx.user.id);
async function summaryRow(ctx: Ctx, id: string): Promise<DraftRow> {
  const [d] = await query<DraftRow>(`select * from visit_scribe where id = $1 and agency_id = $2 and kind = 'summary'`, [id, ctx.agency.id]); if (!d || (d.owner_id !== ctx.user.id && !(d.options.language === 'es' && mayReview(ctx)))) throw notFound('Summary'); await getRecord(ctx, 'member', d.member_id!, { audit: false }); return d;
}
async function keepSummary(ctx: Ctx, visit: VisitRow, language: 'en' | 'es', content: Content) {
  await query(`update visit_scribe set status = 'replaced', sealed = null where visit_id = $1 and kind = 'summary' and status in ('ready', 'approved') and sent_at is null and (options->>'language' = $2 or $2 = 'en')`, [visit.id, language]); const days = visitSettings(ctx.agency).capture.draftDays;
  const [d] = await query<DraftRow>(`insert into visit_scribe (agency_id, visit_id, owner_id, owner_role, member_id, kind, status, options, sealed, model, config, created_at, made_at, session_ended_at, expires_at) values ($1,$2,$3,$4,$5,'summary','ready',$6,$7,$8,$9,$10,$10,$11,$12) returning *`, [ctx.agency.id, visit.id, visit.host_id ?? ctx.user.id, ctx.role.key, visit.member_id, JSON.stringify({ language }), await sealJson(ctx.agency.id, content), processor().model, SCRIBE_VERSION, now(), visit.ended_at, new Date(now().getTime() + days * DAY)]); return d!;
}
/** What was talked about and what happens next, in plain English, for the member. Only staff see it until somebody approves and sends it. */
export const makeSummary = (ctx: Ctx, visitId: string) => closedToAi(() => makeSummaryClosed(ctx, visitId));
async function makeSummaryClosed(ctx: Ctx, visitId: string) {
  const { visit } = await hostVisit(ctx, visitId); if (!visitSettings(ctx.agency).scribe.memberSummary) throw conflict('Your agency has not turned on summaries for members.'); const stop = (await openFor(ctx, visit))[0]; if (stop) throw conflict(stop.text); if ((await sessionOf(visit)).members.length !== 1) throw conflict('Summaries are only for one-member sessions.');
  const reader = readerOf(ctx); const { passages, simulated, seconds } = await passagesOf(visit); const problem = thin(passages, seconds); if (problem) throw conflict(problem); const f = await factsFor(reader, visit.member_id, {});
  const a = await writeDraft(reader, { passages, sections: [{ key: 'summary', label: 'Summary for the member', own: false }], look: { length: 'brief', style: 'narrative', person: 'third' }, facts: f.facts, goals: [], pronouns: f.pronouns, wishes: null, fields: [], diagnoses: false, dictated: false, hide: [], group: null, forMember: true });
  if (!a.sections[0]!.text.trim()) throw conflict('There is nothing in this session to tell the member. Write it yourself if you want to send something.'); const d = await keepSummary(ctx, visit, 'en', { ...a, passages, people: [], risks: [], steps: [], fields: [], hints: [], simulated }); return shownDraft(ctx, d);
}
/** Spanish starts from the approved English and waits for a reviewer whom the agency named. */
export const summaryInSpanish = (ctx: Ctx, id: string) => closedToAi(() => summaryInSpanishClosed(ctx, id));
async function summaryInSpanishClosed(ctx: Ctx, id: string) {
  const d = await summaryRow(ctx, id); if (d.options.language !== 'en' || d.status !== 'approved') throw conflict('Approve the English summary first.'); const reviewers = visitSettings(ctx.agency).scribe.spanishReviewers; if (!reviewers.length) throw conflict('Your agency hasn’t assigned a reviewer for Spanish summaries.');
  const { visit } = await hostVisit(ctx, d.visit_id!); const text = (await contentOf(d))!.sections[0]!.text; const reader = readerOf(ctx);
  const r = await generate(reader, { kind: 'scribe_summary_es', task: 'Translate this summary into Spanish for the member. Use everyday words and the polite form. Keep names, numbers, dates and times exactly. Add and leave out nothing.', form: '{"text": "the summary in Spanish"}', material: { data: { summary: text }, pronouns: true }, schema: z.object({ text: z.string().trim().min(5).max(6000) }), check: (v) => { const bad = newNumbers(v.text, { text }); return bad.length ? [`These numbers are not in the summary: ${bad.join(', ')}.`] : []; } });
  const row = await keepSummary(ctx, visit, 'es', { passages: [], sections: [{ key: 'summary', label: 'Summary for the member', own: false, items: [{ text: r.text, from: [], flag: null, translated: true }], text: r.text, original: r.text, edited: false }], people: [], risks: [], ignored: [], goals: [], steps: [], fields: [], hints: [], diagnoses: [], simulated: false });
  const { notify } = await import('../messaging/notify.js'); for (const u of reviewers) if (u !== ctx.user.id) await notify(ctx.agency.id, u, { event: 'visit.draft', kind: 'task', title: 'A Spanish summary is ready for your review', body: 'Read it beside the English and approve it.', link: `/visits/${visit.id}?tab=note` }).catch(() => undefined); return shownDraft(ctx, row);
}
export async function approveSummary(ctx: Ctx, id: string, text: string) {
  const d = await summaryRow(ctx, id); if (d.status !== 'ready') throw conflict('This summary was already decided.'); const es = d.options.language === 'es'; if (es && !mayReview(ctx)) throw forbidden('Only a reviewer whom your agency named can approve a summary in Spanish.'); if (!es && d.owner_id !== ctx.user.id) throw forbidden('Only the person who led the session can approve this.'); if (!text.trim()) throw fieldError('text', 'Summary is required.');
  const c = (await contentOf(d))!; const s = c.sections[0]!; s.text = text.trim().slice(0, 6000); s.edited = s.text !== s.original; c.passages = []; s.items = []; await query(`update visit_scribe set status = 'approved', sealed = $2, decided_at = $3, decided_by = $4, decided_by_name = $5, expires_at = null where id = $1 and status = 'ready'`, [d.id, await sealJson(d.agency_id, c), now(), ctx.user.id, ctx.user.name]);
  await trail(ctx, d, 'summary_approved', `Approved a session summary for the member in ${es ? 'Spanish' : 'English'}`); return shownDraft(ctx, await summaryRow(ctx, id));
}
export async function sendSummary(ctx: Ctx, id: string) {
  const d = await summaryRow(ctx, id); if (d.status !== 'approved') throw conflict('Approve the summary first.'); if (d.sent_at) throw conflict('This summary was already sent.'); const text = (await contentOf(d))!.sections[0]!.text; const { toApp } = await import('../messaging/member-app.js'); await toApp(ctx, { object: 'member', id: d.member_id!, memberId: d.member_id! }, text);
  await query(`update visit_scribe set sent_at = $2 where id = $1`, [d.id, now()]); await trail(ctx, d, 'summary_sent', 'Sent a session summary to the member as a secure message'); const { visit } = await hostVisit(ctx, d.visit_id!); await writeLog(visit, { kind: 'summary_sent', label: ctx.user.name, userId: ctx.user.id }); return shownDraft(ctx, await summaryRow(ctx, id));
}
/** Both languages of a session's summary, for its host and for the reviewers. */
export async function summaries(ctx: Ctx, visitId: string) { const rows = await query<DraftRow>(`select * from visit_scribe where visit_id = $1 and agency_id = $2 and kind = 'summary' and status in ('ready', 'approved') order by options->>'language'`, [visitId, ctx.agency.id]); const out = []; for (const d of rows) if (d.owner_id === ctx.user.id || mayReview(ctx)) out.push({ language: d.options.language ?? 'en', ...(await shownDraft(ctx, await summaryRow(ctx, d.id))) }); return { on: visitSettings(ctx.agency).scribe.memberSummary, reviewer: mayReview(ctx), reviewers: visitSettings(ctx.agency).scribe.spanishReviewers.length, summaries: out }; }

// ---------- Before a session ----------

const Brief = z.object({ last_time: z.array(z.object({ text: z.string().trim().min(3).max(300), source: z.string().max(6) })).max(5), ask_today: z.array(z.object({ text: z.string().trim().min(3).max(240), source: z.string().max(6) })).max(5) });
/** Written when it is opened, from what this person may read. It is shown once and kept nowhere. */
export const sessionBrief = (ctx: Ctx, memberId: string) => closedToAi(() => sessionBriefClosed(ctx, memberId));
async function sessionBriefClosed(ctx: Ctx, memberId: string) {
  const reader = readerOf(ctx); await getRecord(ctx, 'member', memberId); const { member, pronouns } = await memberFor(reader, memberId); const [m] = await query<{ id: string; safety_hold: boolean | null; is_minor_consent: boolean | null; date_of_birth: unknown }>(`select id, safety_hold, is_minor_consent, date_of_birth from o_member where id = $1 and agency_id = $2`, [memberId, ctx.agency.id]);
  const closed = (await tagsOf(ctx.agency.id, [m!], null, null)).filter((t) => !visitSettings(ctx.agency).capture.tags[t]?.ai); if (closed.length) throw conflict('AI can’t be used for this member. Review the last note in the chart.');
  const notes = await notesOf(reader, memberId, { limit: 3 }); const goals = await planOf(reader, memberId); const tasks = ctx.can('task.view') ? await query<{ id: string; subject: string; due: string | null }>(`select id::text, subject, to_char(due_date, 'YYYY-MM-DD') as due from o_task where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(cardinality(episode_tags), 0) = 0 and status in ('open', 'in_progress', 'waiting') order by due_date nulls last limit 8`, [ctx.agency.id, memberId]) : [];
  const from = new Map<string, { label: string; to: string }>(); notes.forEach((n, k) => from.set(`N${k + 1}`, { label: 'Note', to: `/notes/${n.id}` })); goals.forEach((_g, k) => from.set(`G${k + 1}`, { label: 'Care plan', to: `/o/member/${memberId}?tab=care-plan` })); tasks.forEach((t, k) => from.set(`T${k + 1}`, { label: 'Task', to: `/o/task/${t.id}` })); if (!from.size) return { items: [], ask: [], made_at: now() };
  const data = { member, last_notes_newest_first: notes.map(({ id: _i, ...n }, k) => ({ source: `N${k + 1}`, ...n })), care_plan: goals.map((g, k) => ({ source: `G${k + 1}`, ...g })), open_tasks: tasks.map((t, k) => ({ source: `T${k + 1}`, subject: t.subject, due: t.due })) };
  const r = await generate(reader, { kind: 'session_brief', material: { data, pronouns }, schema: Brief, form: '{"last_time": [{"text": "one short sentence", "source": "N1"}], "ask_today": [{"text": "one short question or thing to check", "source": "G1"}]}', task: 'Prepare a staff member for a session with this member, to be read in half a minute. Say what happened at the last contacts and what is still open, then what to ask today because of it. Name the source of each line.', check: (v) => { const all = [...v.last_time, ...v.ask_today]; const bad = newNumbers(all.map((x) => x.text).join(' '), data); return [...(all.some((x) => !from.has(x.source)) ? [`Use only these sources: ${[...from.keys()].join(', ')}.`] : []), ...(bad.length ? [`These numbers are not in the data: ${bad.join(', ')}.`] : [])]; } });
  const shown = (x: { text: string; source: string }) => ({ text: x.text, source: from.get(x.source)! }); return { items: r.last_time.map(shown), ask: r.ask_today.map(shown), made_at: now() };
}

// ---------- Figures ----------

/** How telehealth and note drafts are used. Counts and times only: nobody is named. */
export async function useReport(ctx: Ctx, i: { from?: string | null; to?: string | null }) {
  const to = i.to ?? dayIn(ctx.agency.timezone, now()); const from = i.from ?? addDays(to, -29); if (from > to) throw fieldError('from', 'The first day is after the last day.'); const p = [ctx.agency.id, from, to, ctx.agency.timezone]; const between = (c: string) => `(${c} at time zone $4)::date between $2::date and $3::date`;
  const [visits, wait, trouble, drafts, reasons, signed] = await Promise.all([
    query<{ place: string; outcome: string | null; n: number }>(`select coalesce(v.place, 'video') as place, v.outcome, count(*)::int as n from video_visit v where v.agency_id = $1 and v.started_at is not null and ${between('v.started_at')} group by 1, 2`, p),
    query<{ seconds: number | null; n: number }>(`select avg(extract(epoch from s.admitted_at - s.joined_at))::float8 as seconds, count(*)::int as n from visit_seat s where s.agency_id = $1 and s.user_id is null and s.admitted_at is not null and ${between('s.joined_at')}`, p),
    query<{ dropped: number; fallback: number }>(`select count(distinct l.visit_id) filter (where l.kind = 'not_back')::int as dropped, count(distinct l.visit_id) filter (where l.kind = 'fallback')::int as fallback from visit_log l join video_visit v on v.id = l.visit_id where v.agency_id = $1 and ${between('l.at')}`, p),
    query<{ role: string | null; note_type: string | null; result: string; n: number; good: number; bad: number }>(`select r.name as role, coalesce(n.type, s.note_type) as note_type, case when s.status = 'approved' then coalesce(s.edit_class, 'unchanged') else s.status end as result, count(*)::int as n, count(*) filter (where s.rating = 'good')::int as good, count(*) filter (where s.rating = 'bad')::int as bad
      from visit_scribe s left join role r on r.agency_id = s.agency_id and r.key = s.owner_role left join o_note n on n.id = s.note_id where s.agency_id = $1 and s.kind = 'note' and s.status <> 'replaced' and ${between('s.created_at')} group by 1, 2, 3`, p),
    query<{ reason: string; n: number }>(`select x as reason, count(*)::int as n from visit_scribe s cross join lateral jsonb_array_elements_text(coalesce(s.rating_reasons, '[]'::jsonb)) x where s.agency_id = $1 and ${between('s.created_at')} group by 1 order by 2 desc`, p),
    query<{ minutes: number | null; made: number | null }>(`select percentile_cont(0.5) within group (order by extract(epoch from n.signed_at - s.session_ended_at) / 60) filter (where n.signed_at is not null)::float8 as minutes, percentile_cont(0.5) within group (order by extract(epoch from s.made_at - s.created_at)) filter (where s.made_at is not null)::float8 as made from visit_scribe s left join o_note n on n.id = s.note_id where s.agency_id = $1 and s.kind = 'note' and ${between('s.created_at')}`, p),
  ]);
  const sum = (key: 'place' | 'outcome') => { const m = new Map<string, number>(); for (const v of visits) m.set(v[key] ?? 'not_recorded', (m.get(v[key] ?? 'not_recorded') ?? 0) + v.n); return [...m].map(([k, n]) => ({ key: k, n })).sort((a, b) => b.n - a.n); };
  return { from, to, visits: { total: visits.reduce((n, v) => n + v.n, 0), by_place: sum('place'), by_outcome: sum('outcome'), wait_seconds: wait[0]?.seconds == null ? null : Math.round(wait[0].seconds), waited: wait[0]?.n ?? 0, connection_lost: trouble[0]?.dropped ?? 0, other_way: trouble[0]?.fallback ?? 0 }, drafts: { total: drafts.reduce((n, d) => n + d.n, 0), rows: drafts, reasons, minutes_to_signed: signed[0]?.minutes == null ? null : Math.round(signed[0].minutes), seconds_to_draft: signed[0]?.made == null ? null : Math.round(signed[0].made) } };
}
