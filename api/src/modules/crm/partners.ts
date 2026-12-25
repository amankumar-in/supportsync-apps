// The partner side of an organization: how many people it refers (as counts, never as a list), links between people and organizations,
// a question handed to the care team, and gifts that someone has to look at.
import { leastBusy } from '../tasks/defaults.js';
import { ableTo, holdersOf } from '../../platform/by-role.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { createRecord, getRecord, onRecordEvent, picklistOptions, registerPresenter, updateRecord, visibleNames } from '../../platform/engine.js';
import { MIN_SUPPRESSION_THRESHOLD } from '../reports/suppress.js';
import { createTask } from '../clinical/common.js';
import { CRM_OBJECTS } from './contact-log.js';

// ---------- Referral volume ----------
const BAND = `case when n = 0 then 'none' when n < ${MIN_SUPPRESSION_THRESHOLD} then 'under_11' when n <= 25 then '11_25' when n <= 50 then '26_50' else 'over_50' end`;
export const bandOf = (n: number) => (n === 0 ? 'none' : n < MIN_SUPPRESSION_THRESHOLD ? 'under_11' : n <= 25 ? '11_25' : n <= 50 ? '26_50' : 'over_50');

/** Works out the volume shown on partner lists. Only the band and the month of the last referral leave the care side. Without an organization: all of them (daily). */
export async function refreshVolume(organizationId?: string): Promise<void> {
  await query(
    `update o_organization o set referrals_12m = x.n, referral_volume = x.band, last_referral_on = x.last from (
       select id, n, ${BAND} as band, last from (
         select o.id, count(r.id) filter (where r.received_at >= $1::timestamptz - interval '12 months')::int as n, date_trunc('month', max(agency_day(o.agency_id, r.received_at)))::date as last
           from o_organization o left join o_referral r on r.agency_id = o.agency_id and r.source_organization_id = o.id and r.deleted_at is null and r.sensitive_tags is null and coalesce(r.direction, 'in') <> 'out'
          where o.deleted_at is null ${organizationId ? 'and o.id = $2' : ''} group by o.id) c) x
      where x.id = o.id and (o.referrals_12m is distinct from x.n or o.referral_volume is distinct from x.band or o.last_referral_on is distinct from x.last)`, organizationId ? [now(), organizationId] : [now()]);
}

export async function partnerVolume(ctx: Ctx, organizationId: string, of: 'organization' | 'contact' = 'organization') {
  await getRecord(ctx, of, organizationId);
  const source = `source_${of}_id`;
  const exact = ctx.can('referral.view'); const today = agencyToday(ctx);
  const rows = await query<{ quarter: string; n: number; accepted: number; days: number | null }>(
    `select to_char(q.start, 'YYYY-MM-DD') as quarter, count(r.id)::int as n, count(r.id) filter (where r.status = 'converted')::int as accepted, avg(e.enrolled_on - agency_day(r.agency_id, r.received_at))::float as days
       from generate_series(date_trunc('quarter', $3::date) - interval '9 months', date_trunc('quarter', $3::date), interval '3 months') as q(start)
       left join o_referral r on r.agency_id = $1 and r.${source} = $2 and r.deleted_at is null and coalesce(r.direction, 'in') <> 'out' and agency_day(r.agency_id, r.received_at) >= q.start and agency_day(r.agency_id, r.received_at) < q.start + interval '3 months'
       left join lateral (select enrolled_on from o_episode where agency_id = $1 and referral_id = r.id and enrolled_on is not null and deleted_at is null order by enrolled_on limit 1) e on true
      group by q.start order by q.start`, [ctx.agency.id, organizationId, today]);
  const total = rows.reduce((s, r) => s + r.n, 0); const accepted = rows.reduce((s, r) => s + r.accepted, 0); const enrolled = rows.filter((r) => r.days !== null);
  const [last] = await query<{ on: string | null }>(`select to_char(max(agency_day(agency_id, received_at)), 'YYYY-MM-DD') as on from o_referral where agency_id = $1 and ${source} = $2 and deleted_at is null and coalesce(direction, 'in') <> 'out'`, [ctx.agency.id, organizationId]);
  // Without care access: bands for every number, so that a small one cannot be worked out from the others, and the month of the last referral.
  return {
    exact, quarters: rows.map((r) => ({ start: r.quarter, band: bandOf(r.n), ...(exact ? { count: r.n } : {}) })), band: bandOf(total), last_referral: exact ? last?.on ?? null : last?.on?.slice(0, 7) ?? null,
    ...(exact ? { count: total, accepted_rate: total ? Math.round((accepted / total) * 100) : null, days_to_enrollment: enrolled.length ? Math.round(enrolled.reduce((s, r) => s + r.days!, 0) / enrolled.length) : null } : {}),
  };
}

