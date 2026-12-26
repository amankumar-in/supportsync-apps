// A note as one page: its words with their form, what stands at the top of the paper, the next steps that become work when it is signed, and what is
// attached to it. The note's own save carries all of it, so that words, times and goals never disagree. Precedents: Epic NoteWriter, Notion.
import { programName } from '../../platform/program-name.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { phoneText } from '../../lib/words.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, ifMissing } from '../../lib/errors.js';
import { getRecord, onRecordEvent, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { internal } from '../documents/internal.js';
import { fingerprint, signedText, type DocNode } from '../documents/signed-doc.js';
import { block, checkPart, documentKind, keepPart, wordsOf, withoutComments, type Words } from '../documents/words.js';
import { createTask } from './common.js';
import { toDay } from './rules.js';
import { allergyName, worstAllergySql } from './allergy-words.js';

type Row = Record<string, unknown>;
documentKind('note', { label: 'Note', own: true, open: (n) => n.status === 'draft', fields: { note: { fields: ['narrative', 'member_response', 'plan', 'content'], maps: ['content'] } } });

export const NotePart = z.object({ field: z.string().regex(/^(narrative|member_response|plan|content\.[\w-]{1,80})$/).describe('The field the words belong to.'), doc: z.array(block).max(2000).describe('The words with their form.') });
export type NotePart = z.infer<typeof NotePart>;
export const noteWords = (ctx: Ctx, note: RecordRow): Promise<Words> => wordsOf(ctx, 'note', String(note.id), { note: [note] });

/** The words typed on the page, as the plain fields that every list, print and search reads. */
export function wordsToFields(existing: RecordRow, patch: Row, parts: NotePart[]): Row {
  const out = { ...patch };
  for (const p of parts) {
    const plain = checkPart(p.doc); const [name, key] = p.field.split('.') as [string, string?];
    if (!key) { out[name] = plain || null; continue; }
    const content = { ...((out.content ?? existing.content ?? {}) as Row) }; if (plain) content[key] = plain; else delete content[key]; out.content = content;
  }
  return out;
}
export async function keepWords(ctx: Ctx, id: string, parts: NotePart[]): Promise<void> { for (const p of parts) await keepPart(ctx, { object: 'note', id }, p.field, p.doc); }
/** For a version of the draft: the form of its words, by field, without the talk about them. */
export async function wordsForVersion(ctx: Ctx, note: RecordRow): Promise<Record<string, DocNode[]> | null> {
  const parts = Object.entries(withoutComments((await noteWords(ctx, note)).parts)).map(([k, doc]) => [k.split(':')[2]!, doc] as const); return parts.length ? Object.fromEntries(parts) : null;
}
/** Bold and lists are part of what is signed. Null when the note is plain text only. */
export async function wordsHash(ctx: Ctx, note: RecordRow): Promise<string | null> { const w = await wordsForVersion(ctx, note); return w ? fingerprint(JSON.stringify(Object.keys(w).sort().map((k) => [k, signedText({ type: 'doc', content: w[k]! })]))) : null; }

/** Who the note is about and where it belongs. Fields this person may not see stay out. */
const VISIT_KIND: Record<string, 'home visit' | 'phone visit' | 'video visit' | 'office visit'> = { member_home: 'home visit', phone: 'phone visit', telehealth: 'video visit', site: 'office visit' };
export async function noteHead(ctx: Ctx, note: RecordRow) {
  const [member, program, allergies] = await Promise.all([
    note.member_id ? getRecord(ctx, 'member', String(note.member_id)).catch(ifMissing(null)) : null,
    programName(ctx.agency.id, note.program_id as string | null, note.member_id as string | null),
    note.member_id && ctx.can('allergy.view') ? query<{ allergen: string; severity: string | null; no_known_allergies: boolean | null }>(`select allergen, severity, no_known_allergies from o_allergy where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'active' order by ${worstAllergySql()}`, [ctx.agency.id, note.member_id]) : null,
  ]);
  const list = allergies?.filter((a) => !a.no_known_allergies).map((a) => allergyName(a)) ?? [];
  // What kind of visit the note belongs to comes from its appointment, never from the note type, which the author can change.
  const [event] = await query<{ location_type: string | null; is_group: boolean | null; title: string | null }>(`select location_type, is_group, title from o_calendar_event where agency_id = $1 and deleted_at is null and (note_id = $2 or id::text = $3 or roster @> jsonb_build_array(jsonb_build_object('note_id', $2::text))) limit 1`, [ctx.agency.id, note.id, note.appointment_id ?? null]);
  const facts = note.visit_facts as { modality?: string } | null | undefined;
  const visit = event?.is_group ? { kind: 'group' as const, group: event.title } : event ? { kind: VISIT_KIND[event.location_type ?? ''] ?? ('visit' as const), group: null } : note.visit_id ? { kind: facts?.modality === 'audio_only' ? 'phone visit' as const : 'video visit' as const, group: null } : null;
  return { visit, agency: ctx.agency.name, program, member: member ? `${String(member.preferred_name ?? '') || String(member.first_name ?? '')} ${String(member.last_name ?? '')}`.trim() : null, born: (member?.date_of_birth as string | null | undefined) ?? null, allergies: allergies ? (list.length ? list.join(', ') : allergies.length ? 'No known allergies' : 'Not recorded') : null };
}

/** When the visit was booked, to be offered and never filled in: how long a visit took is what staff write. */
export async function bookedTime(ctx: Ctx, note: RecordRow): Promise<{ start: string; end: string } | null> {
  if (note.status !== 'draft' || note.start_time) return null; const [e] = await query<{ start: string; end: string }>(`select to_char(start_at at time zone $3, 'HH24:MI') as start, to_char(end_at at time zone $3, 'HH24:MI') as "end" from o_calendar_event where agency_id = $1 and deleted_at is null and all_day is not true and (note_id = $2 or id::text = $4 or roster @> jsonb_build_array(jsonb_build_object('note_id', $2::text))) limit 1`, [ctx.agency.id, note.id, ctx.agency.timezone, note.appointment_id ?? null]); return e ?? null;
}

// ----- What billing will make of it -----
const PRICED = ['billable', 'service_code', 'service_date', 'start_time', 'end_time', 'duration_minutes', 'place_of_service', 'mobile_team', 'episode_id', 'program_id', 'encounter_status', 'contact_method'];
export const changesBilling = (patch: Row): boolean => PRICED.some((k) => patch[k] !== undefined);
/** The code and units this draft would be billed with, by the same choice as its charge, or what would hold it. No amounts: they stay with billing. */
export async function billingOutlook(ctx: Ctx, note: RecordRow): Promise<{ code: string | null; modifiers: string[]; units: number | null; missing: string | null } | null> {
  if (note.status !== 'draft' || note.billable !== true || !note.member_id || !note.service_date || String(note.encounter_status ?? 'completed') !== 'completed') return null;
  const { projectVisit } = await import('../billing/lines.js'); const { billingSettings } = await import('../billing/store.js');
  const r = await projectVisit(ctx, { member_id: String(note.member_id), staff_id: note.author_id as string | null, program_id: note.program_id as string | null, episode_id: note.episode_id as string | null, payer_id: null, date: toDay(note.service_date)!, minutes: Number(note.duration_minutes ?? 0), telehealth: ['02', '10'].includes(String(note.place_of_service ?? '')) || billingSettings(ctx).telehealthMethods.includes(String(note.contact_method ?? '')), contact_method: (note.contact_method as string | null) ?? null, service_code: (note.service_code as string | null) ?? null, self_pay: false }, new Map());
  return { code: r.code, modifiers: r.modifiers, units: r.units, missing: r.missing };
}

// ----- Next steps -----
export interface NextStep { id: string; text: string; kind: 'staff' | 'member' | 'contact'; assignee_id: string | null; backup_id: string | null; due_date: string | null; /** The care team member somebody will reach (kind `contact`), with the name as it stood when the note was written. */ contact_id?: string | null; contact_name?: string | null }
const Step = z.object({ id: z.uuid(), text: z.string().max(240, 'A next step has at most 240 characters.'), kind: z.enum(['staff', 'member', 'contact']).default('staff'), contact_id: z.uuid().nullish(), assignee_id: z.string().max(80).nullish(), backup_id: z.string().max(80).nullish(), due_date: z.iso.date().nullish() });
export async function checkSteps(ctx: Ctx, value: unknown, restricted: boolean, memberId: unknown): Promise<NextStep[] | null> {
  const parsed = z.array(Step).max(30, 'A note has at most 30 next steps.').safeParse(value ?? []); if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message ?? 'The next steps aren’t formatted correctly.');
  const steps = parsed.data.map((s): NextStep => ({ id: s.id, text: s.text.trim(), kind: s.kind, assignee_id: s.kind !== 'member' ? s.assignee_id ?? null : null, backup_id: s.kind !== 'member' ? s.backup_id ?? null : null, due_date: s.due_date ?? null, ...(s.kind === 'contact' ? { contact_id: s.contact_id ?? null } : {}) }));
  const team = [...new Set(steps.map((s) => s.contact_id).filter((x): x is string => Boolean(x)))]; const known = new Map(team.length ? (await query<{ id: string; name: string }>(`select id::text, name from o_care_team_member where agency_id = $1 and member_id = $2 and id = any($3::uuid[])`, [ctx.agency.id, memberId, team])).map((x) => [x.id, x.name]) : []);
  for (const s of steps) if (s.kind === 'contact') { const name = known.get(s.contact_id ?? ''); if (!name) throw badRequest('Choose somebody on this member’s care team for the next step.'); s.contact_name = name; }
  if (restricted && steps.some((s) => s.kind === 'member')) throw badRequest('A restricted note can’t include a next step for the member, because next steps show on the member website.');
  const people = [...new Set(steps.flatMap((s) => [s.assignee_id, s.backup_id]).filter((x): x is string => Boolean(x)))];
  if (people.length && (await query(`select 1 from membership where agency_id = $1 and user_id = any($2::text[]) and status = 'active'`, [ctx.agency.id, people])).length < people.length) throw badRequest('One of the people chosen for a next step no longer works here.');
  return steps.length ? steps : null;
}
/** Whom to reach and how, for the person who does the step. */
async function contactWords(ctx: Ctx, s: NextStep): Promise<string> {
  if (s.kind !== 'contact' || !s.contact_id) return ''; const [c] = await query<{ name: string; organization_name: string | null; phone: string | null }>(`select name, organization_name, phone from o_care_team_member where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, s.contact_id]);
  return c ? ` Contact ${[c.name, c.organization_name, phoneText(c.phone)].filter(Boolean).join(', ')}. Check what may be shared before you reach out.` : '';
}
const stepKey = (id: string) => `note_step:${id}`;
/** Signing turns the steps into work: a task for staff, a to-do on the member website for the member. A step has one of them, however often the note is signed or corrected. */
export async function stepsToWork(ctx: Ctx, note: RecordRow): Promise<number> {
  let made = 0;
  for (const s of (note.next_steps ?? []) as NextStep[]) {
    if (!s.text) continue; const key = stepKey(s.id);
    if (s.kind === 'member') {
      if ((await query(`select 1 from portal_todo where agency_id = $1 and source_key = $2 and status <> 'cancelled'`, [ctx.agency.id, key])).length) continue;
      const { createTodo } = await import('../portal/service.js'); await createTodo(ctx, String(note.member_id), { kind: 'confirm', title: 'From your visit', question: s.text, due_on: s.due_date, source_key: key }); made += 1; continue;
    }
    if ((await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null`, [ctx.agency.id, key])).length) continue;
    // The words of a restricted note stay in the note: a task is read by more people.
    const task = await createTask(ctx, { subject: note.sensitive === true ? `Follow up on note ${String(note.number)}` : s.text, description: `Next step from note ${String(note.number)}.${note.sensitive === true ? '' : await contactWords(ctx, s)}`, assignee_id: s.assignee_id ?? String(note.author_id), due_date: s.due_date, member_id: String(note.member_id), episode_id: (note.episode_id as string | null) ?? null, type: 'follow_up', source: 'Note', source_key: key, words: true });
    if (s.backup_id) await updateRecord(ctx, 'task', task.id, { backup_assignee_id: s.backup_id }, { system: true }); made += 1;
  }
  return made;
}
/** What became of each step, for the signed note. */
export async function stepWork(ctx: Ctx, note: RecordRow): Promise<Record<string, { task_id: string | null; status: string }>> {
  const keys = ((note.next_steps ?? []) as NextStep[]).map((s) => stepKey(s.id)); if (!keys.length) return {};
  const [tasks, todos] = await Promise.all([ctx.can('task.view') ? query<{ id: string; source_key: string; status: string }>(`select id::text, source_key, status from o_task where agency_id = $1 and source_key = any($2::text[]) and deleted_at is null`, [ctx.agency.id, keys]) : [], query<{ source_key: string; status: string }>(`select source_key, status from portal_todo where agency_id = $1 and source_key = any($2::text[])`, [ctx.agency.id, keys])]);
  return Object.fromEntries([...todos.map((t) => [t.source_key.slice(10), { task_id: null, status: t.status }] as const), ...tasks.map((t) => [t.source_key.slice(10), { task_id: t.id, status: t.status }] as const)]);
}
// A note for the wrong person made work for the wrong person.
onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  if (type !== 'updated' || object !== 'note' || !changes.status || record.status !== 'entered_in_error') return; const keys = ((record.next_steps ?? []) as NextStep[]).map((s) => stepKey(s.id)); if (!keys.length) return; const why = `Note ${String(record.number)} was entered in error`;
  for (const t of await query<{ id: string }>(`select id from o_task where agency_id = $1 and source_key = any($2::text[]) and deleted_at is null and status not in ('done', 'cancelled')`, [ctx.agency.id, keys])) await updateRecord(ctx, 'task', t.id, { status: 'cancelled', cancel_reason: why }, { system: true });
  await query(`update portal_todo set status = 'cancelled', cancel_reason = $3, updated_at = $4 where agency_id = $1 and source_key = any($2::text[]) and status in ('open', 'returned', 'call_requested', 'reported')`, [ctx.agency.id, keys, why, now()]);
});

// ----- Files and assessments that belong to the note -----
export interface Attached { object: 'document' | 'form_response'; id: string; label: string }
export async function checkAttached(ctx: Ctx, memberId: unknown, value: unknown, restricted: boolean): Promise<Attached[] | null> {
  const parsed = z.array(z.object({ object: z.enum(['document', 'form_response']), id: z.uuid() })).max(30, 'A note has at most 30 attachments.').safeParse(value ?? []); if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message ?? 'The attachments aren’t formatted correctly.');
  const out: Attached[] = [];
  for (const a of parsed.data) {
    const r = await getRecord(ctx, a.object, a.id); if (r.member_id !== memberId) throw badRequest('Only files and assessments of this member can be attached.');
    if (a.object === 'form_response' && r.status === 'draft') throw badRequest('Finish the assessment before you attach it.');
    // A file shares the privacy of the note it was put on.
    if (a.object === 'document' && restricted && r.sensitive !== true) await updateRecord(ctx, 'document', a.id, internal({ sensitive: true }), { system: true });
    out.push({ ...a, label: a.object === 'document' ? String(r.name) : `${String(r.form_name)} ${String(r.number)}` });
  }
  return out.length ? out : null;
}
