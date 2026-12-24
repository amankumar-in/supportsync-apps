// The standard sales reports of SupportSync's own workspace (SCRM-242), beside the ready-made Relationships reports (leads by source,
// pipeline by stage). They read the dates the sales steps stamp on the lead and the opportunity.
import { query } from '../../../db/client.js';
import type { Ctx } from '../../../lib/context.js';
import { chart, count, f, g, normalizeDefinition, rate } from '../../reports/library-parts.js';
import { createReport } from '../../reports/store.js';
import type { ReportDefinition } from '../../reports/types.js';

const days = (id: string, label: string, field: string) => ({ id, label, formula: `DATEDIFF([${field}], [c_first_contact_on])`, format: 'days' as const });
const REPORTS: Array<[name: string, description: string, definition: Partial<ReportDefinition> & { object: string }]> = [
  ['Demo-booked rate', 'Leads by source, and how many booked a demo.', {
    object: 'lead', rows: [g('source')], measures: [count('Leads', undefined, 'leads'), count('Booked a demo', [f('c_demo_booked_on', 'is_not_empty')], 'booked'), rate('booked_rate', 'Demo-booked rate', 'booked', 'leads')], chart: chart('bar', 'leads'),
  }],
  ['Demo to won rate', 'Sales that held a demo, by the month of the demo, and how many were won.', {
    object: 'opportunity', filters: [f('c_demo_held_on', 'is_not_empty')], rows: [g('c_demo_held_on', 'month')], measures: [count('Demos held', undefined, 'held'), count('Won', [f('result', 'in', ['won'])], 'won'), rate('won_rate', 'Win rate', 'won', 'held')], chart: chart('column', 'held'),
  }],
  ['Time to demo and to signature', 'Days from first contact to the demo and to the signature, for won sales.', {
    object: 'opportunity', filters: [f('result', 'in', ['won']), f('c_first_contact_on', 'is_not_empty')], calcs: [days('to_demo', 'Days to demo', 'c_demo_held_on'), days('to_signature', 'Days to signature', 'c_signed_on')], rows: [g('c_signed_on', 'month')],
    measures: [count('Won'), { id: 'demo', fn: 'avg', field: 'calc:to_demo', label: 'Average days to demo', format: 'number', decimals: 0 }, { id: 'signature', fn: 'avg', field: 'calc:to_signature', label: 'Average days to signature', format: 'number', decimals: 0 }], showDetails: true,
  }],
  ['Forecast by period', 'Open sales by the month they are expected to close, with a forecast weighted by probability.', {
    object: 'opportunity', filters: [f('result', 'in', ['open'])], calcs: [{ id: 'weighted', label: 'Weighted amount', formula: '[amount] * COALESCE([probability], 0) / 100', format: 'currency' }], rows: [g('close_date', 'month')],
    measures: [count('Opportunities'), { id: 'amount', fn: 'sum', field: 'amount', label: 'Value' }, { id: 'forecast', fn: 'sum', field: 'calc:weighted', label: 'Weighted forecast', format: 'currency', decimals: 0 }], chart: chart('column', 'forecast'), showDetails: true,
  }],
  ['Lost reasons', 'Lost sales by reason.', { object: 'opportunity', filters: [f('result', 'in', ['lost'])], rows: [g('lost_reason')], measures: [count('Opportunities')], chart: chart('bar'), showDetails: true }],
];

export const SALES_REPORT_NAMES = REPORTS.map(([name]) => name);
export async function ensureSalesReports(ctx: Ctx): Promise<void> {
  for (const [name, description, definition] of REPORTS) {
    const [has] = await query(`select 1 from report where agency_id = $1 and name = $2`, [ctx.agency.id, name]);
    if (!has) await createReport(ctx, { name, description, definition: normalizeDefinition(definition), visibility: 'shared', sharedRoles: ['agency_admin'] } as Parameters<typeof createReport>[1]);
  }
}
