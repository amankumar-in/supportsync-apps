// The members affected by a privacy incident, reported, chosen by hand, or found in the audit trail and the disclosure log.
import { CURRENT, writeDisclosure } from './disclosures.js';
import { sysUpdate } from '../clinical/common.js';
import { startOfDay } from '../scheduling/tz.js';
import type { RecordRow } from '../../platform/types.js';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { allObjects, getObject } from '../../platform/registry.js';
import { addressLines, memberReach } from '../members/contact-use.js';
import { safeContacts } from '../programs/groups.js';
import { getRecord } from '../../platform/engine.js';
import { audit } from '../../platform/audit.js';
import { manages } from './flow.js';

export interface Affected {
  id: string; member_id: string; number: string; name: string; found_by: string; /** Set for a member found after the breach decision. */ found_on: string | null; found_why: string | null; method: string | null; sent_on: string | null; sent_by_name: string | null; document_id: string | null; safe_note: string | null; substitute: boolean; safety_hold: boolean;
  /** Where a letter may go, or why no address may be used. */ mail_to: string | null; mail_why: string | null;
  /** Why the notice needs a safe way of delivery, agreed with the member. */ safe: string | null;
}
export async function affectedOf(ctx: Ctx, incidentId: string): Promise<Affected[]> {
  const rows = await query<Omit<Affected, 'mail_to' | 'mail_why' | 'safe'> & { member: Record<string, unknown> }>(
    `select a.id, a.member_id, m.number, concat_ws(' ', m.first_name, m.last_name) as name, a.found_by, a.method, a.sent_on::text as sent_on, a.sent_by_name, a.document_id, a.safe_note, a.substitute, a.found_on::text as found_on, a.found_why, coalesce(m.safety_hold, false) as safety_hold, to_jsonb(m) as member
       from privacy_affected a join o_member m on m.id = a.member_id where a.agency_id = $1 and a.incident_id = $2 order by m.last_name, m.first_name`, [ctx.agency.id, incidentId]);
  const checks = await safeContacts(ctx, rows.map((r) => r.member_id));
  return rows.map(({ member, ...r }) => {
    const reach = memberReach(member, 'mail'); const check = checks.get(r.member_id);
    // The reason of a hold or a program stays on the member's record. Here it only says that a safe way is needed.
    const safe = r.safety_hold ? 'Safety hold' : check && !check.ok ? 'Contact details need a safety check' : member.confidential_address === true && !reach.address ? 'Confidential address' : null;
    return { ...r, mail_to: safe || !reach.address ? null : addressLines(reach.address).join(', '), mail_why: reach.address ? null : reach.addressWhy ?? 'No address on file.', safe };
  });
}

async function openList(ctx: Ctx, id: string, system: boolean) {
  const r = await getRecord(ctx, 'privacy_incident', id, { system });
  if (!system && !manages(ctx)) throw badRequest('Your role cannot change this list.');
  return r;
}
const recount = (ctx: Ctx, id: string) => query(`update o_privacy_incident set affected_count = (select count(*) from privacy_affected where incident_id = $1) where id = $1 and agency_id = $2`, [id, ctx.agency.id]);
/** A breach goes into the accounting of disclosures of each member it reached (45 CFR 164.528). */
export async function intoAccounting(ctx: Ctx, r: RecordRow, memberId: string): Promise<void> {
  if (!r.went_to) return;
  const day = String(r.occurred_on ?? r.discovered_on ?? agencyToday(ctx)).slice(0, 10);
  await writeDisclosure(ctx, { memberId, recipientName: String(r.went_to), purpose: 'mistake', categories: (r.went_kinds as string[] | null) ?? [], description: `Received or seen without permission (privacy incident ${r.number}).`, legalBasis: 'none', basisDetail: `Breach decision on privacy incident ${r.number}`, at: startOfDay(day, ctx.agency.timezone), by: null });
}
/** `system` is for a report or a signal that names members before anybody works the incident. `found` is needed once the breach decision is recorded: the day and why. */
export async function addAffected(ctx: Ctx, id: string, memberIds: string[], foundBy: string, options: { system?: boolean; found?: { on?: string | null; why?: string | null } } = {}): Promise<number> {
  const r = await openList(ctx, id, options.system === true);
  const late = Boolean(r.decision); const on = options.found?.on || null; const why = options.found?.why?.trim() || null;
  if (!late && r.stage === 'closed') throw badRequest('This incident was closed without a breach decision.');
  if (late && (!on || !why)) throw badRequest('The breach decision is recorded. To add a member now, give the day the person was found and why.');
  if (on && on > agencyToday(ctx)) throw badRequest('The day the person was found cannot be in the future.');
  const rows = await query<{ member_id: string }>(`insert into privacy_affected (agency_id, incident_id, member_id, found_by, added_by, added_at, found_on, found_why) select $1, $2, m.id, $4, $5, $6, $7, $8 from o_member m where m.agency_id = $1 and m.id = any($3::uuid[]) and m.deleted_at is null on conflict (incident_id, member_id) do nothing returning member_id`, [ctx.agency.id, id, memberIds, foundBy, ctx.user.id, now(), late ? on : null, late ? why : null]);
  await recount(ctx, id);
  if (late && r.decision === 'breach' && rows.length) {
    for (const row of rows) await intoAccounting(ctx, r, row.member_id);
    // Their notices are still to send, so a closed incident is open again.
    if (r.stage === 'closed') await sysUpdate(ctx, 'privacy_incident', id, { stage: 'notices', closed_on: null }, 'A member was found after it was closed');
  }
  return rows.length;
}
export async function removeAffected(ctx: Ctx, id: string, rowId: string): Promise<void> {
  const r = await openList(ctx, id, false);
  if (['notices', 'review', 'closed'].includes(String(r.stage))) throw badRequest('A member on the list cannot be removed once the breach decision is recorded.');
  await query(`delete from privacy_affected where id = $1 and incident_id = $2 and agency_id = $3`, [rowId, id, ctx.agency.id]); await recount(ctx, id);
}

