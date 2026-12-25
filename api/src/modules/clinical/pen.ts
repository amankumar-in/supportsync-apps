// One person writes a draft at a time. Whoever types holds the pen; the others read along, see who is writing, and may take it over. The pen
// falls free when its holder leaves or goes quiet, so nobody waits for a closed laptop. Precedent: Epic's note lock and Notion's locked page; two
// people typing into one clinical document at once is refused on purpose, because each sentence needs one author.
import { z } from 'zod';
import { query, queryAs } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { FastifyInstance } from 'fastify';
import { isUuid, requireMember, type Ctx } from '../../lib/context.js';
import { conflict, notFound } from '../../lib/errors.js';
import { actionEffect, defineAction } from '../../platform/actions.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { logEvent } from './common.js';

registerDdl(`create table if not exists writing_pen (agency_id uuid not null references agency(id) on delete cascade, object text not null, record_id uuid not null, user_id text not null, user_name text not null, tab text not null, taken_at timestamptz not null, seen_at timestamptz not null, primary key (agency_id, object, record_id))`);

/** Quiet for this long, the pen is free. The screen says it is still there every 15 seconds. */
export const PEN_SECONDS = 45;
const OBJECTS = ['note', 'care_plan', 'form_response', 'plan_form', 'case_closing', 'form_definition'] as const;
export interface Pen { mine: boolean; holder: { id: string; name: string; since: string } | null; /** When the draft was last saved, by whomever: the open page takes in what came from elsewhere, such as the end of the visit. */ version: string | null }

const input = {
  object: z.enum(OBJECTS).describe('Kind of draft: a note, a care plan, a form or assessment, a plan’s own form, a case closing or a form being built.'), record_id: z.uuid().describe('The draft.'),
  tab: z.string().min(8).max(64).describe('Names this open window, so that the same person in two windows does not overwrite their own words.'),
};
const free = () => new Date(now().getTime() - PEN_SECONDS * 1000);
const holderOf = async (ctx: Ctx, object: string, id: string) => (await query<{ user_id: string; user_name: string; tab: string; taken_at: Date }>(`select user_id, user_name, tab, taken_at from writing_pen where agency_id = $1 and object = $2 and record_id = $3 and seen_at > $4`, [ctx.agency.id, object, id, free()]))[0] ?? null;

/** The document, read as this person. A case closing is read through its case, which is where its history is kept too. */
async function documentOf(ctx: Ctx, object: (typeof OBJECTS)[number], id: string): Promise<{ record: RecordRow; edit: string; kind: string }> {
  if (object !== 'case_closing') return { record: await getRecord(ctx, object, id), edit: `${object}.edit`, kind: object };
  const [c] = await query<{ episode_id: string }>(`select episode_id from case_closing where agency_id = $1 and id = $2`, [ctx.agency.id, id]); if (!c) throw notFound('Closing');
  return { record: await getRecord(ctx, 'episode', c.episode_id), edit: 'episode.edit', kind: 'episode' };
}

defineAction({
  name: 'hold_pen', title: 'Lock a draft for editing', effect: 'change', permission: [], description: 'Takes or keeps the right to write in a draft document while its window is open. Answers who holds it. Used by the writing screen only.',
  input: z.object({ ...input, take: z.boolean().optional().describe('True to take the pen from the person who holds it.') }),
  run: async (ctx, i): Promise<Pen> => {
    // Reading the draft is checked by the record itself; writing needs the right to edit it.
    const { record, edit, kind } = await documentOf(ctx, i.object, i.record_id); const at = now(); const version = i.object === 'case_closing' || !record.updated_at ? null : new Date(record.updated_at).toISOString();
    if (ctx.can(edit)) {
      const before = i.take ? await holderOf(ctx, i.object, i.record_id) : null;
      const [mine] = await query(`insert into writing_pen (agency_id, object, record_id, user_id, user_name, tab, taken_at, seen_at) values ($1, $2, $3, $4, $5, $6, $7, $7)
        on conflict (agency_id, object, record_id) do update set user_id = excluded.user_id, user_name = excluded.user_name, tab = excluded.tab, seen_at = excluded.seen_at, taken_at = case when writing_pen.user_id = excluded.user_id and writing_pen.tab = excluded.tab then writing_pen.taken_at else excluded.taken_at end
        where (writing_pen.user_id = excluded.user_id and writing_pen.tab = excluded.tab) or writing_pen.seen_at <= $8 or $9 returning 1`, [ctx.agency.id, i.object, i.record_id, ctx.user.id, ctx.user.name, i.tab, at, free(), i.take === true]);
      // Taking the pen from another person is part of the record's history.
      if (mine && before && before.user_id !== ctx.user.id) await logEvent(ctx, kind, record, 'update', `Took over writing from ${before.user_name}`);
      if (mine) return { mine: true, holder: null, version };
    }
    const h = await holderOf(ctx, i.object, i.record_id); return { mine: false, holder: h ? { id: h.user_id, name: h.user_name, since: new Date(h.taken_at).toISOString() } : null, version };
  },
});
defineAction({
  name: 'release_pen', title: 'Stop editing', effect: 'change', permission: [], description: 'Frees a draft for others when its writing window closes. Used by the writing screen only.', input: z.object(input),
  run: async (ctx, i) => { await query(`delete from writing_pen where agency_id = $1 and object = $2 and record_id = $3 and user_id = $4 and tab = $5`, [ctx.agency.id, i.object, i.record_id, ctx.user.id, i.tab]); return { free: true }; },
});

