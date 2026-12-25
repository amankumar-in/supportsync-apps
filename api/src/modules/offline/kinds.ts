// What can be made without a connection: an outreach attempt, the words of a note, a form or assessment as a draft, and a photo. Each runs the function its screen runs, so every rule of the screen counts.
// Nothing here signs, finishes or sends: a signature needs a connection (FORM-218), and care tasks stay online (TASK-118).
import { Readable } from 'node:stream';
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, HttpError, notFound } from '../../lib/errors.js';
import { assertCan } from '../../lib/context.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { logContact } from '../casework/contact.js';
import { sysUpdate } from '../clinical/common.js';
import { saveResponse, startResponse } from '../clinical/forms.js';
import { NotePart, noteWords, wordsToFields } from '../clinical/note-document.js';
import { createNote, saveDraft } from '../clinical/notes.js';
import { requirePen } from '../clinical/pen.js';
import { receive as takeIn } from '../documents/storage.js';
import { assertAllowedType, storeUpload, uploadHome } from '../documents/uploads.js';
import { noteFacts, visitRow } from '../scheduling/actions.js';
import { getEvent } from '../scheduling/queries.js';
import { madeBy, registerOfflineKind } from './items.js';

/** One outbox belongs to one person, whatever window of theirs sends it: their own older window holds nothing against it. */
const anyWindow = (ctx: Ctx): Ctx => ({ ...ctx, window: undefined });
/** The draft that these words belong to: one that was open, or one that an earlier item of the same outbox began. */
async function draftOf(ctx: Ctx, d: { record_id?: string | null; after_item?: string | null; version?: string | null }): Promise<{ id: string; version?: string } | null> {
  if (d.record_id && !d.after_item) return { id: d.record_id, version: d.version ?? undefined }; if (!d.after_item) return null;
  const first = await madeBy(ctx, d.after_item); if (!first) throw badRequest('The start of this draft hasn’t synced yet.');
  if (!first.record_id) throw conflict('The start of this draft isn’t saved yet. Review it first.'); if (d.record_id && d.record_id !== first.record_id) throw badRequest('These words belong to another draft.'); return { id: first.record_id, version: first.version?.toISOString() };
}
const draft = { record_id: z.uuid().nullish(), after_item: z.uuid().nullish(), version: z.iso.datetime({ offset: true }).nullish(), /** What the changed fields held when the device last had them, so that the end of the visit is no conflict (platform/typed-over.ts). */ was: z.record(z.string(), z.unknown()).nullish() };
const versionOf = (r: Record<string, unknown>) => new Date(r.updated_at as string).toISOString();

registerOfflineKind({
  key: 'outreach', label: 'outreach attempt', member: async (_ctx, d) => d.member_id,
  input: z.object({
    member_id: z.uuid(), method: z.enum(['in_person', 'phone', 'text', 'email', 'mail', 'video', 'street', 'collateral']), outcome: z.string().min(1).max(60), attempted_at: z.iso.datetime({ offset: true }), minutes: z.number().int().min(0).max(600).nullish(),
    contact_used: z.string().max(200).nullish(), comment: z.string().max(4000).nullish(), place_of_service: z.string().max(4).nullish(), next_attempt_on: z.iso.date().nullish(), consent_exception: z.string().max(2000).nullish(),
  }),
  run: async (ctx, d, at) => {
    const { attempt } = await logContact(ctx, d.member_id, { method: d.method, outcome: d.outcome, attemptedAt: d.attempted_at, minutes: d.minutes, contactUsed: d.contact_used, comment: d.comment, placeOfService: d.place_of_service, nextAttemptOn: d.next_attempt_on, consentException: d.consent_exception, staffId: at.author });
    return { object: 'outreach_attempt', id: attempt.id };
  },
});

/** A phone can lose the answer to a save that did arrive, and then sends the same words from its store. What the draft says already is no conflict. */
const same = (a: unknown, b: unknown): boolean => { const tidy = (v: unknown): string => JSON.stringify(v ?? null, (_k, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : 1))) : x)); return tidy(a) === tidy(b) || (b === '' && (a === null || a === undefined)); };
async function already(ctx: Ctx, note: RecordRow, d: { patch: Record<string, unknown>; parts?: NotePart[] }): Promise<boolean> {
  const parts = d.parts ?? []; if (!Object.entries(wordsToFields(note, d.patch, parts)).every(([k, v]) => same(note[k], v))) return false;
  // Bold and lists count as well: the same letters in another form are other words.
  const { parts: kept } = await noteWords(ctx, note); return parts.every((p) => same(kept[`note:${note.id}:${p.field}`] ?? null, p.doc));
}

