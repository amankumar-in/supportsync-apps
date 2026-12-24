// What a person was typing in a form, kept until they save or discard it: after a crash, a locked screen or a closed page it is offered back. Only its author can read it, and only
// while they may still open the record it is about. Kept sealed for 14 days. Precedent: drafts in Gmail and Salesforce.
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { query } from '../db/client.js';
import { now } from '../lib/clock.js';
import { type Ctx, requireMember } from '../lib/context.js';
import { badRequest } from '../lib/errors.js';
import { openText, sealText } from '../lib/seal.js';
import { registerDdl } from './ddl.js';
import { getRecord } from './engine.js';
import { getObject } from './registry.js';

registerDdl(`create table if not exists form_draft (agency_id uuid not null references agency(id) on delete cascade, user_id text not null, place text not null, body text not null, updated_at timestamptz not null, primary key (agency_id, user_id, place))`);
const DAYS = 14; const MOST = 200_000;
/** "<record type>:<record or new>", and for a new record what it is added to. */
const PLACE = /^([a-z_]+):(new|[0-9a-f-]{36})(?::([a-z_]+):([0-9a-f-]{36}))?$/;
const owner = (ctx: Ctx, place: string) => `${ctx.agency.id}:${ctx.user.id}:${place}`;

async function mayWriteAt(ctx: Ctx, place: string): Promise<void> {
  const [, object, id, on, onId] = PLACE.exec(place) ?? []; if (!object || !getObject(object)) throw badRequest('This form cannot keep a draft.');
  if (id !== 'new') await getRecord(ctx, object, id!); if (on && getObject(on)) await getRecord(ctx, on, onId!);
}
export async function formDraftRoutes(app: FastifyInstance) {
  app.get<{ Params: { place: string } }>('/api/form-drafts/:place', async (request) => {
    const ctx = await requireMember(request); const { place } = request.params; await mayWriteAt(ctx, place);
    const [d] = await query<{ body: string; updated_at: Date }>(`select body, updated_at from form_draft where agency_id = $1 and user_id = $2 and place = $3 and updated_at > $4`, [ctx.agency.id, ctx.user.id, place, new Date(now().getTime() - DAYS * 86_400_000)]);
    const text = d ? openText('form-draft', owner(ctx, place), d.body) : null; return { draft: text ? { values: JSON.parse(text) as Record<string, unknown>, at: d!.updated_at } : null };
  });
  app.put<{ Params: { place: string } }>('/api/form-drafts/:place', async (request, reply) => {
    const ctx = await requireMember(request); const { place } = request.params; const { values } = z.object({ values: z.record(z.string().max(80), z.unknown()) }).parse(request.body); await mayWriteAt(ctx, place);
    const text = JSON.stringify(values); if (text.length > MOST) throw badRequest('This draft is too long to keep.'); const at = now();
    await query(`insert into form_draft (agency_id, user_id, place, body, updated_at) values ($1,$2,$3,$4,$5) on conflict (agency_id, user_id, place) do update set body = excluded.body, updated_at = excluded.updated_at`, [ctx.agency.id, ctx.user.id, place, sealText('form-draft', owner(ctx, place), text), at]);
    await query(`delete from form_draft where agency_id = $1 and updated_at < $2`, [ctx.agency.id, new Date(at.getTime() - DAYS * 86_400_000)]); return reply.header('x-unchanged', '1').code(204).send();
  });
  app.delete<{ Params: { place: string } }>('/api/form-drafts/:place', async (request, reply) => {
    const ctx = await requireMember(request); await query(`delete from form_draft where agency_id = $1 and user_id = $2 and place = $3`, [ctx.agency.id, ctx.user.id, request.params.place]); return reply.header('x-unchanged', '1').code(204).send();
  });
}
