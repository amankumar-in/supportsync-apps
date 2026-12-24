// Note drafts from a session: made when the recording is over, read beside the words they rest on, changed by the person, and turned into a note only by
// their own approval. A draft is not part of the record, belongs to its writer alone, and nothing here signs, bills or sends.
// Precedents: Abridge and Nuance DAX (draft with linked evidence), Epic's ambient notes (the clinician reviews, edits and files).
// Requirements: docs/requirements, TELE-103, 106 to 141, 249, 250, 254.
import { query } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, HttpError, ifMissing, notFound } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { fieldError, runAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerNotificationEvent } from '../messaging/notify.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import { closedToAi, readerOf } from '../ai/generate.js';
import { memberFor } from '../ai/write.js';
import { processor } from '../assistant/provider.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import type { FormDefinition } from '../clinical/forms-eval.js';
import { createTask } from '../clinical/common.js';
import { publishedForm } from '../clinical/forms.js';
import { createNote, noteTemplatesFor, saveDraft } from '../clinical/notes.js';
import { askerOf, byHand, capturesOf, openJson, sealJson, sessionGate, sessionOf, type Stop } from './capture.js';
import { startVisitNote, visitFacts } from './care.js';
import { billingOutlook } from '../clinical/note-document.js';
import type { RecordRow } from '../../platform/types.js';
import { linesOf, wordsOf } from './recordings.js';
import { editClass, habitWords, learn, passagesFrom, render, SCRIBE_VERSION, sectionsOf, SPOKEN_FIELDS, writeDraft, type Ask, type Content, type Habits, type Look, type Passage, type Section, type SpokenField } from './scribe-write.js';
import { agencyOf, hostVisit, markSession, refreshVisit, staffVisit, writeLog, type VisitRow } from './service.js';
import { visitSettings } from './settings.js';

