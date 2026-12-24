// The register of every way out of the agency, on one list: a payer's route per kind of transaction, a connection for files, an organization's confirmed number or address, and the services
// (PLAT-218, 219, 220). Nothing is set up here: each line opens where it is kept, and the status comes from what is on record there. Precedent: the partner and channel register of a B2B gateway.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction } from '../../platform/actions.js';
import { getPicklist } from '../../platform/registry.js';
import type { RecordRow } from '../../platform/types.js';
import { partnerOf, readiness, type EdiTransaction } from '../edi/adapter.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { integrations } from './service.js';

export const ROUTE_STATUS = { not_offered: 'Not offered', planned: 'Planned', pending: 'Pending verification', test: 'Verified for test', production: 'Verified for production' } as const;
export type RouteStatus = keyof typeof ROUTE_STATUS;
export interface OutRoute { id: string; receiver: string; programs: string[]; what: string; way: string; status: RouteStatus; status_label: string; /** Test or production: what may go over it now. */ environment: 'test' | 'production' | null; from: string | null; to: string | null; /** Who approved it, or with whom it was confirmed. */ approval: string | null; destination: string | null; link: string | null }
const word = (list: string, v: unknown) => getPicklist(list)?.options.find((o) => o.value === v)?.label ?? String(v ?? ''); const day = (v: unknown) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const listed = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

/** The five steps of a payer's route. One nobody has worked on is not offered; an approved one outside its dates is not offered either. */
export function payerRouteStatus(r: { status: string; stage: string | null; prepared_by: string | null; starts_on: string | null; ends_on: string | null }, today: string): RouteStatus {
  if (r.status === 'approved') return r.ends_on && r.ends_on < today ? 'not_offered' : r.starts_on && r.starts_on > today ? 'planned' : 'production';
  if (r.status === 'suspended') return 'pending'; if (r.status === 'retired' || (!r.prepared_by && (r.stage ?? 'research') === 'research')) return 'not_offered';
  return r.stage === 'acceptance' ? 'test' : ['evidence', 'mapping', 'test'].includes(r.stage ?? '') ? 'pending' : 'planned';
}

