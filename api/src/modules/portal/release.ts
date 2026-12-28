// Which signed notes a member sees on the member website (PORT-168, 170, 171).
// Precedent: MyChart's visit notes: a note is there once it is signed, and a clinician may hold back one note.
// The default is that the member sees it: the information blocking rule (45 CFR part 171) expects it without delay. A hold is the
// exception, one note at a time, on a ground of the preventing harm exception:
//   45 CFR 171.201(c)(1) a licensed professional who treats the member decides, note by note;
//   171.201(d) the harm is a ground to refuse access under 45 CFR 164.524(a)(3): (i) danger to life or physical safety,
//   (ii) substantial harm to another person named in the note, (iii) substantial harm if a representative (here a helper) read it;
//   171.201(e) the member may ask for the decision to be reviewed (164.524(a)(4)).
// Psychotherapy notes are outside the right of access (164.524(a)(1)(i), 171.202(d)) and are never shown.
// This module reads notes. It never changes one.
import { optionsIn, screenLanguage } from '../setup/translations.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { isUuid, type Ctx } from '../../lib/context.js';
import { badRequest, conflict, ifMissing } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord, picklistOptions } from '../../platform/engine.js';
import { agencyHas } from '../platform-console/entitlements.js';
import { closeTask, createTask } from '../clinical/common.js';
import { fileRecordCopies } from '../documents/record-copies.js';
import { readBlob } from '../documents/storage.js';
import { dayIn } from '../../lib/agency-date.js';
import { licenseOf } from '../workforce/license.js';
import { openNoteReview } from '../compliance/note-review.js';
import { allowed, assertAllowed, episodeRules, logEvent, neutral, portalCtx, portalSettings, type View, type PortalSettings } from './service.js';

registerDdl(
  `create table if not exists portal_note_hold (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, note_id uuid not null, member_id uuid not null,
     reason text not null, detail text, held_by text not null, held_by_name text not null, held_at timestamptz not null, review_on date not null, ended_at timestamptz, ended_by_name text)`,
  `alter table portal_note_hold add column if not exists held_by_license text`,
  `create unique index if not exists portal_note_hold_open on portal_note_hold (note_id) where ended_at is null`,
);

/** The fixed list. `helpersOnly`: the member still reads the note. */
export const HOLD_REASONS = {
  danger: { label: 'Reading it is likely to endanger someone’s life or physical safety', helpersOnly: false },
  names_another: { label: 'It names another person who is likely to be badly harmed by it', helpersOnly: false },
  harm_by_helper: { label: 'A helper reading it is likely to cause serious harm (the member can still read it)', helpersOnly: true },
} as const;
type Reason = keyof typeof HOLD_REASONS;
const reasons = Object.keys(HOLD_REASONS) as [Reason, ...Reason[]];
const reviewKey = (id: string) => `note_hold:${id}:review`;

export interface Hold { held_by_license: string | null; id: string; note_id: string; reason: Reason; detail: string | null; held_by_name: string; held_at: Date; review_on: string }
/** Is this note held, on which ground, by whom and until when it is looked at again. Everything that gives notes to somebody (the member website, a records packet) asks here. */
export const openHold = async (agencyId: string, noteId: string): Promise<Hold | null> => (await query<Hold>(
  `select id, note_id, reason, detail, held_by_license, held_by_name, held_at, review_on::text as review_on from portal_note_hold where agency_id = $1 and note_id = $2 and ended_at is null`, [agencyId, noteId]))[0] ?? null;

/** The note as this staff member may open it: whoever cannot open it cannot hold it. */
async function theirNote(ctx: Ctx, id: string) {
  const note = isUuid(id) ? await getRecord(ctx, 'note', id).catch(ifMissing(null)) : null;
  if (!note) throw badRequest('That note was not found.');
  return note;
}

