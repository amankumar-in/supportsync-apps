// The library of metric definitions: each measure is defined once, says how it is counted, where its rule comes from and which version it is.
// The product's own are below; an agency adds its own beside them (table report_metric) and never replaces one. Precedent: the certified metrics of the leading
// analytics tools, with the "how this is counted" of a quality measure (modules/quality/measures.ts), which stays the home of quality measures.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { agencyPicklists } from '../../platform/engine.js';
import { seesAll } from './audience.js';
import { filterWords } from './export.js';
import { formulaRefs, parseFormula, type Node } from './formula.js';
import { ANSWERED, ATTEMPT_COUNTS, normalizeDefinition, OPEN_WITH_PAYER, PAID_CLAIMS, REACHED_OUTCOMES } from './library-parts.js';
import { reportPicklists } from './sources.js';
import { loadObjects, runReport } from './run.js';
import type { CalcSpec, MeasureSpec, RelatedSpec, ReportDefinition, ReportFilter } from './types.js';

export type Basis = 'law' | 'plan' | 'product' | 'agency';
export const BASIS_LABEL: Record<Basis, string> = { law: 'Law', plan: 'Health plan', product: 'SupportSync', agency: 'Agency-defined' };
export interface Metric {
  key: string; name: string; area: string; object: string; means: string; version: number; basis: Basis; source?: string;
  /** The measures in the order they are worked out; the last one is the metric. */
  measures: MeasureSpec[]; filters?: ReportFilter[]; related?: RelatedSpec[]; calcs?: CalcSpec[];
  /** The date that places a record in a period. Left out: how things stand today. */
  date?: string; leftOut?: string[];
}
/** What people ask for and nobody can count yet. It is listed with the reason, never estimated. */
export interface Uncounted { key: string; name: string; area: string; state: 'not_yet' | 'not_available'; why: string }

const f = (field: string, op: string, value?: unknown): ReportFilter => ({ field, op, value });
const count = (id: string, label: string, filters?: ReportFilter[]): MeasureSpec => ({ id, fn: 'count', label, ...(filters ? { filters } : {}) });
const share = (id: string, label: string, top: string, bottom: string): MeasureSpec => ({ id, fn: 'formula', label, formula: `${top} / ${bottom} * 100`, format: 'percent', decimals: 1 });
const days = (id: string, fn: 'avg' | 'median', label: string, field: string): MeasureSpec => ({ id, fn, field, label, format: 'days', decimals: fn === 'avg' ? 1 : 0 });
const ENROLLMENT: RelatedSpec = { id: 'enrolled', label: 'Enrollment date', object: 'episode', via: 'referral_id', fn: 'min', field: 'enrolled_on' };
const RECEIVED = f('direction', 'ne', 'out'); const PROGRAM_CASE = 'Time limits come from the program’s own rules on the case.';

