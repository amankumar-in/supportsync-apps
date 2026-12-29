// A change to many records runs on the server while the person goes on working: it says how far it is, can be stopped, and keeps what happened to each record.
// It runs with the person's own access, asked again for every part, so that a role taken away stops the rest. Precedent: Salesforce bulk data load jobs, HubSpot bulk edits.
import { z } from 'zod';
import { query } from '../db/client.js';
import { inAgency } from '../db/scope.js';
import { now } from '../lib/clock.js';
import type { Ctx } from '../lib/context.js';
import { badRequest, notFound } from '../lib/errors.js';
import { count } from '../lib/words.js';
import { defineAction } from './actions.js';
import { registerDdl } from './ddl.js';
import { deleteRecord, objectFor, updateRecord, visibleNames } from './engine.js';
import { inBackground } from '../lib/jobs.js';

registerDdl(
  `create table if not exists bulk_change (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, user_id text not null, object text not null, action text not null, patch jsonb,
     ids uuid[] not null, at int not null default 0, failed jsonb not null default '[]', state text not null default 'running', beat timestamptz not null, started_at timestamptz not null, ended_at timestamptz)`,
  `create index if not exists bulk_change_mine on bulk_change (agency_id, user_id, started_at desc)`,
);
/** The most records in one change, as many as a list can choose. */
const MOST = 5000; const PART = 25; const KEEP_DAYS = 30;
interface Row { id: string; agency_id: string; user_id: string; object: string; action: 'update' | 'delete'; patch: Record<string, unknown> | null; ids: string[]; at: number; failed: Array<{ id: string; message: string }>; state: 'running' | 'done' | 'stopped' | 'refused'; started_at: Date; ended_at: Date | null }

const running = new Set<string>();
/** Goes through the records from where the change stands. Another server may take it over when this one stops (`beat`). */
export async function runBulk(agencyId: string, id: string): Promise<void> {
  if (running.has(id)) return; running.add(id);
  try {
    const { ctxForUser } = await import('../modules/reports/store.js');
    await inAgency(agencyId, async () => {
      for (;;) {
        const [b] = await query<Row>(`select * from bulk_change where id = $1 and agency_id = $2`, [id, agencyId]); if (!b || b.state !== 'running') return;
        const ctx = await ctxForUser(agencyId, b.user_id); const end = (state: Row['state']) => query(`update bulk_change set state = $3, ended_at = $4 where id = $1 and agency_id = $2 and state = 'running'`, [id, agencyId, state, now()]);
        if (!ctx?.can('data.bulk_edit')) { await end('refused'); return; }
        const part = b.ids.slice(b.at, b.at + PART); const failed: Row['failed'] = [];
        for (const one of part) try { if (b.action === 'delete') await deleteRecord(ctx, b.object, one); else await updateRecord(ctx, b.object, one, b.patch ?? {}); } catch (e) { failed.push({ id: one, message: (e as Error).message }); }
        // Counted once: only the server that still holds this place in the list moves it on.
        const moved = await query(`update bulk_change set at = at + $3, failed = failed || $4::jsonb, beat = $5 where id = $1 and agency_id = $2 and at = $6 returning id`, [id, agencyId, part.length, JSON.stringify(failed), now(), b.at]);
        if (!moved.length) return; if (b.at + part.length >= b.ids.length) { await end('done'); return; }
      }
    });
  } finally { running.delete(id); }
}
/** Changes whose server stopped in the middle. */
export async function resumeBulk(agencyId: string): Promise<void> {
  const quiet = new Date(now().getTime() - 2 * 60_000);
  for (const b of await query<{ id: string }>(`update bulk_change set beat = $2 where agency_id = $1 and state = 'running' and beat < $3 returning id`, [agencyId, now(), quiet])) await runBulk(agencyId, b.id);
  await query(`delete from bulk_change where agency_id = $1 and started_at < $2`, [agencyId, new Date(now().getTime() - KEEP_DAYS * 86_400_000)]);
}