/** 45 CFR 171.201(c)(1): a licensed health care professional. A registration or a trainee's standing is not enough. */
const HOLD_LICENSES = ['lcsw', 'lpcc', 'lmft', 'psychologist', 'psych_pa', 'psych_np', 'physician'];
const holdLicense = (ctx: Ctx) => licenseOf(ctx, ctx.user.id, { types: HOLD_LICENSES });
export interface NoteSharing { /** What the member can do with it once it is signed. */ shown: boolean; /** Why notes like it are not shown at all. */ off: string | null; helpers: boolean; hold: Omit<Hold, 'note_id'> & { label: string } | null; reasons: Array<{ value: string; label: string }>; license: string | null; /** Why this person's license does not count. */ license_problem: string | null }
/** For the note's own page: whether the member reads it, and who holds it back (the same rule as `notesFor`). */
export async function noteSharing(ctx: Ctx, note: Record<string, unknown>): Promise<NoteSharing | null> {
  if (!note.member_id || !agencyHas(ctx.agency, 'clinical')) return null; const s = portalSettings(ctx.agency);
  const [program] = note.episode_id ? await query<{ id: string | null }>(`select program_id::text as id from o_episode where agency_id = $1 and id = $2`, [ctx.agency.id, note.episode_id]) : [];
  const gone = { superseded: 'The corrected note is shown instead', entered_in_error: 'The note was entered in error', closed_unsigned: 'The note was never signed' }[String(note.status)] ?? null;
  const off = gone ? gone : s.hidden.includes('health') || s.show_notes === false ? 'The agency does not show notes on the member website' : (s.notes_off_types ?? []).includes(String(note.type ?? '')) || (s.notes_off_programs ?? []).includes(String(note.program_id ?? program?.id ?? '')) ? `The agency does not show this kind of note${s.notes_off_reason ? `: ${s.notes_off_reason}` : ''}` : null;
  const hold = await openHold(ctx.agency.id, String(note.id)); const { license, problem } = ctx.can('notes.sign') ? await holdLicense(ctx) : { license: null, problem: null };
  const days = releaseDays(s, String(note.type ?? ''), String(note.program_id ?? program?.id ?? '')); const signed = note.signed_at ? new Date(String(note.signed_at)).getTime() : null;
  const waiting = !off && days > 0 && (!signed || signed + days * 86_400_000 > now().getTime()) ? `The agency shows this note ${days === 1 ? '1 day' : `${days} days`} after it is signed` : null;
  return { shown: !off && !waiting && (!hold || HOLD_REASONS[hold.reason].helpersOnly), off: off ?? waiting, helpers: !off && !hold && note.sensitive !== true, hold: hold ? { ...hold, label: HOLD_REASONS[hold.reason].label } : null, reasons: reasons.map((value) => ({ value, label: HOLD_REASONS[value].label })), license: license?.type_label ?? null, license_problem: problem };
}