export const METRICS: Metric[] = [
  { key: 'active_members', name: 'Active members', area: 'Members', object: 'member', version: 1, basis: 'product', means: 'Members whose status is Active today.', filters: [f('status', 'eq', 'active')], measures: [count('members', 'Active members')] },
  { key: 'members_enrolled', name: 'Members enrolled', area: 'Care management', object: 'episode', version: 1, basis: 'product', means: 'Different members with an episode in the Enrolled stage today. A member in two programs is counted once.', filters: [f('stage', 'eq', 'enrolled')], measures: [{ id: 'members', fn: 'count_distinct', field: 'member_id', label: 'Members enrolled' }] },
  { key: 'enrollments', name: 'Enrollments', area: 'Care management', object: 'episode', version: 1, basis: 'product', means: 'Episodes by their enrollment date.', filters: [f('enrolled_on', 'is_not_empty')], measures: [count('enrollments', 'Enrollments')], date: 'enrolled_on' },
  { key: 'assessment_done', name: 'Assessments completed', area: 'Care management', object: 'episode', version: 1, basis: 'product', source: PROGRAM_CASE, means: 'Share of enrolled episodes with a completed assessment.', filters: [f('stage', 'eq', 'enrolled')], measures: [count('all', 'Enrolled episodes'), count('done', 'With an assessment', [f('assessment_done', 'is_not_empty')]), share('share', 'Assessments completed', 'done', 'all')] },
  { key: 'assessment_on_time', name: 'Assessments on time', area: 'Care management', object: 'episode', version: 1, basis: 'product', source: PROGRAM_CASE, means: 'Of the completed assessments with a due date, the share completed by that date.', filters: [f('assessment_done', 'is_not_empty'), f('assessment_due', 'is_not_empty')], calcs: [{ id: 'assessment_late', label: 'Days after the due date', formula: 'DATEDIFF([assessment_done], [assessment_due])' }], measures: [count('all', 'Completed assessments'), count('on_time', 'By the due date', [f('calc:assessment_late', 'lte', 0)]), share('share', 'Assessments on time', 'on_time', 'all')], date: 'assessment_done', leftOut: ['Assessments that are still open, also when they are overdue.'] },
  { key: 'care_plan_done', name: 'Care plans completed', area: 'Care management', object: 'episode', version: 1, basis: 'product', source: PROGRAM_CASE, means: 'Share of enrolled episodes with an approved care plan.', filters: [f('stage', 'eq', 'enrolled')], measures: [count('all', 'Enrolled episodes'), count('done', 'With a care plan', [f('care_plan_done', 'is_not_empty')]), share('share', 'Care plans completed', 'done', 'all')] },
  { key: 'closed_goals_met', name: 'Closed with care plan goals met', area: 'Outcomes', object: 'episode', version: 1, basis: 'product', source: 'Closing reasons of the state.', means: 'Of the closed episodes, the share closed because the goals were met.', filters: [f('stage', 'eq', 'closed')], measures: [count('all', 'Closed episodes'), count('met', 'Goals met', [f('closure_reason', 'eq', '1')]), share('share', 'Closed with goals met', 'met', 'all')], date: 'closed_on' },
  { key: 'referrals_received', name: 'Referrals received', area: 'Referrals', object: 'referral', version: 1, basis: 'product', means: 'Referrals that came in, by the date received.', filters: [RECEIVED], measures: [count('referrals', 'Referrals received')], date: 'received_at', leftOut: ['Referrals sent out to others.'] },
  { key: 'referrals_accepted', name: 'Referral acceptance rate', area: 'Referrals', object: 'referral', version: 1, basis: 'product', means: 'Share of the referrals received that were accepted.', filters: [RECEIVED], measures: [count('all', 'Referrals received'), count('accepted', 'Accepted', [f('status', 'eq', 'converted')]), share('share', 'Accepted', 'accepted', 'all')], date: 'received_at', leftOut: ['Referrals sent out to others.'] },
  { key: 'days_to_enrollment', name: 'Days from referral to enrollment', area: 'Referrals', object: 'referral', version: 1, basis: 'product', means: 'Median days from receiving a referral to the enrollment date of the episode it led to.', filters: [RECEIVED], related: [ENROLLMENT], calcs: [{ id: 'days_to_enrollment', label: 'Days to enrollment', formula: 'DATEDIFF([rel:enrolled], [received_at])', format: 'days' }], measures: [days('median', 'median', 'Median days to enrollment', 'calc:days_to_enrollment')], date: 'received_at', leftOut: ['Referrals that have not led to an enrollment.'] },
  { key: 'outreach_attempts', name: 'Outreach attempts', area: 'Outreach', object: 'outreach_attempt', version: 2, basis: 'product', means: 'Attempts to reach a member. A corrected attempt counts once, as it was corrected.', filters: ATTEMPT_COUNTS, measures: [count('attempts', 'Outreach attempts')], date: 'attempted_at', leftOut: ['Mass mailings.', 'Contacts made without the member’s consent.'] },
  { key: 'reach_rate', name: 'Reach rate', area: 'Outreach', object: 'outreach_attempt', version: 2, basis: 'product', means: 'Share of outreach attempts in which the member or a helper was spoken to, also when they declined.', filters: ATTEMPT_COUNTS, measures: [count('all', 'Outreach attempts'), count('reached', 'Reached', [f('outcome', 'in', REACHED_OUTCOMES)]), share('share', 'Reach rate', 'reached', 'all')], date: 'attempted_at', leftOut: ['Mass mailings.', 'Contacts made without the member’s consent.'] },
  { key: 'kept_appointments', name: 'Appointments kept', area: 'Scheduling', object: 'calendar_event', version: 1, basis: 'product', means: 'Of the appointments that took place or were missed, the share kept.', filters: [f('kind', 'eq', 'appointment'), f('status', 'in', ['completed', 'no_show'])], measures: [count('all', 'Kept or missed'), count('kept', 'Kept', [f('status', 'eq', 'completed')]), share('share', 'Appointments kept', 'kept', 'all')], date: 'start_at', leftOut: ['Canceled appointments.'] },
  { key: 'notes_on_time', name: 'Notes signed on time', area: 'Documentation', object: 'note', version: 1, basis: 'agency', source: 'The signing deadline in the agency’s documentation settings.', means: 'Share of signed notes that were signed by their due time.', filters: [f('status', 'in', ['signed', 'amended'])], calcs: [{ id: 'signed_on_time', label: 'Signed on time', formula: 'IF(ISBLANK([sign_due_at]) OR [signed_at] <= [sign_due_at], 1, 0)' }], measures: [count('all', 'Signed notes'), count('on_time', 'By the due time', [f('calc:signed_on_time', 'eq', 1)]), share('share', 'Signed on time', 'on_time', 'all')], date: 'service_date' },
  { key: 'open_balance', name: 'Open balance', area: 'Billing', object: 'service_line', version: 2, basis: 'product', means: 'Unpaid amount of the charges on claims a payer has. A charge counts once, also when a second payer was billed.', filters: OPEN_WITH_PAYER, measures: [{ id: 'balance', fn: 'sum', field: 'balance', label: 'Open balance', format: 'currency' }], leftOut: ['Claims that are not sent yet, and rejected ones.', 'What a member pays for a service.'] },
  { key: 'days_to_payment', name: 'Days to payment', area: 'Billing', object: 'claim', version: 3, basis: 'product', means: 'Median days from sending a claim to the payment date.', filters: [...PAID_CLAIMS, f('calc:days_to_payment', 'gte', 0)], calcs: [{ id: 'days_to_payment', label: 'Days to payment', formula: 'DATEDIFF([paid_on], [submitted_at])', format: 'days' }], measures: [days('median', 'median', 'Median days to payment', 'calc:days_to_payment')], date: 'paid_on', leftOut: ['Claims the payer denied.', 'Claims with a payment dated before they were sent.'] },
  { key: 'denial_rate', name: 'Denial rate', area: 'Billing', object: 'remittance_line', version: 3, basis: 'product', means: 'Share of the service lines a payer decided that it denied, by the date of the remittance.', filters: ANSWERED, measures: [count('all', 'Lines answered'), count('denied', 'Denied', [f('is_denial', 'eq', true)]), share('share', 'Denial rate', 'denied', 'all')], date: 'remittance_id.payment_date', leftOut: ['Money the payer took back.', 'Services that are only reported.', 'Remittance lines not posted yet.'] },
];

