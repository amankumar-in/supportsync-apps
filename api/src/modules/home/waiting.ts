// What waits for a person, by what their role may do: one line per kind of work with its count, each leading to the list behind it. Home shows it to every
// role; a page that holds a list of its own leaves that line out. A line stands only when the person
// may open its list. Precedents: the In Basket folders of Epic, the compliance queue of a privacy officer.
import { availability } from '../setup/features.js';
import { z } from 'zod';
import { billingSettings } from '../billing/store.js';
import { query } from '../../db/client.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction } from '../../platform/actions.js';
import { listRecords } from '../../platform/engine.js';
import { openItems } from '../compliance/work.js';
import { mayFile, unfiledQueue } from '../documents/intake.js';
import { inbox as signingInbox } from '../documents/esign.js';
import { waitingForMe } from '../meds/doses.js';
import { viewCounts } from '../messaging/service.js';
import { missingNotes, pendingRequests } from '../scheduling/queries.js';
import { listRequests } from '../scheduling/requests.js';

type Filter = { field: string; op: 'eq' | 'ne' | 'in' | 'lt' | 'gte' | 'is_empty'; value?: unknown };
/** `about`: the one member a line of one piece is about, as the person may read it. */
export interface WaitingLine { key: string; label: string; count: number; late: number; to: string; about?: string }
/** `ctx.can` knows permissions only; whether the agency uses an area is asked here. */
const medicationsOn = async (ctx: Ctx) => (await availability(ctx, 'medications')).on;
interface Kind { key: string; label: string; to: string | ((ctx: Ctx) => string); when: (ctx: Ctx) => boolean; count: (ctx: Ctx) => Promise<{ count: number; late?: number; about?: string }> }
/** Counted through the engine, so that a person's own access decides here as it does in the list. */
const total = async (ctx: Ctx, object: string, filters: Filter[]) => (await listRecords(ctx, object, { filters: filters as never, pageSize: 1 })).total;
const REGISTER: Array<[string, string, string]> = [['privacy_incident', 'Privacy incidents', '/compliance/privacy'], ['records_request', 'Records requests', '/compliance/records'], ['grievance', 'Grievances and appeals', '/compliance/grievances'], ['incident_report', 'Incident reports', '/compliance/incidents'], ['corrective_action', 'Corrective actions', '/o/corrective_action'], ['compliance_duty', 'Compliance duties due', '/o/compliance_duty']];

