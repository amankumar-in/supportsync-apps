// How long a record is kept, and what keeps it: a legal hold first, then the agency's retention schedule. Whatever deletes for good asks here.
// `keeping` answers for one record, `heldIds` (platform/holds.ts) for a job over many. The periods and their sources stand in the schedule,
// a health plan's own period on its requirements (`plan_requirement.retention_years`), and the longest of them counts.
import { openTags } from '../../db/scope.js';
import { query } from '../../db/client.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { count, longDay } from '../../lib/words.js';
import { aboutRow, covers, heldIds, sayHeld, type HoldName } from '../../platform/holds.js';
import { splitMoment, toIsoDay } from '../imports/detect.js';
import { getObject } from '../../platform/registry.js';
import type { RecordRow } from '../../platform/types.js';

export type RecordClass = 'member_service' | 'billing' | 'audit_disclosure' | 'compliance' | 'operational_log' | 'reference' | 'transient';
export type Unit = 'years' | 'months' | 'days' | 'permanent';
export interface Term { id: string; name: string; keep_for: number; keep_unit: Unit; source: string; document_id: string | null; added_by: string; added_on: string }
interface Line { record_class: RecordClass; record_kind: string; includes: string; keep_for: number | null; keep_unit: Unit; counted_from: string; minor_age?: number; minor_rule?: string; requirement_source: string }

/** What an agency starts from. Nothing counts as confirmed until the agency approves the line. */
export const STARTER_RETENTION: Line[] = [
  // W&I 14124.1: 10 years from the final date of the contract period, the completion of any audit or the date of service, whichever is latest. 42 CFR 438.3(u): grievance and appeal records, at least 10 years.
  { record_class: 'member_service', record_kind: 'Member service records', includes: 'Chart, messages with the member, signed copies, authorizations, grievances and appeals', keep_for: 10, keep_unit: 'years', counted_from: 'Latest of contract end, audit completion or date of service', minor_age: 19, minor_rule: 'Health and Safety Code 123145(a): one year past age 18', requirement_source: 'Welfare and Institutions Code 14124.1; 42 CFR 438.3(h) and (u)' },
  // The same ten years, on a line of its own, because contracts often set another period or start for billing. Its history in the audit trail counts with it.
  { record_class: 'billing', record_kind: 'Billing records', includes: 'Charges, claims and their files, payments, ledger, month-end packets, contracts and setup changes, with their history', keep_for: 10, keep_unit: 'years', counted_from: 'Latest of contract end, audit completion or date of service', requirement_source: 'Welfare and Institutions Code 14124.1 and 42 CFR 438.3(u)' },
  { record_class: 'audit_disclosure', record_kind: 'Audit trail and disclosure log', includes: 'Audit events, disclosures, refused tries', keep_for: 6, keep_unit: 'years', counted_from: 'Date of the entry', requirement_source: '45 CFR 164.316(b)(2)(i) and 164.528(a)' },
  { record_class: 'compliance', record_kind: 'Compliance records', includes: 'Policies, incidents, records requests, access reviews', keep_for: 6, keep_unit: 'years', counted_from: 'Date created or last in effect, whichever is later', requirement_source: '45 CFR 164.316(b)(2)(i) and 164.530(j)(2)' },
  { record_class: 'operational_log', record_kind: 'System logs', includes: 'Logs without personal information', keep_for: 13, keep_unit: 'months', counted_from: 'Date of the entry', requirement_source: 'Agency decision' },
  { record_class: 'reference', record_kind: 'Reference editions', includes: 'Code sets, form editions, guidance documents', keep_for: null, keep_unit: 'permanent', counted_from: 'Not counted', requirement_source: 'Agency decision' },
  { record_class: 'transient', record_kind: 'Temporary files', includes: 'Unfinished uploads, previews, prepared downloads', keep_for: 30, keep_unit: 'days', counted_from: 'Date created', requirement_source: 'Agency decision' },
];
export const periodText = (n: number | null, unit: Unit): string => (unit === 'permanent' || !n ? 'Permanently' : count(n, unit.slice(0, -1)));
/** The lines an agency does not have yet. An older line of the same type takes its place in the schedule and keeps its period and approval. */
export async function ensureRetention(agencyId?: string): Promise<void> {
  const agencies = agencyId ? [{ id: agencyId }] : await query<{ id: string }>(`select id from agency`);
  for (const a of agencies) for (const l of STARTER_RETENTION) {
    if ((await query(`select 1 from o_retention_rule where agency_id = $1 and record_class = $2 and deleted_at is null`, [a.id, l.record_class])).length) continue;
    const old = await query(`update o_retention_rule set record_class = $2, includes = $3, keep_for = coalesce(keep_for, years), keep_unit = coalesce(keep_unit, 'years'), period = coalesce(period, years || ' years'), minor_age = coalesce(minor_age, $5), minor_rule = coalesce(minor_rule, $6), status = case when approved_on is null then 'unconfirmed' else 'approved' end, updated_at = $7
      where agency_id = $1 and deleted_at is null and record_class is null and id = (select id from o_retention_rule where agency_id = $1 and deleted_at is null and record_class is null and starts_with(record_kind, $4) order by created_at limit 1) returning id`, [a.id, l.record_class, l.includes, l.record_kind, l.minor_age ?? null, l.minor_rule ?? null, now()]);
    if (!old.length) await query(`insert into o_retention_rule (agency_id, record_kind, record_class, includes, keep_for, keep_unit, period, counted_from, minor_age, minor_rule, requirement_source, status, created_at, updated_at) select $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'unconfirmed',$12,$12 where not exists (select 1 from o_retention_rule where agency_id = $1 and record_class = $3 and deleted_at is null)`,
      [a.id, l.record_kind, l.record_class, l.includes, l.keep_for, l.keep_unit, periodText(l.keep_for, l.keep_unit), l.counted_from, l.minor_age ?? null, l.minor_rule ?? null, l.requirement_source, now()]);
  }
}

