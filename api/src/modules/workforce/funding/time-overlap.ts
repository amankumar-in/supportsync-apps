// Staff time charged to a grant on days when the same person's services were also billed to a health plan (BILL-264). The time cards are read as they are;
// nothing here changes them. Overlap is what cannot fit: grant time and billed time together are more than all the time the person entered for that day.
import { isTraineeRole } from '../../../platform/trainee-grants.js';
import { z } from 'zod';
import { query } from '../../../db/client.js';
import { badRequest, forbidden } from '../../../lib/errors.js';
import { defineAction } from '../../../platform/actions.js';
import { openSql } from '../../../platform/engine.js';
import { closedServices } from './double-funding.js';

export interface OverlapRow { user_id: string; name: string; date: string; grant_minutes: number; day_minutes: number; billed_minutes: number; unknown: number; overlap: number; grants: string[]; services: Array<{ id: string | null; number: string | null; code: string | null; minutes: number | null; claim: string | null; claim_id: string | null }> }
const day = z.iso.date('Enter a date.');

defineAction({
  name: 'list_grant_time_overlap', title: 'Staff time charged to a grant and billed', effect: 'read', permission: ['staff_time.view', 'grant.view'],
  description: 'Days on which time charged to a grant and time billed to a health plan are more than the time the person entered. For review only; nothing is changed.',
  input: z.object({ from: day.describe('First day.'), to: day.describe('Last day.'), grant_id: z.uuid().nullish().describe('Only this grant.') }),
  run: async (ctx, i) => {
    if (isTraineeRole(ctx.role)) throw forbidden('Trainees can’t access funding.'); if (i.to < i.from) throw badRequest('The end date cannot be before the start date.');
    if ((Date.parse(i.to) - Date.parse(i.from)) / 86_400_000 > 366) throw badRequest('Choose a range of one year or less.');
    const params: unknown[] = [ctx.agency.id, i.from, i.to, i.grant_id ?? null]; const own = openSql(ctx, 'staff_time', 't.id', (v) => `$${params.push(v)}`);
    // A service without minutes but with both clock times counts from those.
    const found = await query<Omit<OverlapRow, 'overlap' | 'billed_minutes' | 'unknown'>>(
      `with granted as (select t.user_id, t.date, sum(t.minutes)::int as minutes, array_agg(distinct g.name) as grants from o_staff_time t join o_funding_source f on f.id = t.funding_source_id and f.type = 'grant' join o_grant g on g.id = f.grant_id
           where t.agency_id = $1 and t.deleted_at is null and t.date between $2::date and $3::date and ($4::uuid is null or g.id = $4::uuid) and ${own} group by 1, 2)
       select x.user_id, coalesce(u.name, 'Former staff member') as name, x.date::text as date, x.minutes as grant_minutes, x.grants, (select sum(d.minutes)::int from o_staff_time d where d.agency_id = $1 and d.user_id = x.user_id and d.date = x.date and d.deleted_at is null) as day_minutes, b.services
         from granted x left join "user" u on u.id = x.user_id cross join lateral (
           select jsonb_agg(jsonb_build_object('id', s.id, 'number', s.number, 'code', s.service_code, 'claim', c.number, 'claim_id', c.id, 'minutes', coalesce(s.minutes, extract(epoch from (s.end_time::time - s.start_time::time)) / 60)::int) order by s.number) as services
             from o_service_line s join o_claim c on c.id = s.claim_id and c.deleted_at is null and c.voided_at is null and c.status not in ('voided', 'superseded')
            where s.agency_id = $1 and s.rendering_user_id = x.user_id and s.service_date = x.date and s.deleted_at is null and s.voided_at is null) b
        where b.services is not null order by x.date desc, name limit 1000`, params);
    const closed = await closedServices(ctx, found.flatMap((r) => r.services.map((s) => s.id!))); const seen = ctx.can('service_line.view');
    const list = found.map((r): OverlapRow => {
      const billed = r.services.reduce((n, s) => n + (s.minutes ?? 0), 0); const unknown = r.services.filter((s) => s.minutes === null).length;
      return { ...r, billed_minutes: billed, unknown, overlap: Math.max(0, r.grant_minutes + billed - r.day_minutes), services: r.services.map((s) => (!seen || closed.has(s.id!) ? { id: null, number: null, code: null, claim: null, claim_id: null, minutes: s.minutes } : s)) };
    }).filter((r) => r.overlap > 0 || r.unknown > 0);
    return { list };
  },
});