const view = async (ctx: Ctx, b: Row, withFailed = false) => {
  const object = await objectFor(ctx, b.object).catch(() => null); const names = withFailed ? await visibleNames(ctx, b.object, b.failed.map((f) => f.id)) : null;
  return { id: b.id, object: b.object, label: object?.label ?? b.object, plural: object?.plural ?? b.object, action: b.action, field: b.patch ? Object.keys(b.patch).map((k) => object?.fieldMap.get(k)?.label ?? (k === 'owner_id' ? 'Owner' : k)).join(', ') : null, total: b.ids.length, at: b.at, failed_count: b.failed.length, state: b.state, started_at: b.started_at, ended_at: b.ended_at, ...(names ? { failed: b.failed.map((f) => ({ ...f, name: names.get(f.id) || null })) } : {}) };
};
const mine = async (ctx: Ctx, id: string) => { const [b] = await query<Row>(`select * from bulk_change where id = $1 and agency_id = $2 and user_id = $3`, [id, ctx.agency.id, ctx.user.id]); if (!b) throw notFound('Bulk change'); return b; };
const job = z.object({ id: z.uuid().describe('The bulk change') });

defineAction({
  name: 'start_bulk_change', title: 'Change many records', effect: 'final', permission: ['data.bulk_edit'], description: 'Changes one field or the owner of many records, or deletes them, while the person goes on working. Answers at once; how far it is and what failed is read with show_bulk_change.',
  input: z.object({ object: z.string().regex(/^[a-z_]+$/).max(60).describe('Record type'), ids: z.array(z.uuid()).min(1).max(MOST).describe('The records'), action: z.enum(['update', 'delete']).describe('What is done'), patch: z.record(z.string(), z.unknown()).optional().describe('The new values, by field') }),
  run: async (ctx, i) => {
    const object = await objectFor(ctx, i.object); if (!ctx.can(`${object.key}.${i.action === 'delete' ? 'delete' : 'edit'}`)) throw badRequest(`Your role does not allow you to ${i.action === 'delete' ? 'delete' : 'edit'} ${object.plural.toLowerCase()}.`);
    if (i.action === 'update' && !Object.keys(i.patch ?? {}).length) throw badRequest('Choose what to change.');
    const [open] = await query<{ n: number }>(`select count(*)::int as n from bulk_change where agency_id = $1 and user_id = $2 and state = 'running'`, [ctx.agency.id, ctx.user.id]); if (open!.n >= 3) throw badRequest('Three bulk changes are running already. Wait for one to finish.');
    const at = now(); const [b] = await query<Row>(`insert into bulk_change (agency_id, user_id, object, action, patch, ids, beat, started_at) values ($1,$2,$3,$4,$5,$6::uuid[],$7,$7) returning *`, [ctx.agency.id, ctx.user.id, object.key, i.action, i.patch ? JSON.stringify(i.patch) : null, [...new Set(i.ids)], at]);
    const agency = ctx.agency.id; setTimeout(() => inBackground(runBulk(agency, b!.id).catch((e: unknown) => console.error('A bulk change stopped', e))), 0);
    return view(ctx, b!);
  },
});
defineAction({ name: 'list_bulk_changes', title: 'List bulk changes', effect: 'read', permission: ['data.bulk_edit'], description: 'The changes to many records that this person started in the last 30 days, with how far each is.', input: z.object({}), run: async (ctx) => ({ changes: await Promise.all((await query<Row>(`select * from bulk_change where agency_id = $1 and user_id = $2 order by started_at desc limit 50`, [ctx.agency.id, ctx.user.id])).map((b) => view(ctx, b))) }) });
defineAction({ name: 'show_bulk_change', title: 'Show a bulk change', effect: 'read', permission: ['data.bulk_edit'], description: 'How far one change to many records is, and which records failed with the reason.', input: job, run: async (ctx, i) => view(ctx, await mine(ctx, i.id), true) });
defineAction({
  name: 'stop_bulk_change', title: 'Stop a bulk change', effect: 'change', permission: ['data.bulk_edit'], description: 'Stops a running change to many records. What is changed already stays changed.', input: job,
  run: async (ctx, i) => { await mine(ctx, i.id); await query(`update bulk_change set state = 'stopped', ended_at = $3 where id = $1 and agency_id = $2 and state = 'running'`, [i.id, ctx.agency.id, now()]); const b = await mine(ctx, i.id); return { ...(await view(ctx, b)), message: `${count(b.at - b.failed.length, 'record')} changed before it stopped.` }; },
});