// ---------- Links between people and organizations ----------
registerDdl(
  `create table if not exists crm_relationship (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, from_object text not null, from_id uuid not null, to_object text not null, to_id uuid not null,
     role text not null, starts_on date, ends_on date, note text, created_by text, created_at timestamptz not null, updated_at timestamptz not null)`,
  `create index if not exists crm_relationship_from_idx on crm_relationship (agency_id, from_id)`, `create index if not exists crm_relationship_to_idx on crm_relationship (agency_id, to_id)`,
);
interface Link { id: string; from_object: string; from_id: string; to_object: string; to_id: string; role: string; starts_on: string | null; ends_on: string | null; note: string | null }
const LINK = `id, from_object, from_id, to_object, to_id, role, to_char(starts_on, 'YYYY-MM-DD') as starts_on, to_char(ends_on, 'YYYY-MM-DD') as ends_on, note`;

/** Both sides see the link, each in its own words. A record the person may not open is left out, not hinted at. */
export async function relationshipsOf(ctx: Ctx, object: string, id: string) {
  await getRecord(ctx, object, id);
  const rows = await query<Link>(`select ${LINK} from crm_relationship where agency_id = $1 and (from_id = $2 or to_id = $2) order by ends_on nulls first, created_at`, [ctx.agency.id, id]);
  const roles = await picklistOptions(ctx.agency.id, 'crm_relationship_role'); const names = new Map<string, string>();
  for (const key of CRM_OBJECTS) { const ids = rows.flatMap((r) => [[r.from_object, r.from_id], [r.to_object, r.to_id]]).filter(([o, i]) => o === key && i !== id).map(([, i]) => i!); if (ids.length && ctx.can(`${key}.view`)) for (const [i, name] of await visibleNames(ctx, key, ids)) names.set(i, name); }
  const today = agencyToday(ctx);
  return rows.flatMap((r) => {
    const mine = r.from_id === id; const other = mine ? { object: r.to_object, id: r.to_id } : { object: r.from_object, id: r.from_id }; if (!names.has(other.id)) return [];
    const role = roles.find((o) => o.value === r.role); const label = role?.label ?? r.role;
    return [{ id: r.id, role: r.role, label: mine ? label : role?.reverse || label, object: other.object, record_id: other.id, name: names.get(other.id)!, starts_on: r.starts_on, ends_on: r.ends_on, note: r.note, ended: Boolean(r.ends_on && r.ends_on < today) }];
  });
}

const which = z.enum(['lead', 'contact', 'organization', 'opportunity']);
defineAction({
  name: 'save_relationship', title: 'Save relationship', effect: 'change', permission: ['contact.edit'],
  description: 'Links two CRM records with a role, such as a person who also works for a second organization, a spouse or a physician. The other record shows the same link in its own words.',
  input: z.object({ id: z.uuid().optional().describe('An existing relationship to change'), object: which.describe('Type of the record'), record_id: z.uuid().describe('The record the role is described for: the other record is its "role"'), other_object: which.describe('Type of the other record'), other_id: z.uuid().describe('The other record, who has the role'), role: z.string().max(80).describe('A value of the relationship list'), starts_on: z.iso.date().nullable().optional().describe('First day'), ends_on: z.iso.date().nullable().optional().describe('Last day'), note: z.string().max(500).nullable().optional().describe('Note') }),
  run: async (ctx, i) => {
    if (i.record_id === i.other_id) throw fieldError('other_id', 'Choose another record.');
    for (const [o, id] of [[i.object, i.record_id], [i.other_object, i.other_id]] as const) { await getRecord(ctx, o, id); if (!ctx.can(`${o}.edit`)) throw forbidden(); }
    if (!(await picklistOptions(ctx.agency.id, 'crm_relationship_role')).some((o) => o.value === i.role)) throw fieldError('role', 'Choose a relationship from the list.');
    if (i.starts_on && i.ends_on && i.ends_on < i.starts_on) throw fieldError('ends_on', 'The end date is before the start date.');
    const at = now();
    if (i.id) { const rows = await query(`update crm_relationship set role = $3, starts_on = $4, ends_on = $5, note = $6, updated_at = $7 where id = $1 and agency_id = $2 returning id`, [i.id, ctx.agency.id, i.role, i.starts_on ?? null, i.ends_on ?? null, i.note ?? null, at]); if (!rows.length) throw notFound('Relationship'); }
    else {
      const [has] = await query(`select 1 from crm_relationship where agency_id = $1 and role = $4 and ((from_id = $2 and to_id = $3) or (from_id = $3 and to_id = $2)) and (ends_on is null or ends_on >= $5::date)`, [ctx.agency.id, i.other_id, i.record_id, i.role, agencyToday(ctx)]);
      if (has) throw badRequest('This relationship is already on file.');
      // Stored from the one who has the role to the one it is for.
      await query(`insert into crm_relationship (agency_id, from_object, from_id, to_object, to_id, role, starts_on, ends_on, note, created_by, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11)`, [ctx.agency.id, i.other_object, i.other_id, i.object, i.record_id, i.role, i.starts_on ?? null, i.ends_on ?? null, i.note ?? null, ctx.user.id, at]);
    }
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: i.object, recordId: i.record_id, summary: i.id ? 'Changed a relationship' : 'Added a relationship', ip: ctx.ip });
    return { ok: true };
  },
});
defineAction({
  name: 'remove_relationship', title: 'Remove relationship', effect: 'change', permission: ['contact.edit'], description: 'Removes a link between two CRM records that was entered by mistake. One that ended gets an end date instead.',
  input: z.object({ id: z.uuid().describe('The relationship') }),
  run: async (ctx, i) => {
    const [row] = await query<Link>(`select ${LINK} from crm_relationship where id = $1 and agency_id = $2`, [i.id, ctx.agency.id]); if (!row) throw notFound('Relationship');
    for (const [o, id] of [[row.from_object, row.from_id], [row.to_object, row.to_id]] as const) { await getRecord(ctx, o, id); if (!ctx.can(`${o}.edit`)) throw forbidden(); }
    await query(`delete from crm_relationship where id = $1`, [row.id]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: row.from_object, recordId: row.from_id, summary: 'Removed a relationship', ip: ctx.ip });
    return { ok: true };
  },
});