type Holder = { user_id: string; user_name: string; tab: string };
/** Whether this request comes from the window that writes. A page left open from an earlier version names no window; its own person passes. */
const isMine = (ctx: Ctx, h: Holder, tab?: string): boolean => { const w = tab ?? ctx.window; return h.user_id === ctx.user.id && (!w || h.tab === w || h.tab.startsWith(`${w}:`)); };
const heldElsewhere = (ctx: Ctx, h: Holder, typed: boolean) => conflict(`${h.user_id === ctx.user.id ? 'You are writing this in another window.' : `${h.user_name} is writing this now.`} ${typed ? 'Your last changes are not saved. Copy them before you close this page.' : 'Take over writing first.'}`);

/** Nobody signs or changes a draft that another window is writing: its last words may not be saved yet. */
export async function refuseOthersPen(ctx: Ctx, object: (typeof OBJECTS)[number], id: string): Promise<void> { const h = await holderOf(ctx, object, id); if (h && !isMine(ctx, h)) throw heldElsewhere(ctx, h, false); }
/** A save from a window that no longer holds the pen is refused, and what was typed stays on that screen. */
export async function requirePen(ctx: Ctx, object: (typeof OBJECTS)[number], id: string, tab: string | undefined): Promise<void> { const h = await holderOf(ctx, object, id); if (h && !isMine(ctx, h, tab)) throw heldElsewhere(ctx, h, true); }

// ---------- One guard for every way in ----------
// A window that reads along changes nothing: not by a save, a signature, the AI, a list or the assistant. The guard looks at the document a request names, so a new
// route or action under these addresses is covered without a line of its own.
const DOCUMENT_ROUTES = /^\/api\/(clinical\/(notes|responses|care-plans|goals|interventions)|plan-forms|closings)\/:/;
const RECORDS = new Set(['note', 'care_plan', 'care_plan_goal', 'care_plan_intervention', 'form_response', 'plan_form']);
/** These only read, but what they write lands in the document. */
const WRITES_FOR_IT = new Set(['write_with_ai', 'suggest_next_steps']);
const NAMES = ['id', 'record_id', 'note_id', 'care_plan_id', 'plan_id', 'goal_id', 'response_id', 'form_id', 'closing_id'];
const uuids = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).filter(isUuid);
/** The records a request wants to change, as far as it can be one of these documents. */
export function documentsNamed(method: string, route: string, params: Record<string, unknown>, body: unknown): string[] {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return []; const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (route === '/api/actions/:name') {
    const name = String(params.name); if (['hold_pen', 'release_pen'].includes(name)) return []; // The words of a page answer with their own sentence; a reply or a resolved comment changes no word of the document.
    if (name === 'save_document_words' || name === 'resolve_comment' || (name === 'comment_on_document' && b.reply_to)) return []; if (actionEffect(name) === 'read' && !WRITES_FOR_IT.has(name)) return []; return NAMES.flatMap((k) => uuids(b[k]));
  }
  if (route.startsWith('/api/o/:object')) return RECORDS.has(String(params.object)) ? [...uuids(params.id), ...uuids(b.ids), ...uuids(b.care_plan_id), ...uuids(b.goal_id)] : [];
  // The note's own save answers with its own sentence (requirePen).
  return DOCUMENT_ROUTES.test(route) && route !== '/api/clinical/notes/:id/draft' ? Object.values(params).flatMap(uuids) : [];
}
export function registerPens(app: FastifyInstance): void {
  app.addHook('preHandler', async (request) => {
    const ids = documentsNamed(request.method, request.routeOptions.url ?? '', (request.params ?? {}) as Record<string, unknown>, request.body); if (!ids.length) return;
    const held = await queryAs<Holder & { agency_id: string }>('sign-in', `select p.agency_id, p.user_id, p.user_name, p.tab from writing_pen p where p.seen_at > $2 and (p.record_id = any($1::uuid[]) or (p.object = 'care_plan' and p.record_id in
      (select care_plan_id from o_care_plan_goal where id = any($1::uuid[]) union all select care_plan_id from o_care_plan_intervention where id = any($1::uuid[]))))`, [ids, free()]);
    if (!held.length) return; const ctx = await requireMember(request); const h = held.find((x) => x.agency_id === ctx.agency.id && !isMine(ctx, x)); if (h) throw heldElsewhere(ctx, h, ['PUT', 'PATCH'].includes(request.method));
  });
}
