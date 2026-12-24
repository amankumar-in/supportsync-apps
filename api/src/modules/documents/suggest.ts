// Documents home (Google Drive's Home): the few files a person is likely to want now, each with its reason. Which files these are comes
// from the person's own work: what they opened again and again, what changed or was shared with them, and whom they meet today.
// Everything goes through the ordinary list, so that a file they may not open is not there and is not counted.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { dayIn, agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction } from '../../platform/actions.js';
import { expandRows, loadRows } from '../scheduling/events.js';
import { listDocuments } from './files.js';

const MAX = 8;
const ago = (days: number) => new Date(now().getTime() - days * 86400_000);

export async function suggestedDocuments(ctx: Ctx) {
  const me = ctx.user.id; const agency = ctx.agency.id;
  const why = new Map<string, string>();
  const say = (id: string, reason: string) => { if (!why.has(id)) why.set(id, reason); };

  const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: ctx.agency.timezone });

  // Whom the person meets today, from now on, soonest first.
  const at = now(); const end = new Date(at.getTime() + 86400_000); const today = agencyToday(ctx);
  const { instances } = await expandRows(agency, await loadRows(agency, at, end, { staffIds: [me] }), at, end, ctx.agency.timezone);
  const meets = instances.filter((i) => i.row.member_id && !['cancelled', 'no_show'].includes(String(i.row.status)) && dayIn(ctx.agency.timezone, i.start) === today).sort((a, b) => a.start.getTime() - b.start.getTime()).slice(0, 5);
  for (const m of meets) {
    const { documents } = await listDocuments(ctx, { memberId: String(m.row.member_id), sort: 'updated_at', dir: 'desc', pageSize: 2 });
    for (const d of documents) say(d.id, `Appointment at ${clock.format(m.start)}`);
  }
  const [changed, shared, ending, often] = await Promise.all([
    query<{ id: string; name: string | null }>(
      `select d.id, u.name from o_document d join lateral (select max(a.at) as at from audit_log a where a.agency_id = $1 and a.object = 'document' and a.record_id::text = d.id::text and a.user_id = $2 and a.at > $3) seen on seen.at is not null
         join doc_version v on v.document_id = d.id and v.version = d.version and v.version > 1 left join "user" u on u.id = v.created_by where d.agency_id = $1 and d.deleted_at is null and v.created_at > seen.at and v.created_by is distinct from $2 order by v.created_at desc limit 5`, [agency, me, ago(60)]),
    query<{ id: string; name: string | null }>(`select g.target_id as id, u.name from doc_grant g left join "user" u on u.id = g.created_by where g.agency_id = $1 and g.target_type = 'file' and g.who_type = 'user' and g.who_id = $2 and g.created_at > $3 and g.created_by is distinct from $2 order by g.created_at desc limit 5`, [agency, me, ago(14)]),
    query<{ id: string }>(`select id from o_document where agency_id = $1 and deleted_at is null and superseded_by_id is null and coalesce(owner_id, created_by) = $2 and expires_on between $3::date and $3::date + 30 order by expires_on limit 5`, [agency, me, today]),
    query<{ id: string }>(`select record_id::text as id from audit_log where agency_id = $1 and object = 'document' and user_id = $2 and action = 'view' and at > $3 group by record_id having count(distinct agency_day(agency_id, at)) > 1 order by count(distinct agency_day(agency_id, at)) desc, max(at) desc limit 10`, [agency, me, ago(30)]),
  ]);
  for (const d of changed) say(d.id, d.name ? `Changed by ${d.name}` : 'Changed since you opened it');
  for (const d of shared) say(d.id, d.name ? `Shared by ${d.name}` : 'Shared with you');
  for (const d of ending) say(d.id, 'Expires soon');
  for (const d of often) say(d.id, 'You open it often');
  if (!why.size) return { documents: [] };
  const { documents } = await listDocuments(ctx, { ids: [...why.keys()], pageSize: 50 });
  const byId = new Map(documents.map((d) => [d.id, d]));
  return { documents: [...why].filter(([id]) => byId.has(id)).slice(0, MAX).map(([id, reason]) => ({ ...byId.get(id)!, reason })) };
}

defineAction({ name: 'list_suggested_documents', title: 'See suggested documents', effect: 'read', permission: ['document.view'], description: 'Documents this person is likely to need now, with the reason: today’s appointments, new versions, recently shared, expiring, and opened often.', input: z.object({}), run: (ctx) => suggestedDocuments(ctx) });