const DAY = 86_400_000;
registerNotificationEvent({ key: 'visit.draft', group: 'Video visits', label: 'A note draft of mine is ready or will be deleted soon', defaults: { push: false } });
export interface DraftRow {
  id: string; agency_id: string; visit_id: string | null; dictation_id: string | null; owner_id: string; owner_role: string | null; member_id: string | null; kind: 'note' | 'summary'; status: 'making' | 'ready' | 'failed' | 'approved' | 'rejected' | 'expired' | 'replaced'; stage: string | null; problem: string | null;
  options: Partial<Look> & { speakers?: Record<string, string>; language?: 'en' | 'es'; stop?: string | null }; template_form_id: string | null; template_version: number | null; note_type: string | null; sealed: Buffer | null; model: string | null; config: string | null; created_at: Date; made_at: Date | null; session_ended_at: Date | null; expires_at: Date | null; warned_at: Date | null;
  decided_at: Date | null; decided_by: string | null; decided_by_name: string | null; edit_class: string | null; kept: number | null; rating: string | null; rating_reasons: string[] | null; rating_text: string | null; note_id: string | null; sent_at: Date | null;
}
export interface Wishes { instructions: string; learn: boolean; habits: Habits | null; length: Look['length'] | null; style: Look['style'] | null; person: Look['person'] | null; template: string | null }
export function wishesOf(ctx: Pick<Ctx, 'membership'>): Wishes {
  const p = ((ctx.membership.preferences as Record<string, any>)?.scribe ?? {}) as Partial<Wishes>;
  return { instructions: String(p.instructions ?? '').slice(0, 1000), learn: p.learn === true, habits: p.learn === true ? p.habits ?? null : null, length: p.length ?? null, style: p.style ?? null, person: p.person ?? null, template: p.template ?? null };
}
async function keepWishes(ctx: Ctx, next: Partial<Wishes>): Promise<void> {
  const all = { ...(((ctx.membership.preferences as Record<string, any>)?.scribe ?? {}) as object), ...next }; (ctx.membership.preferences as Record<string, unknown>).scribe = all;
  await query(`update membership set preferences = jsonb_set(coalesce(preferences, '{}'::jsonb), '{scribe}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.membership.id, JSON.stringify(all), now()]);
}
export async function saveWishes(ctx: Ctx, i: { instructions: string; learn: boolean; length: Look['length'] | null; style: Look['style'] | null; person: Look['person'] | null; template: string | null }): Promise<Wishes> {
  if (i.template) await mayUse(ctx, i.template); await keepWishes(ctx, { ...i, instructions: i.instructions.trim(), habits: i.learn ? wishesOf(ctx).habits : null }); return wishesOf(ctx);
}
const lookFor = (ctx: Ctx, o: Partial<Look>): Look => { const s = visitSettings(ctx.agency).scribe; const w = wishesOf(ctx); return { length: o.length ?? w.length ?? s.length, style: o.style ?? w.style ?? s.style, person: o.person ?? w.person ?? s.person }; };

// ---------- Which template ----------

async function mayUse(ctx: Ctx, templateId: string): Promise<void> { const allowed = visitSettings(ctx.agency).scribe.templates; if (allowed && !allowed.includes(templateId)) throw fieldError('template_form_id', 'Your agency does not use drafts for this template.'); }
/** Templates a draft may follow, for the person's list. */
export async function draftTemplates(ctx: Ctx, noteType?: string) { const allowed = visitSettings(ctx.agency).scribe.templates; return (await noteTemplatesFor(ctx, noteType)).forms.filter((t) => !allowed || allowed.includes(t.id)).map((t) => ({ id: t.id, name: String(t.name) })); }
async function definitionOf(ctx: Ctx, id: string | null, version?: number | null): Promise<{ def: FormDefinition | null; version: number | null }> { if (!id) return { def: null, version: null }; const f = await publishedForm(ctx, id, version ?? undefined); if (f.form.category !== 'note_template') throw fieldError('template_form_id', 'Choose a note template.'); return { def: f.definition, version: f.version }; }
/** Every published note template with the parts a draft may fill, for the agency's draft rules. */
export async function templateParts(ctx: Ctx) { return Promise.all((await noteTemplatesFor(ctx)).forms.map(async (t) => ({ id: t.id, name: String(t.name), sections: sectionsOf((await definitionOf(ctx, t.id)).def).map(({ key, label }) => ({ key, label })) }))); }
/** The person's choice, else the note that is already started, else the template of the appointment type, else their usual one. */
async function templateFor(ctx: Ctx, visit: VisitRow | null, chosen: string | null | undefined): Promise<string | null> {
  if (chosen !== undefined) { if (chosen) await mayUse(ctx, chosen); return chosen; } const allowed = visitSettings(ctx.agency).scribe.templates; const ok = (id: string | null | undefined) => (id && (!allowed || allowed.includes(id)) ? id : null);
  if (visit) {
    const [n] = visit.note_id ? await query<{ template_form_id: string | null }>(`select template_form_id from o_note where id = $1 and agency_id = $2 and deleted_at is null`, [visit.note_id, ctx.agency.id]) : []; if (ok(n?.template_form_id)) return n!.template_form_id;
    const [t] = await query<{ id: string }>(`select f.id from o_calendar_event e join o_appointment_type t on t.id = e.appointment_type_id join o_form_definition f on f.id = t.note_template_id and f.deleted_at is null and f.category = 'note_template' and f.published_version is not null where e.id = $1 and e.agency_id = $2`, [visit.event_id, ctx.agency.id]); if (ok(t?.id)) return t!.id;
  }
  return ok(wishesOf(ctx).template);
}

// ---------- The words ----------

/** Everything that was said and may be used: the corrected transcript where there is one, else what the devices heard during the recording. */
export async function passagesOf(visit: VisitRow): Promise<{ passages: Passage[]; simulated: boolean; seconds: number }> {
  const parts: Array<{ recording: string | null; segments: Awaited<ReturnType<typeof linesOf>> | NonNullable<Awaited<ReturnType<typeof wordsOf>>>['segments'] }> = []; let simulated = false; let seconds = 0;
  for (const run of await capturesOf(visit.id)) {
    if (run.withdrawn && run.withdrawn.choice !== 'keep') continue; let any = false;
    for (const r of await query<{ id: string; seconds: number | null }>(`select id, seconds from visit_recording where visit_id = $1 and capture_id = $2 and deleted_at is null order by created_at`, [visit.id, run.id])) { seconds += r.seconds ?? 0; const w = await wordsOf(visit.agency_id, r.id); if (w?.segments.length) { any = true; simulated ||= w.source === 'simulator' || w.segments.some((s) => s.speaker === 'Simulator'); parts.push({ recording: r.id, segments: w.segments }); } }
    if (!any) { const l = await linesOf(visit, run); if (l.length) parts.push({ recording: null, segments: l }); }
  }
  return { passages: passagesFrom(parts), simulated, seconds };
}
/** Why no draft can be made from these words, with the next step, or null. */
export function thin(passages: Passage[], seconds: number): string | null {
  const words = passages.reduce((n, p) => n + p.text.split(/\s+/).length, 0); if (!words) return 'No speech was heard. Check the microphone, then try again or write the note by hand. The sound is kept.';
  return seconds > 180 && words / (seconds / 60) < 8 ? 'Too little speech could be understood: the sound may be too quiet or too noisy. Listen to it, correct the transcript, then try again, or write the note by hand.' : null;
}

// ---------- Making ----------

const nameOf = (m: { first_name?: unknown; last_name?: unknown; preferred_name?: unknown }) => [m.first_name, m.last_name, m.preferred_name].filter((x): x is string => typeof x === 'string' && x.trim().length > 1).flatMap((x) => [...new Set([x.trim(), ...x.trim().split(/[\s-]+/).filter((w) => w.length > 2)])]);
export async function factsFor(reader: Ctx, memberId: string | null, more: Record<string, unknown>) {
  const { member, pronouns } = await memberFor(reader, memberId);
  const goals = memberId && reader.can('care_plan.view') ? await query<{ id: string; goal: string }>(`select g.id::text, g.goal from o_care_plan_goal g join o_care_plan p on p.id = g.care_plan_id where g.agency_id = $1 and g.member_id = $2 and g.deleted_at is null and p.deleted_at is null and p.status = 'active' and coalesce(g.status, 'not_started') not in ('met', 'not_met', 'discontinued') order by g.position nulls last, g.created_at limit 15`, [reader.agency.id, memberId]) : [];
  return { facts: { member, staff_member: { name: reader.user.name, role: reader.membership.title ?? reader.role.name }, ...more }, pronouns, goals: goals.map((g, k) => ({ id: `G${k + 1}`, record: g.id, goal: g.goal })) };
}
const wishWords = (ctx: Ctx) => { const w = wishesOf(ctx); return [w.instructions, habitWords(w.habits)].filter(Boolean).join('\n') || null; };

/** What the answer still needs from the record: the value on file beside a new one, and a hint when another plan was named. */
async function finish(reader: Ctx, c: Content, memberId: string | null): Promise<Content> {
  if (!memberId) return { ...c, fields: [] }; const m = await getRecord(reader, 'member', memberId, { audit: false }); const same = (a: unknown, b: string) => String(a ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') === b.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') || (/^[\d\s()+.-]+$/.test(b) && String(a ?? '').replace(/\D/g, '').slice(-10) === b.replace(/\D/g, '').slice(-10));
  // The address and numbers of a member who must not be found are changed only by hand.
  const hidden = m.safety_hold === true || m.confidential_address === true; c.fields = hidden ? [] : c.fields.filter((f) => !same(m[f.field], f.value)).map((f, n) => ({ ...f, n, current: m[f.field] ? String(m[f.field]) : null }));
  const { resolveCoverage } = await import('../billing/lines.js'); const mine = await resolveCoverage(reader, memberId, dayIn(reader.agency.timezone, now())); const plans = await query<{ id: string; name: string }>(`select id, name from o_payer where agency_id = $1 and deleted_at is null`, [reader.agency.id]); const own = plans.find((p) => p.id === (mine as { payer_id?: string } | null)?.payer_id)?.name ?? null;
  for (const p of plans) { if (p.name === own || p.name.length < 5) continue; const from = c.passages.filter((x) => x.text.toLowerCase().includes(p.name.toLowerCase())).map((x) => x.id); if (from.length) c.hints.push({ text: own ? `${p.name} was mentioned. ${own} stays the plan on file until somebody checks the coverage.` : `${p.name} was mentioned. No plan is on file: check the coverage.`, from }); }
  return c;
}

const compose = (ctx: Ctx, d: DraftRow, visit: VisitRow | null, words: { passages: Passage[]; simulated: boolean }, only?: { section: string; member: string | null; look: Look }): Promise<Content> => closedToAi(() => composed(ctx, d, visit, words, only));
async function composed(ctx: Ctx, d: DraftRow, visit: VisitRow | null, words: { passages: Passage[]; simulated: boolean }, only?: { section: string; member: string | null; look: Look }): Promise<Content> {
  if (leftover(ctx, words.simulated)) throw conflict(TEST_TEXT);
  const reader = readerOf(ctx); const s = visitSettings(ctx.agency).scribe; const { def } = await definitionOf(ctx, d.template_form_id, d.template_version); const look = only?.look ?? lookFor(ctx, d.options); const leave = s.leaveOut[d.template_form_id ?? 'none'] ?? [];
  const members = visit ? (await sessionOf(visit)).members.map((m) => m.id) : d.member_id ? [d.member_id] : []; const stage = async (x: string) => { if (!only) await query(`update visit_scribe set stage = $2 where id = $1`, [d.id, x]); };
  const facts = visit ? await visitFacts(ctx, visit) : null; const session = facts ? { session: { date: facts.service_date, kind: { video: 'video visit', phone: 'phone call', in_person: 'in person' }[facts.place as 'video'], minutes: facts.minutes, people: facts.attendees.map((a) => `${a.name} (${a.role})`) } } : { dictated_on: dayIn(ctx.agency.timezone, d.created_at) };
  const base = { passages: words.passages, look, wishes: wishWords(ctx), fields: s.fields as SpokenField[], diagnoses: s.diagnoses, dictated: Boolean(d.dictation_id) }; const empty: Content = { passages: words.passages, sections: [], people: [], risks: [], ignored: [], goals: [], steps: [], fields: [], hints: [], diagnoses: [], simulated: words.simulated };
  const pick = (list: ReturnType<typeof sectionsOf>) => (only ? list.filter((x) => x.key === only.section) : list);
  if (members.length < 2) {
    const f = await factsFor(reader, members[0] ?? null, session); const answer = await writeDraft(reader, { ...base, ...f, sections: pick(sectionsOf(def, leave)), hide: [], group: null } as Ask, stage); return only ? { ...empty, ...answer } : finish(reader, { ...empty, ...answer }, members[0] ?? null);
  }
  // A group: the shared part without any name, then each person's part from their own words and those of staff alone.
  const people = await query<{ id: string; first_name: string; last_name: string; preferred_name: string | null }>(`select id::text, first_name, last_name, preferred_name from o_member where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, members]); const speakers = d.options.speakers ?? {}; const spokenNames = (id: string) => Object.entries(speakers).filter(([, m]) => m === id).map(([n]) => n); const all = people.flatMap((p) => [...nameOf(p), ...spokenNames(p.id)]);
  const out: Content = { ...empty };
  if (!only || only.member === null) { const a = await writeDraft(reader, { ...base, facts: { ...session, session: undefined, staff_member: ctx.user.name }, goals: [], pronouns: true, fields: [], diagnoses: false, sections: pick(sectionsOf(def, leave, 'shared')).filter((x) => !x.own), hide: all, group: 'shared' } as Ask, stage); out.sections = a.sections; out.risks = a.risks; out.ignored = a.ignored; }
  for (const p of only ? people.filter((x) => x.id === only.member) : people) {
    const hide = people.filter((x) => x.id !== p.id).flatMap((x) => [...nameOf(x), ...spokenNames(x.id)]).filter((n) => !nameOf(p).includes(n)); const mine = words.passages.filter((x) => ['host', 'staff'].includes(x.role ?? '') || speakers[x.speaker] === p.id);
    const f = await factsFor(reader, p.id, { session: { date: facts?.service_date } }); const a = await writeDraft(reader, { ...base, ...f, passages: mine, fields: [], diagnoses: false, sections: pick(sectionsOf(def, leave, 'individual')), hide, group: 'person' } as Ask, stage); out.people.push({ member_id: p.id, name: [p.preferred_name || p.first_name, p.last_name].join(' '), sections: a.sections });
    out.steps.push(...a.steps.map((x) => ({ ...x, n: out.steps.length + x.n })));
  }
  return out;
}

