// What waits for a person, by what their role may do: one line per kind of work with its count, each leading to the list behind it. Home shows it to roles
// that work from several lists and have no page of their own (nurse, prescriber, privacy officer, roles an agency made). A line stands only when the person
// may open its list. Precedents: the In Basket folders of Epic, the compliance queue of a privacy officer.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction } from '../../platform/actions.js';
import { listRecords } from '../../platform/engine.js';
import { openItems } from '../compliance/work.js';
import { waitingForMe } from '../meds/doses.js';

type Filter = { field: string; op: 'eq' | 'in' | 'lt' | 'is_empty'; value?: unknown };
export interface WaitingLine { key: string; label: string; count: number; late: number; to: string }
interface Kind { key: string; label: string; to: string; when: (ctx: Ctx) => boolean; count: (ctx: Ctx) => Promise<{ count: number; late?: number }> }
/** Counted through the engine, so that a person's own access decides here as it does in the list. */
const total = async (ctx: Ctx, object: string, filters: Filter[]) => (await listRecords(ctx, object, { filters: filters as never, pageSize: 1 })).total;
const REGISTER: Array<[string, string, string]> = [['privacy_incident', 'Privacy incidents', '/compliance/privacy'], ['records_request', 'Records requests', '/compliance/records'], ['grievance', 'Grievances and appeals', '/compliance/grievances'], ['incident_report', 'Incident reports', '/compliance/incidents'], ['corrective_action', 'Corrective actions', '/o/corrective_action'], ['compliance_duty', 'Compliance duties due', '/o/compliance_duty']];

const KINDS: Kind[] = [
  { key: 'rx_approve', label: 'Prescriptions to approve', to: '/prescriptions', when: (ctx) => ctx.can('rx.prescribe') && ctx.can('prescription.view'), count: async (ctx) => ({ count: await total(ctx, 'prescription', [{ field: 'status', op: 'eq', value: 'pending' }]) }) },
  { key: 'rx_requests', label: 'Pharmacy requests', to: '/prescriptions?tab=requests', when: (ctx) => ctx.can('rx_request.view') && (ctx.can('rx.prepare') || ctx.can('rx.prescribe')), count: async (ctx) => ({ count: await total(ctx, 'rx_request', [{ field: 'status', op: 'eq', value: 'pending' }]) }) },
  { key: 'orders_sign', label: 'Orders to sign', to: '/orders?tab=sign', when: (ctx) => ctx.can('orders.sign') && ctx.can('clinical_order.view'), count: async (ctx) => ({ count: await total(ctx, 'clinical_order', [{ field: 'status', op: 'eq', value: 'unsigned' }]) }) },
  { key: 'results', label: 'Results to review', to: '/orders?tab=review', when: (ctx) => ctx.can('orders.sign') && ctx.can('clinical_order.view'), count: async (ctx) => ({ count: await total(ctx, 'clinical_order', [{ field: 'status', op: 'in', value: ['final', 'corrected'] }]) }) },
  { key: 'med_orders', label: 'Medication orders to check', to: '/medications?tab=orders', when: (ctx) => ctx.can('feature.medications') && ctx.can('med_order.edit'), count: async (ctx) => ({ count: await total(ctx, 'med_order', [{ field: 'status', op: 'eq', value: 'unchecked' }]) }) },
  { key: 'med_witness', label: 'Doses and counts to confirm', to: '/medications?tab=confirm', when: (ctx) => ctx.can('feature.medications') && ctx.can('meds.give'), count: async (ctx) => ({ count: (await waitingForMe(ctx)).length }) },
  { key: 'stays', label: 'Hospital follow-ups', to: '/clinical/hospital-follow-ups', when: (ctx) => ctx.can('transition_event.edit'), count: async (ctx) => { const open: Filter[] = [{ field: 'discharge_date', op: 'lt', value: '9999-01-01' }, { field: 'follow_up_done_on', op: 'is_empty' }, { field: 'closed_on', op: 'is_empty' }]; const [count, late] = await Promise.all([total(ctx, 'transition_event', open), total(ctx, 'transition_event', [...open, { field: 'follow_up_due', op: 'lt', value: agencyToday(ctx) }])]); return { count, late }; } },
  { key: 'notes', label: 'Notes to finish and sign', to: '/notes', when: (ctx) => ctx.can('note.create'), count: async (ctx) => { const mine: Filter[] = [{ field: 'status', op: 'eq', value: 'draft' }, { field: 'author_id', op: 'eq', value: ctx.user.id }]; return { count: await total(ctx, 'note', mine) }; } },
  { key: 'cosign', label: 'Notes to co-sign', to: '/notes?tab=cosign', when: (ctx) => ctx.can('notes.cosign') && ctx.can('note.view'), count: async (ctx) => ({ count: await total(ctx, 'note', [{ field: 'status', op: 'eq', value: 'pending_cosign' }]) }) },
];

export async function waitingWork(ctx: Ctx): Promise<WaitingLine[]> {
  const lines = await Promise.all(KINDS.filter((k) => k.when(ctx)).map(async (k) => { const n = await k.count(ctx); return { key: k.key, label: k.label, to: k.to, count: n.count, late: n.late ?? 0 }; }));
  if (!ctx.can('compliance.manage')) return lines;
  const items = await openItems(ctx, false);
  // Nobody reviews their own use.
  const access = await query<{ n: number; late: number }>(`select count(*)::int as n, (count(*) filter (where review_due < $3))::int as late from emergency_access where agency_id = $1 and reviewed_at is null and user_id <> $2`, [ctx.agency.id, ctx.user.id, agencyToday(ctx)]);
  const [asked] = await query<{ n: number }>(`select count(*)::int as n from restricted_opening where agency_id = $1 and decision is null and user_id <> $2`, [ctx.agency.id, ctx.user.id]);
  const [tags] = await query<{ n: number }>(`select count(*)::int as n from tag_request where agency_id = $1 and decided_at is null`, [ctx.agency.id]);
  return [...REGISTER.filter(([object]) => ctx.can(`${object}.view`)).map(([object, label, to]) => { const mine = items.filter((i) => i.object === object); return { key: object, label, to, count: mine.length, late: mine.filter((i) => i.days_left !== null && i.days_left < 0).length }; }),
    ...(ctx.can('phi.break_glass') ? [{ key: 'emergency_access', label: 'Emergency access to review', to: '/compliance?tab=emergency-access', count: access[0]!.n, late: access[0]!.late }] : []), ...(ctx.can('privacy.grant_sensitive') ? [{ key: 'restricted_openings', label: 'Restricted access to decide', to: '/compliance?tab=restricted-access', count: asked!.n, late: 0 }, { key: 'tag_requests', label: 'Sensitive tags to decide', to: '/compliance?tab=restricted-access&view=tags', count: tags!.n, late: 0 }] : []), ...lines];
}

defineAction({
  name: 'get_waiting_work', title: 'See what’s waiting', effect: 'read', permission: [], description: 'The kinds of work that wait for this person, with their counts, by what the role may do.',
  input: z.object({}), run: async (ctx) => ({ lines: await waitingWork(ctx) }),
});