export const UNCOUNTED: Uncounted[] = [
  { key: 'avoidable_ed_visits', name: 'Avoidable emergency visits', area: 'Outcomes', state: 'not_available', why: 'Requires hospital visit data from a health plan or an admission and discharge feed. None is connected.' },
  { key: 'hospital_days', name: 'Hospital stays', area: 'Outcomes', state: 'not_available', why: 'Only stays that staff or a plan file reported are known, so a count would be too low.' },
  { key: 'referral_response_time', name: 'Referrals acknowledged in time', area: 'Referrals', state: 'not_yet', why: 'The health plan has not confirmed how long an agency has to acknowledge a referral.' },
];

registerDdl(
  `create table if not exists report_metric (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, key text not null, version int not null default 1, name text not null, area text not null default 'Agency',
     object text not null, means text not null, body jsonb not null, note text, saved_by text, saved_by_name text, saved_at timestamptz not null, retired_at timestamptz, unique (agency_id, key, version))`,
);
interface MetricRow { key: string; version: number; name: string; area: string; object: string; means: string; body: Pick<Metric, 'measures' | 'filters' | 'related' | 'calcs' | 'date' | 'leftOut'>; note: string | null; saved_by_name: string | null; saved_at: string; retired_at: string | null }
const fromRow = (r: MetricRow): Metric => ({ key: r.key, name: r.name, area: r.area, object: r.object, means: r.means, version: r.version, basis: 'agency', ...r.body });