const running = new Map<string, Promise<void>>();
/** Waits until the drafts that are being written now are done. */
export const settled = () => Promise.allSettled([...running.values()]);
async function run(ctx: Ctx, d: DraftRow, visit: VisitRow | null, words: () => Promise<{ passages: Passage[]; simulated: boolean; seconds: number }>): Promise<void> {
  try {
    const w = await words(); const problem = thin(w.passages, w.seconds); if (problem) throw new HttpError(409, 'no_speech', problem);
    const content = await compose(ctx, d, visit, w); const days = visitSettings(ctx.agency).capture.draftDays;
    const [ok] = await query(`update visit_scribe set status = 'ready', stage = null, sealed = $2, model = $3, config = $4, made_at = $5, expires_at = $6 where id = $1 and status = 'making' returning id`, [d.id, await sealJson(ctx.agency.id, content), processor().model, SCRIBE_VERSION, now(), new Date(now().getTime() + days * DAY)]); if (!ok) return;
    if (visit) { await writeLog(visit, { kind: 'draft_made', label: 'System' }); await markSession(visit, 'draft_ready'); }
    const { notify } = await import('../messaging/notify.js'); await notify(ctx.agency.id, d.owner_id, { event: 'visit.draft', kind: 'task', title: 'A note draft is ready', body: 'Read it, change what needs changing, and approve it.', link: visit ? `/visits/${visit.id}?tab=note` : `/dictations/${d.dictation_id}` });
  } catch (e) {
    const text = e instanceof HttpError ? e.message : 'The draft could not be made. The recording is kept: try again, or write the note by hand.'; if (!(e instanceof HttpError)) console.error('Note draft:', e instanceof Error ? e.message : e);
    await query(`update visit_scribe set status = 'failed', stage = null, problem = $2 where id = $1 and status = 'making'`, [d.id, text]);
  }
}
async function begin(ctx: Ctx, i: { visit: VisitRow | null; dictation: string | null; member: string | null; template: string | null; options: DraftRow['options']; words: () => Promise<{ passages: Passage[]; simulated: boolean; seconds: number }> }): Promise<DraftRow> {
  const { version } = await definitionOf(ctx, i.template); const where = i.visit ? `visit_id = $1 and dictation_id is not distinct from $2::uuid` : `$1::uuid is null and dictation_id = $2::uuid`;
  const [busy] = await query(`select 1 from visit_scribe where ${where} and kind = 'note' and status = 'making' and created_at > $3::timestamptz - interval '10 minutes'`, [i.visit?.id ?? null, i.dictation, now()]); if (busy) throw conflict('A draft is already being written.');
  await query(`update visit_scribe set status = 'replaced', sealed = null, decided_at = $3 where ${where} and kind = 'note' and status in ('ready', 'failed', 'making')`, [i.visit?.id ?? null, i.dictation, now()]);
  const [n] = i.visit?.note_id ? await query<{ type: string }>(`select type from o_note where id = $1`, [i.visit.note_id]) : [];
  const [d] = await query<DraftRow>(`insert into visit_scribe (agency_id, visit_id, dictation_id, owner_id, owner_role, member_id, kind, status, stage, options, template_form_id, template_version, note_type, created_at, session_ended_at) values ($1,$2,$3,$4,$5,$6,'note','making','listening',$7,$8,$9,$10,$11,$12) returning *`,
    [ctx.agency.id, i.visit?.id ?? null, i.dictation, ctx.user.id, ctx.role.key, i.member, JSON.stringify(i.options), i.template, version, n?.type ?? null, now(), i.visit?.ended_at ?? now()]);
  const work = run(ctx, d!, i.visit, i.words).finally(() => running.delete(d!.id)); running.set(d!.id, work); return d!;
}

