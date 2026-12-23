// One person writes a draft at a time. Whoever types holds the pen; the others read along, see who is writing, and may take it over. The pen
// falls free when its holder leaves or goes quiet, so nobody waits for a closed laptop. Precedent: Epic's note lock and Notion's locked page; two
// people typing into one clinical document at once is refused on purpose, because each sentence needs one author.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord } from '../../platform/engine.js';
import { logEvent } from './common.js';

registerDdl(`create table if not exists writing_pen (agency_id uuid not null references agency(id) on delete cascade, object text not null, record_id uuid not null, user_id text not null, user_name text not null, tab text not null, taken_at timestamptz not null, seen_at timestamptz not null, primary key (agency_id, object, record_id))`);

/** Quiet for this long, the pen is free. The screen says it is still there every 15 seconds. */
export const PEN_SECONDS = 45;
const OBJECTS = ['note', 'care_plan'] as const;
export interface Pen { mine: boolean; holder: { id: string; name: string; since: string } | null }

const input = {
  object: z.enum(OBJECTS).describe('Kind of draft: a note or a care plan.'), record_id: z.uuid().describe('The draft.'),
  tab: z.string().min(8).max(64).describe('Names this open window, so that the same person in two windows does not overwrite their own words.'),
};
const free = () => new Date(now().getTime() - PEN_SECONDS * 1000);
const holderOf = async (ctx: Ctx, object: string, id: string) => (await query<{ user_id: string; user_name: string; tab: string; taken_at: Date }>(`select user_id, user_name, tab, taken_at from writing_pen where agency_id = $1 and object = $2 and record_id = $3 and seen_at > $4`, [ctx.agency.id, object, id, free()]))[0] ?? null;

defineAction({
  name: 'hold_pen', title: 'Hold the pen of a draft', effect: 'change', permission: [], description: 'Takes or keeps the right to write in a draft note or care plan while its window is open. Answers who holds it. Used by the writing screen only.',
  input: z.object({ ...input, take: z.boolean().optional().describe('True to take the pen from the person who holds it.') }),
  run: async (ctx, i): Promise<Pen> => {
    // Reading the draft is checked by the record itself; writing needs the right to edit it.
    const record = await getRecord(ctx, i.object, i.record_id); const at = now();
    if (ctx.can(`${i.object}.edit`)) {
      const before = i.take ? await holderOf(ctx, i.object, i.record_id) : null;
      const [mine] = await query(`insert into writing_pen (agency_id, object, record_id, user_id, user_name, tab, taken_at, seen_at) values ($1, $2, $3, $4, $5, $6, $7, $7)
        on conflict (agency_id, object, record_id) do update set user_id = excluded.user_id, user_name = excluded.user_name, tab = excluded.tab, seen_at = excluded.seen_at, taken_at = case when writing_pen.user_id = excluded.user_id and writing_pen.tab = excluded.tab then writing_pen.taken_at else excluded.taken_at end
        where (writing_pen.user_id = excluded.user_id and writing_pen.tab = excluded.tab) or writing_pen.seen_at <= $8 or $9 returning 1`, [ctx.agency.id, i.object, i.record_id, ctx.user.id, ctx.user.name, i.tab, at, free(), i.take === true]);
      // Taking the pen from another person is part of the record's history.
      if (mine && before && before.user_id !== ctx.user.id) await logEvent(ctx, i.object, record, 'update', `Took over writing from ${before.user_name}`);
      if (mine) return { mine: true, holder: null };
    }
    const h = await holderOf(ctx, i.object, i.record_id); return { mine: false, holder: h ? { id: h.user_id, name: h.user_name, since: new Date(h.taken_at).toISOString() } : null };
  },
});
defineAction({
  name: 'release_pen', title: 'Put the pen down', effect: 'change', permission: [], description: 'Frees a draft for others when its writing window closes. Used by the writing screen only.', input: z.object(input),
  run: async (ctx, i) => { await query(`delete from writing_pen where agency_id = $1 and object = $2 and record_id = $3 and user_id = $4 and tab = $5`, [ctx.agency.id, i.object, i.record_id, ctx.user.id, i.tab]); return { free: true }; },
});

/** Nobody signs a draft while another person is writing in it: their last words may not be saved yet. */
export async function refuseOthersPen(ctx: Ctx, object: (typeof OBJECTS)[number], id: string): Promise<void> {
  const h = await holderOf(ctx, object, id); if (h && h.user_id !== ctx.user.id) throw conflict(`${h.user_name} is writing this now. Take over writing first, then sign.`);
}
/** A save from a window that no longer holds the pen is refused, and what was typed stays on that screen. */
export async function requirePen(ctx: Ctx, object: (typeof OBJECTS)[number], id: string, tab: string | undefined): Promise<void> {
  const h = await holderOf(ctx, object, id); if (!h || (h.user_id === ctx.user.id && (!tab || h.tab === tab))) return;
  throw conflict(h.user_id === ctx.user.id ? 'You are writing this in another window. Take over here to go on.' : `${h.user_name} is writing this now. Your last changes are not saved. Copy them before you close this page.`);
}