/** The agency's own metrics, each in its newest version. */
export async function agencyMetrics(agencyId: string, retired = false): Promise<Metric[]> {
  const rows = await query<MetricRow>(`select distinct on (key) * from report_metric where agency_id = $1 order by key, version desc`, [agencyId]); return rows.filter((r) => retired || !r.retired_at).map(fromRow);
}
export async function allMetrics(agencyId: string): Promise<Metric[]> { return [...METRICS, ...(await agencyMetrics(agencyId))]; }
/** The versions in force now, kept with a snapshot and a released copy. */
export async function metricVersions(agencyId: string, def: ReportDefinition): Promise<Array<{ key: string; name: string; version: number; basis: Basis }>> {
  const all = new Map((await allMetrics(agencyId)).map((m) => [m.key, m])); const used = new Set(def.measures.flatMap((m) => (m.metric ? [m.metric.key] : [])));
  return [...used].flatMap((key) => { const m = all.get(key); return m ? [{ key, name: m.name, version: m.version, basis: m.basis }] : []; });
}

/** A metric as a report: by month when it has a date, else as one number. */
export const metricReport = (m: Metric): ReportDefinition => normalizeDefinition({
  object: m.object, filters: m.filters ?? [], related: m.related, calcs: m.calcs, rows: m.date ? [{ field: m.date, grain: 'month' }] : [], measures: m.measures.map((x) => ({ ...x, metric: { key: m.key, version: m.version } })),
  chart: { type: m.date ? 'line' : 'metric', measure: m.measures.at(-1)!.id }, dashboardFields: { date: m.date ?? 'none' }, showDetails: false,
});

export interface Counted { id: string; label: string; what: string; only: string[]; top?: { label: string; only: string[] }; out_of?: { label: string; only: string[] }; metric?: { key: string; name: string; version: number; basis: Basis; basis_label: string; source: string | null; means: string; newer: boolean } }
export interface HowCounted { records: string; only: string[]; logic: string | null; measures: Counted[]; period: string | null; left_out: string[]; readers: string }
const FN: Record<string, string> = { count: 'Number', count_distinct: 'Different', sum: 'Total', avg: 'Average', median: 'Median', p90: '90th percentile', min: 'Lowest or first', max: 'Highest or last' };
const ratio = (node: Node): { top: string; bottom: string } | null => {
  if (node.kind !== 'binary') return null;
  if (node.op === '/' && node.right.kind === 'ref' && node.left.kind === 'ref') return { top: node.left.name, bottom: node.right.name };
  return ratio(node.left) ?? ratio(node.right);
};