export const openFor = async (ctx: Ctx, visit: VisitRow): Promise<Stop[]> => (await sessionGate(ctx.agency, visit, await askerOf(ctx.agency.id, ctx.user.id))).notes;
/** Who staff already matched with a member in the visit (group.ts), so that nobody is asked twice who was speaking. */
const matched = async (visitId: string): Promise<Record<string, string>> => Object.fromEntries((await query<{ seat_name: string; member_id: string }>(`select seat_name, member_id::text from visit_member_check where visit_id = $1 and seat_name is not null`, [visitId])).map((x) => [x.seat_name, x.member_id]));
/** Starts a draft for a session that was recorded, or writes it anew with another template or look. */
export async function makeDraft(ctx: Ctx, visitId: string, i: { template_form_id?: string | null; speakers?: Record<string, string> } & Partial<Look> = {}) {
  const { visit } = await hostVisit(ctx, visitId); if (!ctx.can('note.create')) throw forbidden('Your role does not allow you to write notes.');
  const stop = (await openFor(ctx, visit))[0]; if (stop) throw conflict(byHand(stop.text));
  const members = (await sessionOf(visit)).members; const speakers = { ...(await matched(visit.id)), ...i.speakers };
  if (members.length > 1) { const heard = [...new Set((await passagesOf(visit)).passages.filter((p) => !['host', 'staff'].includes(p.role ?? '')).map((p) => p.speaker))]; const open = heard.filter((h) => !speakers[h]); if (open.length) throw fieldError('speakers', `Say who these people are: ${open.join(', ')}.`); if (Object.values(speakers).some((m) => !members.some((x) => x.id === m))) throw fieldError('speakers', 'Select a member of this session.'); }
  const d = await begin(ctx, { visit, dictation: null, member: visit.member_id, template: await templateFor(ctx, visit, i.template_form_id), options: { length: i.length, style: i.style, person: i.person, speakers }, words: () => passagesOf(visit) });
  await Promise.race([running.get(d.id), new Promise((r) => setTimeout(r, 1200))]); return draftView(ctx, visitId);
}
/** After a recorded session: writes the draft for its host by itself, when the agency wants that and everything it needs is there. Safe to call often. */
export async function afterSession(visitId: string): Promise<void> {
  const visit = await refreshVisit(visitId); if (!visit || visit.status !== 'ended' || !visit.host_id || !visit.member_id) return; const agency = await agencyOf(visit.agency_id); if (!agency || !visitSettings(agency).scribe.auto) return;
  const [skip] = await query(`select 1 from visit_scribe where visit_id = $1 union all select 1 from visit_recording where visit_id = $1 and deleted_at is null and transcript_status = 'running' union all select 1 from o_note n where n.id = $2 and n.status <> 'draft' limit 1`, [visit.id, visit.note_id]); if (skip) return;
  const runs = await capturesOf(visit.id); if (!runs.some((r) => !r.withdrawn || r.withdrawn.choice === 'keep')) return;
  // The browser sends the sound right after the end. Until it is here, or ten minutes have passed, the final words are waited for.
  const [open] = await query(`select 1 from visit_capture c where c.visit_id = $1 and (c.withdrawn is null or c.withdrawn->>'choice' = 'keep') and not exists (select 1 from visit_recording r where r.capture_id = c.id and (r.transcript_status in ('done', 'failed') or r.deleted_at is not null)) limit 1`, [visit.id]); if (open && now().getTime() - new Date(visit.ended_at!).getTime() < 600_000) return;
  const { ctxForUser } = await import('../reports/store.js'); const ctx = await ctxForUser(agency.id, visit.host_id); if (!ctx || !ctx.can('note.create') || (await openFor(ctx, visit)).length) return;
  if (!(await passagesOf(visit)).passages.length) return; await begin(ctx, { visit, dictation: null, member: visit.member_id, template: await templateFor(ctx, visit, undefined), options: {}, words: () => passagesOf(visit) }).catch(ifMissing(undefined));
}
/** From dictated words, with nobody else there: no recording agreement is needed, the approved services are. */
export const draftFromDictation = (ctx: Ctx, i: { dictation: string; visit: VisitRow | null; member: string; template: string | null | undefined; words: () => Promise<{ passages: Passage[]; simulated: boolean; seconds: number }> } & Partial<Look>) =>
  templateFor(ctx, i.visit, i.template).then((template) => begin(ctx, { visit: i.visit, dictation: i.dictation, member: i.member, template, options: { length: i.length, style: i.style, person: i.person }, words: i.words }));

// ---------- Reading ----------

