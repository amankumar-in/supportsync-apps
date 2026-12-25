// What a reviewer needs in front of them: the item, the agency's checklist for this kind of review, and what changed since the last version
// somebody reviewed. Precedents: "changes since last review" of a GitHub pull request, and the approval detail page of Salesforce.
// The changes are worked out when asked for, from the versions the records keep themselves. The queue holds no copy of a member's record.
import { withWords } from '../../platform/audit-words.js';
import { reachOf } from '../../platform/staff-roles.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, ifMissing } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { agencyPicklists, getRecord, resolveObject } from '../../platform/engine.js';
import { changeLines, type ChangeLine } from '../../platform/readable.js';
import type { RecordRow } from '../../platform/types.js';
import { closedToAi } from '../ai/generate.js';
import { assistantScope } from '../assistant/scope.js';
import { opensRecord } from '../../platform/opens.js';
import { assertMaySee, openReview, quietCase, sysUpdate } from './common.js';
import { compareWithReviewed } from './careplans.js';
import { allFields, displayValue, tr, type Answers, type FormDefinition } from './forms-eval.js';
import { publishedForm, readableAnswers } from './forms.js';

/** The kinds the product opens by itself. Any other kind on the list is the agency's own and is sent by a person (send_for_review). */
export const OWN_KINDS = ['cosign', 'assessment', 'care_plan', 'screening_override', 'closure_request', 'unable_to_reach', 'reauthorization', 'other'];
export interface CheckItem { label: string; done: boolean; /** The reviewer ticks it. Without this the line is a fact that came with the item. */ ask?: boolean; by?: string | null; at?: string | null }
interface HistoryEntry { at: string; by: string | null; by_name: string | null; action: string; comment?: string | null }
export interface ReviewChanges { /** Reviewed last, by whom and what they said. */ at: string; by: string | null; decision: string; comment: string | null; lines: ChangeLine[] }

/** The last decision on this record in this kind of review, before the item was sent again. */
const lastDecision = (item: RecordRow): HistoryEntry | null => ((item.history ?? []) as HistoryEntry[]).filter((h) => h.action === 'returned' || h.action === 'approved').at(-1) ?? null;

const said = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);
function answerLines(def: FormDefinition, before: Answers, after: Answers): ChangeLine[] {
  return allFields(def).flatMap((f): ChangeLine[] => { const from = said(displayValue(f, before[f.key])); const to = said(displayValue(f, after[f.key])); return from === to ? [] : [{ field: f.key, label: tr(f.label, 'en'), from, to }]; });
}

async function noteChanges(ctx: Ctx, item: RecordRow, since: string): Promise<ChangeLine[]> {
  const note = await getRecord(ctx, 'note', String(item.record_id), { system: true }); assertMaySee(ctx, note, 'note');
  const [old] = await query<{ snapshot: Record<string, unknown> }>(`select snapshot from o_note_version where agency_id = $1 and note_id = $2 and deleted_at is null and saved_at <= $3 and reason = 'signed' order by version desc limit 1`, [ctx.agency.id, note.id, since]); if (!old) return [];
  const { content, words: _words, ...fields } = old.snapshot; const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const [k, from] of Object.entries(fields)) { const to = note[k] ?? null; if (JSON.stringify(from ?? null) !== JSON.stringify(JSON.parse(JSON.stringify(to)))) changes[k] = { from, to }; }
  const [lines] = await changeLines(ctx, [{ object: 'note', record_id: note.id, changes }]);
  const def = note.template_form_id ? (await publishedForm(ctx, String(note.template_form_id), note.template_version ? Number(note.template_version) : undefined)).definition : null;
  return [...lines!.filter((l) => l.from !== l.to || l.inside), ...(def ? answerLines(def, await readableAnswers(ctx, def, (content ?? {}) as Answers), await readableAnswers(ctx, def, (note.content ?? {}) as Answers)) : [])];
}
async function formChanges(ctx: Ctx, item: RecordRow, since: string): Promise<ChangeLine[]> {
  const r = await getRecord(ctx, 'form_response', String(item.record_id), { system: true }); assertMaySee(ctx, r, 'form');
  const def = (await publishedForm(ctx, String(r.form_id), r.version ? Number(r.version) : undefined)).definition;
  const old = ((r.history ?? []) as Array<{ at: string; answers: Answers; source?: string }>).filter((h) => h.source === 'returned').at(-1);
  const added = ((r.amendments ?? []) as Array<{ at: string; reason: string; text: string; by_name?: string }>).filter((a) => a.at > since);
  return [...(old ? answerLines(def, await readableAnswers(ctx, def, old.answers), await readableAnswers(ctx, def, (r.answers ?? {}) as Answers)) : []), ...added.map((a): ChangeLine => ({ field: 'amendment', label: `Amendment: ${a.reason}`, from: null, to: a.text }))];
}
/** Everything else keeps its changes in its own history: the first value and the last one since that day. */
async function recordChanges(ctx: Ctx, item: RecordRow, since: string): Promise<ChangeLine[]> {
  if (item.object === 'case_closing') return []; // kept in its own table, with no history of fields: the facts show how it stands now
  const rows = await withWords(ctx.agency.id, await query<{ changes: Record<string, { from: unknown; to: unknown }> }>(`select coalesce(sealed_changes, changes) as changes from audit_log where agency_id = $1 and object = $2 and record_id = $3 and at > $4 and changes is not null order by at`, [ctx.agency.id, item.object, item.record_id, since]));
  const folded: Record<string, { from: unknown; to: unknown }> = {};
  for (const r of rows) for (const [k, c] of Object.entries(r.changes ?? {})) if (!k.startsWith('_') && c && typeof c === 'object' && 'to' in c) folded[k] = { from: k in folded ? folded[k]!.from : c.from, to: c.to };
  const [lines] = await changeLines(ctx, [{ object: String(item.object), record_id: String(item.record_id), changes: folded }]); return lines!.filter((l) => l.inside || l.from !== l.to);
}