/** The organizations above and below this one, with their people and open opportunities. */
export async function organizationTree(ctx: Ctx, id: string) {
  await getRecord(ctx, 'organization', id);
  const rows = await query<{ id: string; parent_id: string | null; contacts: number; open: number }>(
    `with recursive up as (select id, parent_id, 0 as d from o_organization where id = $2 and agency_id = $1 union all select o.id, o.parent_id, up.d + 1 from o_organization o join up on o.id = up.parent_id where o.agency_id = $1 and o.deleted_at is null and up.d < 20),
       top as (select id from up order by d desc limit 1),
       tree as (select o.id, o.parent_id, 0 as d from o_organization o join top on top.id = o.id union all select o.id, o.parent_id, tree.d + 1 from o_organization o join tree on o.parent_id = tree.id where o.agency_id = $1 and o.deleted_at is null and tree.d < 20)
     select distinct on (t.id) t.id, t.parent_id, (select count(*) from o_contact c where c.organization_id = t.id and c.deleted_at is null)::int as contacts,
       (select count(*) from o_opportunity p where p.organization_id = t.id and p.deleted_at is null and p.result = 'open')::int as open from tree t order by t.id limit 500`, [ctx.agency.id, id]);
  const names = await visibleNames(ctx, 'organization', rows.map((r) => r.id)); const shown = rows.filter((r) => names.has(r.id));
  return shown.map((r) => ({ ...r, parent_id: names.has(r.parent_id ?? '') ? r.parent_id : null, name: names.get(r.id)! })).sort((a, b) => a.name.localeCompare(b.name));
}

defineAction({
  name: 'send_to_care_team', title: 'Send to care team', effect: 'change', permission: ['crm_request.create'],
  description: 'Hands a partner’s question about a referral to the people who receive referrals. They answer from the care side; the partner record never shows the member.',
  input: z.object({ organization_id: z.uuid().describe('The partner that asked'), contact_id: z.uuid().nullable().optional().describe('Who asked'), question: z.string().trim().min(3).max(2000).describe('The question, without a member’s name or details'), referral_number: z.string().max(30).nullable().optional().describe('The referral number the partner gave, if any') }),
  run: async (ctx, i) => {
    const org = await getRecord(ctx, 'organization', i.organization_id); if (i.contact_id) await getRecord(ctx, 'contact', i.contact_id);
    // Whoever can open a referral and works intake; nobody there, then the supervisors.
    const can = new Set(await ableTo(ctx.agency.id, 'referral.view')); const people = (await holdersOf(ctx.agency.id, ['intake_coordinator', 'supervisor', 'agency_admin'])).filter((p) => can.has(p.user_id));
    const who = await leastBusy(ctx.agency.id, people);
    const number = i.referral_number?.trim() || null;
    const request = await createRecord(ctx, 'crm_request', { subject: number ? `Question about referral ${number}` : 'Question about a referral', type: 'referral_status', organization_id: org.id, contact_id: i.contact_id ?? null, description: i.question, due_on: addDays(agencyToday(ctx), 2), owner_id: who?.user_id ?? ctx.user.id });
    await createTask(ctx, { subject: `Answer a partner’s question: ${String(request.number)}`, assignee_id: who?.user_id ?? null, due_date: addDays(agencyToday(ctx), 2), source: 'crm', source_key: `crm_request:${request.id}`, links: { organization_id: org.id } });
    return { id: request.id, number: request.number };
  },
});