const CLASSES: Record<string, RecordClass> = { disclosure: 'audit_disclosure', disclosure_refusal: 'audit_disclosure', grievance: 'member_service', legacy_claim: 'billing', legacy_open_item: 'billing', ...Object.fromEntries(['policy', 'incident_report', 'privacy_incident', 'records_request', 'access_review', 'corrective_action', 'corrective_plan', 'chart_audit', 'chart_checklist', 'compliance_duty', 'legal_hold', 'retention_rule', 'plan_requirement'].map((k) => [k, 'compliance'])) } as Record<string, RecordClass>;
/** The line of the schedule a type of record falls under. The agency's own files and setup fall under none. */
export function classOf(object: string): RecordClass | null {
  const def = getObject(object); if (!def) return null;
  if (def.group === 'billing' && def.neverDeleted) return 'billing';
  return CLASSES[object] ?? (object === 'member' || def.phi || def.fields.some((f) => f.key === 'member_id') ? 'member_service' : null);
}
/** The later end of the same start. */
export function addPeriod(day: string, n: number, unit: Unit): string {
  if (unit === 'days') return addDays(day, n);
  const d = new Date(`${day}T12:00:00Z`); const last = new Date(Date.UTC(d.getUTCFullYear() + (unit === 'years' ? n : 0), d.getUTCMonth() + (unit === 'months' ? n : 0) + 1, 0, 12));
  return new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(d.getUTCDate(), last.getUTCDate()), 12)).toISOString().slice(0, 10);
}

export interface Keeping {
  /** It may not be deleted for good today. */ kept: boolean;
  why: 'hold' | 'not_approved' | 'after_hold' | 'audit' | 'contract' | 'permanent' | 'period' | null;
  holds: HoldName[];
  /** The first day on which nothing keeps it any more, when that day is known. */ until: string | null;
  /** The period that decided, and where it comes from. */ rule: { name: string; period: string; source: string } | null;
  /** One sentence for the person who asked. */ say: string | null;
}
const free: Keeping = { kept: false, why: null, holds: [], until: null, rule: null, say: null };