/** How the numbers of a report come about, read from its definition, so that the words and the numbers can't drift apart. */
export async function howCounted(ctx: Ctx, def: ReportDefinition, period?: string | null, audience = 'internal'): Promise<HowCounted> {
  const objects = await loadObjects(ctx); const root = objects.get(def.object); if (!root) throw badRequest('This report uses records that aren’t available.');
  const lists = await reportPicklists(ctx.agency.id, objects); const people = new Map((await query<{ id: string; name: string }>(`select u.id, u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1`, [ctx.agency.id])).map((u) => [u.id, u.name]));
  const words = filterWords(def, objects, lists, people); const metrics = new Map((await allMetrics(ctx.agency.id)).map((m) => [m.key, m])); const byId = new Map(def.measures.map((m) => [m.id, m]));
  const fieldName = (ref: string | undefined): string => {
    if (!ref) return root.plural; if (ref.startsWith('calc:')) return def.calcs.find((c) => c.id === ref.slice(5))?.label ?? 'Calculated column'; if (ref.startsWith('rel:')) return def.related?.find((r) => r.id === ref.slice(4))?.label ?? 'Related records';
    let object = objects.get(def.object); let label = ref; for (const key of ref.split('.')) { const field = object?.fieldMap.get(key); label = field?.label ?? label; object = field?.ref ? objects.get(field.ref) : undefined; } return label;
  };
  const only = (m: MeasureSpec | undefined) => (m?.filters ?? []).map((x) => words(x)); const nameOf = (m: MeasureSpec | undefined) => m?.label?.trim() || (m?.fn === 'count' && !m.field ? root.plural : fieldName(m?.field));
  const measures = def.measures.map((m): Counted => {
    const known = m.metric ? metrics.get(m.metric.key) : undefined; const pair = m.fn === 'formula' ? ratio(parseFormula(m.formula ?? '')) : null;
    const what = m.fn === 'formula' ? (pair ? `${nameOf(byId.get(pair.top))} ÷ ${nameOf(byId.get(pair.bottom))}` : [...formulaRefs(parseFormula(m.formula ?? ''))].reduce((text, id) => text.replace(new RegExp(`\\b${id}\\b`, 'g'), nameOf(byId.get(id))), m.formula ?? '')) : m.fn === 'count' && !m.field ? root.plural : m.fn === 'count_distinct' && m.field === 'member_id' ? 'Members, each counted once' : `${FN[m.fn]}: ${fieldName(m.field)}`;
    const calc = m.field?.startsWith('calc:') ? def.calcs.find((c) => c.id === m.field!.slice(5)) : null;
    return {
      id: m.id, label: nameOf(m), what: calc ? `${what} (${plainFormula(calc.formula, fieldName)})` : what, only: only(m), ...(pair ? { top: { label: nameOf(byId.get(pair.top)), only: only(byId.get(pair.top)) }, out_of: { label: nameOf(byId.get(pair.bottom)), only: only(byId.get(pair.bottom)) } } : {}),
      ...(known && m.metric && def.measures.findLast((x) => x.metric?.key === m.metric!.key) === m ? { metric: { key: known.key, name: known.name, version: m.metric.version, basis: known.basis, basis_label: BASIS_LABEL[known.basis], source: known.source ?? null, means: known.means, newer: known.version > m.metric.version } } : {}),
    };
  });
  const left = [...new Set(def.measures.flatMap((m) => (m.metric ? metrics.get(m.metric.key)?.leftOut ?? [] : [])))];
  if (root.base.restrictedField) left.push(audience === 'internal' ? `Restricted ${root.plural.toLowerCase()} that you can’t open.` : `Restricted ${root.plural.toLowerCase()}.`);
  return {
    records: root.plural, only: def.filters.map((x) => words(x)), logic: def.logic?.trim() || (def.match === 'or' && def.filters.length > 1 ? 'any' : null), measures, period: period ? fieldName(period) : null, left_out: left,
    readers: audience === 'internal' ? 'You see only the records you can open' : 'Everyone sees figures for the whole agency',
  };
}
/** DATEDIFF([a], [b]) with the names people see. */
const plainFormula = (formula: string, name: (ref: string) => string) => formula.replace(/^DATEDIFF\((.+?), (.+?)\)$/, (_, later: string, earlier: string) => `${earlier} to ${later}`).replace(/\[([^\]]+)\]/g, (_, ref: string) => name(ref)).replace(/TODAY\(\)/g, 'today');

// ---------- The agency's own ----------

