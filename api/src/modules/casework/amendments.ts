// A closed case stays as it was closed. A document that arrives late or a correction is an amendment beside it, with its reason and the person who added it (PROG-116, PROG-117).
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord } from '../../platform/engine.js';

registerDdl(
  `create table if not exists case_amendment (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, episode_id uuid not null, text text not null, reason text not null, document_id uuid, created_by text not null, created_by_name text not null, created_at timestamptz not null)`,
  `create index if not exists case_amendment_episode on case_amendment (agency_id, episode_id)`,
);
export const amendmentsOf = (agencyId: string, episodeId: string) => query<{ id: string; text: string; reason: string; document_id: string | null; document: string | null; by: string; at: Date }>(`select a.id, a.text, a.reason, a.document_id, d.name as document, a.created_by_name as by, a.created_at as at from case_amendment a left join o_document d on d.id = a.document_id and d.deleted_at is null where a.agency_id = $1 and a.episode_id = $2 order by a.created_at desc`, [agencyId, episodeId]);

defineAction({
  name: 'amend_closed_episode', title: 'Add amendment to a closed episode', effect: 'change', permission: ['episode.edit'], description: 'Adds a late document or a correction to a closed case, with the reason. The closed case itself does not change and is not reopened.',
  input: z.object({ episode_id: z.uuid('Episode is required.').describe('The closed case.'), text: z.string().trim().min(1, 'Amendment is required.').max(4000).describe('What is added or corrected.'), reason: z.string().trim().min(1, 'Reason is required.').max(500).describe('Why it comes after the closing.'), document_id: z.uuid().nullish().describe('The late document, when there is one.') }),
  run: async (ctx: Ctx, i) => {
    const e = await getRecord(ctx, 'episode', i.episode_id); if (e.stage !== 'closed') throw conflict('This episode is open. Change it directly.');
    if (i.document_id) { const d = await getRecord(ctx, 'document', i.document_id); if (d.member_id && d.member_id !== e.member_id) throw badRequest('The document belongs to another member.'); }
    const [row] = await query<{ id: string }>(`insert into case_amendment (agency_id, episode_id, text, reason, document_id, created_by, created_by_name, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`, [ctx.agency.id, e.id, i.text, i.reason, i.document_id ?? null, ctx.user.id, ctx.user.name, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'amend', object: 'episode', recordId: e.id, recordLabel: String(e.number), summary: 'Amendment added to the closed episode', reason: i.reason, ip: ctx.ip, userAgent: ctx.userAgent }); return { id: row!.id };
  },
});
