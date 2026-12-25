import { stillToCome } from '../../lib/agency-date.js';
// Notes workflow: templates, drafts with version history, copy-forward, signing, co-signature,
// lock, amendments, late entry, restricted notes, the unsigned-notes worklist, golden thread
// (links to care plan goals) and group sessions.
import { stillToCome } from '../../lib/agency-date.js';
import { reachOf } from '../../platform/staff-roles.js';
import { orOpened } from '../../platform/sensitive.js';
import { isEcmSql } from '../casework/program-rules.js';
import { openSuggestions, plainOf } from '../documents/words.js';
import { billingOutlook, bookedTime, changesBilling, checkAttached, checkSteps, keepWords, noteHead, noteWords, stepsToWork, stepWork, wordsForVersion, wordsHash, wordsToFields, type NotePart } from './note-document.js';
import { meetTyped } from '../../platform/typed-over.js';
import { refuseOthersPen } from './pen.js';
import { composeMentalStatus, cosignFor, freezeIfDue, isOffered, planCheck, refuseFrozen, riskTask, ruleFor, ruleProblems, rulesView, templateFits, templateRefusal, withTypeDefaults, type TemplateQuery } from './note-rules.js';
import { assertTraineeSupervised } from './note-corrections.js';
import { assertDisclosed } from '../workforce/disclosure.js';
import { randomBytes } from 'node:crypto';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, conflict, forbidden, HttpError, logFailure, notFound, ifMissing, fits } from '../../lib/errors.js';
import { visitOfOpenNote, visitProblems, visitSigned } from '../scheduling/one-visit.js';
import { agreedBy } from '../billing/lines.js';
import { billingSettings } from '../billing/store.js';
import { createRecord, getRecord, openSql, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { allFields, displayValue, evaluateForm, isEmpty, isInput, tr, type Answers, type FormDefinition } from './forms-eval.js';
import { listForms, publishedForm } from './forms.js';
import { assertChecked, assertMaySee, closeReview, createTask, logEvent, namedReviewer, openReview, settingsOf, signerOf, supervisorOf, sys, sysCreate, sysUpdate, todayOf } from './common.js';
import { buildAmendment, clampPercent, copyForward, cosignRequirement, noteAging, noteContentHash, signedNoteFields, signingProblems, timesOverlap, toDay, type Amendment } from './rules.js';

// ----- Templates -----
/** The templates this person is offered for this kind of note: approved ones assigned to the type, program, appointment type and their credential. */
export async function noteTemplatesFor(ctx: Ctx, noteType?: string, q: TemplateQuery = {}) {
  const forms = (await listForms(ctx, { category: 'note_template', status: 'published', noteType })).forms.filter((f) => isOffered(ctx, f) && templateFits(ctx, f, { ...q, noteType }));
  // The template the type's rule starts with, so the start screen can show it chosen.
  const standard = noteType ? (await ruleFor(ctx, { type: noteType, program_id: q.programId ?? null })).template_form_id : null;
  return { forms, total: forms.length, default_template_id: forms.some((f) => f.id === standard) ? standard : null };
}

/** The template's answers as plain text, so lists, search and printing work for templated notes too. */
export function renderContent(def: FormDefinition, content: Answers): string {
  const evaluation = evaluateForm(def, content);
  return allFields(def).filter((f) => isInput(f) && evaluation.visible[f.key] && !isEmpty(evaluation.values[f.key]))
    .map((f) => `${tr(f.label)}:\n${displayValue(f, evaluation.values[f.key])}`).join('\n\n');
}

async function templateOf(ctx: Ctx, note: Record<string, unknown>): Promise<{ def: FormDefinition; version: number } | null> {
  if (!note.template_form_id) return null;
  const published = await publishedForm(ctx, String(note.template_form_id), note.template_version ? Number(note.template_version) : undefined);
  return { def: published.definition, version: published.version };
}

// ----- Reading -----
async function loadNote(ctx: Ctx, id: string, audit = false): Promise<RecordRow> {
  const note = await getRecord(ctx, 'note', id, { audit });
  assertMaySee(ctx, note, 'note');
  return note;
}

export interface OverlapWarning { noteId: string; number: string; with: 'same_staff' | 'same_member'; start_time: string | null; end_time: string | null; message: string }
/** Other notes on the same day that overlap in time for the same staff member or the same member. A warning, never a block. */
export async function overlapWarnings(ctx: Ctx, note: Record<string, unknown>): Promise<OverlapWarning[]> {
  const day = toDay(note.service_date);
  if (!day || !note.start_time) return [];
  const rows = await query<Record<string, unknown>>(
    `select id, number, member_id, author_id, service_date, start_time, end_time, duration_minutes, group_session_id from o_note
      where agency_id = $1 and deleted_at is null and service_date = $2::date and start_time is not null and id <> $3 and status not in ('superseded', 'entered_in_error', 'closed_unsigned') and id is distinct from $6
        and (author_id = $4 or member_id = $5) and coalesce(encounter_status, 'completed') = 'completed'`,
    [ctx.agency.id, day, note.id ?? '00000000-0000-0000-0000-000000000000', note.author_id ?? ctx.user.id, note.member_id, note.corrects_id ?? null],
  );
  const me = { service_date: day, start_time: String(note.start_time), end_time: (note.end_time as string | null) ?? null, duration_minutes: (note.duration_minutes as number | null) ?? null };
  return rows.filter((other) => {
    // One group session produces many notes at the same time for the facilitator; that is not an overlap.
    if (note.group_session_id && other.group_session_id === note.group_session_id) return false;
    return timesOverlap(me, { service_date: day, start_time: String(other.start_time), end_time: other.end_time as string | null, duration_minutes: other.duration_minutes as number | null });
  }).map((other) => {
    const sameStaff = other.author_id === (note.author_id ?? ctx.user.id);
    return {
      noteId: String(other.id), number: String(other.number), with: sameStaff ? 'same_staff' as const : 'same_member' as const, start_time: other.start_time as string | null, end_time: other.end_time as string | null,
      message: sameStaff ? `This time overlaps another note by the same staff member (${other.number}).` : `This time overlaps another note for the same member (${other.number}).`,
    };
  });
}

/** An enrolled care management case is served from a care plan. True when a service note stands on a case that has none in effect. */
async function lacksPlan(ctx: Ctx, note: Record<string, unknown>): Promise<boolean> {
  if (!note.episode_id || note.billable === false || ['outreach', 'administrative', 'supervision'].includes(String(note.type ?? ''))) return false;
  return (await query(`select 1 from o_episode e join o_program p on p.id = e.program_id where e.agency_id = $1 and e.id = $2 and e.stage = 'enrolled' and (${isEcmSql('p')} or p.type = 'ccm') and not exists (select 1 from o_care_plan c where c.episode_id = e.id and c.deleted_at is null and c.status = 'active')`, [ctx.agency.id, note.episode_id])).length > 0;
}

export async function getNote(ctx: Ctx, id: string) {
  const note = await freezeIfDue(ctx, await loadNote(ctx, id, true));
  const template = await templateOf(ctx, note).catch(ifMissing(null));
  const links = (note.goal_links ?? []) as GoalLink[];
  const goals = links.length ? await query(`select id, goal, domain, status, progress_pct, care_plan_id from o_care_plan_goal where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, links.map((l) => l.goal_id)]) : [];
  const aging = note.status === 'draft' && note.sign_due_at ? noteAging(new Date(note.sign_due_at as string), now()) : null;
  // ECM core services belong to notes of an ECM case; the screen asks for them only there.
  const ecm = await query<{ id: string }>(`select e.id from o_episode e join o_program p on p.id = e.program_id where e.agency_id = $1 and e.member_id = $2 and e.deleted_at is null and ${isEcmSql('p')}`, [ctx.agency.id, note.member_id]);
  const [booked, billing, words, head, work, supervisor] = await Promise.all([bookedTime(ctx, note), billingOutlook(ctx, note), noteWords(ctx, note), noteHead(ctx, note), stepWork(ctx, note), note.status === 'draft' ? cosignPerson(ctx, (note.cosigner_id as string | null) ?? (await supervisorOf(ctx, String(note.author_id), note.episode_id as string | null))) : null]);
  return {
    /** The visit this note is about: where it stands, its times, and whether it can be ended from here. */ visit: await visitOfOpenNote(ctx, note),
    ecmEpisodes: ecm.map((e) => e.id), booked, billing, words, head, /** The task or to-do each next step became. */ work, /** Who co-signs unless the author chooses someone else. */ supervisor: supervisor && supervisor.id !== note.author_id ? supervisor : null,
    note, template: template ? { definition: template.def, version: template.version } : null, goals,
    warnings: note.status === 'draft' ? await overlapWarnings(ctx, note) : [], aging, noPlan: note.status === 'draft' && (await planCheck(ctx, note)) === 'warn' && (await lacksPlan(ctx, note)),
    rules: await rulesView(ctx, note, template?.def ?? null),
    can: {
      edit: note.status === 'draft' && ctx.can('note.edit'),
      sign: note.status === 'draft' && note.author_id === ctx.user.id,
      cosign: note.status === 'pending_cosign' && ctx.can('notes.cosign') && note.author_id !== ctx.user.id,
      amend: ['signed', 'amended'].includes(String(note.status)) && ctx.can('notes.amend_signed'),
      close: note.status === 'draft' && note.author_id !== ctx.user.id && ctx.can('notes.cosign') && (await (await import('./note-corrections.js')).authorGone(ctx.agency.id, note.author_id as string | null)),
      correct: ['signed', 'amended', 'pending_cosign'].includes(String(note.status)) && ctx.can('notes.amend_signed') && (note.author_id === ctx.user.id || ctx.can('notes.cosign')),
    },
  };
}

// ----- Drafts -----
interface GoalLink { goal_id: string; intervention_ids?: string[]; progress_note?: string | null; progress_pct?: number | null; status?: string | null }

async function checkGoalLinks(ctx: Ctx, memberId: unknown, links: unknown): Promise<GoalLink[] | undefined> {
  if (links === undefined) return undefined;
  if (links === null) return [];
  if (!Array.isArray(links)) throw badRequest('The care plan goals aren’t formatted correctly.');
  const clean: GoalLink[] = links.map((l: GoalLink) => ({ goal_id: String(l.goal_id), intervention_ids: (l.intervention_ids ?? []).map(String), progress_note: l.progress_note ?? null, progress_pct: l.progress_pct === null || l.progress_pct === undefined ? null : clampPercent(l.progress_pct), status: l.status ?? null }));
  if (!clean.length) return [];
  const found = await query<{ id: string }>(`select id from o_care_plan_goal where agency_id = $1 and member_id = $2 and deleted_at is null and id = any($3::uuid[])`, [ctx.agency.id, memberId, clean.map((l) => l.goal_id)]);
  if (found.length !== new Set(clean.map((l) => l.goal_id)).size) throw badRequest('One of the goals is not on this member’s care plan.');
  return clean;
}

async function withTemplate(ctx: Ctx, patch: Record<string, unknown>, existing: Record<string, unknown> | null): Promise<Record<string, unknown>> {
  const out = { ...patch };
  const templateId = patch.template_form_id !== undefined ? patch.template_form_id : existing?.template_form_id;
  if (!templateId) return out;
  const changedTemplate = patch.template_form_id !== undefined && patch.template_form_id !== existing?.template_form_id;
  const published = await publishedForm(ctx, String(templateId), !changedTemplate && existing?.template_version ? Number(existing.template_version) : undefined);
  if (published.form.category !== 'note_template') throw badRequest('Choose a note template.');
  if (changedTemplate || !existing?.template_version) out.template_version = published.version;
  if (changedTemplate) {
    const refusal = await templateRefusal(ctx, String(templateId), { noteType: (patch.type ?? existing?.type) as string | undefined, programId: (patch.program_id ?? existing?.program_id) as string | undefined });
    if (refusal) throw badRequest(refusal);
  }
  // Templates give headings only. Text is never filled in from an earlier note.
  if (patch.content !== undefined && patch.content !== null) {
    out.content = composeMentalStatus(published.definition, patch.content as Answers);
    const text = renderContent(published.definition, out.content as Answers);
    if (text) out.narrative = text; // an empty template never wipes text typed outside it
  }
  return out;
}

export async function createNote(ctx: Ctx, input: Record<string, unknown>) {
  if (input.member_id) { await assertTraineeSupervised(ctx); await assertDisclosed(ctx, String(input.member_id)); }
  assertCan(ctx, 'note.create');
  if (input.sensitive === true && !ctx.can('phi.sensitive') && !input.restriction_reason) throw badRequest('Enter why this note is restricted.');
  const links = await checkGoalLinks(ctx, input.member_id, input.goal_links);
  const started = await withTypeDefaults(ctx, input);
  // A template that is not approved or not assigned to this kind of note does not open with it; the note starts blank.
  const templateSkipped = started.template_form_id ? await templateRefusal(ctx, String(started.template_form_id), { noteType: started.type as string, programId: (started.program_id as string | undefined) ?? undefined }) : null;
  if (templateSkipped) delete started.template_form_id;
  const patch = await withTemplate(ctx, { ...started, ...(links ? { goal_links: links } : {}), ...(input.next_steps ? { next_steps: await checkSteps(ctx, input.next_steps, input.sensitive === true, input.member_id) } : {}), ...(input.attached ? { attached: await checkAttached(ctx, input.member_id, input.attached, input.sensitive === true) } : {}) }, null);
  const { template_version, ...rest } = patch;
  let note = await createRecord(ctx, 'note', rest);
  if (template_version) note = await sysUpdate(ctx, 'note', note.id, { template_version });
  await snapshot(ctx, note, 'created');
  return { note, warnings: await overlapWarnings(ctx, note), templateSkipped };
}

/** Words written before a template was chosen go into its first section for running text, so that none of them disappear from the page. */
async function intoTemplate(ctx: Ctx, existing: RecordRow, patch: Record<string, unknown>): Promise<{ field: string; content: Answers; doc: NotePart['doc'] | null } | null> {
  const words = String(patch.narrative ?? existing.narrative ?? '').trim(); if (!patch.template_form_id || existing.template_form_id || !words || Object.keys((patch.content ?? existing.content ?? {}) as object).length) return null;
  const first = allFields((await publishedForm(ctx, String(patch.template_form_id))).definition).find((f) => f.type === 'long_text' && !f.readOnly); if (!first) return null;
  return { field: `content.${first.key}`, content: { [first.key]: words }, doc: (await noteWords(ctx, existing)).parts[`note:${existing.id}:narrative`] ?? null };
}

/** What an open page sends with its words: the version it knows, and what the fields it changed held then. */
type DraftOptions = { version?: string; was?: Record<string, unknown>; keepVersion?: boolean; parts?: NotePart[] };
/** Kept in step with the visit by scheduling/one-visit.ts. A time that somebody typed stays as typed, also when the visit ended meanwhile. */
const OF_THE_VISIT = ['service_date', 'start_time', 'end_time', 'duration_minutes', 'encounter_status'];
const minutes = (t: unknown): number | null => { const m = /^(\d{2}):(\d{2})/.exec(String(t ?? '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
/** The note changed while its page was open: the visit ended on the phone, a session added its words. What was typed goes on top of the note as it stands now, and only the same words changed twice ask. */
function onTop(existing: RecordRow, patch: Record<string, unknown>, options: DraftOptions): Record<string, unknown> {
  if (!options.was) return patch;
  const { values, clash } = meetTyped(options.was, existing, patch); const asks = clash.filter((path) => !OF_THE_VISIT.includes(path));
  if (asks.length) throw conflict('Someone else changed the same words while you were writing.');
  // The length follows a typed start or end, whichever side the other time came from.
  if ((values.start_time !== undefined || values.end_time !== undefined) && !('duration_minutes' in values && 'start_time' in values && 'end_time' in values)) { const from = minutes(values.start_time ?? existing.start_time); const to = minutes(values.end_time ?? existing.end_time); if (from !== null && to !== null && to > from) values.duration_minutes = to - from; }
  return values;
}
/** Words that came from elsewhere stand under the typed ones; the kept form of the text gets them too, or it would no longer fit its words. */
function withAdded(parts: NotePart[], values: Record<string, unknown>): NotePart[] {
  return parts.map((p) => { const [name, key] = p.field.split('.') as [string, string?]; const whole = String((key ? (values.content as Answers | undefined)?.[key] : values[name]) ?? ''); const typed = plainOf(p.doc); if (whole === typed || !whole.startsWith(typed)) return p;
    return { ...p, doc: [...p.doc, ...whole.slice(typed.length).replace(/^\n/, '').trimEnd().split('\n').map((l) => (l ? { type: 'paragraph', content: [{ type: 'text', text: l }] } : { type: 'paragraph' }))] as NotePart['doc'] }; });
}

/** Saves a draft. Called by autosave every few seconds; a copy goes into the version history every few minutes. */
export async function saveDraft(ctx: Ctx, id: string, given: Record<string, unknown>, options: DraftOptions = {}) {
  // Between reading and writing the visit can end once more: then the words go on top of that.
  for (let left = 3; ; left -= 1) { const read: { version?: string } = {}; try { return await saveOnTop(ctx, id, given, options, read); } catch (error) { if (!left || !options.was || !(error instanceof HttpError) || error.statusCode !== 409 || !read.version || new Date((await loadNote(ctx, id)).updated_at).toISOString() === read.version) throw error; } }
}
async function saveOnTop(ctx: Ctx, id: string, given: Record<string, unknown>, options: DraftOptions, read: { version?: string }) {
  assertCan(ctx, 'note.edit');
  const existing = await loadNote(ctx, id); read.version = new Date(existing.updated_at).toISOString();
  if (existing.status !== 'draft') throw badRequest(existing.status === 'pending_cosign' ? 'This note is waiting for a co-signature and is locked.' : 'This note is signed and locked. Add an amendment instead of changing it.');
  refuseFrozen(await freezeIfDue(ctx, existing));
  const patch = onTop(existing, wordsToFields(existing, given, options.parts ?? []), options); const parts = withAdded(options.parts ?? [], patch); const restricted = (patch.sensitive ?? existing.sensitive) === true;
  if (patch.next_steps !== undefined || (patch.sensitive === true && existing.next_steps)) patch.next_steps = await checkSteps(ctx, patch.next_steps ?? existing.next_steps, restricted, existing.member_id);
  if (patch.attached !== undefined || (patch.sensitive === true && existing.attached)) patch.attached = await checkAttached(ctx, existing.member_id, patch.attached ?? existing.attached, restricted);
  const moved = await intoTemplate(ctx, existing, patch); if (moved) patch.content = moved.content;
  const links = await checkGoalLinks(ctx, existing.member_id, patch.goal_links);
  const full = await withTemplate(ctx, { ...patch, ...(links ? { goal_links: links } : {}) }, existing);
  const { template_version, ...rest } = full;
  let note = await updateRecord(ctx, 'note', id, rest, { version: options.was ? read.version : options.version });
  if (template_version && Number(template_version) !== Number(existing.template_version ?? 0)) note = await sysUpdate(ctx, 'note', id, { template_version });
  await keepWords(ctx, id, parts); if (moved?.doc) await keepWords(ctx, id, [{ field: moved.field, doc: moved.doc }]);
  // The autosave time is not an edit: it is stamped without touching "last changed" or the audit trail.
  const savedAt = now();
  await query(`update o_note set autosaved_at = $3 where id = $1 and agency_id = $2`, [id, ctx.agency.id, savedAt]);
  note.autosaved_at = savedAt.toISOString();
  const last = await query<{ saved_at: string }>(`select saved_at from o_note_version where agency_id = $1 and note_id = $2 and deleted_at is null order by version desc limit 1`, [ctx.agency.id, id]);
  const due = !last[0] || now().getTime() - new Date(last[0].saved_at).getTime() >= settingsOf(ctx).draftVersionMinutes * 60_000;
  if (options.keepVersion || due) await snapshot(ctx, note, options.keepVersion ? 'saved' : 'autosave');
  if (patch.content !== undefined) await riskTask(ctx, note);
  return { note, ...(changesBilling(patch) ? { billing: await billingOutlook(ctx, note) } : {}), warnings: await overlapWarnings(ctx, note) };
}

const snapshotOf = (note: Record<string, unknown>) => Object.fromEntries([...signedNoteFields, 'sensitive', 'late_entry_reason'].map((k) => [k, note[k] ?? null]));
async function snapshot(ctx: Ctx, note: RecordRow, reason: string): Promise<void> {
  const words = await wordsForVersion(ctx, note); const content = { ...snapshotOf(note), ...(words ? { words } : {}) };
  const last = await query<{ version: number; snapshot: unknown }>(`select version, snapshot from o_note_version where agency_id = $1 and note_id = $2 and deleted_at is null order by version desc limit 1`, [ctx.agency.id, note.id]);
  if (last[0] && JSON.stringify(last[0].snapshot) === JSON.stringify(JSON.parse(JSON.stringify(content))) && reason === 'autosave') return;
  const version = Number(last[0]?.version ?? 0) + 1;
  await sysCreate(ctx, 'note_version', { note_id: note.id, version, snapshot: content, reason, saved_at: now().toISOString(), saved_by: ctx.user.id, owner_id: note.owner_id });
  await query(`update o_note set draft_version = $3 where id = $1 and agency_id = $2`, [note.id, ctx.agency.id, version]);
}

export async function noteVersions(ctx: Ctx, id: string) {
  await loadNote(ctx, id);
  const versions = await query(`select v.id, v.version, v.reason, v.saved_at, v.saved_by, u.name as saved_by_name, v.snapshot from o_note_version v left join "user" u on u.id = v.saved_by where v.agency_id = $1 and v.note_id = $2 and v.deleted_at is null order by v.version desc`, [ctx.agency.id, id]);
  return { versions };
}

export async function restoreVersion(ctx: Ctx, id: string, versionId: string) {
  assertCan(ctx, 'note.edit');
  const note = await loadNote(ctx, id);
  if (note.status !== 'draft') throw badRequest('Only a draft can go back to an earlier version.');
  const rows = await query<{ snapshot: Record<string, unknown>; version: number }>(`select snapshot, version from o_note_version where agency_id = $1 and note_id = $2 and id = $3 and deleted_at is null`, [ctx.agency.id, id, versionId]);
  if (!rows[0]) throw notFound('Version');
  await snapshot(ctx, note, 'before restore');
  const editable = ['narrative', 'member_response', 'plan', 'content', 'shared_section', 'participants', 'member_present', 'core_services', 'goal_links', 'next_steps', 'attached', 'duration_minutes', 'start_time', 'end_time', 'contact_method', 'place_of_service', 'mobile_team', 'encounter_status'];
  const restored = await updateRecord(ctx, 'note', id, Object.fromEntries(editable.map((k) => [k, rows[0]!.snapshot[k] ?? null])));
  await keepWords(ctx, id, Object.entries((rows[0].snapshot.words ?? {}) as Record<string, NotePart['doc']>).map(([field, doc]) => ({ field, doc })));
  await snapshot(ctx, restored, `restored version ${rows[0].version}`);
  return { note: restored };
}

/** Starts a new draft from an earlier note, only where its template allows it. The copied text is marked and each part is reviewed before signing (CLIN-040). */
export async function copyForwardNote(ctx: Ctx, input: { memberId: string; fromNoteId?: string; serviceDate?: string }) {
  assertCan(ctx, 'note.create');
  let previousId = input.fromNoteId;
  if (!previousId) {
    const rows = await query<{ id: string }>(
      `select n.id from o_note n join o_form_definition f on f.id = n.template_form_id and f.copy_forward where n.agency_id = $1 and n.member_id = $2 and n.author_id = $3 and n.deleted_at is null and n.status in ('signed','amended','pending_cosign') ${ctx.can('phi.sensitive') ? '' : 'and (coalesce(n.sensitive, false) = false or n.created_by = $3)'} order by n.service_date desc, n.created_at desc limit 1`,
      [ctx.agency.id, input.memberId, ctx.user.id],
    );
    if (!rows[0]) throw badRequest('You have no earlier note for this member whose template allows copying forward.');
    previousId = rows[0].id;
  }
  const previous = await loadNote(ctx, previousId);
  if (previous.member_id !== input.memberId) throw badRequest('That note is for a different member.');
  const template = await templateOf(ctx, previous);
  const [form] = previous.template_form_id ? await query<{ copy_forward: boolean | null }>(`select copy_forward from o_form_definition where agency_id = $1 and id = $2`, [ctx.agency.id, previous.template_form_id]) : [];
  if (!template || !form?.copy_forward) throw badRequest('Copying forward is off for this note’s template.');
  const { values, copied } = copyForward(previous, settingsOf(ctx).copyForwardFields);
  const { template_form_id, ...rest } = values;
  // The written answers of the template come across; choices such as a risk level are answered again each time.
  const fields = allFields(template.def).filter((f) => ['long_text', 'short_text'].includes(f.type) && !f.key.startsWith('mse_') && !isEmpty(((previous.content ?? {}) as Answers)[f.key]));
  const content = Object.fromEntries(fields.map((f) => [f.key, ((previous.content ?? {}) as Answers)[f.key]])) as Answers;
  const created = await createNote(ctx, { ...rest, template_form_id: template_form_id ?? previous.template_form_id, content, member_id: input.memberId, episode_id: previous.episode_id, program_id: previous.program_id, type: previous.type, service_date: input.serviceDate ?? todayOf(ctx), sensitive: previous.sensitive === true, restriction_reason: previous.restriction_reason ?? null });
  const sections = fields.map((f) => ({ key: f.key, label: tr(f.label), confirmed: false }));
  const note = await sysUpdate(ctx, 'note', created.note.id, { copied_from_note_id: previous.id, copied_fields: { from_number: previous.number, from_service_date: toDay(previous.service_date), fields: copied, sections, at: now().toISOString() } });
  return { note, copied, from: { id: previous.id, number: previous.number, service_date: previous.service_date } };
}

// ----- Signing -----
async function cosignPerson(ctx: Ctx, userId: string | null | undefined): Promise<{ id: string; name: string } | null> {
  if (!userId) return null;
  const rows = await query<{ user_id: string; name: string; permissions: string[] }>(`select m.user_id, u.name, held_permissions(m.agency_id, m.user_id) as permissions from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [ctx.agency.id, userId]);
  if (!rows[0] || !rows[0].permissions.includes('notes.cosign')) return null;
  return { id: rows[0].user_id, name: rows[0].name };
}

/** Whether a "reached no one" contact on this note counts as an outreach attempt, which billing may charge for. Mirrors billing's charge capture. */
async function outreachAttempt(ctx: Ctx, note: Record<string, unknown>): Promise<boolean> {
  const billing = billingSettings(ctx);
  if (billing.billUnreachedAttempts || billing.outreachNoteTypes.includes(String(note.type ?? ''))) return true;
  if (!note.episode_id) return false;
  const [episode] = await query<Record<string, unknown>>(`select stage, enrolled_on::text, engagement_status, engagement_status_date::text from o_episode where id = $1 and agency_id = $2 and deleted_at is null`, [note.episode_id, ctx.agency.id]);
  return Boolean(episode) && !agreedBy(episode!, String(note.service_date ?? '').slice(0, 10));
}

export async function signNote(ctx: Ctx, id: string, input: { cosignerId?: string | null; lateEntryReason?: string | null } = {}) {
  const note = await loadNote(ctx, id);
  if (note.author_id !== ctx.user.id) throw forbidden('Only the person who wrote a note can sign it.');
  await refuseOthersPen(ctx, 'note', id);
  const settings = settingsOf(ctx);
  const personFlag = ctx.membership.preferences?.requires_cosign === true || cosignFor(ctx)?.required === true;
  const decision = cosignRequirement({ roleKey: ctx.role.key, roleKind: ctx.role.based_on, noteType: note.type as string | null, personFlag, requested: note.cosign_requested === true || Boolean(input.cosignerId) }, settings);
  // People whose notes always go to a supervisor sign as the author even when their role cannot sign notes on its own.
  if (!ctx.can('notes.sign') && !decision.required) throw forbidden('Your role does not allow you to sign notes.');
  const problems = signingProblems(note, { billableAttempt: await outreachAttempt(ctx, note) });
  // Workforce: an expired essential credential stops the signature only when the agency set that rule for its type.
  const signGate = await (await import('../workforce/checks.js')).credentialGate(ctx.agency.id, ctx.user.id, 'sign', note.service_date instanceof Date ? note.service_date.toISOString().slice(0, 10) : note.service_date ? String(note.service_date).slice(0, 10) : todayOf(ctx));
  if (!signGate.allowed && signGate.message) problems.push(signGate.message.replace('This person cannot sign', 'You cannot sign a note'));
  const visitDay = note.service_date instanceof Date ? note.service_date.toISOString().slice(0, 10) : note.service_date ? String(note.service_date).slice(0, 10) : null;
  if (visitDay && stillToCome(ctx.agency.timezone, visitDay, (note.end_time ?? note.start_time) as string | null)) problems.push('This visit has not taken place yet. The note stays a draft until it has.');
  const template = await templateOf(ctx, note);
  if (template) {
    const evaluation = evaluateForm(template.def, (note.content ?? {}) as Answers, { today: todayOf(ctx) });
    problems.push(...evaluation.errors.map((e) => e.message));
  }
  if ((await planCheck(ctx, note)) === 'block' && (await lacksPlan(ctx, note))) problems.push('The case has no active care plan, and your agency does not allow signing without one.');
  if (openSuggestions(await noteWords(ctx, note))) problems.push('Accept or reject every suggestion first.');
  // The note type's required elements, the ECM core service, copied text and the code (note-rules.ts), each with its field.
  const visit = await visitProblems(ctx, note);
  // Refused here, where notes are signed, whatever the visit's own rules answer. Said once: not again where they already say it lies ahead.
  const visitDay = note.service_date instanceof Date ? note.service_date.toISOString().slice(0, 10) : note.service_date ? String(note.service_date).slice(0, 10) : null;
  if (visitDay && !visit.some((p) => p.message.includes('still ahead')) && stillToCome(ctx.agency.timezone, visitDay, (note.end_time ?? note.start_time) as string | null)) problems.push('This visit has not taken place yet. The note stays a draft until it has.');
  const ruled = [...visit, ...await ruleProblems(ctx, note)];
  const all = [...problems.map((message) => ({ path: message === 'Contact method is required.' ? 'contact_method' : 'note', message })), ...ruled];
  if (all.length) {
    const error = new HttpError(400, 'invalid_input', all.length === 1 ? all[0]!.message : `Before signing: ${all.map((p) => p.message).join(' ')}`);
    (error as HttpError & { fields?: unknown }).fields = all;
    throw error;
  }
  let cosigner: { id: string; name: string } | null = null;
  if (decision.required) {
    const named = await namedReviewer(ctx, { type: 'cosign', episode_id: note.episode_id as string | null });
    const wanted = input.cosignerId ?? (note.cosigner_id as string | null) ?? cosignFor(ctx)?.cosignerId ?? named?.user ?? (named?.role ? null : await supervisorOf(ctx, ctx.user.id, note.episode_id as string | null));
    if (wanted === ctx.user.id) throw badRequest('You cannot co-sign your own note. Choose another co-signer.');
    cosigner = await cosignPerson(ctx, wanted);
    if (wanted && !cosigner) throw badRequest('The person chosen cannot co-sign notes. Choose a supervisor.');
    // With no supervisor on file the note still goes to the queue, where anyone who may co-sign can pick it up.
  }
  const signer = signerOf(ctx);
  const at = now().toISOString();
  const saved = await sysUpdate(ctx, 'note', id, {
    status: decision.required ? 'pending_cosign' : 'signed', signed_at: at, signed_by: signer.id, signer_name: signer.name, signature_credentials: signer.credentials,
    content_hash: noteContentHash(note), words_hash: await wordsHash(ctx, note), cosign_required: decision.required, cosign_reason: decision.reason, cosigner_id: cosigner?.id ?? null,
    returned_at: null, return_comment: null, ...(input.lateEntryReason ? { late_entry_reason: fits(input.lateEntryReason, 250, 'late_entry_reason') } : {}),
  });
  await visitSigned(ctx, saved).catch(logFailure('The appointment did not follow its signed note'));
  await snapshot(ctx, saved, 'signed'); const steps = await stepsToWork(ctx, saved);
  await riskTask(ctx, saved);
  await logEvent(ctx, 'note', saved, 'sign', `Signed by ${signer.name}${signer.credentials ? `, ${signer.credentials}` : ''}${decision.required ? '; waiting for co-signature' : ''}`);
  if (decision.required) {
    await openReview(ctx, { type: 'cosign', object: 'note', record_id: id, summary: `Note ${saved.number} to co-sign`, member_id: String(saved.member_id), episode_id: saved.episode_id as string | null, reviewer_id: cosigner?.id ?? null });
  } else await applyGoalProgress(ctx, saved);
  return { note: saved, steps, cosign: { required: decision.required, reason: decision.reason, cosigner } };
}

export async function cosignNote(ctx: Ctx, id: string, input: { comment?: string | null } = {}) {
  assertCan(ctx, 'notes.cosign');
  const note = await getRecord(ctx, 'note', id, { system: true, audit: true });
  assertMaySee(ctx, note, 'note');
  if (note.status !== 'pending_cosign') throw badRequest('This note is not waiting for a co-signature.');
  if (note.author_id === ctx.user.id || note.signed_by === ctx.user.id) throw forbidden('You cannot co-sign your own note.');
  await (await import('../workforce/supervision.js')).assertSupervises(ctx, note.author_id as string | null); await assertChecked(ctx, 'note', id, 'cosign');
  if (!(await unchanged(ctx, note))) throw badRequest('This note changed after it was signed. Return it to the author.');
  const signer = signerOf(ctx);
  // The co-signature records its own time; the author's signature time is not touched.
  const saved = await sysUpdate(ctx, 'note', id, { status: 'signed', cosigner_id: signer.id, cosigned_at: now().toISOString(), cosigner_name: signer.name, cosigner_credentials: signer.credentials, cosign_comment: input.comment ?? null });
  await closeReview(ctx, 'note', id, 'cosign', 'approved', input.comment);
  await logEvent(ctx, 'note', saved, 'cosign', `Co-signed by ${signer.name}${signer.credentials ? `, ${signer.credentials}` : ''}`);
  await applyGoalProgress(ctx, saved);
  return { note: saved };
}

/** The supervisor sends the note back. It becomes a draft again; the author changes it and signs again. */
export async function returnNote(ctx: Ctx, id: string, comment: string) {
  assertCan(ctx, 'notes.cosign');
  const note = await getRecord(ctx, 'note', id, { system: true });
  assertMaySee(ctx, note, 'note');
  if (note.status !== 'pending_cosign') throw badRequest('This note is not waiting for a co-signature.');
  if (comment.trim().length < 3) throw badRequest('Enter what needs to change.');
  const saved = await sysUpdate(ctx, 'note', id, { status: 'draft', signed_at: null, signed_by: null, signer_name: null, signature_credentials: null, content_hash: null, returned_at: now().toISOString(), return_comment: comment.trim() }, 'Returned for changes');
  await closeReview(ctx, 'note', id, 'cosign', 'returned', comment);
  await createTask(ctx, { subject: 'Correct the note: it was returned with comments', short: 'Correct the note', lines: [['Note', String(note.number)], comment.trim()], assignee_id: String(note.author_id), member_id: String(note.member_id), episode_id: note.episode_id as string | null, type: 'review', priority: 'high', source: 'Co-signature', source_key: `note_return:${id}` });
  return { note: saved };
}

/** Adds an amendment or addendum. The signed text is never edited. */
export async function amendNote(ctx: Ctx, id: string, input: { kind?: 'amendment' | 'addendum'; reason: string; text: string }) {
  assertCan(ctx, 'notes.amend_signed');
  const note = await loadNote(ctx, id);
  if (note.author_id !== ctx.user.id && !ctx.can('notes.cosign')) throw forbidden('Only the author or a supervisor can amend this note.');
  let amendments: Amendment[];
  try { amendments = buildAmendment(note, input, signerOf(ctx), now(), randomBytes(8).toString('hex')); }
  catch (error) { throw badRequest((error as Error).message); }
  const saved = await sysUpdate(ctx, 'note', id, { amendments, status: 'amended' }, input.reason);
  await logEvent(ctx, 'note', saved, 'amend', `${input.kind === 'addendum' ? 'Addendum' : 'Amendment'} added`, input.reason);
  return { note: saved };
}

const unchanged = async (ctx: Ctx, note: RecordRow): Promise<boolean> => noteContentHash(note) === note.content_hash && (!note.words_hash || (await wordsHash(ctx, note)) === note.words_hash);
/** Checks that a signed note still matches what was signed and that the amendment chain is unbroken. */
export async function verifyNote(ctx: Ctx, id: string) {
  const note = await loadNote(ctx, id);
  if (!note.content_hash) return { signed: false, intact: null, amendmentsIntact: null };
  return { signed: true, intact: await unchanged(ctx, note), signedAt: note.signed_at, signerName: note.signer_name, amendments: ((note.amendments ?? []) as Amendment[]).length };
}

/** Golden thread: progress recorded on a signed note is written to the care plan goals it addressed. */
async function applyGoalProgress(ctx: Ctx, note: RecordRow): Promise<void> {
  const links = (note.goal_links ?? []) as GoalLink[];
  for (const link of links) {
    const rows = await query<{ id: string; progress_log: unknown[] | null; status: string; progress_pct: number | null }>(`select id, progress_log, status, progress_pct from o_care_plan_goal where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, link.goal_id]);
    const goal = rows[0];
    if (!goal) continue;
    const entry = { at: now().toISOString(), note_id: note.id, note_number: note.number, service_date: toDay(note.service_date), by: note.author_id, by_name: note.signer_name, progress_note: link.progress_note ?? null, progress_pct: link.progress_pct ?? null, status: link.status ?? null, intervention_ids: link.intervention_ids ?? [] };
    const patch: Record<string, unknown> = { progress_log: [...(goal.progress_log ?? []), entry] };
    if (link.progress_pct !== null && link.progress_pct !== undefined) patch.progress_pct = clampPercent(link.progress_pct);
    if (link.status) patch.status = link.status;
    else if (goal.status === 'not_started') patch.status = 'in_progress';
    await sysUpdate(ctx, 'care_plan_goal', goal.id, patch, `Progress from note ${note.number}`).catch((error) => console.error('Goal progress not saved', error));
  }
}

// ----- Worklist -----
export async function unsignedWorklist(ctx: Ctx, options: { scope?: 'mine' | 'team' | 'all'; userId?: string } = {}) {
  assertCan(ctx, 'note.view');
  const scope = options.scope ?? 'mine';
  if (scope !== 'mine' && !ctx.can('notes.cosign')) throw forbidden('Only supervisors can see other people’s unsigned notes.');
  const params: unknown[] = [ctx.agency.id];
  let who = '';
  if (scope === 'mine') who = `and n.author_id = $${params.push(ctx.user.id)}`;
  else if (options.userId) who = `and n.author_id = $${params.push(options.userId)}`;
  else if (scope === 'team') who = `and n.author_id in (select user_id from staff_account where agency_id = $1 and (supervisor_user_id = $${params.push(ctx.user.id)}${ctx.membership.team_id ? ` or team_id = $${params.push(ctx.membership.team_id)}` : ''}))`;
  // Notes of the team or the whole agency: those this person co-signs, those of the people they supervise, and those of members they may open.
  const open = scope === 'mine' || reachOf(ctx, 'note') === 'all' ? '' : `and (n.cosigner_id = $${params.push(ctx.user.id)} or n.author_id in (select user_id from staff_account where agency_id = $1 and supervisor_user_id = $${params.length}) or ${openSql(ctx, 'note', 'n.id', (v) => `$${params.push(v)}`)})`;
  const sensitive = ctx.can('phi.sensitive') ? '' : `and (coalesce(n.sensitive, false) = false or n.created_by = $${params.push(ctx.user.id)}${orOpened('n')})`;
  const rows = await query<Record<string, unknown>>(
    `select n.id, n.number, n.type, n.status, n.service_date, n.start_time, n.member_id, m.first_name, m.last_name, n.author_id, u.name as author_name, n.entered_at, n.late_entry, n.sign_due_at,
            n.cosigner_id, cu.name as cosigner_name, n.signed_at, n.returned_at, n.return_comment, n.autosaved_at, n.frozen_at, coalesce(n.sensitive, false) as sensitive, n.encounter_status
       from o_note n join o_member m on m.id = n.member_id left join "user" u on u.id = n.author_id left join "user" cu on cu.id = n.cosigner_id
      where n.agency_id = $1 and n.deleted_at is null and n.status in ('draft','pending_cosign') ${who} ${open} ${sensitive}
      order by n.sign_due_at asc nulls last, n.service_date asc limit 1000`,
    params,
  );
  const at = now();
  const counts: Record<string, number> = { not_due: 0, due_soon: 0, overdue: 0, overdue_7_days: 0, overdue_30_days: 0, pending_cosign: 0, returned: 0 };
  const notes = rows.map((row): Record<string, unknown> & { aging: ReturnType<typeof noteAging> | null } => {
    const aging = row.sign_due_at ? noteAging(new Date(row.sign_due_at as string), at) : { bucket: 'not_due' as const, hoursLeft: 0, daysOverdue: 0 };
    if (row.status === 'pending_cosign') counts.pending_cosign = (counts.pending_cosign ?? 0) + 1;
    else counts[aging.bucket] = (counts[aging.bucket] ?? 0) + 1;
    if (row.returned_at && row.status === 'draft') counts.returned = (counts.returned ?? 0) + 1;
    return { ...row, aging: row.status === 'draft' ? aging : null, days_waiting_for_cosign: row.status === 'pending_cosign' && row.signed_at ? Math.floor((at.getTime() - new Date(row.signed_at as string).getTime()) / 86_400_000) : null };
  });
  // From the day of the service to the author's signature, over the last 90 days. Whoever signs everything still has a line here (CLIN-272).
  const p: unknown[] = [ctx.agency.id, at, ctx.agency.timezone];
  const whose = scope === 'mine' ? `and n.author_id = $${p.push(ctx.user.id)}` : options.userId ? `and n.author_id = $${p.push(options.userId)}` : scope === 'team' || reachOf(ctx, 'note') !== 'all' ? `and n.author_id in (select user_id from staff_account where agency_id = $1 and (supervisor_user_id = $${p.push(ctx.user.id)}${ctx.membership.team_id ? ` or team_id = $${p.push(ctx.membership.team_id)}` : ''}))` : '';
  const speed = await query<{ author_id: string; author_name: string | null; average_days: number; signed: number }>(`select n.author_id, max(u.name) as author_name, round(avg(greatest(0, (n.signed_at at time zone $3)::date - n.service_date)), 1)::float as average_days, count(*)::int as signed from o_note n left join "user" u on u.id = n.author_id where n.agency_id = $1 and n.deleted_at is null and n.signed_at > $2::timestamptz - interval '90 days' and n.service_date is not null ${whose} group by n.author_id`, p);
  const byAuthor = new Map<string, { author_id: string; author_name: string; drafts: number; overdue: number; pending_cosign: number; oldest_cosign_days: number | null; average_days: number | null; signed: number }>(speed.map((s) => [s.author_id, { author_id: s.author_id, author_name: s.author_name ?? '', drafts: 0, overdue: 0, pending_cosign: 0, oldest_cosign_days: null, average_days: s.average_days, signed: s.signed }]));
  for (const n of notes) {
    const key = String(n.author_id);
    const entry = byAuthor.get(key) ?? { author_id: key, author_name: String(n.author_name ?? ''), drafts: 0, overdue: 0, pending_cosign: 0, oldest_cosign_days: null, average_days: null, signed: 0 };
    if (n.status === 'draft') { entry.drafts++; if (n.aging && n.aging.bucket.startsWith('overdue')) entry.overdue++; } else { entry.pending_cosign++; entry.oldest_cosign_days = Math.max(entry.oldest_cosign_days ?? 0, Number(n.days_waiting_for_cosign ?? 0)); }
    byAuthor.set(key, entry);
  }
  return { scope, signDueHours: settingsOf(ctx).noteSignDueHours, counts, byAuthor: [...byAuthor.values()], notes };
}