/** The periods that apply to records of these payers, longest first. */
export async function periodsOf(agencyId: string, rule: RecordRow, payerIds: string[]) {
  const own = { name: String(rule.record_kind), keep_for: rule.keep_for === null ? null : Number(rule.keep_for), keep_unit: rule.keep_unit as Unit, source: String(rule.requirement_source ?? '') };
  const plans = ['member_service', 'billing'].includes(String(rule.record_class)) && payerIds.length ? await query<{ name: string; years: number; source: string | null }>(`select p.name, r.retention_years::int as years, concat_ws(', ', r.source, r.retention_source) as source from o_plan_requirement r join o_payer p on p.id = r.payer_id where r.agency_id = $1 and r.deleted_at is null and r.retention_years is not null and r.payer_id = any($2::uuid[])`, [agencyId, payerIds]) : [];
  const all = [own, ...plans.map((p) => ({ name: p.name, keep_for: p.years, keep_unit: 'years' as Unit, source: p.source ?? '' })), ...((rule.terms as Term[] | null) ?? []).map((t) => ({ name: t.name, keep_for: t.keep_for, keep_unit: t.keep_unit, source: t.source }))];
  const length = (p: (typeof all)[number]) => (p.keep_unit === 'permanent' || !p.keep_for ? Infinity : p.keep_for * { years: 365.25, months: 30.4375, days: 1 }[p.keep_unit]);
  return all.sort((a, b) => length(b) - length(a));
}

