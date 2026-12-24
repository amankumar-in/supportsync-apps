// What a plan's authorization reference guide says about each Community Support: codes, quantities, durations and the papers it wants with a request (PROG-140).
// Shown to staff beside the case as "Not confirmed" with its page, and never used as a rule: no request, visit or charge is stopped by it. Precedent: CaseWorthy's authorization reference panel.
import { createHash } from 'node:crypto';
import { extractText, getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import { stageSource } from '../guidance/library.js';
import { planOfPayer } from '../platform-console/send-gate.js';
import { planService } from '../programs/services-list.js';
import { fetchPublished } from './blanks.js';

export interface GuideLimit { name: string; code: string; modifier: string; quantity: string; duration: string }
export interface GuideEntry { page: number; limits: GuideLimit[]; attachments: Array<{ when: string; items: string[] }>; note?: string }
interface Guide { key: string; planId: string; title: string; issuer: string; edition: string; url: string; sha256: string; read: string; renewalDays: number; services: Record<string, GuideEntry> }

const l = (name: string, code: string, modifier: string, quantity: string, duration: string): GuideLimit => ({ name, code, modifier, quantity, duration });
const FORM = 'Completed Information and Referral Form'; const NOTES = 'Case notes from the previous 3 months'; const PLAN = 'Individualized Housing Support Plan'; const ROOM = 'Up to 182 days combined in 12 rolling months, with the other room and board services';
const INCOME = 'Housing sustainability documentation, such as bank statements, pay stubs, award letters or proof of a housing subsidy'; const CONSENTS = 'Signed member and homeowner consent forms (permanent modifications only)';
export const GUIDES: Guide[] = [{
  key: 'CC-CS-ARG', planId: 'P06', title: 'Community Supports Authorization Reference Guide', issuer: 'CenCal Health', edition: '25-178, March 2026', url: 'https://www.cencalhealth.org/wp-content/uploads/2026/03/25-178_Universal-CS-ARG-0327.pdf', sha256: '72aabd49a931e9c07c9f724160cd7e38cbeea210b106369bd5e6b4cbefcebfbf', read: '2026-12-24', renewalDays: 10,
  services: {
    housing_navigation: { page: 5, limits: [l('Initial', 'H0043', 'U6', '1 calendar month', '30 days'), l('Subsequent', 'H0043', 'U6', '1 to 3 calendar months', 'Up to 3 calendar months')], attachments: [{ when: 'First request', items: [FORM] }, { when: 'Later requests', items: [NOTES, `Updated ${PLAN}`] }] },
    housing_deposits: { page: 5, limits: [l('Deposit', 'H0044', 'U2', '1', '60 days'), l('Deposit fee', 'H2016', 'U6', '1', '60 days')], attachments: [{ when: 'With the request', items: [FORM, PLAN, 'Lease and W-9, or offer letter with the address', INCOME, 'Other supporting documents, such as utility bills, goods requests and application fees'] }] },
    housing_tenancy: { page: 6, limits: [l('Initial', 'T2050', 'U6', '1 calendar month', '30 days'), l('Subsequent', 'T2050', 'U6', '1 to 3 calendar months', 'Up to 3 calendar months')], attachments: [{ when: 'First request', items: [FORM] }, { when: 'Later requests', items: [NOTES, `Updated ${PLAN}`] }] },
    transitional_rent: { page: 7, limits: [l('Interim housing', 'H0043', 'U2', '1 to 28 days', 'Up to 1 calendar month'), l('Permanent housing', 'H0044', 'U6', '1 month', 'Up to 1 calendar month')], note: 'At most 6 months per household per demonstration, within the 6-month limit on room and board across services.',
      attachments: [{ when: 'Interim housing, first request', items: [FORM, PLAN, 'Proof of coordination with the county behavioral health agency, if applicable', 'Habitation attestation', 'TRENT file'] }, { when: 'Permanent housing, first request', items: [FORM, PLAN, 'Lease and W-9', 'Habitation attestation', 'TRENT file', INCOME] }, { when: 'Later requests', items: ['Case notes from the previous month', 'TRENT file'] }] },
    day_habilitation: { page: 8, limits: [l('Day Habilitation', 'T2020', 'U6', '1 to 90 days', 'Up to 90 days')], attachments: [{ when: 'With the request', items: [FORM] }] },
    recuperative_care: { page: 8, limits: [l('Automatic approval', 'T2033', 'U6', 'Up to 30 days', 'Up to 30 days'), l('Subsequent', 'T2033', 'U6', '1 to 182 days', ROOM)], attachments: [{ when: 'With the request', items: ['Completed Recuperative Care and Short-Term Post-Hospitalization referral form', 'Relevant clinical documentation'] }] },
    post_hospital_housing: { page: 8, limits: [l('Automatic approval', 'H0043', 'U3', 'Up to 30 days', 'Up to 30 days'), l('Subsequent', 'H0043', 'U3', '1 to 182 days', ROOM)], attachments: [{ when: 'With the request', items: ['Completed Recuperative Care and Short-Term Post-Hospitalization referral form'] }] },
    respite: { page: 9, limits: [l('Respite', 'S9125', 'U6', '1 to 336 hours', 'Up to 1 calendar year')], attachments: [{ when: 'With the request', items: [FORM] }] },
    community_transition: { page: 9, limits: [l('Transition services', 'T2038', 'U5', '1 to 6 months', 'As needed, up to 6 months')], attachments: [{ when: 'With the request', items: [FORM] }] },
    personal_care: { page: 10, limits: [l('Initial', 'S5130', 'U6', 'From the plan’s PCHS calculator', 'Up to 60 days'), l('Subsequent', 'S5130', 'U6', 'From the plan’s PCHS calculator', 'Up to 90 days')], attachments: [{ when: 'With the request', items: [FORM, 'PCHS calculator results'] }] },
    home_modification: { page: 11, limits: [l('Initial', 'T1028', 'U6', '1', '90 days'), l('Subsequent', 'S5165', 'U6', '1 to 6 months', 'Up to 6 months')], note: 'Assessments and authorization steps are completed within 90 days of the first request, unless the homeowner’s consent or the member needs more time.',
      attachments: [{ when: 'First request', items: [FORM] }, { when: 'Later requests', items: [CONSENTS, 'Evaluation report by a licensed physical or occupational therapist', 'Home evaluation report', 'Two itemized bids or more, if applicable'] }] },
    sobering: { page: 11, limits: [l('Automatic approval', 'H0014', 'U6', '1 to 3 days', 'Up to 3 days in a row')], attachments: [{ when: 'With the request', items: [FORM] }] },
    asthma_remediation_cs: { page: 12, limits: [l('Asthma Remediation', 'S5165', 'U5', '1 to 6 months', 'As needed, up to 6 months')], attachments: [{ when: 'With the request', items: [FORM, 'Relevant supporting documents, such as goods requests', CONSENTS, 'Asthma Preventive Services assessment'] }] },
    meals: { page: 12, limits: [['56', '4', '4 weeks (28 days)'], ['112', '8', '8 weeks (56 days)'], ['168', '12', '12 weeks (84 days)']].flatMap(([m, g, d]) => [l('Medically tailored meals', 'S5170', 'U6', m!, d!), l('Medically tailored groceries', 'S9977', 'U6', g!, d!)]).concat(l('Registered dietitian assessment', 'S9470', 'U6', '1', 'Same date of service as the meals')),
      attachments: [{ when: 'With the request', items: [FORM, 'Registered dietitian assessment', 'Relevant clinical notes and educational materials given to the member'] }] },
  },
}];
export const guideFor = (planId: string | null | undefined, service: string | null | undefined) => { const g = GUIDES.find((x) => x.planId === planId); const entry = service ? g?.services[service] : undefined; return g && entry ? { guide: g, entry } : null; };

export interface OwnGuide { limits: string | null; attachments: string | null; source: string; date: string; document_id: string | null }
export interface ShippedGuide { service: string; plan: string; title: string; edition: string; page: number; url: string; read_on: string; renewal: string; limits: GuideLimit[]; attachments: GuideEntry['attachments']; note: string | null }
/** The guide for one service of one plan: what the agency entered on its own service line, or else the plan's published guide. */
export async function serviceGuide(ctx: Ctx, service: string | null, payerId: string | null): Promise<{ own: OwnGuide | null; shipped: ShippedGuide | null }> {
  if (!service || !payerId) return { own: null, shipped: null };
  const [g] = await query<OwnGuide>(`select guide_limits as limits, guide_attachments as attachments, guide_source as source, to_char(guide_date, 'YYYY-MM-DD') as date, guide_document_id as document_id from o_program_service where agency_id = $1 and service = $2 and payer_id = $3 and deleted_at is null and guide_source is not null and coalesce(guide_limits, guide_attachments) is not null order by guide_date desc limit 1`, [ctx.agency.id, service, payerId]);
  if (g) return { own: { ...g, document_id: ctx.can('document.view') ? g.document_id : null }, shipped: null };
  const hit = guideFor(await planOfPayer(ctx.agency, payerId), service); if (!hit) return { own: null, shipped: null }; const { guide: b, entry } = hit;
  return { own: null, shipped: { service: planService(service)?.label ?? '', plan: b.issuer, title: b.title, edition: b.edition, page: entry.page, url: `${b.url}#page=${entry.page}`, read_on: b.read, renewal: `Request a renewal at least ${b.renewalDays} days before the authorization ends.`, limits: entry.limits, attachments: entry.attachments, note: entry.note ?? null } };
}

defineAction({
  name: 'get_service_authorization_guide', title: 'Read a plan’s authorization guide for a service', effect: 'read', permission: ['referral.view'],
  description: 'What the health plan’s reference guide says about the Community Support of a case or referral: codes, quantities, durations and papers to attach, with the page. It is not confirmed with the plan and is guidance, never a rule: say so when you use it.',
  input: z.object({ episode_id: z.uuid().nullish().describe('The case.'), referral_id: z.uuid().nullish().describe('The referral, when there is no case yet.') }).refine((i) => i.episode_id || i.referral_id, { message: 'Choose a case or a referral.', path: ['episode_id'] }),
  run: async (ctx, i) => { const r = i.episode_id ? await getRecord(ctx, 'episode', i.episode_id) : await getRecord(ctx, 'referral', i.referral_id!); return { confirmed: false as const, ...(await serviceGuide(ctx, (r.service_key as string | null) ?? null, (r.payer_id as string | null) ?? null)) }; },
});

/** Puts each guide on the list of the guidance library once, as the publisher posted it. An Operator puts it in use, as every source. A publisher that does not serve software, or that posted another edition, leaves the list as it is: an Operator then adds the file. */
export async function ensureGuides(): Promise<string[]> {
  const missing: string[] = [];
  for (const g of GUIDES) {
    if ((await query(`select 1 from guidance_source where key = $1 limit 1`, [g.key])).length) continue;
    const bytes = await fetchPublished(g.url); if (!bytes || createHash('sha256').update(bytes).digest('hex') !== g.sha256) { missing.push(g.title); continue; }
    const pdf = await getDocumentProxy(new Uint8Array(bytes)); let pages: string[]; try { pages = (await extractText(pdf, { mergePages: false })).text; } finally { await pdf.loadingTask.destroy(); }
    await stageSource({ key: g.key, title: g.title, issuer: g.issuer, label: 'plan', edition: g.edition, plan: g.issuer, programs: ['cs'], url: g.url, checked_on: g.read, notes: 'Its limits and attachment lists are shown on cases as not confirmed.' }, { sha256: g.sha256, pages, size: bytes.length }, 'SupportSync');
  }
  return missing;
}