export async function changesSince(ctx: Ctx, item: RecordRow): Promise<ReviewChanges | null> {
  // A new version of an approved plan is compared with the version that was approved, though that one had its own review.
  if (item.object === 'care_plan') return compareWithReviewed(ctx, String(item.record_id), lastDecision(item));
  const last = lastDecision(item); if (!last) return null;
  const lines = item.object === 'note' ? await noteChanges(ctx, item, last.at) : item.object === 'form_response' ? await formChanges(ctx, item, last.at) : await recordChanges(ctx, item, last.at);
  return { at: last.at, by: last.by_name, decision: last.action, comment: last.comment ?? null, lines };
}

/** The facts of a record without a preview of its own, in the words of its own type. */
async function factsOf(ctx: Ctx, item: RecordRow): Promise<ChangeLine[]> {
  const object = String(item.object); if (['note', 'care_plan', 'form_response'].includes(object)) return [];
  // A closing is no record type: its own module says what the reviewer reads.
  if (object === 'case_closing') return (await import('../casework/closing.js')).reviewFacts(ctx, String(item.record_id));
  const type = await resolveObject(ctx.agency.id, object); const record = await getRecord(ctx, object, String(item.record_id)).catch(ifMissing(null)); if (!record) return [];
  const keys = [...new Set([...type.listColumns, ...type.fields.filter((f) => f.type === 'textarea' && !f.ownScreen).map((f) => f.key)])].filter((k) => !['number', 'member_id'].includes(k)).slice(0, 16);
  const [lines] = await changeLines(ctx, [{ object, record_id: record.id, changes: Object.fromEntries(keys.map((k) => [k, { from: null, to: record[k] ?? null }])) }]); return lines!.filter((l) => l.to);
}

const mayRead = async (ctx: Ctx, id: string): Promise<RecordRow> => {
  const item = await getRecord(ctx, 'review_item', id, { system: true });
  const mine = item.requested_by === ctx.user.id || item.reviewer_id === ctx.user.id || (Boolean(item.reviewer_role_id) && item.reviewer_role_id === ctx.role.id);
  if (!mine && !(ctx.can('notes.cosign') && reachOf(ctx, 'review_item') === 'all')) return getRecord(ctx, 'review_item', id);
  return item;
};

defineAction({
  name: 'show_review', title: 'Open a review', effect: 'read', permission: ['review_item.view'], description: 'One item of the review queue: its checklist, its history, and what changed since the last version that was reviewed.',
  input: z.object({ id: z.uuid().describe('The item of the review queue.') }),
  run: async (ctx, i) => {
    const item = await mayRead(ctx, i.id); const read = async () => ({ changes: await changesSince(ctx, item), facts: await factsOf(ctx, item) });
    // The assistant gets nothing from restricted records, whoever asks.
    const { changes, facts } = assistantScope() ? await closedToAi(read) : await read();
    return { id: item.id, checklist: (item.checklist ?? []) as CheckItem[], changes, facts };
  },
});