/** Whether a record may be deleted for good today, and if not, what keeps it. */
export const keeping = (ctx: Ctx, object: string, id: string): Promise<Keeping> => openTags('keeping', () => keptBy(ctx, object, id));
async function keptBy(ctx: Ctx, object: string, id: string): Promise<Keeping> {
  const holds = (await heldIds(ctx.agency.id, object, [id])).get(id) ?? [];
  if (holds.length) return { ...free, kept: true, why: 'hold', holds, say: sayHeld(ctx, holds) };
  const about = aboutRow(object); const def = getObject(object)!; const has = (k: string) => def.fields.some((f) => f.key === k);
  const [row] = await query<{ members: string[] | null; days: string[]; created: string; changed: string }>(`select ${about.members} as members, array(select d::text from unnest(${about.days}) d) as days, agency_day(t.agency_id, t.created_at)::text as created, agency_day(t.agency_id, t.updated_at)::text as changed from o_${def.key} t where t.agency_id = $1 and t.id = $2`, [ctx.agency.id, id]);
  if (!row) return free;
  const members = row.members ?? [];
  // A file belongs with what it is filed on; the agency's own files are outside the schedule.
  const linked = object === 'document' ? (await query<{ object: string }>(`select distinct object from doc_link where document_id = $1`, [id])).map((l) => l.object) : [];
  const kind = object === 'document' ? (members.length || linked.some((o) => classOf(o) === 'member_service') ? 'member_service' : linked.some((o) => classOf(o) === 'billing') ? 'billing' : linked.some((o) => classOf(o) === 'compliance') ? 'compliance' : null) : classOf(object);
  if (!kind) return free;
  const line = async () => (await query<RecordRow>(`select *, reviewed_on::text as reviewed_on, approved_on::text as approved_on, audit_completed_on::text as audit_completed_on from o_retention_rule where agency_id = $1 and record_class = $2 and deleted_at is null order by created_at limit 1`, [ctx.agency.id, kind]))[0];
  let rule = await line(); if (!rule) { await ensureRetention(ctx.agency.id); rule = await line(); }
  if (!rule || rule.status !== 'approved') return { ...free, kept: true, why: 'not_approved', say: 'This record cannot be deleted permanently until the retention schedule is approved.' };
  // After a release the record goes back to its schedule, and waits for the schedule's next review.
  const reviewed = [rule.reviewed_on, rule.approved_on].filter(Boolean).map(String).sort().at(-1)!;
  if ((await query(`select 1 from o_${def.key} t join o_legal_hold h on h.agency_id = t.agency_id and h.released_on >= $3::date and ${covers('h', about)} where t.agency_id = $1 and t.id = $2 limit 1`, [ctx.agency.id, id, reviewed])).length) return { ...free, kept: true, why: 'after_hold', say: 'This record cannot be deleted permanently until the retention schedule is reviewed again.' };
  const payers = members.length ? (await query<{ id: string }>(`select distinct payer_id::text as id from o_coverage where agency_id = $1 and member_id::text = any($2) and payer_id is not null`, [ctx.agency.id, members])).map((p) => p.id) : [];
  const [longest] = await periodsOf(ctx.agency.id, rule, payers); const facts = { name: longest!.name, period: periodText(longest!.keep_for, longest!.keep_unit), source: longest!.source };
  if (longest!.keep_unit === 'permanent' || !longest!.keep_for) return { ...free, kept: true, why: 'permanent', rule: facts, say: 'This record is kept permanently.' };
  // A record that came from a prior system is as old as it was there: the day of the import starts nothing, unless no older day is known.
  const [moved] = await query<{ made: string | null }>(`select source_dates->>'created' as made from mig_record where agency_id = $1 and record_id = $2 and object = $3 and action = 'created' limit 1`, [ctx.agency.id, id, object]); const before = moved?.made ? toIsoDay(splitMoment(moved.made).day, null, Number(agencyToday(ctx).slice(0, 4))) : null;
  const today = agencyToday(ctx); const starts = moved ? [...row.days.slice(1), ...(before ? [before] : [])] : [...row.days, row.created];
  if (kind !== 'member_service' && kind !== 'billing') starts.push(row.changed);
  else {
    if (rule.audit_open === true) return { ...free, kept: true, why: 'audit', rule: facts, say: 'This record is kept while an audit is in progress.' };
    const contracts = await query<{ payer: string; ends: string | null }>(`select p.name as payer, c.effective_to::text as ends from o_payer_contract c join o_payer p on p.id = c.payer_id where c.agency_id = $1 and c.deleted_at is null and c.payer_id = any($2::uuid[])`, [ctx.agency.id, payers]);
    const open = contracts.find((c) => !c.ends || c.ends >= today); if (open) return { ...free, kept: true, why: 'contract', rule: facts, say: `This record is kept while the contract with ${open.payer} is in effect, and ${facts.period} after it ends.` };
    starts.push(...contracts.map((c) => c.ends!)); if (rule.audit_completed_on) starts.push(String(rule.audit_completed_on));
    if (object === 'member' || !has(def.dateField ?? '')) for (const m of members) { const [n] = await query<{ last: string | null }>(`select greatest((select max(service_date) from o_note where agency_id = $1 and member_id = $2 and deleted_at is null), (select max(service_date) from o_service_line where agency_id = $1 and member_id = $2 and deleted_at is null), (select max(service_date) from o_legacy_record where agency_id = $1 and member_id = $2 and deleted_at is null), (select max(service_date) from o_legacy_claim where agency_id = $1 and member_id = $2 and deleted_at is null))::text as last`, [ctx.agency.id, m]); if (n?.last) starts.push(n.last); }
  }
  if (!starts.length) starts.push(row.created);
  const start = starts.map((d) => d.slice(0, 10)).sort().at(-1)!; let until = addPeriod(start, longest!.keep_for, longest!.keep_unit);
  if (rule.minor_age && members.length) for (const m of await query<{ born: string }>(`select date_of_birth::text as born from o_member where agency_id = $1 and id::text = any($2) and date_of_birth is not null`, [ctx.agency.id, members])) if (addPeriod(m.born, 18, 'years') > start) { const grown = addPeriod(m.born, Number(rule.minor_age), 'years'); if (grown > until) until = grown; }
  return until > today ? { ...free, kept: true, why: 'period', until, rule: facts, say: `This record is kept until ${longDay(until)}.` } : { ...free, until, rule: facts };
}
/** Refuses to delete a record for good while a hold or the schedule keeps it. */
export async function refuseKept(ctx: Ctx, object: string, id: string): Promise<void> { const k = await keeping(ctx, object, id); if (k.kept) throw badRequest(k.say!); }
export { heldIds, heldAbout } from '../../platform/holds.js';
