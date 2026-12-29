// The bridge between our own sales and the agencies we serve. The two hold the same kind of records and never see each other's: what passes between them is on the list in this file,
// is named one by one, and is written down on both sides. A new line in the list is a decision, with its reason and a test (test/platform-console/bridge.db.test.ts).
// Precedent: Stripe's documents page, where a customer finds the agreements it signed, and nothing else of what Stripe knows about the sale.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../../../db/client.js';
import { across, inAgency } from '../../../db/scope.js';
import { assertCan, requireMember, type Ctx } from '../../../lib/context.js';
import { forbidden, notFound } from '../../../lib/errors.js';
import { audit } from '../../../platform/audit.js';
import { disposition } from '../../documents/http-files.js';
import { readBlob } from '../../documents/storage.js';
import { consoleAudit } from '../access.js';
import { loadAgency, platformInfo } from '../tenant-info.js';
import { companyAgency } from './company.js';

/** Everything that may cross, and which way. Nothing about a member is on it, and nothing may be put on it that is. */
export const CROSSES = {
  order_form: { name: 'Signed order form', way: 'to the agency', why: 'The agency’s administrator reads the agency’s own order' },
  baa: { name: 'Signed BAA', way: 'to the agency', why: 'The agency’s administrator reads the agency’s own business associate agreement' },
  sale_facts: { name: 'What the sale agreed', way: 'to the setup of the agency', why: 'Name, contact, order, dates, plans and programs, so that nobody types them again (tenants/sale-facts.ts)' },
} as const;
const PAPERS = ['order_form', 'baa'] as const; type Paper = (typeof PAPERS)[number];

interface Found { category: Paper; number: string; completed_at: Date; sha256: string; mime: string }
/** The sale of this agency, by two records that have to agree: what the agency says about itself, and the request that made it. A demo is not the agency that signed. */
async function saleOf(agencyId: string): Promise<{ company: string; opportunity: string } | null> {
  return across('own papers', async () => {
    const info = platformInfo(await loadAgency(agencyId)); if (info.company || info.kind !== 'production' || !info.prospectId) return null;
    const company = await companyAgency(); if (!company) return null;
    const [made] = await query(`select 1 from pc_request where kind = 'agency' and status = 'done' and tenant_id = $1 and opportunity_id = $2`, [agencyId, info.prospectId]);
    return made ? { company: company.id, opportunity: info.prospectId } : null;
  });
}
/** The newest copy of each paper that both sides signed. A draft, a paper that waits, and one that was withdrawn stay in sales. */
async function papersOf(sale: { company: string; opportunity: string }): Promise<Found[]> {
  return inAgency(sale.company, () => query<Found>(`select distinct on (r.category) r.category, r.number, r.completed_at, d.sha256, d.mime
    from o_signature_request r join o_opportunity o on o.id::text = r.related_id::text and o.agency_id = r.agency_id and o.deleted_at is null
      join o_document d on d.id = r.signed_document_id and d.agency_id = r.agency_id and d.deleted_at is null and d.kind = 'signed'
    where r.agency_id = $1 and r.related_object = 'opportunity' and r.related_id = $2 and r.category = any($3) and r.status = 'completed' and r.deleted_at is null
      and exists (select 1 from sig_signer s where s.request_id = r.id and s.kind = 'staff' and s.status = 'signed') and exists (select 1 from sig_signer s where s.request_id = r.id and s.kind <> 'staff' and s.status = 'signed')
    order by r.category, r.completed_at desc`, [sale.company, sale.opportunity, [...PAPERS]]));
}
/** The agency's own administrator, at work in that agency. SupportSync's support, who may be let in to look at something else, is not. */
async function administrator(request: FastifyRequest): Promise<Ctx> {
  const ctx = await requireMember(request); assertCan(ctx, 'setup.agency'); if (ctx.support) throw forbidden('Only the agency’s own administrator opens its agreements.'); return ctx;
}

export async function bridgeRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/package/agreements', async (request) => {
    const ctx = await administrator(request); const sale = await saleOf(ctx.agency.id);
    return { agreements: (sale ? await papersOf(sale) : []).map((p) => ({ key: p.category, name: CROSSES[p.category].name, number: p.number, signed_at: p.completed_at })) };
  });
  app.get<{ Params: { paper: string } }>('/api/package/agreements/:paper', async (request, reply) => {
    const ctx = await administrator(request); const paper = z.enum(PAPERS).safeParse(request.params.paper); if (!paper.success) throw notFound('Agreement');
    const sale = await saleOf(ctx.agency.id); const found = sale && (await papersOf(sale)).find((p) => p.category === paper.data); if (!found) throw notFound('Agreement');
    const data = await inAgency(sale.company, () => readBlob(sale.company, found.sha256)); const name = CROSSES[paper.data].name;
    // Both sides know before the file leaves. When either cannot be written, nothing is sent.
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', summary: `Opened the ${name.toLowerCase().replace('baa', 'BAA')} ${found.number}`, ip: request.ip });
    await across('own papers', () => consoleAudit({ user: ctx.user, ip: request.ip }, { action: 'bridge.open', area: 'sales', agencyId: ctx.agency.id, target: found.number, summary: `${ctx.agency.name}: its administrator opened the ${name.toLowerCase().replace('baa', 'BAA')} ${found.number}.` }));
    return reply.header('content-type', found.mime).header('content-disposition', disposition(`${name} ${found.number}.pdf`, false)).header('cache-control', 'private, no-store').header('x-content-type-options', 'nosniff').send(data);
  });
}
