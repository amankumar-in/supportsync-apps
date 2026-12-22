// The members affected by a privacy incident, chosen by hand or found in the audit trail and the disclosure log.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { allObjects } from '../../platform/registry.js';
import { getRecord } from '../../platform/engine.js';
import { audit } from '../../platform/audit.js';
import { manages } from './flow.js';

export interface Affected { id: string; member_id: string; number: string; name: string; found_by: string; method: string | null; sent_on: string | null; sent_by_name: string | null; document_id: string | null; safety_hold: boolean; is_minor_consent: boolean }
export const affectedOf = (ctx: Ctx, incidentId: string) => query<Affected>(
  `select a.id, a.member_id, m.number, concat_ws(' ', m.first_name, m.last_name) as name, a.found_by, a.method, a.sent_on::text as sent_on, a.sent_by_name, a.document_id, coalesce(m.safety_hold, false) as safety_hold, coalesce(m.is_minor_consent, false) as is_minor_consent
     from privacy_affected a join o_member m on m.id = a.member_id where a.agency_id = $1 and a.incident_id = $2 order by m.last_name, m.first_name`, [ctx.agency.id, incidentId]);

async function openIncident(ctx: Ctx, id: string) {
  const r = await getRecord(ctx, 'privacy_incident', id);
  if (!manages(ctx)) throw badRequest('Your role cannot change this list.');
  if (['notices', 'review', 'closed'].includes(String(r.stage))) throw badRequest('The list is final once the breach decision is recorded.');
  return r;
}
export async function addAffected(ctx: Ctx, id: string, memberIds: string[], foundBy: string): Promise<number> {
  await openIncident(ctx, id);
  const rows = await query(`insert into privacy_affected (agency_id, incident_id, member_id, found_by, added_by, added_at) select $1, $2, m.id, $4, $5, $6 from o_member m where m.agency_id = $1 and m.id = any($3::uuid[]) and m.deleted_at is null on conflict (incident_id, member_id) do nothing returning id`, [ctx.agency.id, id, memberIds, foundBy, ctx.user.id, now()]);
  await query(`update o_privacy_incident set affected_count = (select count(*) from privacy_affected where incident_id = $1) where id = $1 and agency_id = $2`, [id, ctx.agency.id]);
  return rows.length;
}
export async function removeAffected(ctx: Ctx, id: string, rowId: string): Promise<void> {
  await openIncident(ctx, id);
  await query(`delete from privacy_affected where id = $1 and incident_id = $2 and agency_id = $3`, [rowId, id, ctx.agency.id]);
  await query(`update o_privacy_incident set affected_count = (select count(*) from privacy_affected where incident_id = $1) where id = $1 and agency_id = $2`, [id, ctx.agency.id]);
}

/** Members whose records one person opened, changed or shared in a period (45 CFR 164.404 needs the people affected, not a guess). */
export async function findAffected(ctx: Ctx, input: { user_id: string; from: string; to: string }): Promise<Array<{ member_id: string; number: string; name: string; times: number; last_at: string }>> {
  if (!manages(ctx) || !ctx.can('audit.view')) throw badRequest('Your role cannot search the audit trail.');
  const withMember = allObjects().filter((o) => o.fields.some((f) => f.key === 'member_id' && f.ref === 'member'));
  const joins = withMember.map((o) => `select id, member_id from o_${o.key} where agency_id = $1 and member_id is not null`).join(' union all ');
  const rows = await query<{ member_id: string; number: string; name: string; times: number; last_at: string }>(
    `with seen as (
       select l.object, l.record_id, l.at from audit_log l where l.agency_id = $1 and l.user_id = $2 and agency_day($1, l.at) between $3::date and $4::date and l.record_id is not null
     ), linked as (${joins}), hits as (
       select s.record_id::text as member_id, s.at from seen s where s.object = 'member'
       union all select k.member_id::text, s.at from seen s join linked k on k.id::text = s.record_id::text where s.object <> 'member'
       union all select d.member_id::text, d.disclosed_at from o_disclosure d where d.agency_id = $1 and d.disclosed_by = $2 and d.deleted_at is null and agency_day($1, d.disclosed_at) between $3::date and $4::date
     ) select m.id as member_id, m.number, concat_ws(' ', m.first_name, m.last_name) as name, count(*)::int as times, max(h.at) as last_at from hits h join o_member m on m.id::text = h.member_id and m.agency_id = $1 group by m.id, m.number, m.first_name, m.last_name order by max(h.at) desc limit 2000`,
    [ctx.agency.id, input.user_id, input.from, input.to]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'privacy_incident', summary: `Searched the audit trail for members affected (${rows.length} found)`, ip: ctx.ip, userAgent: ctx.userAgent });
  return rows;
}
