// Requests that sales sends to operations: a demo tenant for a prospect, or the agency itself once the sale is won.
import { query } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import { badRequest, notFound } from '../../../lib/errors.js';
import { registerDdl } from '../../../platform/ddl.js';
import { consoleAudit, type Operator } from '../access.js';

registerDdl(
  `create table if not exists pc_request (
     id uuid primary key default gen_random_uuid(), kind text not null, status text not null default 'open', opportunity_id uuid, details jsonb not null default '{}',
     tenant_id uuid references agency(id) on delete set null, requested_by text, requested_by_name text, requested_at timestamptz not null,
     decided_by text, decided_by_name text, decided_at timestamptz, note text)`,
  `create unique index if not exists pc_request_one_open on pc_request (kind, opportunity_id) where status = 'open' and opportunity_id is not null`,
  `create index if not exists pc_request_status_idx on pc_request (status, requested_at desc)`,
);

export type RequestKind = 'demo' | 'agency';
export interface TenantRequest {
  id: string; kind: RequestKind; status: 'open' | 'done' | 'declined'; opportunity_id: string | null; details: { days?: number; note?: string | null; warnDays?: number | null };
  /** For a demo that exists: the day its access ends. */
  ends_on?: string | null;
  tenant_id: string | null; tenant_name: string | null; requested_by_name: string | null; requested_at: string; decided_by_name: string | null; decided_at: string | null; note: string | null;
  opportunity_name: string | null; opportunity_number: string | null; organization: string | null; contact_name: string | null; contact_email: string | null; custom: Record<string, unknown> | null;
}

const SELECT = `select r.*, a.name as tenant_name, a.settings->'platform'->>'trialEndsOn' as ends_on, o.name as opportunity_name, o.number as opportunity_number, o.custom, g.name as organization, trim(concat_ws(' ', c.first_name, c.last_name)) as contact_name, c.email as contact_email
  from pc_request r left join agency a on a.id = r.tenant_id left join o_opportunity o on o.id = r.opportunity_id left join o_organization g on g.id = o.organization_id left join o_contact c on c.id = o.contact_id`;

export const listRequests = (filter: { status?: string; opportunityId?: string } = {}) =>
  query<TenantRequest>(`${SELECT} where ($1::text is null or r.status = $1) and ($2::uuid is null or r.opportunity_id = $2) order by (r.status = 'open') desc, r.requested_at desc limit 500`, [filter.status ?? null, filter.opportunityId ?? null]);

export async function getRequest(id: string): Promise<TenantRequest> {
  const [row] = await query<TenantRequest>(`${SELECT} where r.id = $1`, [id]);
  if (!row) throw notFound('Request');
  return row;
}

export async function openRequest(kind: RequestKind, input: { opportunityId: string; days?: number; warnDays?: number; note?: string | null }, by: { id: string; name: string }): Promise<string> {
  const [made] = await query<{ id: string }>(
    `insert into pc_request (kind, opportunity_id, details, requested_by, requested_by_name, requested_at) values ($1,$2,$3,$4,$5,$6) on conflict do nothing returning id`,
    [kind, input.opportunityId, JSON.stringify({ days: input.days ?? null, warnDays: input.warnDays ?? null, note: input.note?.trim() || null }), by.id, by.name, now()]);
  if (made) {
    await consoleAudit({ user: { id: by.id, name: by.name, email: '' }, ip: '' }, { action: 'request.open', area: 'sales', target: made.id, summary: kind === 'demo' ? 'A demo tenant was requested.' : 'A new agency was requested after a won sale.' });
    return made.id;
  }
  const [open] = await query<{ id: string }>(`select id from pc_request where kind = $1 and opportunity_id = $2 and status = 'open'`, [kind, input.opportunityId]);
  return open!.id;
}

export async function closeRequest(id: string, input: { status: 'done' | 'declined'; tenantId?: string | null; note?: string | null }, operator: Operator): Promise<void> {
  if (input.status === 'declined' && !input.note?.trim()) throw badRequest('Reason is required.');
  const rows = await query(`update pc_request set status = $2, tenant_id = $3, note = $4, decided_by = $5, decided_by_name = $6, decided_at = $7 where id = $1 and status = 'open' returning id`, [id, input.status, input.tenantId ?? null, input.note?.trim() || null, operator.user.id, operator.user.name, now()]);
  if (!rows.length) throw badRequest('This request is already closed.');
  await consoleAudit(operator, { action: `request.${input.status}`, area: 'tenants', agencyId: input.tenantId ?? null, target: id, summary: input.status === 'done' ? 'A request was completed.' : 'A request was declined.', reason: input.note ?? null });
}