/** What can be searched: a person, a network address (a device), or a kind of record, in a period. At least one of the three. */
export interface Search { user_id?: string | null; ip?: string | null; object?: string | null; from: string; to: string }
/** Members whose records were opened, changed or shared in a period, by a person, from an address, or of one kind (45 CFR 164.404 needs the people affected, not a guess). */
export async function findAffected(ctx: Ctx, input: Search): Promise<Array<{ member_id: string; number: string; name: string; times: number; last_at: string }>> {
  if (!manages(ctx) || !ctx.can('audit.view')) throw badRequest('Your role cannot search the audit trail.');
  if (!input.user_id && !input.ip && !input.object) throw badRequest('Choose a staff member, a network address, or a record type.'); if (input.from > input.to) throw badRequest('From date must be before To date.');
  const kind = input.object ? getObject(input.object) : null; if (input.object && !kind) throw badRequest('Choose a record type from the list.');
  const withMember = allObjects().filter((o) => (!kind || o.key === kind.key) && o.fields.some((f) => f.key === 'member_id' && f.ref === 'member'));
  const joins = withMember.map((o) => `select id, member_id from o_${o.key} where agency_id = $1 and member_id is not null`).join(' union all ') || 'select null::uuid as id, null::uuid as member_id where false';
  const rows = await query<{ member_id: string; number: string; name: string; times: number; last_at: string }>(
    `with seen as (
       select l.object, l.record_id, l.at from audit_log l where l.agency_id = $1 and ($2::text is null or l.user_id = $2) and ($5::text is null or l.ip = $5) and ($6::text is null or l.object = $6) and agency_day($1, l.at) between $3::date and $4::date and l.record_id is not null
     ), linked as (${joins}), hits as (
       select s.record_id::text as member_id, s.at from seen s where s.object = 'member'
       union all select k.member_id::text, s.at from seen s join linked k on k.id::text = s.record_id::text where s.object <> 'member'
       union all select d.member_id::text, d.disclosed_at from o_disclosure d where d.agency_id = $1 and $5::text is null and coalesce($6, 'disclosure') = 'disclosure' and ($2::text is null or d.disclosed_by = $2) and d.deleted_at is null and ${CURRENT} and agency_day($1, d.disclosed_at) between $3::date and $4::date
     ) select m.id as member_id, m.number, concat_ws(' ', m.first_name, m.last_name) as name, count(*)::int as times, max(h.at) as last_at from hits h join o_member m on m.id::text = h.member_id and m.agency_id = $1 group by m.id, m.number, m.first_name, m.last_name order by max(h.at) desc limit 2000`,
    [ctx.agency.id, input.user_id || null, input.from, input.to, input.ip?.trim() || null, input.object || null]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'privacy_incident', summary: `Searched the audit trail for members affected (${rows.length} found)`, ip: ctx.ip, userAgent: ctx.userAgent });
  return rows;
}