export const contentOf = async (d: DraftRow): Promise<Content | null> => (d.sealed ? openJson<Content>(d.agency_id, d.sealed) : null);
const keep = async (d: DraftRow, c: Content) => query(`update visit_scribe set sealed = $2 where id = $1`, [d.id, await sealJson(d.agency_id, c)]);
/** Only its writer sees a draft. Nobody else learns that one exists. */
export async function draftOf(ctx: Ctx, id: string, open = true): Promise<DraftRow> {
  const [d] = await query<DraftRow>(`select * from visit_scribe where id = $1 and agency_id = $2 and owner_id = $3`, [id, ctx.agency.id, ctx.user.id]); if (!d) throw notFound('Draft'); if (d.member_id) await getRecord(ctx, 'member', d.member_id, { audit: false });
  if (open && d.status !== 'ready') throw conflict({ approved: 'This draft was already approved.', rejected: 'This draft was already set aside.', expired: 'This draft expired and was deleted.', replaced: 'A newer draft took its place.', making: 'The draft is still being written.', failed: d.problem ?? 'The draft could not be made.', ready: '' }[d.status]); if (open && leftover(ctx, (await contentOf(d))?.simulated)) throw conflict(TEST_TEXT); return d;
}
const banner = (d: DraftRow, c: Content | null) => (d.status !== 'ready' ? null : c?.simulated ? 'AI draft, not reviewed. Made from simulated text, not from the recording.' : 'AI draft, not reviewed');
/** Text of the simulator is for practice agencies only. What is left of it once an agency has real members is no draft. */
const TEST_TEXT = 'This draft came from test text, not from a session. Write the note yourself.';
const leftover = (ctx: Ctx, simulated: boolean | undefined) => simulated === true && !isFictionalOnly(ctx.agency);
/** The service code and units shown with a draft: the billing rules work them out from recorded facts, the same way as for the note. The model has no part in it. */
async function codeFor(ctx: Ctx, d: DraftRow) {
  if (!d.visit_id || !d.member_id || d.kind !== 'note' || !['ready', 'approved'].includes(d.status)) return null;
  const visit = await refreshVisit(d.visit_id); if (!visit) return null; const facts = await visitFacts(ctx, visit);
  const [e] = visit.episode_id ? await query<{ program_id: string | null }>(`select program_id from o_episode where id = $1 and agency_id = $2`, [visit.episode_id, ctx.agency.id]) : [];
  return billingOutlook(ctx, { status: 'draft', billable: true, member_id: d.member_id, author_id: d.owner_id, service_date: facts.service_date, encounter_status: 'completed', episode_id: visit.episode_id, program_id: e?.program_id ?? null, duration_minutes: facts.minutes, contact_method: facts.place === 'video' && visit.modality !== 'audio_only' ? 'video' : facts.place === 'in_person' ? 'in_person' : 'phone', place_of_service: facts.place === 'in_person' ? null : '02' } as unknown as RecordRow);
}
export async function shownDraft(ctx: Ctx, row: DraftRow) {
  const kept = await contentOf(row); const gone = leftover(ctx, kept?.simulated) && row.status === 'ready'; const c = gone ? null : kept; const d = gone ? { ...row, status: 'failed' as DraftRow['status'], problem: TEST_TEXT } : row; const all = c ? [...c.sections, ...c.people.flatMap((p) => p.sections)] : []; const [t] = d.template_form_id ? await query<{ name: string }>(`select name from o_form_definition where id = $1 and agency_id = $2`, [d.template_form_id, ctx.agency.id]) : [];
  return {
    id: d.id, kind: d.kind, status: d.status, stage: d.stage, problem: d.problem, started_at: d.created_at, made_at: d.made_at, expires_at: d.status === 'ready' ? d.expires_at : null, member_id: d.member_id, template: d.template_form_id ? { id: d.template_form_id, name: t?.name ?? 'Note template' } : null, look: lookFor(ctx, d.options), banner: banner(d, c), content: c,
    /** Read first: what the AI was not sure of. */ check: all.flatMap((s) => s.items.filter((i) => i.flag && s.text.includes(i.text)).map((i) => ({ section: s.key, label: s.label, text: i.text, why: i.flag, from: i.from }))),
    notice: c?.ignored.length ? `${c.ignored.length === 1 ? 'Something that sounded' : 'Things that sounded'} like an instruction to the software ${c.ignored.length === 1 ? 'was' : 'were'} said in the session. ${c.ignored.length === 1 ? 'It was' : 'They were'} ignored.` : null,
    safety: c?.risks.length ? 'Follow your agency’s safety procedure. The AI does not rate risk.' : null, edit_class: d.edit_class, decided_by: d.decided_by_name, decided_at: d.decided_at, rating: d.rating, note_id: d.note_id, sent_at: d.sent_at, billing: await codeFor(ctx, d),
  };
}
/** The session's draft for the person who may write its note, what stops one, and the choices there are. */
export async function draftView(ctx: Ctx, visitId: string) {
  const { visit } = await staffVisit(ctx, visitId); const stops = ctx.can('note.create') ? await openFor(ctx, visit) : [{ key: 'role', text: 'Your role does not allow you to write notes.' } as Stop]; const s = visitSettings(ctx.agency).scribe;
  const [d] = await query<DraftRow>(`select * from visit_scribe where visit_id = $1 and agency_id = $2 and owner_id = $3 and kind = 'note' and status <> 'replaced' order by created_at desc limit 1`, [visit.id, ctx.agency.id, ctx.user.id]); const [sum] = await query<DraftRow>(`select * from visit_scribe where visit_id = $1 and agency_id = $2 and owner_id = $3 and kind = 'summary' and status <> 'replaced' order by created_at desc limit 1`, [visit.id, ctx.agency.id, ctx.user.id]);
  const mine = d ? await shownDraft(ctx, d) : null; const sess = await sessionOf(visit); const group = sess.members.length > 1; const { passages } = !d ? await passagesOf(visit) : { passages: [] as Passage[] }; const known = group ? await matched(visit.id) : {};
  if (!d && !stops.length && !passages.length && !(await query(`select 1 from visit_recording where visit_id = $1 and deleted_at is null limit 1`, [visit.id])).length) stops.push({ key: 'nothing', text: 'This visit was not recorded.' });
  return { visit_id: visit.id, stops, can_make: !stops.length && visit.status === 'ended', draft: mine, summary: sum ? await shownDraft(ctx, sum) : null, templates: await draftTemplates(ctx), look: lookFor(ctx, {}), wishes: wishesOf(ctx), reasons: s.reasons, member_summary: s.memberSummary, group, speakers: [...new Set(passages.filter((p) => !['host', 'staff'].includes(p.role ?? '')).map((p) => p.speaker))].filter((x) => !known[x]),
    members: group ? await query(`select id::text, trim(coalesce(preferred_name, first_name) || ' ' || last_name) as name from o_member where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, sess.members.map((m) => m.id)]) : [] };
}

// ---------- Changing ----------

const find = (c: Content, key: string, member: string | null | undefined): Section => { const list = member ? c.people.find((p) => p.member_id === member)?.sections : c.sections; const s = list?.find((x) => x.key === key); if (!s) throw fieldError('section', 'That section is not in the draft.'); return s; };
export async function editDraft(ctx: Ctx, id: string, i: { section: string; member_id?: string | null; text: string }) { const d = await draftOf(ctx, id); const c = (await contentOf(d))!; const s = find(c, i.section, i.member_id); s.text = i.text.slice(0, 20_000); s.edited = s.text.trim() !== s.original.trim(); await keep(d, c); return shownDraft(ctx, d.kind === 'note' ? { ...d, sealed: await sealJson(d.agency_id, c) } : d); }
/** Writes one section again, or every section nobody touched. What the person changed elsewhere stays as it is. */
export async function redoDraft(ctx: Ctx, id: string, i: { section?: string | null; member_id?: string | null } & Partial<Look>) {
  const d = await draftOf(ctx, id); const visit = d.visit_id ? await refreshVisit(d.visit_id) : null; if (visit && !d.dictation_id) { const stop = (await openFor(ctx, visit))[0]; if (stop) throw conflict(stop.text); }
  const before = (await contentOf(d))!; const look = { ...lookFor(ctx, d.options), ...Object.fromEntries(Object.entries({ length: i.length, style: i.style, person: i.person }).filter(([, v]) => v)) } as Look; if (i.section) find(before, i.section, i.member_id);
  const fresh = await compose(ctx, { ...d, options: { ...d.options, ...look } }, visit, before, i.section ? { section: i.section, member: i.member_id ?? null, look } : undefined);
  // Somebody may have typed while this was being written: the newest text wins.
  const c = (await contentOf(await draftOf(ctx, id)))!; const put = (to: Section[], from: Section[]) => to.map((s) => { const f = from.find((x) => x.key === s.key); return f && (i.section ? s.key === i.section : !s.edited) ? f : s; });
  if (!i.section || !i.member_id) c.sections = put(c.sections, fresh.sections); c.people = c.people.map((p) => (i.section && i.member_id !== p.member_id ? p : { ...p, sections: put(p.sections, fresh.people.find((x) => x.member_id === p.member_id)?.sections ?? []) }));
  await query(`update visit_scribe set sealed = $2, options = options || $3::jsonb where id = $1 and status = 'ready'`, [d.id, await sealJson(d.agency_id, c), JSON.stringify(i.section ? {} : look)]); return shownDraft(ctx, await draftOf(ctx, id));
}

// ---------- Deciding ----------

export const trail = (ctx: Ctx, d: DraftRow, action: string, summary: string, changes?: Record<string, { from: unknown; to: unknown }>) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: `visit.${action}`, object: d.member_id ? 'member' : 'calendar_event', recordId: d.member_id, recordLabel: 'Note draft', summary, changes, ip: ctx.ip, userAgent: ctx.userAgent });
const joined = (old: unknown, add: string) => { const was = String(old ?? '').trim(); return !was || add.includes(was) ? add : was.includes(add) ? was : `${was}\n\n${add}`; };
/** The person's approval: the text goes into their own note, which stays a draft until they sign it. */
export async function approveDraft(ctx: Ctx, id: string, i: { goals?: string[] } = {}) {
  const d = await draftOf(ctx, id); if (d.kind !== 'note') throw badRequest('This is not a note.'); if (!ctx.can('note.create')) throw forbidden('Your role does not allow you to write notes.'); const c = (await contentOf(d))!; const visit = d.visit_id ? (await hostVisit(ctx, d.visit_id)).visit : null;
  const all = [...c.sections, ...c.people.flatMap((p) => p.sections)]; if (!all.some((s) => s.text.trim())) throw badRequest('The draft is empty. Write the note by hand.');
  const before = all.map((s) => s.original).join('\n'); const after = all.map((s) => s.text).join('\n'); const edit = editClass(before, after); const origin = { draft_id: d.id, model: d.model, config: d.config, made_at: d.made_at, approved_at: now().toISOString(), approved_by: ctx.user.name, edits: edit.kind, simulated: c.simulated };
  let noteId: string | null = null; let groupId: string | null = null;
  if (c.people.length && (await isGroup(ctx, visit!))) groupId = await intoGroup(ctx, d, c, visit!);
  else if (c.people.length) noteId = await intoNotes(ctx, d, c, visit!, origin);
  else {
    if (!d.member_id) throw badRequest('Choose the member first.');
    noteId = visit ? (await startVisitNote(ctx, visit.id)).id : (await createNote(ctx, { member_id: d.member_id, type: d.note_type ?? 'care_coordination', service_date: dayIn(ctx.agency.timezone, d.created_at) })).note.id;
    const note = await getRecord(ctx, 'note', noteId); if (note.status !== 'draft') throw conflict('The note is already signed. Add an amendment in the note instead.'); if (note.author_id !== ctx.user.id) throw forbidden('Only the person who writes the note can put a draft in it.');
    const answers = (note.content ?? {}) as Record<string, unknown>; const own = note.template_form_id as string | null; if (own && own !== d.template_form_id && Object.values(answers).some((v) => v !== null && v !== '')) throw conflict('The note was started with another template. Write the draft again with that one.');
    const goals = c.goals.filter((g) => i.goals?.includes(g.goal_id)); const links = (note.goal_links ?? []) as Array<{ goal_id: string }>; const texts = c.sections.filter((s) => s.text.trim());
    const patch = d.template_form_id ? { template_form_id: d.template_form_id, content: { ...answers, ...Object.fromEntries(texts.map((s) => [s.key, joined(answers[s.key], s.text.trim())])) } } : Object.fromEntries(texts.map((s) => [s.key, joined(note[s.key], s.text.trim())]));
    await saveDraft(ctx, noteId, { ...patch, ...(goals.length ? { goal_links: [...links, ...goals.filter((g) => !links.some((l) => l.goal_id === g.goal_id)).map((g) => ({ goal_id: g.goal_id }))] } : {}) }, { keepVersion: true }); await updateRecord(ctx, 'note', noteId, { ai_origin: origin }, { system: true, reason: 'Draft approved' });
  }
  const [ok] = await query(`update visit_scribe set status = 'approved', decided_at = $2, decided_by = $3, decided_by_name = $4, edit_class = $5, kept = $6, note_id = $7, expires_at = null where id = $1 and status = 'ready' returning id`, [d.id, now(), ctx.user.id, ctx.user.name, edit.kind, edit.kept, noteId]); if (!ok) throw conflict('This draft was already decided.');
  await trail(ctx, d, 'draft_approved', `Approved a note that began as an AI draft (${{ unchanged: 'unchanged', lightly_edited: 'lightly edited', heavily_edited: 'heavily edited' }[edit.kind]})`, { ai_draft: { from: null, to: { draft: d.id, model: d.model, configuration: d.config, edits: edit.kind } } }); if (visit) await writeLog(visit, { kind: 'draft_approved', label: ctx.user.name, userId: ctx.user.id });
  if (wishesOf(ctx).learn) await keepWishes(ctx, { habits: learn(wishesOf(ctx).habits, all.filter((s) => !s.own).map((s) => s.text).join('\n')) }); const [n] = noteId ? await query<{ number: string }>(`select number from o_note where id = $1`, [noteId]) : [];
  return { note_id: noteId, note_number: n?.number ?? null, group_session_id: groupId, edits: edit.kind };
}
const isGroup = async (ctx: Ctx, visit: VisitRow): Promise<boolean> => (await query<{ is_group: boolean | null }>(`select is_group from o_calendar_event where id = $1 and agency_id = $2`, [visit.event_id, ctx.agency.id]))[0]?.is_group === true;
/** An appointment with several members that is not a group: a note for each of them, with the shared part and only their own part. The first is the appointment's own note. */
async function intoNotes(ctx: Ctx, d: DraftRow, c: Content, visit: VisitRow, origin: Record<string, unknown>): Promise<string> {
  const first = (await startVisitNote(ctx, visit.id)).id; const main = await getRecord(ctx, 'note', first); if (main.status !== 'draft') throw conflict('The note is already signed. Add an amendment in the note instead.'); if (main.author_id !== ctx.user.id) throw forbidden('Only the person who writes the note can put a draft in it.');
  for (const p of c.people) {
    const [had] = p.member_id === main.member_id ? [{ id: first }] : await query<{ id: string }>(`select id::text from o_note where agency_id = $1 and visit_id = $2 and member_id = $3 and author_id = $4 and status = 'draft' and deleted_at is null limit 1`, [ctx.agency.id, visit.id, p.member_id, ctx.user.id]);
    const id = had?.id ?? (await createNote(ctx, { member_id: p.member_id, type: main.type, service_date: main.service_date, contact_method: main.contact_method, place_of_service: main.place_of_service })).note.id; const note = await getRecord(ctx, 'note', id); if (!had) await updateRecord(ctx, 'note', id, { visit_id: visit.id }, { system: true, reason: 'Started from the session' });
    const texts = new Map<string, string>(); for (const s of [...c.sections, ...p.sections]) if (s.text.trim()) texts.set(s.key, joined(texts.get(s.key), s.text.trim())); const answers = (note.content ?? {}) as Record<string, unknown>;
    await saveDraft(ctx, id, d.template_form_id ? { template_form_id: d.template_form_id, content: { ...answers, ...Object.fromEntries([...texts].map(([k, t]) => [k, joined(answers[k], t)])) } } : Object.fromEntries([...texts].map(([k, t]) => [k, joined(note[k], t)])), { keepVersion: true }); await updateRecord(ctx, 'note', id, { ai_origin: origin }, { system: true, reason: 'Draft approved' });
  }
  return first;
}
/** A group goes to its group notes (clinical/group-notes.ts): the shared part once, each person's part on their own line. What somebody wrote there already stays above it. */
async function intoGroup(ctx: Ctx, d: DraftRow, c: Content, visit: VisitRow): Promise<string> {
  const { startGroupNote } = await import('./group.js'); const { id } = await startGroupNote(ctx, visit.id); const there = (await runAction(ctx, 'get_group_notes', { id })) as { shared: { narrative: string | null; content: Record<string, unknown> }; template_form_id: string | null; people: Array<{ member_id: string; narrative: string | null; content: Record<string, unknown> | null }> };
  const form = d.template_form_id; if (form && there.template_form_id && there.template_form_id !== form && Object.values(there.shared.content).some((v) => v !== null && v !== '')) throw conflict('The group note was started with another template. Write the draft again with that one.');
  const texts = (s: Section[]) => s.filter((x) => x.text.trim()); const fill = (s: Section[], was: Record<string, unknown>) => ({ ...was, ...Object.fromEntries(texts(s).map((x) => [x.key, joined(was[x.key], x.text.trim())])) }); const text = (s: Section[], was: string | null) => { const t = texts(s).map((x) => x.text.trim()).join('\n\n'); return t ? joined(was, t) : was; };
  await runAction(ctx, 'save_group_notes', { id, ...(form ? { template_form_id: form, content: fill(c.sections, there.shared.content) } : { narrative: text(c.sections, there.shared.narrative) }), people: c.people.map((p) => { const was = there.people.find((x) => x.member_id === p.member_id); return { member_id: p.member_id, ...(form ? { content: fill(p.sections, was?.content ?? {}) } : { narrative: text(p.sections, was?.narrative ?? null) }) }; }) });
  return id;
}
export async function rejectDraft(ctx: Ctx, id: string) { const d = await draftOf(ctx, id); await query(`update visit_scribe set status = 'rejected', sealed = null, decided_at = $2, decided_by = $3, decided_by_name = $4 where id = $1 and status = 'ready'`, [d.id, now(), ctx.user.id, ctx.user.name]); await trail(ctx, d, 'draft_rejected', 'Set an AI note draft aside'); return { ok: true }; }
export async function rateDraft(ctx: Ctx, id: string, i: { good: boolean; reasons?: string[]; text?: string | null }) {
  const d = await draftOf(ctx, id, false); const list = visitSettings(ctx.agency).scribe.reasons; const reasons = (i.reasons ?? []).filter((r) => list.includes(r)); await query(`update visit_scribe set rating = $2, rating_reasons = $3, rating_text = $4 where id = $1`, [d.id, i.good ? 'good' : 'bad', JSON.stringify(i.good ? [] : reasons), i.text?.trim().slice(0, 1000) || null]); return { ok: true };
}

// ---------- What was heard beside the note ----------

/** Follow-ups and details can still be decided after the note was approved, as long as the words they rest on are kept. */
async function decidable(ctx: Ctx, id: string): Promise<DraftRow> { const d = await draftOf(ctx, id, false); return d.status === 'approved' && d.sealed ? d : draftOf(ctx, id); }

export async function decideStep(ctx: Ctx, id: string, i: { n: number; accept: boolean; text?: string | null; due_date?: string | null; assignee_id?: string | null; service?: string | null }) {
  const d = await decidable(ctx, id); const c = (await contentOf(d))!; const s = c.steps.find((x) => x.n === i.n); if (!s) throw fieldError('n', 'That step is not in the draft.'); if (s.done) throw conflict('This was already decided.'); let made: string | null = null; const visit = d.visit_id ? await refreshVisit(d.visit_id) : null;
  if (i.accept) {
    const need = s.kind === 'task' ? 'task.create' : 'referral_out.create'; if (!ctx.can(need)) throw forbidden(s.kind === 'task' ? 'Your role does not allow you to create tasks.' : 'Your role does not allow you to create referrals.'); if (s.kind === 'referral' && !i.service) throw fieldError('service', 'Service is required.');
    if (i.assignee_id && !(await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agency.id, i.assignee_id])).length) throw fieldError('assignee_id', 'Select active staff.');
    const text = (i.text?.trim() || s.text).slice(0, 250); const base = { member_id: d.member_id, episode_id: visit?.episode_id ?? null };
    made = s.kind === 'task' ? (await createTask(ctx, { ...base, subject: text, due_date: i.due_date ?? null, assignee_id: i.assignee_id ?? ctx.user.id, source: 'Session', source_key: `scribe:${d.id}:${s.n}`, words: true })).id : (await createRecord(ctx, 'referral_out', { ...base, service: i.service, reason: text, sent_on: null, sent_by: null, follow_up_date: i.due_date ?? null, note_id: visit?.note_id ?? null })).id;
  }
  s.done = { how: i.accept ? 'accepted' : 'dismissed', by: ctx.user.name, at: now().toISOString(), id: made }; await keep(d, c); return shownDraft(ctx, await draftOf(ctx, id, false));
}
/** A person confirms or rejects a contact detail that was heard. Only then does it reach the record, with who confirmed it. */
export async function decideField(ctx: Ctx, id: string, i: { n: number; confirm: boolean; value?: string | null }) {
  const d = await decidable(ctx, id); const c = (await contentOf(d))!; const f = c.fields.find((x) => x.n === i.n); if (!f) throw fieldError('n', 'That suggestion is not in the draft.'); if (f.done) throw conflict('This was already decided.');
  if (!(f.field in SPOKEN_FIELDS)) throw forbidden('This is never taken from a conversation.'); if (!visitSettings(ctx.agency).scribe.fields.includes(f.field)) throw forbidden('Your agency does not take this from conversations.'); const value = (i.value ?? f.value).trim(); if (i.confirm && !value) throw fieldError('value', `${f.label} is required.`);
  if (i.confirm) { await updateRecord(ctx, 'member', d.member_id!, { [f.field]: value }, { reason: `Heard in a session, confirmed by ${ctx.user.name}` }); await trail(ctx, d, 'detail_confirmed', `${f.label}: said by the member in a session, confirmed by ${ctx.user.name}`); }
  f.done = { how: i.confirm ? 'confirmed' : 'rejected', by: ctx.user.name, at: now().toISOString(), ...(i.confirm ? { value } : {}) }; await keep(d, c); return shownDraft(ctx, await draftOf(ctx, id, false));
}

// ---------- Time ----------

/** Warns two days ahead, deletes what nobody approved, and writes drafts whose sound never arrived from what the devices heard. */
export async function tendDrafts(): Promise<void> {
  await draftsDue();
  const { notify } = await import('../messaging/notify.js');
  for (const d of await query<DraftRow>(`update visit_scribe set warned_at = $1 where status = 'ready' and warned_at is null and expires_at > $1 and expires_at <= $1::timestamptz + interval '2 days' returning *`, [now()])) await notify(d.agency_id, d.owner_id, { event: 'visit.draft', kind: 'task', title: 'A note draft will be deleted soon', body: `Approve it within ${count(Math.max(1, Math.ceil((new Date(d.expires_at!).getTime() - now().getTime()) / DAY)), 'day')}, or it is deleted.`, link: d.visit_id ? `/visits/${d.visit_id}?tab=note` : `/dictations/${d.dictation_id}` }).catch(() => undefined);
  await query(`update visit_scribe set status = 'expired', sealed = null, decided_at = $1 where status = 'ready' and expires_at <= $1`, [now()]);
  await query(`update visit_scribe set status = 'failed', stage = null, problem = 'The draft was interrupted. Try again.' where status = 'making' and created_at < $1::timestamptz - interval '15 minutes'`, [now()]);
  // An approved draft keeps its passages only as long as the transcript they come from.
  await query(`update visit_scribe s set sealed = null where s.status = 'approved' and s.kind = 'note' and s.sealed is not null and s.dictation_id is null and not exists (select 1 from visit_recording r join visit_transcript t on t.recording_id = r.id where r.visit_id = s.visit_id) and not exists (select 1 from visit_caption c where c.visit_id = s.visit_id)`);
  await query(`update visit_scribe s set sealed = null from visit_dictation x where x.id = s.dictation_id and s.status = 'approved' and x.deleted_at is not null and s.sealed is not null`);
  // The short brief before an appointment has done its work once the day is over.
  await query(`update ai_draft set status = 'replaced', content = '{}', decided_at = $1 where kind = 'visit' and status in ('ready', 'accepted', 'dismissed') and content <> '{}'::jsonb and created_at < $1::timestamptz - interval '1 day'`, [now()]);
}
/** Sessions of the last day that ended without a draft, for example because the sound came late. */
export async function draftsDue(): Promise<void> {
  for (const v of await query<{ id: string }>(`select v.id from video_visit v where v.status = 'ended' and v.ended_at between $1::timestamptz - interval '1 day' and $1::timestamptz - interval '10 minutes' and exists (select 1 from visit_capture c where c.visit_id = v.id) and not exists (select 1 from visit_scribe s where s.visit_id = v.id) limit 50`, [now()])) await afterSession(v.id).catch((e) => console.error('Note draft after a session:', (e as Error).message));
}