const KINDS: Kind[] = [
  { key: 'rx_approve', label: 'Prescriptions to approve', to: '/prescriptions', when: (ctx) => ctx.can('rx.prescribe') && ctx.can('prescription.view'), count: async (ctx) => ({ count: await total(ctx, 'prescription', [{ field: 'status', op: 'eq', value: 'pending' }]) }) },
  { key: 'rx_requests', label: 'Pharmacy requests', to: '/prescriptions?tab=requests', when: (ctx) => ctx.can('rx_request.view') && (ctx.can('rx.prepare') || ctx.can('rx.prescribe')), count: async (ctx) => ({ count: await total(ctx, 'rx_request', [{ field: 'status', op: 'eq', value: 'pending' }]) }) },
  { key: 'orders_sign', label: 'Orders to sign', to: '/orders?tab=sign', when: (ctx) => ctx.can('orders.sign') && ctx.can('clinical_order.view'), count: async (ctx) => ({ count: await total(ctx, 'clinical_order', [{ field: 'status', op: 'eq', value: 'unsigned' }]) }) },
  { key: 'results', label: 'Results to review', to: '/orders?tab=review', when: (ctx) => ctx.can('orders.sign') && ctx.can('clinical_order.view'), count: async (ctx) => ({ count: await total(ctx, 'clinical_order', [{ field: 'status', op: 'in', value: ['final', 'corrected'] }]) }) },
  { key: 'med_orders', label: 'Medication orders to check', to: '/medications?tab=orders', when: (ctx) => ctx.can('med_order.edit'), count: async (ctx) => !(await medicationsOn(ctx)) ? { count: 0 } : ({ count: await total(ctx, 'med_order', [{ field: 'status', op: 'eq', value: 'unchecked' }]) }) },
  { key: 'med_witness', label: 'Doses and counts to confirm', to: '/medications?tab=confirm', when: (ctx) => ctx.can('meds.give'), count: async (ctx) => !(await medicationsOn(ctx)) ? { count: 0 } : ({ count: (await waitingForMe(ctx)).length }) },
  { key: 'stays', label: 'Hospital follow-ups', to: '/clinical/hospital-follow-ups', when: (ctx) => ctx.can('transition_event.edit'), count: async (ctx) => { const open: Filter[] = [{ field: 'discharge_date', op: 'lt', value: '9999-01-01' }, { field: 'follow_up_done_on', op: 'is_empty' }, { field: 'closed_on', op: 'is_empty' }]; const [count, late] = await Promise.all([total(ctx, 'transition_event', open), total(ctx, 'transition_event', [...open, { field: 'follow_up_due', op: 'lt', value: agencyToday(ctx) }])]); return { count, late }; } },
  { key: 'notes', label: 'Notes to finish and sign', to: '/notes', when: (ctx) => ctx.can('note.create'), count: async (ctx) => { const mine: Filter[] = [{ field: 'status', op: 'eq', value: 'draft' }, { field: 'author_id', op: 'eq', value: ctx.user.id }]; return { count: await total(ctx, 'note', mine) }; } },
  { key: 'visits', label: 'Visits without a note', to: '/supervision?tab=documentation&show=visits', when: (ctx) => ctx.can('note.create') && ctx.can('note.view') && ctx.can('calendar_event.view'), count: async (ctx) => { const { events } = await missingNotes(ctx, ctx.user.id); const one = events.length === 1 ? (events[0] as { _labels?: { member_id?: string | null } })._labels?.member_id : null; return { count: events.length, late: events.length, ...(one ? { about: one } : {}) }; } },
  // A claim that passed its check waits for the approval, which the person who prepared it cannot give where the agency asks for two people: without this line nobody hears of it.
  { key: 'claims_approve', label: 'Claims to approve', to: '/billing/claims?tab=draft&checks=yours', when: (ctx) => ctx.can('billing.submit') && ctx.can('claim.view'), count: async (ctx) => ({ count: await total(ctx, 'claim', [{ field: 'status', op: 'eq', value: 'draft' }, { field: 'scrub_passed', op: 'eq', value: true }, ...(billingSettings(ctx).separationOfDuty ? [{ field: 'prepared_by', op: 'ne' as const, value: ctx.user.id }] : [])]) }) },
  { key: 'cosign', label: 'Notes to co-sign', to: '/notes?tab=cosign', when: (ctx) => ctx.can('notes.cosign') && ctx.can('note.view'), count: async (ctx) => { // As on the page: what this person did not write, and nobody else was named for.
    const waits: Filter = { field: 'status', op: 'eq', value: 'pending_cosign' }; const others: Filter = { field: 'author_id', op: 'ne', value: ctx.user.id };
    const [open, mine] = await Promise.all([total(ctx, 'note', [waits, others, { field: 'cosigner_id', op: 'is_empty' }]), total(ctx, 'note', [waits, others, { field: 'cosigner_id', op: 'eq', value: ctx.user.id }])]); return { count: open + mine }; } },
  { key: 'approvals', label: 'Approvals', to: '/tasks?kind=approve', when: () => true, count: async (ctx) => { const [r] = await query<{ n: number }>(`select count(*)::int as n from approval_request where agency_id = $1 and status = 'pending' and jsonb_exists(steps -> current_step -> 'approverIds', $2) and not (steps -> current_step -> 'decisions') @> jsonb_build_array(jsonb_build_object('by', $2::text))`, [ctx.agency.id, ctx.user.id]); return { count: r!.n }; } },
  { key: 'sign', label: 'Documents to sign', to: '/documents/signing', when: (ctx) => ctx.can('signature_request.view'), count: async (ctx) => ({ count: (await signingInbox(ctx)).mine.length }) },
  { key: 'messages', label: 'Unread messages', to: '/inbox', when: (ctx) => ctx.can('conversation.view'), count: async (ctx) => ({ count: (await viewCounts(ctx)).unread }) },
  { key: 'booking', label: 'Appointment requests', to: '/tasks?view=scheduling', when: (ctx) => ctx.can('calendar_event.edit') && ctx.can('appointment_request.view'), count: async (ctx) => ({ count: (await listRequests(ctx)).requests.filter((r) => !r.proposed).length }) },
  { key: 'time_off', label: 'Time off requests', to: '/tasks?view=scheduling&list=timeoff', when: (ctx) => ctx.can('calendar_event.edit'), count: async (ctx) => ({ count: ((await pendingRequests(ctx)).time_off as Array<{ can_edit?: boolean; staff_id?: string | null }>).filter((e) => e.can_edit && e.staff_id !== ctx.user.id).length }) },
  { key: 'reviews', label: 'Reviews and co-signatures', to: '/supervision', when: (ctx) => ctx.can('notes.cosign') && ctx.can('review_item.view'), count: async (ctx) => { const [r] = await query<{ n: number; late: number }>(`select count(*)::int as n, (count(*) filter (where due_date < $4))::int as late from o_review_item where agency_id = $1 and deleted_at is null and status = 'pending' and requested_by is distinct from $2 and (reviewer_id = $2 or reviewer_role_id = $3)`, [ctx.agency.id, ctx.user.id, ctx.role.id, agencyToday(ctx)]); return { count: r?.n ?? 0, late: r?.late ?? 0 }; } },
  { key: 'filing', label: 'Documents to file', to: '/documents?view=unfiled', when: mayFile, count: async (ctx) => ({ count: (await unfiledQueue(ctx)).items.length }) },
  // Grants, contracts and partners: the work of who opens no member records.
  { key: 'funders', label: 'Due to funders in the next 30 days', to: '/funding?tab=due', when: (ctx) => (ctx.can('grants.manage') || ctx.can('reports.approve')) && ctx.can('grant_deliverable.view'), count: async (ctx) => { const open: Filter = { field: 'status', op: 'eq', value: 'open' }; const today = agencyToday(ctx); const [count, late] = await Promise.all([total(ctx, 'grant_deliverable', [open, { field: 'due_date', op: 'lt', value: addDays(today, 31) }]), total(ctx, 'grant_deliverable', [open, { field: 'due_date', op: 'lt', value: today }])]); return { count, late }; } },
  { key: 'grants_ending', label: 'Grants that end in the next 90 days', to: '/funding', when: (ctx) => (ctx.can('grants.manage') || ctx.can('reports.approve')) && ctx.can('grant.view'), count: async (ctx) => { const today = agencyToday(ctx); return { count: await total(ctx, 'grant', [{ field: 'status', op: 'eq', value: 'active' }, { field: 'period_end', op: 'gte', value: today }, { field: 'period_end', op: 'lt', value: addDays(today, 91) }]) }; } },
  { key: 'reports_approve', label: 'Required reports to approve', to: '/reports?view=required', when: (ctx) => ctx.can('reports.approve'), count: async (ctx) => { const [r] = await query<{ n: number; late: number }>(`select count(*)::int as n, (count(*) filter (where p.due_on < $3))::int as late from required_report_period p join required_report r on r.id = p.report_id where p.agency_id = $1 and r.active and p.status = 'in_review' and p.asked_by is distinct from $2`, [ctx.agency.id, ctx.user.id, agencyToday(ctx)]); return { count: r!.n, late: r!.late }; } },
  { key: 'contracts', label: 'Contracts that end in the next 90 days', to: '/o/agency_contract', when: (ctx) => ctx.can('contracts.manage'), count: async (ctx) => { const today = agencyToday(ctx); return { count: await total(ctx, 'agency_contract', [{ field: 'end_date', op: 'gte', value: today }, { field: 'end_date', op: 'lt', value: addDays(today, 91) }]) }; } },
  { key: 'opportunities', label: 'Open opportunities', to: (ctx) => `/o/opportunity?f=owner_id:${ctx.user.id}`, when: (ctx) => ctx.can('opportunity.edit'), count: async (ctx) => { const mine: Filter[] = [{ field: 'owner_id', op: 'eq', value: ctx.user.id }, { field: 'result', op: 'eq', value: 'open' }]; const [count, late] = await Promise.all([total(ctx, 'opportunity', mine), total(ctx, 'opportunity', [...mine, { field: 'next_step_date', op: 'lt', value: agencyToday(ctx) }])]); return { count, late }; } },
  { key: 'new_leads', label: 'New leads', to: (ctx) => `/o/lead?f=status:new&f=owner_id:${ctx.user.id}`, when: (ctx) => ctx.can('lead.edit') && ctx.can('opportunity.edit'), count: async (ctx) => ({ count: await total(ctx, 'lead', [{ field: 'status', op: 'eq', value: 'new' }, { field: 'owner_id', op: 'eq', value: ctx.user.id }]) }) },
  { key: 'agreements', label: 'Partner agreements that expire in the next 60 days', to: '/o/partner_agreement', when: (ctx) => ctx.can('partners.manage') && ctx.can('partner_agreement.view'), count: async (ctx) => { const today = agencyToday(ctx); return { count: await total(ctx, 'partner_agreement', [{ field: 'expires_on', op: 'gte', value: today }, { field: 'expires_on', op: 'lt', value: addDays(today, 61) }]) }; } },
];

export async function waitingWork(ctx: Ctx): Promise<WaitingLine[]> {
  const lines = await Promise.all(KINDS.filter((k) => k.when(ctx)).map(async (k) => { const n = await k.count(ctx); return { key: k.key, label: k.label, to: typeof k.to === 'function' ? k.to(ctx) : k.to, count: n.count, late: n.late ?? 0, ...(n.about ? { about: n.about } : {}) }; }));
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