/** The words of a note and what the writing page keeps beside them. A tag, a restriction and everything that finishes the note need a connection. */
const NOTE_FIELDS = ['narrative', 'member_response', 'plan', 'content', 'type', 'service_date', 'start_time', 'end_time', 'duration_minutes', 'contact_method', 'place_of_service', 'mobile_team', 'participants', 'goal_links', 'next_steps'] as const;
registerOfflineKind({
  key: 'note', label: 'note draft',
  input: z.object({ ...draft, member_id: z.uuid(), event_id: z.uuid().nullish(), occurrence: z.string().max(40).nullish(), patch: z.partialRecord(z.enum(NOTE_FIELDS), z.unknown()), parts: z.array(NotePart).max(80).optional() }),
  member: async (_ctx, d) => d.member_id,
  run: async (ctx, d, at) => {
    const given = await draftOf(ctx, d);
    if (given) {
      const note = await getRecord(ctx, 'note', given.id); if (note.member_id !== d.member_id) throw badRequest('This note belongs to another member.');
      if (!at.over && given.version && given.version !== versionOf(note) && (await already(ctx, note, d))) return { object: 'note', id: given.id, version: versionOf(note) };
      await requirePen(anyWindow(ctx), 'note', given.id, undefined); const saved = await saveDraft(ctx, given.id, d.patch, { version: at.over ? undefined : given.version, was: at.over || !d.record_id || d.after_item ? undefined : d.was ?? undefined, keepVersion: true, parts: d.parts }); return { object: 'note', id: given.id, version: versionOf(saved.note) };
    }
    let facts: Record<string, unknown> = {}; let visit: string | null = null;
    if (d.event_id) {
      const { event } = await getEvent(ctx, d.event_id, d.occurrence); if (event.access !== 'details') throw notFound('Calendar entry'); const row = await visitRow(ctx, d.event_id, d.occurrence); visit = row.id;
      if (row.member_id !== d.member_id && !(row.member_ids ?? []).includes(d.member_id)) throw badRequest('That member is not part of this appointment.');
      const [had] = await query(`select id from o_note where agency_id = $1 and member_id = $2 and appointment_id = $3 and deleted_at is null and coalesce(status, '') not in ('entered_in_error', 'superseded') limit 1`, [ctx.agency.id, d.member_id, row.id]);
      if (had && !at.over) throw conflict('This appointment has a note already. Read it, and then decide whether to keep this one as well.');
      facts = (await noteFacts(ctx, row, d.member_id)).written;
    } else {
      const { schedulingSettings } = await import('../scheduling/access.js');
      if (schedulingSettings(ctx.agency).note_without_appointment === false) throw badRequest('Your agency requires an appointment before a note. Choose the visit this note is about.');
    }
    const { note } = await createNote(ctx, { ...facts, ...d.patch, member_id: d.member_id }); let last = note;
    if (d.parts?.length) last = (await saveDraft(ctx, note.id, d.patch, { parts: d.parts })).note;
    // Somebody else may have decided to keep it: whoever wrote it stays its author and signs it.
    if (visit || at.author !== ctx.user.id) last = await sysUpdate(ctx, 'note', note.id, { ...(visit ? { appointment_id: visit } : {}), ...(at.author !== ctx.user.id ? { author_id: at.author, owner_id: at.author } : {}) }, 'Written offline');
    return { object: 'note', id: note.id, version: versionOf(last) };
  },
});

registerOfflineKind({
  key: 'form', label: 'form', member: async (_ctx, d) => d.member_id,
  input: z.object({ ...draft, member_id: z.uuid(), form_id: z.uuid(), episode_id: z.uuid().nullish(), language: z.string().max(8).default('en'), answers: z.record(z.string(), z.unknown()) }),
  run: async (ctx, d, at) => {
    const given = await draftOf(ctx, d); if (given) { const r = await getRecord(ctx, 'form_response', given.id); if (r.member_id !== d.member_id) throw badRequest('This form belongs to another member.'); await requirePen(anyWindow(ctx), 'form_response', given.id, undefined); }
    if (given && !at.over && d.version) { const r = await getRecord(ctx, 'form_response', given.id); if (Object.entries(d.answers).every(([k, v]) => same((r.answers as Record<string, unknown> | null)?.[k], v))) return { object: 'form_response', id: given.id, version: versionOf(r) }; }
    const id = given?.id ?? (await startResponse(ctx, { formId: d.form_id, memberId: d.member_id, episodeId: d.episode_id, language: d.language })).response.id;
    const { response } = await saveResponse(ctx, String(id), d.answers, { merge: true, version: at.over ? undefined : given?.version, was: at.over || !d.record_id || d.after_item ? undefined : d.was ?? undefined }); return { object: 'form_response', id: String(id), version: versionOf(response) };
  },
});

registerOfflineKind({
  key: 'photo', label: 'photo', member: async (_ctx, d) => d.member_id,
  input: z.object({ member_id: z.uuid(), name: z.string().trim().min(1).max(200), description: z.string().max(500).nullish(), /** The file itself, about 10 MB at most. */ file: z.base64().max(14_000_000) }),
  run: async (ctx, d) => {
    assertCan(ctx, 'document.create'); const data = Buffer.from(d.file, 'base64'); const fields = { object: 'member', record_id: d.member_id, on_duplicate: 'keep_both', ...(d.description ? { description: d.description } : {}) };
    await uploadHome(ctx, fields); if (!/^image\//.test(assertAllowedType(ctx, d.name, data.subarray(0, 4096)).mime)) throw badRequest('Only a photo can be sent this way.');
    // The same door as every upload: type, virus check, duplicates, access log.
    const done = await storeUpload(ctx, { name: d.name, received: await takeIn(Readable.from([data])) }, fields); if (!done.document) throw new HttpError(503, 'not_saved', done.message ?? 'This photo could not be saved.');
    return { object: 'document', id: done.document.id };
  },
});