defineAction({ name: 'get_partner_volume', title: 'Get referral volume', effect: 'read', permission: ['organization.view'], description: 'How many people an organization or a contact referred per quarter. Without care access the numbers are ranges.', input: z.object({ organization_id: z.uuid().optional().describe('The organization'), contact_id: z.uuid().optional().describe('The contact, instead of an organization') }), run: (ctx, i) => { if (!i.organization_id && !i.contact_id) throw fieldError('organization_id', 'Organization or contact is required.'); return partnerVolume(ctx, (i.contact_id ?? i.organization_id)!, i.contact_id ? 'contact' : 'organization'); } });
defineAction({ name: 'get_organization_tree', title: 'Get organization hierarchy', effect: 'read', permission: ['organization.view'], description: 'The parent and branch organizations, with their contacts and open opportunities.', input: z.object({ organization_id: z.uuid().describe('Any organization of the group') }), run: async (ctx, i) => ({ organizations: await organizationTree(ctx, i.organization_id) }) });
defineAction({ name: 'list_relationships', title: 'List relationships', effect: 'read', permission: ['contact.view'], description: 'The people and organizations linked to a CRM record, with the role of each.', input: z.object({ object: which.describe('Type of the record'), record_id: z.uuid().describe('The record') }), run: async (ctx, i) => ({ relationships: await relationshipsOf(ctx, i.object, i.record_id) }) });

let installed = false;
export function installPartners(): void {
  if (installed) return; installed = true;
  onRecordEvent(async ({ type, ctx, object, record, previous, changes }) => {
    if (object === 'referral' && (type !== 'updated' || changes.source_organization_id || changes.received_at || changes.direction)) for (const id of new Set([record.source_organization_id, previous?.source_organization_id])) if (id) await refreshVolume(String(id));
    // Someone who changes employer keeps the old one on file, with the day it ended.
    if (object === 'contact' && type === 'updated' && changes.organization_id?.from && changes.organization_id.from !== changes.organization_id.to) {
      const at = now(); const since = previous?.organization_since ? String(previous.organization_since).slice(0, 10) : null; const today = agencyToday(ctx);
      await query(`insert into crm_relationship (agency_id, from_object, from_id, to_object, to_id, role, starts_on, ends_on, created_by, created_at, updated_at) values ($1,'contact',$2,'organization',$3,'works_at',$4,$5,$6,$7,$7)`, [ctx.agency.id, record.id, changes.organization_id.from, since && since <= today ? since : null, today, ctx.user.id, at]);
    }
    if (object === 'crm_request' && (['answered', 'closed'].includes(String(changes.status?.to)) || type === 'deleted')) {
      const open = await query<{ id: string }>(`select id from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done', 'cancelled')`, [ctx.agency.id, `crm_request:${record.id}`]);
      for (const t of open) await updateRecord(ctx, 'task', t.id, type === 'deleted' ? { status: 'cancelled', cancel_reason: 'The request was deleted.' } : { status: 'done' }, { system: true });
    }
    if (object === 'crm_gift' && (type === 'created' || changes.status?.to === 'reviewed')) {
      if (type === 'created') {
        const [admin] = await holdersOf(ctx.agency.id, 'agency_admin');
        await createTask(ctx, { subject: 'Review a gift or thing of value with the agency’s lawyer', assignee_id: admin?.user_id ?? null, due_date: addDays(agencyToday(ctx), 7), source: 'crm', source_key: `crm_gift:${record.id}`, links: { organization_id: String(record.organization_id) } });
      } else for (const t of await query<{ id: string }>(`select id from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done', 'cancelled')`, [ctx.agency.id, `crm_gift:${record.id}`])) await updateRecord(ctx, 'task', t.id, { status: 'done' }, { system: true });
    }
  });
}

// Who may open the referrals sees the number itself where others see the range, the same one as on the Referrals tab (its four quarters).
registerPresenter('organization', async (ctx, rows) => {
  const told = ctx.can('referral.view') ? rows.filter((r) => r.referral_volume) : [];
  if (!told.length) return;
  const found = new Map((await query<{ id: string; n: number }>(`select source_organization_id as id, count(*)::int as n from o_referral where agency_id = $1 and source_organization_id = any($2::uuid[]) and deleted_at is null and coalesce(direction, 'in') <> 'out' and agency_day(agency_id, received_at) >= date_trunc('quarter', $3::date) - interval '9 months' group by 1`, [ctx.agency.id, told.map((r) => r.id), agencyToday(ctx)])).map((x) => [x.id, x.n]));
  for (const row of told) row._labels = { ...(row._labels as Record<string, string> | undefined), referral_volume: String(found.get(row.id) ?? 0) };
});