export async function outRoutes(ctx: Ctx): Promise<OutRoute[]> {
  const agency = ctx.agency.id; const today = agencyToday(ctx); const out: OutRoute[] = []; const fictional = isFictionalOnly(ctx.agency);
  // An agency with made-up records reaches nobody, so nothing there goes to production.
  const add = (r: Omit<OutRoute, 'status_label' | 'environment'>) => { const status = fictional && r.status === 'production' ? 'test' : r.status; out.push({ ...r, status, status_label: ROUTE_STATUS[status], environment: status === 'production' ? 'production' : status === 'test' ? 'test' : null }); };
  const programs = new Map<string, string[]>(); for (const p of await query<{ payer_id: string; service: string }>(`select distinct payer_id, service from o_program_service where agency_id = $1 and deleted_at is null and payer_id is not null`, [agency])) programs.set(p.payer_id, [...(programs.get(p.payer_id) ?? []), word('plan_service', p.service)]);
  const people = new Map((await query<{ id: string; name: string }>(`select u.id, u.name from "user" u join membership m on m.user_id = u.id where m.agency_id = $1`, [agency])).map((u) => [u.id, u.name])); const by = (id: unknown) => people.get(String(id ?? '')) ?? null;

  if (ctx.can('payer_contract.view')) for (const r of await query<{ id: string; payer: string; payer_id: string; transaction: string; route_type: string; status: string; stage: string | null; prepared_by: string | null; approved_by: string | null; approved_at: Date | null; starts_on: string | null; ends_on: string | null; destination: string | null; confirmation_reference: string | null; acceptance_evidence: string | null }>(
    `select r.id, coalesce(p.short_name, p.name) as payer, r.payer_id, r.transaction, r.route_type, r.status, r.stage, r.prepared_by, r.approved_by, r.approved_at, r.starts_on::text, r.ends_on::text, r.destination, r.confirmation_reference, r.acceptance_evidence
       from o_billing_route r join o_payer p on p.id = r.payer_id and p.deleted_at is null where r.agency_id = $1 and r.deleted_at is null and r.status <> 'retired'`, [agency]))
    add({ id: r.id, receiver: r.payer, programs: programs.get(r.payer_id) ?? [], what: word('route_transaction', r.transaction), way: word('route_type', r.route_type), status: r.status === 'approved' && !String(r.confirmation_reference ?? '').trim() && !fictional ? 'pending' : payerRouteStatus(r, today), from: r.starts_on ?? day(r.approved_at), to: r.ends_on, approval: [r.confirmation_reference ?? r.acceptance_evidence, r.approved_by && `Approved by ${by(r.approved_by) ?? 'a former staff member'}`].filter(Boolean).join('. ') || null, destination: r.destination, link: `/o/billing_route/${r.id}` });

  if (ctx.can('exchange_connection.view')) for (const c of await query<RecordRow & { payer: string }>(`select x.*, coalesce(p.short_name, p.name, 'Payer') as payer from o_exchange_connection x left join o_payer p on p.id = x.payer_id where x.agency_id = $1 and x.deleted_at is null`, [agency])) {
    const partner = await partnerOf(ctx, c); const list = listed(c.transactions); const certified = listed(c.certified);
    for (const t of list.length ? list : ['mif']) {
      const ready = readiness(partner, t as EdiTransaction).length === 0 && Boolean(c.agreement_signed_on); const status: RouteStatus = c.status === 'inactive' ? 'not_offered' : !ready ? 'pending' : c.usage === 'P' && certified.includes(t) ? 'production' : 'test';
      add({ id: `${c.id}:${t}`, receiver: String(c.payer), programs: programs.get(String(c.payer_id)) ?? [], what: word('edi_transaction', t), way: word('edi_route', c.route), status, from: day(c.agreement_signed_on), to: null, approval: c.agreement_signed_on ? 'Trading partner agreement' : null, destination: (c.host as string | null) ?? (c.endpoint_url as string | null) ?? null, link: `/exchange/connections/${c.id}` });
    }
  }

  if (ctx.can('organization.view')) for (const r of await query<{ id: string; organization_id: string; name: string; kind: string; value: string; confirmed_with: string | null; confirmed_on: string | null; status: string | null }>(`select r.id, r.organization_id, o.name, r.kind, r.value, r.confirmed_with, r.confirmed_on::text, r.status from o_partner_route r join o_organization o on o.id = r.organization_id and o.deleted_at is null where r.agency_id = $1 and r.deleted_at is null`, [agency]))
    add({ id: r.id, receiver: r.name, programs: [], what: 'Referrals and documents', way: word('partner_route_kind', r.kind), status: r.status === 'inactive' ? 'not_offered' : r.confirmed_on ? 'production' : 'pending', from: r.confirmed_on, to: null, approval: r.confirmed_with ? `Confirmed with ${r.confirmed_with}` : null, destination: r.value, link: `/o/organization/${r.organization_id}` });

  const STATE: Record<string, RouteStatus> = { connected: 'production', trouble: 'production', paused: 'production', test: 'test', missing: 'pending', off: 'not_offered' };
  for (const s of await integrations(ctx)) if (!s.key.startsWith('partner_') && !['clearinghouse', 'eligibility'].includes(s.key)) add({ id: s.key, receiver: s.provider ?? s.name, programs: [], what: s.provider ? s.name : s.group_name, way: 'Service', status: s.state === 'missing' && !s.provider ? 'planned' : STATE[s.state] ?? 'pending', from: null, to: null, approval: null, destination: null, link: `/admin/integrations?open=${s.key}` });
  return out.sort((a, b) => a.receiver.localeCompare(b.receiver) || a.what.localeCompare(b.what));
}
defineAction({
  name: 'list_outside_routes', title: 'List routes to the outside', effect: 'read', permission: ['setup.integrations'], description: 'The register of every way out of the agency: receiver, programs, what is sent, how, status from not offered to verified for production, dates and who approved it.',
  input: z.object({ status: z.enum(['not_offered', 'planned', 'pending', 'test', 'production']).nullish().describe('Only this status.') }),
  run: async (ctx, i) => ({ routes: (await outRoutes(ctx)).filter((r) => !i.status || r.status === i.status) }),
});