defineAction({
  name: 'note_member_hold', title: 'View note holds', effect: 'read', permission: ['notes.sign'],
  description: 'Says whether one signed note is held back from the member website, and why.', input: z.object({ note_id: z.string().describe('The note.') }),
  run: async (ctx, i) => { await theirNote(ctx, i.note_id); return { hold: await openHold(ctx.agency.id, i.note_id), reasons: reasons.map((value) => ({ value, label: HOLD_REASONS[value].label })) }; },
});
defineAction({
  name: 'hold_note_from_member', title: 'Hold one note from the member', effect: 'final', permission: ['notes.sign'],
  description: 'Keeps one note off the member website because reading it is likely to cause harm. A licensed professional who treats the member decides it.',
  input: z.object({
    note_id: z.string().describe('The note.'), reason: z.enum(reasons).describe('The ground for holding it.'),
    detail: z.string().trim().min(10, 'Basis for decision is required.').max(1000).describe('The facts the decision rests on.'),
    review_on: z.iso.date().describe('When the hold is looked at again, within a year.'),
    treats: z.literal(true, 'Confirm that you treat this member.').describe('The person treats this member and decides this in their own professional judgment.'),
  }),
  run: async (ctx, i) => {
    const note = await theirNote(ctx, i.note_id);
    const { license, problem } = await holdLicense(ctx); if (!license) throw badRequest(`Holding a note needs a full professional license. ${problem}`);
    const today = dayIn(ctx.agency.timezone, now());
    if (i.review_on <= today || i.review_on > dayIn(ctx.agency.timezone, new Date(now().getTime() + 366 * 86_400_000))) throw badRequest('Choose a review date within the next year.');
    if (await openHold(ctx.agency.id, i.note_id)) throw conflict('This note is already held.');
    const [made] = await query<{ id: string }>(
      `insert into portal_note_hold (agency_id, note_id, member_id, reason, detail, held_by, held_by_name, held_at, review_on, held_by_license) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
      [ctx.agency.id, i.note_id, note.member_id, i.reason, i.detail, ctx.user.id, ctx.user.name, now(), i.review_on, license.type_label]);
    await createTask(ctx, { subject: 'Review a note held from the member', assignee_id: ctx.user.id, due_date: i.review_on, member_id: note.member_id as string, source: 'Member website', source_key: reviewKey(made!.id) });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'note_held_from_member', object: 'note', recordId: i.note_id, reason: `${i.reason}, review on ${i.review_on}`, ip: ctx.ip });
    return { ok: true };
  },
});
defineAction({
  name: 'end_note_hold', title: 'End a note hold', effect: 'final', permission: ['notes.sign'],
  description: 'Lets the member read a note that was held.', input: z.object({ note_id: z.string().describe('The note.') }),
  run: async (ctx, i) => {
    await theirNote(ctx, i.note_id);
    const hold = await openHold(ctx.agency.id, i.note_id);
    if (!hold) throw conflict('This note is not held.');
    await query(`update portal_note_hold set ended_at = $2, ended_by_name = $3 where id = $1`, [hold.id, now(), ctx.user.name]);
    await closeTask(ctx, reviewKey(hold.id));
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'note_hold_ended', object: 'note', recordId: i.note_id, ip: ctx.ip });
    return { ok: true };
  },
});

// ---------- The member's side ----------

interface Row { id: string; type: string | null; service_date: string; start_time: string | null; episode_id: string | null; program_id: string | null; sensitive: boolean | null; restriction: string | null; signed_at: Date | null; author: string | null; reason: Reason | null; document_id: string | null; sha256: string | null }

/** Whether the agency's waiting time after signing has passed for this kind of note. */
/** The kind of note sets the wait; a program may ask for a longer one, never a shorter one. */
const releaseDays = (s: Pick<PortalSettings, 'note_delay_days' | 'note_delay_types' | 'note_delay_programs'>, type: string | null, program: string | null) =>
  Math.max(s.note_delay_types?.[type ?? ''] ?? s.note_delay_days ?? 0, s.note_delay_programs?.[program ?? ''] ?? 0);
const released = (s: PortalSettings, n: Row) => !n.signed_at || new Date(n.signed_at).getTime() + releaseDays(s, n.type, n.program_id) * 86_400_000 <= now().getTime();

async function notesFor(view: View): Promise<{ shown: Row[]; held: Row[]; labels: Map<string, string> }> {
  const none = { shown: [], held: [], labels: new Map<string, string>() };
  if (!agencyHas(view.agency, 'clinical') || !allowed(view, { scope: 'health' }).allow || view.settings.show_notes === false) return none;
  const found = await query<Row>(
    `select n.id, n.type, n.service_date::date::text as service_date, to_char(n.start_time, 'HH24:MI') as start_time, n.episode_id, e.program_id::text as program_id, n.sensitive, n.restriction_reason as restriction, n.signed_at, u.name as author, h.reason, d.id as document_id, d.sha256
       from o_note n
       left join o_episode e on e.id = n.episode_id
       left join "user" u on u.id = n.author_id
       left join portal_note_hold h on h.note_id = n.id and h.ended_at is null
       left join lateral (select document_id from record_copy c where c.agency_id = n.agency_id and c.object = 'note' and c.record_id = n.id::text and c.document_id is not null order by c.created_at desc limit 1) rc on true
       left join o_document d on d.id = rc.document_id and d.deleted_at is null
      where n.agency_id = $1 and n.member_id = $2 and n.deleted_at is null and n.status in ('signed', 'amended')
      order by n.service_date desc limit 100`, [view.agency.id, view.member.id]);
  const labels = new Map((await picklistOptions(view.agency.id, 'note_type')).map((o) => [o.value, o.label])); const said = new Map((await optionsIn(view.agency.id, 'note_type', screenLanguage(view.lang))).map((o) => [o.value, o.label]));
  const rules = await episodeRules(view);
  const offTypes = new Set(view.settings.notes_off_types ?? []); const offPrograms = new Set(view.settings.notes_off_programs ?? []);
  const mine = found.filter((n) => !offTypes.has(n.type ?? '') && !offPrograms.has(n.program_id ?? '') && released(view.settings, n)
    && !/psychotherapy/i.test(labels.get(n.type ?? '') ?? n.type ?? '')
    && allowed(view, { scope: 'health', sensitive: n.sensitive === true, minorConsent: n.restriction === 'minor_consent' }).allow && rules.see('health', n.episode_id));
  const isHeld = (n: Row) => n.reason !== null && !(view.self && HOLD_REASONS[n.reason].helpersOnly);
  // Only the member is told that a note is held, so that they can ask about it. A helper sees nothing of it.
  return { shown: mine.filter((n) => !isHeld(n)), held: view.self ? mine.filter(isHeld) : [], labels: said };
}

export async function memberNotes(view: View) {
  await assertAllowed(view, { scope: 'health' }, 'health');
  const { shown, held, labels } = await notesFor(view);
  return {
    notes: shown.map((n) => ({ id: n.id, date: n.service_date, at: n.start_time, kind: labels.get(n.type ?? '') ?? null, by: n.author?.split(' ')[0] ?? null, ready: Boolean(n.sha256) })),
    held: held.map((n) => ({ id: n.id, date: n.service_date })),
  };
}

/** The fixed copy of the signed note, the same pages a records request gives. */
export async function memberNoteFile(view: View, id: string): Promise<{ name: string; mime: string; data: Buffer }> {
  await assertAllowed(view, { scope: 'health' }, 'health');
  let note = (await notesFor(view)).shown.find((n) => n.id === id);
  if (!note) throw neutral();
  if (!note.sha256) { await fileRecordCopies(view.agency.id, 1, { object: 'note', id }); note = (await notesFor(view)).shown.find((n) => n.id === id); }
  if (!note?.sha256) throw conflict(view.lang === 'es' ? 'La nota todavía se está preparando. Inténtelo en unos minutos.' : 'The note is still being prepared. Try again in a few minutes.');
  if (!view.preview) await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: view.self ? 'member' : 'helper', actorName: view.actorName, action: 'note_opened', detail: { note: id } });
  return { name: `Visit note ${note.service_date}.pdf`, mime: 'application/pdf', data: await readBlob(view.agency.id, note.sha256) };
}

/** 171.201(e): the member asks for the hold to be looked at again, by a licensed professional who did not decide it. */
export async function askNoteReview(view: View, id: string) {
  if (view.preview) throw badRequest('The preview is read-only.');
  await assertAllowed(view, { scope: 'health' }, 'health');
  if (!(await notesFor(view)).held.some((n) => n.id === id)) throw neutral();
  const made = await openNoteReview(portalCtx(view.agency, view.self ? 'Member (member website)' : `${view.actorName} (helper, member website)`, view.ip), { memberId: view.member.id, noteId: id, self: view.self, name: view.actorName, contactId: view.viewer.kind === 'helper' ? view.viewer.contact?.id ?? null : null, accountId: view.account?.id ?? null });
  if (!made) throw neutral();
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: 'member', actorName: view.actorName, action: 'note_review_requested', detail: { note: id } });
  return { ok: true };
}
