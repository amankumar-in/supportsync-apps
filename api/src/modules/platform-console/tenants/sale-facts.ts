// What a won sale already knows about the agency to be made, so that the Operator checks it instead of typing it again: the signed order and BAA, the dates sold,
// the legal name and NPI the customer gave, the health plans and the agreed go-live date. Nothing is guessed: a fact that is not on file stays empty.
import { query } from '../../../db/client.js';
import { inAgency } from '../../../db/scope.js';
import { DEFAULT_ZONE, dayIn } from '../../../lib/agency-date.js';
import { validNpi } from '../../../platform/engine.js';
import { cellRefusal } from '../readiness/levels.js';
import { currentAnswers } from '../readiness/questionnaire.js';
import { PLANS, PROGRAMS } from '../registry.js';
import { companyAgency, SIGNED_PAPERS } from '../sales/company.js';
import { salePlan } from '../sales/onboarding-plan.js';

export interface SaleFacts {
  orderReference: string | null; baaReference: string | null; baaSignedOn: string | null; legalName: string | null; npi: string | null;
  termStart: string | null; termEnd: string | null; goLiveOn: string | null; cells: Array<{ planId: string; program: string }>;
}

const dayOf = (value: unknown): string | null => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null);
const npiIn = (words: unknown): string | null => String(words ?? '').match(/(?<!\d)\d{10}(?!\d)/g)?.find(validNpi) ?? null;

/** The sales list of programs in the words of the register of programs. "County contracts" and "Something else" name none. */
const SOLD_PROGRAM: Record<string, string> = { ecm: 'ECM', community_supports: 'CS', chw: 'CHW', doula: 'DOULA', behavioral_health: 'BH', ccm: 'CCM', transitional_care: 'TCS', field_medicine: 'FIELD_MEDICINE', foster_care: 'FOSTER' };
function soldCells(plans: unknown, programs: unknown): SaleFacts['cells'] {
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  return list(plans).flatMap((value) => { const plan = PLANS.find((p) => p.id.toLowerCase() === value); return plan ? list(programs).flatMap((v) => { const program = SOLD_PROGRAM[v]; return program && !cellRefusal(plan.id, program, PLANS, PROGRAMS) ? [{ planId: plan.id, program }] : []; }) : []; });
}

export async function saleFacts(opportunityId: string): Promise<SaleFacts | null> {
  const company = await companyAgency();
  if (!company) return null;
  const [sale] = await inAgency(company.id, () => query<{ custom: Record<string, unknown> | null; npi: string | null }>(
    `select o.custom, g.npi from o_opportunity o left join o_organization g on g.id = o.organization_id where o.id = $1 and o.agency_id = $2`, [opportunityId, company.id]));
  if (!sale) return null;
  // The paper that counts is the newest one signed by both sides; its number is the reference.
  const papers = await inAgency(company.id, () => query<{ category: string; number: string; completed_at: Date }>(
    `select distinct on (r.category) r.category, r.number, r.completed_at from o_signature_request r where r.agency_id = $1 and r.related_object = 'opportunity' and r.related_id = $2 and r.category = any($3) and r.status = 'completed' and r.deleted_at is null
       and exists (select 1 from sig_signer s where s.request_id = r.id and s.kind = 'staff' and s.status = 'signed') and exists (select 1 from sig_signer s where s.request_id = r.id and s.kind <> 'staff' and s.status = 'signed')
     order by r.category, r.completed_at desc`, [company.id, opportunityId, SIGNED_PAPERS.map(([c]) => c)]));
  const paper = (category: string) => papers.find((p) => p.category === category);
  // What the customer typed while they tried the product: on the profile of the demo agency, else in its questionnaire.
  const demos = await query<{ id: string; legal_name: string | null; npi: string | null }>(`select id, legal_name, npi from agency where settings->'platform'->>'prospectId' = $1 and settings->'platform'->>'kind' <> 'production' order by created_at desc`, [opportunityId]);
  let legalName: string | null = null; let npi: string | null = null; const cells: SaleFacts['cells'] = [];
  for (const demo of demos) {
    const answers = await inAgency(demo.id, () => currentAnswers(demo.id));
    const q01 = answers.get('Q01')?.value;
    legalName ??= demo.legal_name ?? (typeof q01 === 'string' && q01.trim() ? q01.trim() : null);
    npi ??= demo.npi ?? npiIn(answers.get('Q03')?.value);
    for (const c of await inAgency(demo.id, () => query<{ plan_id: string; program: string }>(`select plan_id, program from pc_cell where agency_id = $1`, [demo.id]))) if (!cells.some((x) => x.planId === c.plan_id && x.program === c.program)) cells.push({ planId: c.plan_id, program: c.program });
  }
  // Without a demo that set them up, the plans and programs written on the sale: each pair, for the Operator to check on the form (R-192).
  if (!cells.length) cells.push(...soldCells(sale.custom?.c_health_plans, sale.custom?.c_programs));
  const order = paper('order_form'); const baa = paper('baa'); const planned = await salePlan(company.id, opportunityId);
  return {
    orderReference: order?.number ?? null, baaReference: baa?.number ?? null, baaSignedOn: baa ? dayIn(company.timezone ?? DEFAULT_ZONE, new Date(baa.completed_at)) : null,
    legalName, npi: npi ?? sale.npi, termStart: dayOf(sale.custom?.c_term_start), termEnd: dayOf(sale.custom?.c_term_end), goLiveOn: planned?.target_on ?? dayOf(sale.custom?.c_go_live_wanted), cells,
  };
}