const body = z.object({ measures: z.array(z.record(z.string(), z.unknown())).min(1).max(6), filters: z.array(z.record(z.string(), z.unknown())).max(20).optional(), related: z.array(z.record(z.string(), z.unknown())).max(5).optional(), calcs: z.array(z.record(z.string(), z.unknown())).max(5).optional(), date: z.string().max(80).nullable().optional() });
defineAction({
  name: 'save_metric', title: 'Save metric', effect: 'change', permission: ['reports.build', 'setup.customize'], description: 'Saves one of the agency’s own metric definitions. A change makes a new version; reports and released copies keep the version they were made with. The product’s metrics can’t be changed.',
  input: z.object({ key: z.string().max(60).nullable().describe('The metric to change, empty for a new one.'), name: z.string().trim().max(80).describe('Name.'), means: z.string().trim().max(600).describe('What it counts, in words.'), object: z.string().max(60).describe('Record type it counts.'), body: body.describe('Measures, filters and date field, as in a report definition.'), note: z.string().trim().max(300).optional().describe('What changed.') }),
  run: async (ctx, i) => {
    if (!i.name) throw fieldError('name', 'Name is required.'); if (!i.means) throw fieldError('means', 'Definition is required.');
    const taken = (await allMetrics(ctx.agency.id)).find((m) => m.name.toLowerCase() === i.name.toLowerCase() && m.key !== i.key); if (taken) throw fieldError('name', `“${taken.name}” already exists. Choose another name to avoid confusion.`);
    const own = i.key ? (await agencyMetrics(ctx.agency.id, true)).find((m) => m.key === i.key) : null; if (i.key && !own) throw notFound('Metric');
    const key = own?.key ?? `agency_${i.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40)}_${now().getTime().toString(36)}`;
    const metric: Metric = { key, name: i.name, area: 'Agency', object: i.object, means: i.means, version: (own?.version ?? 0) + 1, basis: 'agency', measures: i.body.measures as unknown as MeasureSpec[], filters: i.body.filters as unknown as ReportFilter[] | undefined, related: i.body.related as unknown as RelatedSpec[] | undefined, calcs: i.body.calcs as unknown as CalcSpec[] | undefined, date: i.body.date ?? undefined };
    await runReport(ctx, metricReport(metric), { details: false }); // it has to work before anyone can use it
    await query(`insert into report_metric (agency_id, key, version, name, object, means, body, note, saved_by, saved_by_name, saved_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [ctx.agency.id, key, metric.version, metric.name, metric.object, metric.means, JSON.stringify({ measures: metric.measures, filters: metric.filters, related: metric.related, calcs: metric.calcs, date: metric.date }), i.note || null, ctx.user.id, ctx.user.name, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: own ? 'update' : 'create', object: 'report_metric', recordLabel: i.name, summary: `Saved the metric “${i.name}”, version ${metric.version}`, ip: ctx.ip, userAgent: ctx.userAgent });
    return { key, version: metric.version };
  },
});
defineAction({
  name: 'retire_metric', title: 'Retire metric', effect: 'change', permission: ['reports.build', 'setup.customize'], description: 'Takes one of the agency’s own metrics out of the list, or puts it back. Reports that use it keep their numbers.', input: z.object({ key: z.string().max(80).describe('The metric.'), retired: z.boolean().describe('Out of the list or back in.') }),
  run: async (ctx, i) => { const rows = await query(`update report_metric set retired_at = $3 where agency_id = $1 and key = $2 returning id`, [ctx.agency.id, i.key, i.retired ? now() : null]); if (!rows.length) throw notFound('Metric'); return { ok: true }; },
});
defineAction({
  name: 'list_metrics', title: 'List metric definitions', effect: 'read', permission: ['reports.view'], description: 'The metric definitions: what each one counts, what it is out of, where its rule comes from and its version; and what cannot be counted, with the reason.', input: z.object({}),
  run: async (ctx) => {
    const objects = await loadObjects(ctx); const out = [];
    for (const m of await allMetrics(ctx.agency.id)) { if (!objects.has(m.object)) continue; const def = metricReport(m); const how = await howCounted(ctx, def, m.date); out.push({ key: m.key, name: m.name, area: m.area, object: m.object, means: m.means, version: m.version, basis: m.basis, basis_label: BASIS_LABEL[m.basis], source: m.source ?? null, how, definition: def, may_open: ctx.can(`${m.object}.view`), sees_all: seesAll(ctx, def, objects) }); }
    return { metrics: out, uncounted: UNCOUNTED };
  },
});
defineAction({
  name: 'show_metric_versions', title: 'View metric versions', effect: 'read', permission: ['reports.view'], description: 'The earlier versions of one of the agency’s own metrics.', input: z.object({ key: z.string().max(80).describe('The metric.') }),
  run: async (ctx, i) => ({ versions: await query(`select version, name, means, note, saved_by_name, saved_at from report_metric where agency_id = $1 and key = $2 order by version desc`, [ctx.agency.id, i.key]) }),
});