defineAction({
  name: 'tick_review_item', title: 'Tick a checklist line', effect: 'change', permission: ['notes.cosign'], description: 'The reviewer ticks or clears one line of the checklist of an open review.',
  input: z.object({ id: z.uuid().describe('The item of the review queue.'), line: z.number().int().min(0).max(60).describe('Which line, counted from 0.'), done: z.boolean().describe('True when the reviewer checked it.') }),
  run: async (ctx, i) => {
    const item = await mayRead(ctx, i.id); if (item.status !== 'pending') throw badRequest('This review is already decided.'); if (item.requested_by === ctx.user.id) throw forbidden('You cannot review your own work.');
    const list = [...((item.checklist ?? []) as CheckItem[])]; const line = list[i.line]; if (!line?.ask) throw fieldError('line', 'This line is not on the checklist.');
    list[i.line] = { ...line, done: i.done, by: i.done ? ctx.user.name : null, at: i.done ? now().toISOString() : null }; await sysUpdate(ctx, 'review_item', item.id, { checklist: list }); return { checklist: list };
  },
});
defineAction({
  name: 'list_review_kinds', title: 'List the agency’s own kinds of review', effect: 'read', permission: ['review_item.view'], description: 'The kinds of review the agency added itself. A person can send any record for one of them.', input: z.object({}),
  run: async (ctx) => ({ kinds: ((await agencyPicklists(ctx.agency.id)).find((l) => l.key === 'review_item_type')?.options ?? []).filter((o) => o.active !== false && !OWN_KINDS.includes(o.value)).map((o) => ({ value: o.value, label: o.label })) }),
});
/** Who may review or co-sign something of a case: whoever holds the right and can open the case. The list to choose from and the check on sending are the same question. */
export async function reviewersFor(ctx: Ctx, episodeId: string | null): Promise<Array<{ id: string; name: string }>> {
  const people = await query<{ id: string; name: string }>(`select u.id, u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.status = 'active' and m.user_id <> $2 and 'notes.cosign' = any(held_permissions(m.agency_id, m.user_id)) order by u.name`, [ctx.agency.id, ctx.user.id]);
  // In a restricted case the approval for its tags decides, when the reviewer opens it.
  if (!episodeId || (await quietCase(ctx.agency.id, episodeId))) return people;
  const may = await Promise.all(people.map((p) => opensRecord(ctx.agency.id, p.id, 'episode', episodeId))); return people.filter((_p, i) => may[i]);
}
defineAction({
  name: 'list_reviewers', title: 'List who can review', effect: 'read', permission: [], description: 'The people who may review, approve or co-sign something of a case: they hold the right and can open the case. Never the person who asks.', input: z.object({ episode_id: z.uuid().nullish().describe('The case. Empty for work without a case.') }),
  run: async (ctx, i) => { if (i.episode_id) await getRecord(ctx, 'episode', i.episode_id, { audit: false }); return { people: await reviewersFor(ctx, i.episode_id ?? null) }; },
});
defineAction({
  name: 'send_for_review', title: 'Send for review', effect: 'change', permission: ['review_item.view'], description: 'Sends one record to a reviewer for a kind of review the agency added itself. Assessments, care plans and notes are sent on their own pages.',
  input: z.object({ object: z.string().max(60).describe('The record type.'), record_id: z.uuid().describe('The record.'), type: z.string().max(60).describe('The kind of review, from list_review_kinds.'), reviewer_id: z.string().max(80).nullish().describe('The reviewer. Empty: whoever the agency named for this kind, else the supervisor.'), due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().describe('Due date as YYYY-MM-DD.') }),
  run: async (ctx, i) => {
    const options = (await agencyPicklists(ctx.agency.id)).find((l) => l.key === 'review_item_type')?.options ?? []; const kind = options.find((o) => o.value === i.type && o.active !== false);
    if (!kind || OWN_KINDS.includes(i.type)) throw fieldError('type', 'Choose a kind of review your agency added.');
    const record = await getRecord(ctx, i.object, i.record_id); const type = await resolveObject(ctx.agency.id, i.object);
    if (i.reviewer_id) { const [r] = await query<{ ok: boolean }>(`select 'notes.cosign' = any(held_permissions(m.agency_id, m.user_id)) as ok from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [ctx.agency.id, i.reviewer_id]); if (!r?.ok) throw fieldError('reviewer_id', 'This person cannot review. Choose a supervisor.'); }
    // The queue names the record by its type and number only: its own words can be restricted.
    const item = await openReview(ctx, { type: i.type, object: i.object, record_id: record.id, summary: `${type.label} ${String(record.number ?? '')}`.trim(), member_id: i.object === 'member' ? record.id : (record.member_id as string | null) ?? null, episode_id: i.object === 'episode' ? record.id : (record.episode_id as string | null) ?? null, reviewer_id: i.reviewer_id, due_date: i.due_date });
    return { id: item.id };
  },
});
