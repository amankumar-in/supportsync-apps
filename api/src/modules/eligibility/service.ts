// Eligibility checks from end to end: find the member's coverage, build the 270, send it by the
// payer's connection, read the 271, store both with who asked and when, update the coverage, and
// tell the care manager when something changed. Also batches and the monthly re-check.
import { holdersOf } from '../../platform/by-role.js';
import { reachOf } from '../../platform/staff-roles.js';
import { intervalFor, readRules, ruleDue, type RecheckRule } from './schedules.js';
import { beforeLeaving } from '../platform-console/outside.js';
import { sendGate } from '../platform-console/send-gate.js';
import { jobMayRun, moduleOn } from '../platform-console/holdings.js';
import { applyAnswer } from './apply.js';
import { coverageInUseSql } from './in-use.js';
import { belongsTo, identityDifferences } from './match.js';
import { escalateChanges, takeBack } from './reviews.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { addDays as addCalendarDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { openCoverage } from '../billing/lines.js';
import { count } from '../../lib/words.js';
import { query, transaction } from '../../db/client.js';
import { inAgency, openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { isUuid } from '../../lib/context.js';
import { badRequest, HttpError, notFound } from '../../lib/errors.js';
import { createRecord, getRecord, listRecords, updateRecord } from '../../platform/engine.js';
import { getObject, getPicklist } from '../../platform/registry.js';
import type { RecordRow } from '../../platform/types.js';
import { build270, setupGaps, validate270, type Build270Input } from './build270.js';
import { cinWarning } from '../../lib/cin.js';
import { eligibilityAsker } from '../billing/claim-identity.js';
import { serviceDaySql } from './latest.js';
import { type OnFile, comparable, compareResults, statusLabels, type ComparableResult, type EligibilityChange } from './changes.js';
import { serviceTypeLabel } from './codes.js';
import { parseResponse, summarize271, type EligibilitySummary } from './parse271.js';
import { getTransport, isTransportName, sendWithRetry, TransportError, type TransportDeps, type TransportName } from './transports.js';
import { every, once, type Job, inBackground } from '../../lib/jobs.js';
import { assertPlanMayKnow } from '../compliance/limits.js';

type Row = Record<string, unknown>;
const str = (value: unknown) => (value == null ? '' : String(value).trim());
const dateOnly = (value: unknown): string => (value instanceof Date ? value.toISOString().slice(0, 10) : str(value).slice(0, 10));

export const todayIn = dayIn;
/** A real calendar date written YYYY-MM-DD (31 February is not one). */
export const isRealDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
};
const addDays = (date: string, days: number) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

// ---------- Settings ----------

export interface EligibilitySettings {
  /** Agency-wide connection when the payer says "use the system default". */
  transport: TransportName;
  /** Coverage not checked within this many days counts as not verified. */
  recheckDays: number;
  /** Re-check every active member at the start of each month. */
  monthlyRecheck: boolean;
  scheduleApprovedBy: string | null;
  /** Re-check rules per payer and program. */
  rules: RecheckRule[];
  /** Permitted staff may look up a Medicare number with a Social Security number. Off until an administrator turns it on. */
  medicareNumberLookup: boolean;
  /** Hours a batch file may wait for its answer before someone is told. */
  answerHours: number;
  /** Check members this many days before an appointment, every morning. Empty: never. */
  appointmentDays: number | null;
  /** Service type codes asked about when the person running the check does not choose. */
  defaultServiceTypes: string[];
  /** Who gets the follow-up task when a member has no care manager: the person who ran the check, or a named user. */
  fallbackAssigneeId: string | null;
  submitterId: string | null;
  /** Kinds of coverage change nobody is asked about, and the days one may stay open before it is escalated. */
  quietKinds: string[]; agingDays: number;
  /** The same question within this many minutes shows the answer that is there. Seconds to wait for a payer. */
  duplicateMinutes: number; timeoutSeconds: number;
  /** Automatic runs: the day of the month, the hour they start, how many days an answer spares a member the next run, checks per minute, and the hours in which a payer may be asked. */
  monthlyDay: number; runHour: number; freshDays: number; perMinute: number; askFrom: number | null; askTo: number | null;
  /** What the plan must be told when a referral is closed for a member who is not eligible. Null: not confirmed. */
  notEligibleReport: string | null;
  /** The agency's day, for a connection that changes on a date. */
  today: string; notifyIds: string[];
  /** The built-in stand-in for a payer answers only where every record is fictional. */
  simulatorAllowed: boolean;
}

const whole = (v: unknown, min: number, max: number, fallback: number): number => { const n = v === null || v === undefined || v === '' ? NaN : Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : fallback; };
const hourIn = (zone: string, at: Date): number => Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(at));
/** Agencies change these in Setup (agency settings, key "eligibility"). Anything missing falls back to the server default. */
export function eligibilitySettings(ctx: Pick<Ctx, 'agency'>, env: Record<string, string | undefined> = process.env): EligibilitySettings {
  const raw = ((ctx.agency.settings ?? {}) as Row).eligibility as Row | undefined;
  const envTransport = env.ELIGIBILITY_TRANSPORT;
  const types = Array.isArray(raw?.defaultServiceTypes) ? (raw!.defaultServiceTypes as unknown[]).map(String).filter((c) => /^[A-Z0-9]{1,2}$/.test(c)) : [];
  const days = Number(raw?.recheckDays);
  return {
    transport: isTransportName(raw?.transport) ? raw!.transport as TransportName : isTransportName(envTransport) ? envTransport : 'simulator',
    recheckDays: Number.isFinite(days) && days >= 1 && days <= 365 ? Math.floor(days) : 30,
    monthlyRecheck: raw?.monthlyRecheck !== false,
    medicareNumberLookup: raw?.medicareNumberLookup === true,
    answerHours: whole(raw?.answerHours, 1, 240, 24),
    scheduleApprovedBy: typeof raw?.scheduleApprovedBy === 'string' ? raw.scheduleApprovedBy : null,
    rules: readRules(raw?.recheckRules),
    appointmentDays: raw?.appointmentDays === null ? null : Number.isInteger(raw?.appointmentDays) && (raw!.appointmentDays as number) >= 1 && (raw!.appointmentDays as number) <= 14 ? raw!.appointmentDays as number : 2,
    defaultServiceTypes: types.length ? types : ['30'],
    fallbackAssigneeId: typeof raw?.fallbackAssigneeId === 'string' ? raw.fallbackAssigneeId : null,
    submitterId: typeof raw?.submitterId === 'string' && raw.submitterId.trim() ? raw.submitterId.trim() : null,
    quietKinds: Array.isArray(raw?.quietKinds) ? (raw!.quietKinds as unknown[]).map(String) : [], agingDays: Number(raw?.agingDays) >= 1 ? Number(raw!.agingDays) : 3,
    duplicateMinutes: whole(raw?.duplicateMinutes, 0, 240, 15), timeoutSeconds: whole(raw?.timeoutSeconds, 5, 60, 20), monthlyDay: whole(raw?.monthlyDay, 1, 28, 1), runHour: whole(raw?.runHour, 0, 23, 5), freshDays: whole(raw?.freshDays, 1, 31, 7), perMinute: whole(raw?.perMinute, 1, 600, 60),
    askFrom: raw?.askFrom === null || raw?.askFrom === undefined ? null : whole(raw.askFrom, 0, 23, 0), askTo: raw?.askTo === null || raw?.askTo === undefined ? null : whole(raw.askTo, 1, 24, 24),
    notEligibleReport: typeof raw?.notEligibleReport === 'string' && raw.notEligibleReport.trim() ? raw.notEligibleReport.trim() : null,
    notifyIds: Array.isArray(raw?.notifyIds) ? (raw!.notifyIds as unknown[]).map(String) : [], today: todayIn(ctx.agency.timezone), simulatorAllowed: isFictionalOnly(ctx.agency),
  };
}

export function transportFor(payer: Row, settings: EligibilitySettings): TransportName {
  // A planned change of connection starts on its day. Checks already sent finish the way they went.
  const changed = str(payer.eligibility_transport_next) && dateOnly(payer.eligibility_transport_from) && dateOnly(payer.eligibility_transport_from) <= settings.today; const chosen = str(changed ? payer.eligibility_transport_next : payer.eligibility_transport);
  const name = isTransportName(chosen) ? chosen : settings.transport;
  return name === 'simulator' && !settings.simulatorAllowed ? 'manual' : name;
}

// ---------- One check ----------

export interface RunInput {
  /** The question is what the member’s number is, so none is asked for first. */
  findsNumber?: boolean;
  /** A check that waited for the payer's system, asked now. */
  resume?: RecordRow | null;
  memberId: string;
  /** Someone who is not a member yet: the answer stays with the lead until it is converted. */
  leadId?: string | null;
  coverageId?: string | null;
  payerId?: string | null;
  /** YYYY-MM-DD; today in the agency's time zone when left out. */
  serviceDate?: string | null;
  /** The last day of a range, when the question is about more than one day. */
  serviceDateTo?: string | null;
  serviceTypes?: string[] | null;
  /** Sent by the screen so a double click gives one check, not two. */
  idempotencyKey?: string | null;
  /** Run even if the same check was just made. */
  force?: boolean;
  batchId?: string | null;
  reason?: 'on_demand' | 'recheck' | 'batch' | 'monthly';
  /** A check of an automatic run: who approved the schedule it follows (ELIG-089). */
  scheduledBy?: string | null;
  /** The system is acting on its own (batches and the monthly job): skip the per-person permission checks. */
  system?: boolean;
  background?: boolean;
}

export interface RunResult {
  check: RecordRow;
  summary: EligibilitySummary | null;
  changes: EligibilityChange[];
  /** True when this request matched a check that was already made or is still running; no new check was sent. */
  duplicate: boolean;
  taskId: string | null;
}

export interface ServiceDeps extends TransportDeps { sleep?: (ms: number) => Promise<void> }

const numberEnv = (name: string, fallback: number) => { const n = Number(process.env[name]); return Number.isFinite(n) && n > 0 ? n : fallback; };

async function rawRecord(table: string, agencyId: string, id: string): Promise<Row | null> {
  const rows = await query<Row>(`select * from ${table} where id = $1 and agency_id = $2 and deleted_at is null`, [id, agencyId]);
  return rows[0] ?? null;
}

const relationshipCode = (value: string): '01' | '19' | '34' => (/spouse|partner/.test(value) ? '01' : /child|parent|guardian|foster/.test(value) ? '19' : '34');

function splitName(full: string): { firstName: string; lastName: string } {
  const text = full.trim();
  if (text.includes(',')) { const [last = '', first = ''] = text.split(','); return { firstName: first.trim().split(/\s+/)[0] ?? '', lastName: last.trim() }; }
  const words = text.split(/\s+/);
  return { firstName: words[0] ?? '', lastName: words.length > 1 ? words.slice(1).join(' ') : '' };
}

export interface Prepared {
  member: Row; coverage: Row | null; payer: Row; transport: TransportName; serviceDate: string; serviceTypes: string[];
  request: Omit<Build270Input, 'controlNumber' | 'referenceId' | 'at'>; subscriberId: string; settings: EligibilitySettings;
}

/**
 * Test or production for one eligibility question, decided here and nowhere else, by the rule claims use (fileUsage): production only when nothing says
 * test, neither the server, nor the payer's record, nor the payer's trading partner connection for the 270. A test check verifies nothing (ELIG-030).
 */
export async function eligibilityUsage(ctx: Ctx, payer: Row, transport: TransportName, env: Record<string, string | undefined> = process.env): Promise<'P' | 'T'> {
  if (payer.eligibility_test_mode === true || env.ELIGIBILITY_USAGE === 'T' || (env.ELIGIBILITY_USAGE !== 'P' && (env.NODE_ENV !== 'production' || transport === 'simulator'))) return 'T';
  const { partnerFor } = await import('../edi/adapter.js'); const partner = await partnerFor(ctx, String(payer.id), '270'); return partner && partner.envelope.usage !== 'P' ? 'T' : 'P';
}

/** Gathers everything a check needs and stops with a plain message when something is missing. */
export async function prepare(ctx: Ctx, input: RunInput): Promise<Prepared> {
  const forLead = Boolean(input.leadId); const personId = input.leadId ?? input.memberId;
  if (!isUuid(personId)) throw badRequest('Choose a member.');
  // Goes through the record engine so a person can only check members they are allowed to see.
  await getRecord(ctx, forLead ? 'lead' : 'member', personId, { system: input.system, audit: false });
  const member = await rawRecord(forLead ? 'o_lead' : 'o_member', ctx.agency.id, personId);
  if (!member) throw notFound(forLead ? 'Lead' : 'Member');
  const settings = eligibilitySettings(ctx);
  const serviceDate = input.serviceDate ? dateOnly(input.serviceDate) : todayIn(ctx.agency.timezone);
  if (!isRealDate(serviceDate)) throw badRequest('Enter a valid date of service.');

  let coverage: Row | null = null;
  if (forLead) coverage = null;
  else if (input.coverageId) {
    coverage = isUuid(input.coverageId) ? await rawRecord('o_coverage', ctx.agency.id, input.coverageId) : null;
    if (!coverage || coverage.member_id !== input.memberId) throw badRequest('That coverage does not belong to this member.');
  } else {
    const params: unknown[] = [ctx.agency.id, input.memberId, serviceDate];
    let payerFilter = '';
    if (input.payerId) { params.push(input.payerId); payerFilter = `and payer_id = $4`; }
    const rows = await query<Row>(
      `select * from o_coverage where agency_id = $1 and member_id = $2 and deleted_at is null ${payerFilter}
        order by (coalesce(status, 'active') = 'active') desc, (effective_date <= $3::date and (end_date is null or end_date >= $3::date)) desc, rank asc nulls last, effective_date desc limit 1`,
      params,
    );
    coverage = rows[0] ?? null;
  }
  const payerId = str(coverage?.payer_id) || str(input.payerId);
  if (!payerId && forLead) throw badRequest('Choose a payer.');
  if (!payerId) throw badRequest('Add the member’s coverage (payer and member ID) before checking eligibility.');
  if (!isUuid(payerId)) throw badRequest('Choose a payer.');
  const payer = await rawRecord('o_payer', ctx.agency.id, payerId);
  if (!payer) throw notFound('Payer');

  // What this payer accepts, from its own guide, checked before it is asked.
  const last = input.serviceDateTo ? dateOnly(input.serviceDateTo) : null; if (last && (!isRealDate(last) || last < serviceDate)) throw badRequest('The last date cannot be before the first.');
  const back = payer.eligibility_days_back === null || payer.eligibility_days_back === undefined ? null : Number(payer.eligibility_days_back); const ahead = payer.eligibility_days_ahead === null || payer.eligibility_days_ahead === undefined ? null : Number(payer.eligibility_days_ahead); const payerLabel = str(payer.short_name) || str(payer.name);
  if (back !== null && serviceDate < addDays(settings.today, -back)) throw badRequest(`${payerLabel} can check eligibility only for the past ${count(back, 'day')}.`); if (ahead !== null && (last ?? serviceDate) > addDays(settings.today, ahead)) throw badRequest(ahead === 0 ? `${payerLabel} can’t check eligibility for future dates.` : `${payerLabel} can check eligibility only for the next ${count(ahead, 'day')}.`);
  const transport = transportFor(payer, settings);
  const payerType = str(payer.type);
  const medicare = payerType.startsWith('medicare');
  const subscriberId = (str(coverage?.member_number_text) || (medicare ? str(member.mbi) : payerType.startsWith('medi_cal') ? str(member.cin) || str(member.plan_member_id) : str(member.plan_member_id) || str(member.cin))).toUpperCase().replace(/[\s-]+/g, '');

  // Said before anything is sent: a payer only answers that it does not know an ID it cannot read.
  const cinProblem = payerType.startsWith('medi_cal') && subscriberId === str(member.cin) ? cinWarning(member.cin) : null;
  if (cinProblem) throw badRequest(`${cinProblem} Correct it on the member, or enter the plan member ID on the coverage, before checking eligibility.`);

  const providers = await query<Row>(
    `select * from o_billing_provider where agency_id = $1 and deleted_at is null and (effective_to is null or effective_to >= $2::date) order by coalesce(is_default, false) desc, created_at asc limit 1`,
    [ctx.agency.id, serviceDate],
  );
  const provider = providers[0];
  const providerNpi = str(payer.eligibility_provider_npi) || str(provider?.npi) || str(ctx.agency.npi);
  const asker = await eligibilityAsker(ctx, payerId, member.care_manager_id, serviceDate);
  const askingNpi = asker?.npi || providerNpi;
  // A Medicare check goes out only for an NPI registered for it on the approved route (ELIG-139).
  if (medicare && transport !== 'manual' && transport !== 'simulator') {
    const { sendingRoute, registeredNpis } = await import('../billing/route-register.js'); const route = await sendingRoute(ctx, String(payer.id), 'eligibility');
    if (!route || !registeredNpis(route).includes(askingNpi)) throw byHand(`NPI ${askingNpi || '(none)'} is not registered for Medicare checks. Add it to ${route ? `route ${route.number}` : 'the eligibility route'} in Billing setup, under Routes, and have it approved.`, ROUTES);
  }
  const providerName = str(provider?.legal_name) || str(ctx.agency.legal_name) || ctx.agency.name;

  const sex = str(member.sex_at_birth).toLowerCase();
  const patient = {
    firstName: str(member.first_name), lastName: str(member.last_name), middleName: str(member.middle_name) || null, suffix: str(member.suffix) || null,
    dateOfBirth: dateOnly(member.date_of_birth) || null, gender: (sex.startsWith('f') ? 'F' : sex.startsWith('m') ? 'M' : null) as 'F' | 'M' | null,
  };
  const subscriberName = str(coverage?.subscriber_name);
  // Medi-Cal and Medicare give every person their own ID, so the member is always the subscriber there (ELIG-041).
  // The member's own name and birth date as subscriber (“Copy from member”) is the member, not a dependent.
  const ownName = subscriberName.toLowerCase() === `${str(member.first_name)} ${str(member.last_name)}`.toLowerCase() && dateOnly(coverage?.subscriber_date_of_birth) === dateOnly(member.date_of_birth);
  const isDependent = Boolean(subscriberName) && !ownName && !/^self$/i.test(str(coverage?.subscriber_relationship)) && !payerType.startsWith('medi_cal') && !medicare && payer.eligibility_no_dependents !== true;
  const lookup = str(payer.eligibility_search) || 'any'; if (transport !== 'manual' && lookup !== 'any' && !input.findsNumber) { const lacks = [!subscriberId && 'member ID', lookup.includes('name') && !(patient.firstName && patient.lastName) && 'full name', lookup.includes('dob') && !patient.dateOfBirth && 'date of birth'].filter(Boolean); if (lacks.length) throw badRequest(`${payerLabel} needs the member’s ${lacks.join(' and ')} to find them.`); }
  const ownTypes = str(payer.eligibility_service_types).toUpperCase().split(/[\s,;]+/).filter((x) => /^[A-Z0-9]{1,2}$/.test(x));
  const serviceTypes = (input.serviceTypes?.length ? input.serviceTypes : ownTypes.length ? ownTypes : settings.defaultServiceTypes).map((c) => String(c).toUpperCase());

  const request: Prepared['request'] = {
    sender: { id: settings.submitterId || str(provider?.submitter_id) || str(process.env.ELIGIBILITY_SENDER_ID) || providerNpi },
    receiver: { id: str(payer.edi_receiver_id) || str(payer.eligibility_payer_id) || str(payer.payer_id) },
    usage: await eligibilityUsage(ctx, payer, transport),
    payer: { name: str(payer.name), id: str(payer.eligibility_payer_id) || str(payer.payer_id) },
    provider: asker ? { name: asker.lastName, firstName: asker.firstName, entityType: '1', npi: asker.npi, taxonomy: asker.taxonomy, payerNumber: asker.payerNumber } : { name: providerName, npi: providerNpi, taxonomy: null, payerNumber: str(payer.eligibility_provider_number) || null },
    subscriber: isDependent
      ? { ...splitName(subscriberName), memberId: subscriberId, dateOfBirth: dateOnly(coverage?.subscriber_date_of_birth) || null, groupNumber: str(coverage?.group_number) || null }
      : { ...patient, memberId: subscriberId, groupNumber: str(coverage?.group_number) || null },
    dependent: isDependent ? { ...patient, relationship: relationshipCode(str(coverage?.subscriber_relationship)) } : null,
    serviceDate: last && last !== serviceDate ? { from: serviceDate, to: last } : serviceDate, serviceTypeCodes: serviceTypes,
  };
  return { member, coverage, payer, transport, serviceDate, serviceTypes, request, subscriberId, settings };
}

export async function nextControlNumber(agencyId: string): Promise<number> {
  const rows = await query<{ value: string }>(
    `insert into counter (agency_id, key, value) values ($1, 'x12_interchange', 1) on conflict (agency_id, key) do update set value = counter.value + 1 returning value`,
    [agencyId],
  );
  return ((Number(rows[0]!.value) - 1) % 999_999_999) + 1;
}

const DEFINITIVE = ['active', 'inactive', 'not_found'];

/** The member's current coverage with other payers: what a payer reports about it is no news. */
const coverageOnFile = (agencyId: string, memberId: string, payerId: string) => query<OnFile>(`select p.name, coalesce(p.type, '') as type from o_coverage c join o_payer p on p.id = c.payer_id where c.agency_id = $1 and c.member_id = $2 and c.payer_id <> $3 and c.deleted_at is null and coalesce(c.status, 'active') = 'active'`, [agencyId, memberId, payerId]);

/** The answer that a new one is compared with: the newest for the same or an earlier date of service. A check about an old date is never held against what was learned about a later one. */
async function previousAnswer(agencyId: string, memberId: string, payerId: string, exceptId: string): Promise<{ id: string; result: ComparableResult } | null> {
  const rows = await query<Row>(
    `select id, status, plan_name, coverage_end, aid_code, share_of_cost, managed_care_plan, pcp, summary from o_eligibility_check
      where agency_id = $1 and member_id = $2 and payer_id = $3 and id <> $4 and deleted_at is null and test_check is not true and replaced_by_id is null and status = any($5::text[])
        and ${serviceDaySql('o_eligibility_check')} <= (select ${serviceDaySql('k')} from o_eligibility_check k where k.id = $4 and k.agency_id = $1)
      order by ${serviceDaySql('o_eligibility_check')} desc, run_at desc nulls last, created_at desc limit 1`,
    [agencyId, memberId, payerId, exceptId, DEFINITIVE],
  );
  const row = rows[0];
  if (!row) return null;
  const stored = (row.summary ?? {}) as Partial<EligibilitySummary>;
  return {
    id: String(row.id),
    result: {
      status: str(row.status) as ComparableResult['status'], planName: str(row.plan_name), coverageEnd: dateOnly(row.coverage_end) || null, aidCode: str(row.aid_code),
      shareOfCost: row.share_of_cost == null ? null : Number(row.share_of_cost), managedCarePlan: str(row.managed_care_plan), primaryCareProvider: str(row.pcp),
      otherPayers: Array.isArray(stored.otherPayers) ? stored.otherPayers : [], medicare: stored.medicare ?? null,
    },
  };
}

/** Finds a check this request should reuse, or creates the placeholder that marks it as started. One at a time per key. */
async function claim(ctx: Ctx, key: string, clientKey: boolean, force: boolean, create: () => Promise<RecordRow>): Promise<{ check: RecordRow; duplicate: boolean }> {
  return transaction(async (q) => {
    await q(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [`${ctx.agency.id}:${key}`]);
    const at = now();
    const rows = await q<Row>(
      `select id, status, created_at from o_eligibility_check where agency_id = $1 and idempotency_key = $2 and deleted_at is null order by created_at desc limit 1`,
      [ctx.agency.id, key],
    );
    const found = rows[0];
    if (found) {
      const age = at.getTime() - new Date(String(found.created_at)).getTime();
      const running = found.status === 'pending' && age < 3 * 60_000;
      // The screen's own key always matches. Without one, the same question within 15 seconds is a double click.
      const reuse = running || (clientKey ? age < 24 * 3_600_000 : !force && age < 15_000);
      if (reuse) return { check: await getRecord(ctx, 'eligibility_check', String(found.id), { system: true, audit: false }), duplicate: true };
    }
    return { check: await create(), duplicate: false };
  });
}

/** A real payer is asked only about somebody the agency serves: a referral, a case, an appointment or a charge is on file (ELIG-035). */
export async function served(agencyId: string, memberId: string): Promise<boolean> {
  return (await openTags('billing', () => query(`select 1 where exists (select 1 from o_referral where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(status, '') not in ('declined', 'duplicate')) or exists (select 1 from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null)
      or exists (select 1 from o_calendar_event where agency_id = $1 and member_id = $2 and deleted_at is null) or exists (select 1 from o_service_line where agency_id = $1 and member_id = $2 and deleted_at is null)`, [agencyId, memberId]))).length > 0;
}
/** Checks per minute for one agency and payer. Each call waits for its turn. */
const turns = new Map<string, number>();
async function turn(key: string, perMinute: number, sleep: (ms: number) => Promise<void>): Promise<void> {
  const gap = 60_000 / perMinute; const at = now().getTime(); const mine = Math.max(at, (turns.get(key) ?? 0) + gap); turns.set(key, mine); if (mine > at) await sleep(mine - at);
}

/** The payer cannot be asked on the line now. The screen offers a check by hand with this reason, and the way to what is missing for whoever may change it. */
const byHand = (message: string, setup?: { to: string; label: string; may: string }) => Object.assign(new HttpError(409, 'manual_check', message), setup ? { details: { setup } } : {});
const ROUTES = { to: '/billing/setup/routes', label: 'Open the routes', may: 'payer_contract.view' };

/** Everything that must be true before a payer is asked on the line about this person. Gives back the approved route, or null where the built-in stand-in answers. */
export async function mayAsk(ctx: Ctx, payer: Row, transport: TransportName, settings: EligibilitySettings, memberId: string): Promise<RecordRow | null> {
  const payerName = str(payer.short_name) || str(payer.name); let route: RecordRow | null = null; await assertPlanMayKnow(ctx, memberId, String(payer.id));
  if (transport === 'manual') {
    throw byHand(`${payerName} has no electronic check. Check eligibility on the payer’s portal${str(payer.provider_portal_url) ? ` (${str(payer.provider_portal_url)})` : ''} and record the result.`);
  }
  // A real agency asks a payer electronically only over a route that was approved with its evidence (ELIG-020, ELIG-021).
  if (transport !== 'simulator' && !settings.simulatorAllowed) {
    const { sendingRoute, routeTakes } = await import('../billing/route-register.js'); route = await sendingRoute(ctx, String(payer.id), 'eligibility');
    if (!route || !['direct_edi', 'clearinghouse'].includes(str(route.route_type))) throw byHand(`No electronic eligibility connection is approved for ${payerName}. Set it up under Billing setup > Routes, or check with the payer and record the result.`, ROUTES);
    if (!routeTakes(route, 'real_time', str(payer.type))) throw byHand(`Route ${str(route.number)} is approved for batch files only. Run a batch, or check with the payer and record the result.`);
  }
  if (transport !== 'simulator') { const gate = await sendGate(ctx.agency, { what: 'eligibility', payerId: String(payer.id) }); if (gate.go !== 'real') throw byHand(gate.message ?? 'Nothing was sent.'); }
  if (transport !== 'simulator') await beforeLeaving(ctx.agency.id, 'eligibility', transport === 'stedi' ? { service: 'clearinghouse', provider: 'stedi' } : undefined);
  if (transport !== 'simulator' && !(await served(ctx.agency.id, memberId))) throw badRequest('Eligibility can be checked only for people with a referral, case, appointment, or service at your agency.');
  return route;
}

/** Waits for this payer's turn, so that no more questions leave in a minute than the agency allows. */
export const waitTurn = (ctx: Ctx, payer: Row, settings: EligibilitySettings, deps: ServiceDeps) => turn(`${ctx.agency.id}:${String(payer.id)}`, settings.perMinute, deps.sleep ?? ((ms) => new Promise((go) => { setTimeout(go, ms); })));

export async function runCheck(ctx: Ctx, input: RunInput, deps: ServiceDeps = {}): Promise<RunResult> {
  const prepared = await prepare(ctx, input);
  const { member, coverage, payer, transport, serviceDate, serviceTypes, settings } = prepared;
  const payerName = str(payer.short_name) || str(payer.name);
  const route = await mayAsk(ctx, payer, transport, settings, String(member.id));
  const practice = prepared.request.usage === 'T' && transport !== 'simulator';
  const startedAt = now();
  // What is missing in the setup stops every check with this payer, not the member's: the person goes on by hand.
  const gaps = setupGaps(prepared.request); const first = gaps[0];
  if (first) throw byHand(`${payerName} can’t be asked electronically yet. ${gaps.map((g) => g.message).join(' ')}`, first.on === 'payer' ? { to: `/o/payer/${String(payer.id)}?edit=1&field=${first.field}`, label: 'Open the payer', may: 'payer.edit' } : { to: '/billing/setup/providers', label: 'Open the billing provider', may: 'billing_provider.edit' });
  const problems = validate270({ ...prepared.request, controlNumber: 1, referenceId: 'CHECK', at: startedAt });
  if (problems.length) throw badRequest(problems.join(' '));

  const typesKey = [...serviceTypes].sort().join(',');
  // The same question was answered a moment ago, for anybody here: that answer is shown, and the person may ask again on purpose.
  if (!input.force && !input.system && !input.serviceDateTo && settings.duplicateMinutes > 0) {
    const [recent] = await query<{ id: string }>(`select id from o_eligibility_check where agency_id = $1 and member_id = $2 and payer_id = $3 and service_date = $4 and service_type = $5 and deleted_at is null and test_check is not true and replaced_by_id is null and run_reason is distinct from 'medicare_number' and status = any($6::text[]) and run_at >= $7 and method = $8 order by run_at desc limit 1`,
      [ctx.agency.id, member.id, payer.id, serviceDate, serviceTypes.join(','), DEFINITIVE, new Date(now().getTime() - settings.duplicateMinutes * 60_000), transport]);
    if (recent) { const c = await getRecord(ctx, 'eligibility_check', recent.id, { system: true, audit: false }); return { check: c, summary: (c.summary as EligibilitySummary | null) ?? null, changes: (c.changes as EligibilityChange[] | null) ?? [], duplicate: true, taskId: str(c.task_id) || null }; }
  }
  const clientKey = Boolean(input.idempotencyKey);
  const key = clientKey ? `k:${String(input.idempotencyKey).slice(0, 120)}` : `a:${ctx.user.id}:${String(member.id)}:${String(payer.id)}:${serviceDate}:${typesKey}`;
  const base = {
    ...(input.leadId ? { lead_id: member.id } : { member_id: member.id }), payer_id: payer.id, coverage_id: coverage?.id ?? null, service_date: serviceDate, service_date_to: input.serviceDateTo && dateOnly(input.serviceDateTo) !== serviceDate ? dateOnly(input.serviceDateTo) : null, service_type: serviceTypes.join(','),
    status: 'pending', method: transport, test_check: practice, run_at: startedAt.toISOString(), ...(input.scheduledBy !== undefined ? { scheduled_by: input.scheduledBy ?? '', route_approved_by: route?.approved_by ?? null } : input.system && input.reason === 'monthly' ? {} : { run_by: ctx.user.id }),
    idempotency_key: key, batch_id: input.batchId ?? null, run_reason: input.reason ?? 'on_demand', subscriber_id_sent: prepared.subscriberId,
  };
  const claimed = input.resume ? { check: input.resume, duplicate: false } : await claim(ctx, key, clientKey, Boolean(input.force), () => createRecord(ctx, 'eligibility_check', base, { system: true }));
  if (claimed.duplicate) {
    const stored = claimed.check.summary as EligibilitySummary | null;
    return { check: claimed.check, summary: stored ?? null, changes: (claimed.check.changes as EligibilityChange[] | null) ?? [], duplicate: true, taskId: str(claimed.check.task_id) || null };
  }
  const check = claimed.check;

  // While the payer's system is down a new question waits its turn instead of being asked into silence (ELIG-064).
  if (!input.resume && !input.leadId && !input.force && await routeDown(ctx.agency.id, payer, check.id)) {
    const waiting = await updateRecord(ctx, 'eligibility_check', check.id, { status: 'queued', headline: `${payerName}’s system has not been answering. This check is waiting and runs by itself when it answers again.`, reject_fix: 'If it cannot wait, look the member up on the payer’s portal and record what it shows.' }, { system: true });
    return { check: waiting, summary: null, changes: [], duplicate: false, taskId: null };
  }

  const finish = async (patch: Row): Promise<RecordRow> => updateRecord(ctx, 'eligibility_check', check.id, { ...patch, duration_ms: now().getTime() - startedAt.getTime() }, { system: true });

  try {
    // A payer that takes one service type in an inquiry is asked once for each, the plan as a whole first (ELIG-045).
    const groups = payer.eligibility_one_type === true && serviceTypes.length > 1 ? [...new Set(serviceTypes)].sort((a, b) => Number(b === '30') - Number(a === '30')).map((c) => [c]) : [serviceTypes]; const reference = str(check.number) || check.id.slice(0, 20);
    const question = async (types: string[], n: number) => build270({ ...prepared.request, serviceTypeCodes: types, controlNumber: await nextControlNumber(ctx.agency.id), referenceId: n ? `${reference}-${n + 1}` : reference, at: startedAt });
    const built = await question(groups[0]!, 0);
    if (transport !== 'simulator') await waitTurn(ctx, payer, settings, deps);
    const ask = (way: Exclude<TransportName, 'manual'>, x12 = built.x12) => sendWithRetry(
      getTransport(way, deps),
      { x12, senderId: prepared.request.sender.id, receiverId: prepared.request.receiver.id, endpoint: str(payer.eligibility_endpoint) || null, credentialKey: str(payer.eligibility_credential_key) || null, externalPatientId: String(member.id), coreForm: str(payer.eligibility_core_form) === 'mime' ? 'mime' : 'soap', at: startedAt },
      {
        attempts: numberEnv('ELIGIBILITY_ATTEMPTS', input.background ? 4 : 3), baseDelayMs: numberEnv('ELIGIBILITY_RETRY_MS', input.background ? 2_000 : 1_000), maxDelayMs: input.background ? 30_000 : 8_000,
        timeoutMs: numberEnv('ELIGIBILITY_TIMEOUT_MS', settings.timeoutSeconds * 1000), sleep: deps.sleep,
        shouldRetryReply: (x12) => { try { const p = parseResponse(x12); return p.kind === '271' && summarize271(p).retryable; } catch { return false; } },
      },
    );
    let outcome = await ask(transport as Exclude<TransportName, 'manual'>); let used: TransportName = transport;
    // The second connection is for silence only. A payer that answered with a refusal has answered.
    const second = str(payer.eligibility_fallback); if (!outcome.response && ['network', 'timeout'].includes(outcome.error?.kind ?? '') && isTransportName(second) && !['manual', 'simulator', transport].includes(second as TransportName)) { const again = await ask(second as Exclude<TransportName, 'manual'>); used = second; outcome = { ...again, attempts: outcome.attempts + again.attempts }; }
    const sent = { method: used, request_x12: built.x12, attempts: outcome.attempts, trace_number: built.traceNumber };

    if (!outcome.response) {
      const failure = outcome.error ?? new TransportError('unreadable');
      if (failure.kind === 'sign_in' || failure.kind === 'not_set_up') await connectionProblem(ctx, String(payer.id), payerName, failure.userMessage); else await countFailures(ctx, payer, payerName);
      const saved = await finish({ ...sent, status: failure.kind === 'timeout' || failure.kind === 'payer_unavailable' || failure.kind === 'network' || failure.kind === 'too_many' ? 'payer_unavailable' : 'error', active: null, headline: failure.userMessage, reject_reason: failure.userMessage, reject_code: failure.kind, reject_fix: failure.retryable ? 'Try again in a few minutes, or check on the payer’s portal.' : 'Ask an administrator to check how this payer is connected.' });
      return { check: saved, summary: null, changes: [], duplicate: false, taskId: null };
    }

    // The other service types follow only when the payer knows the person. One without an answer is named on the check, and the answers that came stay.
    const more: MoreAnswer[] = [];
    if (groups.length > 1 && knowsPerson(outcome.response.x12)) for (const [i, types] of groups.slice(1).entries()) {
      const next = await question(types, i + 1); if (used !== 'simulator') await waitTurn(ctx, payer, settings, deps);
      const reply = await ask(used as Exclude<TransportName, 'manual'>, next.x12); sent.attempts += reply.attempts; sent.request_x12 += `\n${next.x12}`;
      more.push({ code: types[0]!, traceNumber: next.traceNumber, x12: reply.response?.x12 ?? null, why: reply.response ? '' : reply.error?.userMessage ?? 'The payer did not answer.' });
    }
    return await settle(ctx, check, { member, coverage, payer, serviceDate, settings, subscriberId: prepared.subscriberId, practice, traceNumber: built.traceNumber, leadId: input.leadId ?? null, more }, { x12: outcome.response.x12, reference: outcome.response.reference ?? null }, sent, finish);
  } catch (error) {
    // Never leave a check stuck on "Checking…".
    await finish({ status: 'error', headline: 'The check could not be completed.', reject_reason: error instanceof HttpError ? error.message : 'Something went wrong while checking. Please try again.' }).catch(() => undefined);
    throw error;
  }
}


/** What an answer belongs to: everything read before the question was asked. */
export interface Asked { member: Row; coverage: Row | null; payer: Row; serviceDate: string; settings: EligibilitySettings; subscriberId: string; practice: boolean; traceNumber: string; leadId: string | null; more?: MoreAnswer[] }
/** The answer about one more service type, from a payer that takes one in an inquiry. Without an answer, `why` says so. */
export interface MoreAnswer { code: string; traceNumber: string; x12: string | null; why: string }
const knowsPerson = (x12: string): boolean => { try { const p = parseResponse(x12); return p.kind === '271' && ['active', 'inactive', 'unknown'].includes(summarize271(p).status); } catch { return false; } };

/** Puts the answers about single service types into the first one, and names the types nobody answered. Each must be about the same question and the same person. */
function joinAnswers(first: Extract<ReturnType<typeof parseResponse>, { kind: '271' }>, asked: Asked): Array<{ code: string; label: string; why: string }> {
  const person = first.patient === 'dependent' && first.dependent ? first.dependent : first.subscriber; const missing: Array<{ code: string; label: string; why: string }> = []; if (!person) return missing;
  const have = new Set(person.benefits.map((b) => JSON.stringify(b)));
  for (const m of asked.more ?? []) {
    const no = (why: string) => { missing.push({ code: m.code, label: serviceTypeLabel(m.code), why }); }; if (m.x12 === null) { no(m.why); continue; }
    let p: ReturnType<typeof parseResponse>; try { p = parseResponse(m.x12); } catch { no('The payer’s reply could not be read.'); continue; }
    if (p.kind !== '271') { no('The payer rejected the request.'); continue; }
    const who = p.patient === 'dependent' && p.dependent ? p.dependent : p.subscriber; const traces = [...(p.subscriber?.traces ?? []), ...(p.dependent?.traces ?? [])].filter((t) => t.type === '2').map((t) => t.number);
    if (!who || !belongsTo(m.traceNumber, traces, identityDifferences(asked.member, asked.coverage, asked.subscriberId, p))) { no('The answer could not be matched to this member.'); continue; }
    if (!who.benefits.length) { no(p.rejections[0]?.meaning ?? 'The payer gave no details.'); continue; }
    for (const b of who.benefits) { const key = JSON.stringify(b); if (!have.has(key)) { have.add(key); person.benefits.push(b); } }
  }
  return missing;
}

/** Reads what came back, matches it to the question, records it and applies it. The same for an answer on the line and one in a file. */
export async function settle(ctx: Ctx, check: RecordRow, asked: Asked, reply: { x12: string; reference: string | null }, sent: Row, finish: (patch: Row) => Promise<RecordRow> = (patch) => updateRecord(ctx, 'eligibility_check', check.id, patch, { system: true })): Promise<RunResult> {
  const { member, coverage, payer, serviceDate, settings, practice } = asked;
  const payerName = str(payer.short_name) || str(payer.name);
  const raw = { ...sent, response_x12: [reply.x12, ...(asked.more ?? []).flatMap((m) => (m.x12 ? [m.x12] : []))].join('\n'), transport_reference: reply.reference };
  let parsed;
  try { parsed = parseResponse(reply.x12); } catch (error) {
    const saved = await finish({ ...raw, status: 'error', headline: 'The payer’s reply could not be read.', reject_reason: (error as Error).message, reject_fix: 'The reply is saved with this check. Check on the payer’s portal and tell SupportSync support.' });
    return { check: saved, summary: null, changes: [], duplicate: false, taskId: null };
  }
  if (parsed.kind !== '271') {
    const why = parsed.kind === '999' ? parsed.problems.join(' ') || 'The payer rejected the request as invalid.' : `${parsed.statusLabel}: ${parsed.note}.`;
    const saved = await finish({ ...raw, status: 'rejected', headline: 'The payer rejected the request and didn’t search for the member.', reject_reason: why.slice(0, 1000), reject_code: parsed.kind, reject_fix: 'Check the member ID and the payer’s connection details. If they are right, tell SupportSync support.', parsed });
    return { check: saved, summary: null, changes: [], duplicate: false, taskId: null };
  }

  const unanswered = joinAnswers(parsed, asked);
  const summary: EligibilitySummary = { ...summarize271(parsed), ...(unanswered.length ? { unanswered } : {}) };
  // A payer that says it is unavailable counts as no answer; any other answer proves the connection works again.
  if (summary.status === 'payer_unavailable') await countFailures(ctx, payer, payerName); else { const { closeTask } = await import('../clinical/common.js'); await closeTask(ctx, `eligibility_connection:${String(payer.id)}`); }
  const differences = identityDifferences(member, coverage, asked.subscriberId, parsed);
  const traces = [...(parsed.subscriber?.traces ?? []), ...(parsed.dependent?.traces ?? [])].filter((t) => t.type === '2').map((t) => t.number);
  if (!belongsTo(asked.traceNumber, traces, differences)) {
    const saved = await finish({ ...raw, status: 'unmatched', active: null, headline: 'The answer could not be matched to this member.', reject_reason: traces.length && !traces.includes(asked.traceNumber) ? 'The payer returned another trace number.' : 'The payer returned another person’s details.', reject_fix: 'Confirm the member’s details before using this response, then check again.', parsed });
    return { check: saved, summary: null, changes: [], duplicate: false, taskId: null };
  }
  const previous = asked.leadId ? null : await previousAnswer(ctx.agency.id, String(member.id), String(payer.id), check.id);
  const changes = compareResults(previous?.result ?? null, comparable(summary), asked.leadId ? [] : await coverageOnFile(ctx.agency.id, String(member.id), String(payer.id)));
  const first = summary.rejections[0];
  const other = [...summary.otherPayers.map((p) => p.name || p.insuranceType), ...(summary.medicare && !str(payer.type).startsWith('medicare') ? [`Medicare ${[summary.medicare.partA ? 'Part A' : '', summary.medicare.partB ? 'Part B' : ''].filter(Boolean).join(' and ')}`.trim()] : [])];
  let saved = await finish({
    ...raw, status: summary.status, active: summary.active, headline: summary.headline, plan_name: summary.planName || null, managed_care_plan: summary.managedCarePlan || null,
    coverage_start: summary.coverageStart, coverage_end: summary.coverageEnd, aid_code: summary.aidCode || null, county_code: summary.countyCode || null, share_of_cost: summary.shareOfCost,
    pcp: summary.primaryCareProvider || null, other_coverage: [...new Set(other)].join('; ') || null, medicare: Boolean(summary.medicare),
    trace_number: summary.traceNumber || asked.traceNumber, reject_reason: first ? first.meaning : null, reject_code: first?.code ?? null, reject_fix: first?.fix ?? null,
    benefits: (parsed.patient === 'dependent' ? parsed.dependent : parsed.subscriber)?.benefits ?? [], parsed, summary,
    previous_check_id: previous?.id ?? null, changes, has_changes: changes.length > 0, change_summary: changes.map((c) => c.message).join(' ').slice(0, 2000) || null,
  });

  let taskId: string | null = null;
  // What a person recorded while this question waited stands: the late answer is kept in the history only.
  const [byHandSince] = await query(`select 1 from o_eligibility_check where agency_id = $1 and member_id = $2 and payer_id = $3 and method like 'manual%' and run_at > $4 and deleted_at is null limit 1`, [ctx.agency.id, member.id, payer.id, check.run_at]);
  // A test message proves the connection, not the coverage: it verifies nothing and asks nobody for anything (ELIG-030).
  if (!practice && !asked.leadId && !byHandSince) try {
    taskId = await applyAnswer(ctx, member, coverage, payer, { check: saved, status: summary.status, summary, changes, differences, source: 'payer', serviceDate, fallbackAssigneeId: settings.fallbackAssigneeId });
    if (taskId) saved = await updateRecord(ctx, 'eligibility_check', saved.id, { task_id: taskId }, { system: true });
  } catch (error) { console.error('The eligibility answer could not be applied', (error as Error).message); }
  return { check: saved, summary, changes, duplicate: false, taskId };
}

/** The checks made while the person was a lead become the member's, and the last answer fills in the coverage as if it had come today. */
export async function carryLeadChecks(ctx: Ctx, leadId: string, memberId: string): Promise<void> {
  const closed: string[] = [];
  // The checks of a restricted lead stop being restricted here: from now on they are about the member, and the lead they came from is not named.
  const { setTags } = await import('../security/sensitive-records.js');
  for (const c of await openTags('inherit', () => query<{ id: string }>(`select id from o_eligibility_check where agency_id = $1 and lead_id = $2 and member_id is null and sensitive_tags is not null`, [ctx.agency.id, leadId]))) { await setTags(ctx, 'eligibility_check', c.id, []); await query(`update o_eligibility_check set member_id = $3, lead_id = null where agency_id = $1 and id = $2`, [ctx.agency.id, c.id, memberId]); closed.push(c.id); }
  const checks = await query<Row>(`update o_eligibility_check set member_id = $3 where agency_id = $1 and (lead_id = $2 and member_id is null or id = any($4::uuid[])) and deleted_at is null returning *`, [ctx.agency.id, leadId, memberId, closed]);
  const last = checks.filter((c) => DEFINITIVE.includes(str(c.status)) && c.test_check !== true).sort(currentFirst(agencyToday(ctx)))[0]; if (!last) return;
  const [member, payer] = await Promise.all([rawRecord('o_member', ctx.agency.id, memberId), rawRecord('o_payer', ctx.agency.id, String(last.payer_id))]);
  const coverage = await openCoverage(ctx, memberId, String(last.payer_id), dateOnly(last.service_date) ?? agencyToday(ctx));
  if (!member || !payer) return;
  await applyAnswer(ctx, member, coverage ?? null, payer, { check: last as unknown as RecordRow, status: str(last.status), summary: last.summary as never, changes: [], differences: [], source: 'payer', serviceDate: dateOnly(last.service_date), fallbackAssigneeId: eligibilitySettings(ctx).fallbackAssigneeId });
}
/** The order of `currentSql` for checks already read: a day still to come last, then the newest date of service, then the newest run. */
const currentFirst = (today: string) => (a: Row, b: Row): number => {
  const day = (c: Row): string => dateOnly(c.service_date) || today; const at = (c: Row): string => (day(c) > today ? day(c) : [dateOnly(c.service_date_to) || day(c), today].sort()[0]!);
  return Number(day(a) > today) - Number(day(b) > today) || at(b).localeCompare(at(a)) || new Date(String(b.run_at)).getTime() - new Date(String(a.run_at)).getTime();
};
const alertAfter = (payer: Row): number => Number(payer.eligibility_alert_after) || 5;
/** The last checks of this payer, up to its limit, all went unanswered. */
async function routeDown(agencyId: string, payer: Row, exceptId: string): Promise<boolean> {
  const limit = alertAfter(payer);
  const rows = await query<{ status: string }>(`select status from o_eligibility_check where agency_id = $1 and payer_id = $2 and id <> $3 and deleted_at is null and method not like 'manual%' and method <> 'batch_file' and status not in ('pending', 'queued') order by run_at desc limit $4`, [agencyId, payer.id, exceptId, limit]);
  return rows.length === limit && rows.every((r) => ['payer_unavailable', 'error'].includes(r.status));
}

/** Asks the questions that waited for a payer, oldest first. The first one that still gets no answer stops the run for that payer. */
export async function runQueuedChecks(deps: ServiceDeps = {}, options: { agencyIds?: string[] } = {}): Promise<number> {
  const rows = await query<{ id: string; agency_id: string; payer_id: string }>(`select id, agency_id, payer_id from o_eligibility_check where status = 'queued' and deleted_at is null and ($1::uuid[] is null or agency_id = any($1::uuid[])) order by run_at limit 500`, [options.agencyIds ?? null]);
  const stopped = new Set<string>(); let answered = 0;
  for (const row of rows) {
    const key = `${row.agency_id}:${row.payer_id}`; if (stopped.has(key)) continue;
    await inAgency(row.agency_id, async () => {
      const ctx = await systemContext(row.agency_id); if (!ctx || !jobMayRun(ctx.agency, 'eligibility')) return;
      const check = await getRecord(ctx, 'eligibility_check', row.id, { system: true, audit: false });
      let result: RunResult;
      try {
        result = await runCheck(ctx, { memberId: str(check.member_id), payerId: str(check.payer_id), coverageId: str(check.coverage_id) || null, serviceDate: dateOnly(check.service_date), serviceTypes: str(check.service_type).split(',').filter(Boolean), resume: check, system: true, background: true }, deps);
      } catch (error) {
        await updateRecord(ctx, 'eligibility_check', check.id, { status: 'error', headline: 'The check that was waiting could not be run.', reject_reason: error instanceof HttpError ? error.message : 'Something went wrong while checking.' }, { system: true });
        return;
      }
      if (['payer_unavailable', 'error'].includes(str(result.check.status))) {
        stopped.add(key);
        await updateRecord(ctx, 'eligibility_check', check.id, { status: 'queued', headline: 'The payer’s system still does not answer. This check is waiting.' }, { system: true });
        return;
      }
      answered += 1;
      const { noteAnswer, refresh } = await import('./batch-files.js'); await noteAnswer(ctx, result.check); if (check.batch_id) await refresh(ctx, str(check.batch_id));
    });
  }
  return answered;
}

/** Failures in a row, whoever asked: from the payer's own limit on an administrator hears of it (ELIG-033). */
async function countFailures(ctx: Ctx, payer: Row, payerName: string): Promise<void> {
  const limit = alertAfter(payer); const rows = await query<{ status: string }>(`select status from o_eligibility_check where agency_id = $1 and payer_id = $2 and deleted_at is null and method not like 'manual%' and status not in ('pending', 'queued') order by run_at desc nulls last limit $3`, [ctx.agency.id, payer.id, limit - 1]);
  if (rows.length === limit - 1 && rows.every((r) => ['payer_unavailable', 'error'].includes(r.status))) await connectionProblem(ctx, String(payer.id), payerName, `${count(limit, 'check')} consecutive checks got no response.`);
}
/** The connection is broken, not the member's coverage: an administrator hears of it once, until a payer answers again. */
async function connectionProblem(ctx: Ctx, payerId: string, payerName: string, why: string): Promise<void> {
  try {
    const { createTask } = await import('../clinical/common.js'); const [admin] = await holdersOf(ctx.agency.id, 'agency_admin');
    if (admin) await createTask(ctx, { subject: `Fix the eligibility connection to ${payerName}`, description: why, assignee_id: admin.user_id, due_date: todayIn(ctx.agency.timezone), priority: 'high', source: 'Eligibility', source_key: `eligibility_connection:${payerId}` });
  } catch (error) { console.error('Couldn’t send the alert about the connection problem', error); }
}

/** Staff looked the member up on the payer's portal (or by phone) and record what they saw. */
export interface ManualInput {
  memberId: string; coverageId?: string | null; payerId?: string | null; serviceDate?: string | null;
  result: 'active' | 'inactive' | 'not_found';
  planName?: string | null; coverageStart?: string | null; coverageEnd?: string | null; aidCode?: string | null; countyCode?: string | null; shareOfCost?: number | null;
  primaryCareProvider?: string | null; otherCoverage?: string | null; managedCarePlan?: string | null; medicare?: boolean | null;
  /** What was looked at and what it said. Required: this is the evidence. */
  evidenceNote: string;
  /** Where the screenshot or saved page is kept (a document ID or link). */
  evidenceReference?: string | null;
  source?: 'portal' | 'phone' | 'state_line' | 'letter' | 'plan_file' | 'other';
  /** A screenshot or letter uploaded on the member, and the day it was looked at (today when left out). */
  evidenceDocumentId?: string | null; checkedOn?: string | null;
  /** The check this one corrects, and why. The first one stays as it was. */
  correctsId?: string | null; correctionReason?: string | null;
}

export async function recordManualCheck(ctx: Ctx, input: ManualInput): Promise<RunResult> {
  const prepared = await prepare(ctx, { memberId: input.memberId, coverageId: input.coverageId, payerId: input.payerId, serviceDate: input.serviceDate });
  const { member, coverage, payer } = prepared;
  if (!input.evidenceNote?.trim()) throw badRequest('What you checked and the result are required.');
  if (input.coverageStart && input.coverageEnd && input.coverageEnd < input.coverageStart) throw badRequest('Coverage cannot end before it starts.');
  const checkedOn = input.checkedOn ?? todayIn(ctx.agency.timezone); if (!isRealDate(checkedOn)) throw badRequest('Enter a valid date checked.'); if (checkedOn > todayIn(ctx.agency.timezone)) throw badRequest('The date checked cannot be in the future.');
  if (input.evidenceDocumentId) { const { getDocument } = await import('../documents/files.js'); await getDocument(ctx, input.evidenceDocumentId, { viaRecord: true }); if (!(await query(`select 1 from doc_link where document_id = $1 and object = 'member' and record_id = $2`, [input.evidenceDocumentId, member.id])).length) throw badRequest('Upload the file on this member.'); }
  const wrong = input.correctsId ? await getRecord(ctx, 'eligibility_check', input.correctsId, { audit: false }) : null;
  if (wrong) { if (wrong.member_id !== member.id || wrong.payer_id !== payer.id) throw badRequest('A correction must be for the same member and payer.'); if (!str(wrong.method).startsWith('manual')) throw badRequest('Only a check recorded manually can be corrected. Run the check again instead.'); if (wrong.replaced_by_id) throw badRequest('This check was already corrected.'); if (!input.correctionReason?.trim()) throw badRequest('Reason for the correction is required.'); }
  const active = input.result === 'active';
  const summaryLike: ComparableResult = {
    status: input.result, planName: str(input.planName), coverageEnd: input.coverageEnd ?? null, aidCode: str(input.aidCode).toUpperCase(), shareOfCost: input.shareOfCost ?? null,
    managedCarePlan: str(input.managedCarePlan), primaryCareProvider: str(input.primaryCareProvider),
    otherPayers: str(input.otherCoverage) ? str(input.otherCoverage).split(/[;\n]+/).map((name) => ({ name: name.trim(), id: '', rank: '', insuranceType: '', policyNumber: '', groupNumber: '', from: null, to: null, notes: [] })).filter((p) => p.name) : [],
    medicare: input.medicare ? { partA: true, partB: true, partAStart: null, partBStart: null, advantagePlan: '' } : null,
  };
  const headline = active ? `Coverage is active${summaryLike.planName ? ` with ${summaryLike.planName}` : ''} (checked manually).` : input.result === 'inactive' ? 'Coverage isn’t active on this date (checked manually).' : 'Member not found (checked manually).';
  let check = await createRecord(ctx, 'eligibility_check', {
    member_id: member.id, payer_id: payer.id, coverage_id: coverage?.id ?? null, service_date: prepared.serviceDate, service_type: '30', status: input.result, active: active ? true : input.result === 'inactive' ? false : null,
    method: `manual_${input.source ?? 'portal'}`, run_by: ctx.user.id, run_at: checkedOn === todayIn(ctx.agency.timezone) ? now().toISOString() : `${checkedOn}T20:00:00.000Z`, evidence_document_id: input.evidenceDocumentId ?? null, corrects_id: wrong?.id ?? null, correction_reason: wrong ? input.correctionReason!.trim() : null, headline, plan_name: summaryLike.planName || null, managed_care_plan: summaryLike.managedCarePlan || null,
    coverage_start: input.coverageStart ?? null, coverage_end: input.coverageEnd ?? null, aid_code: summaryLike.aidCode || null, county_code: str(input.countyCode) || null, share_of_cost: input.shareOfCost ?? null,
    pcp: summaryLike.primaryCareProvider || null, other_coverage: str(input.otherCoverage) || null, medicare: Boolean(input.medicare), evidence_note: input.evidenceNote.trim(), evidence_reference: str(input.evidenceReference) || null,
    summary: { ...summaryLike, headline, manual: true }, run_reason: 'manual', attempts: 0,
  }, { system: true });

  // The corrected check keeps its words and its result, and proves nothing any more: every reader of coverage asks for "active".
  if (wrong) { await updateRecord(ctx, 'eligibility_check', wrong.id, { replaced_by_id: check.id, active: null }, { system: true, reason: input.correctionReason!.trim() }); await takeBack(ctx, wrong, input.correctionReason!.trim()); }
  const previous = await previousAnswer(ctx.agency.id, String(member.id), String(payer.id), check.id);
  const changes = compareResults(previous?.result ?? null, summaryLike, await coverageOnFile(ctx.agency.id, String(member.id), String(payer.id)));
  check = await updateRecord(ctx, 'eligibility_check', check.id, { previous_check_id: previous?.id ?? null, changes, has_changes: changes.length > 0, change_summary: changes.map((c) => c.message).join(' ').slice(0, 2000) || null }, { system: true });
  let taskId: string | null = null;
  try {
    taskId = await applyAnswer(ctx, member, coverage, payer, { check, status: input.result, summary: summaryLike, changes, differences: [], source: 'portal', serviceDate: prepared.serviceDate, fallbackAssigneeId: prepared.settings.fallbackAssigneeId });
    if (taskId) check = await updateRecord(ctx, 'eligibility_check', check.id, { task_id: taskId }, { system: true });
  } catch (error) { console.error('The eligibility answer could not be applied', error); }
  return { check, summary: null, changes, duplicate: false, taskId };
}

// ---------- Batches ----------

export interface BatchItem {
  member_id: string; member_name: string;
  /** waiting: in a batch file that has gone to the payer, or is about to. */
  state: 'queued' | 'waiting' | 'done' | 'skipped' | 'failed';
  check_id: string | null; result: string | null; result_label: string | null; message: string | null; changed: boolean;
  /** For a member asked by file: the file, and the number of the question in it. */
  file_id?: string; st?: string;
}

export interface BatchInput {
  kind: 'members' | 'appointments' | 'unverified' | 'monthly';
  memberIds?: string[];
  /** appointments: look this many days ahead. unverified: not checked in this many days. */
  days?: number;
  payerId?: string | null;
  serviceDate?: string | null;
  serviceTypes?: string[] | null;
  title?: string | null;
  /** 'live': ask one at a time even where the payer takes batch files. */
  way?: 'file' | 'live' | null;
  /** monthly only: the month (YYYY-MM) this run is for. Defaults to the current month. */
  month?: string | null;
}

const MAX_BATCH = 5000;

/** The record type that holds appointments, once the scheduling module is installed. */
function appointmentSource(): { table: string; statusField: boolean } | null {
  for (const key of ['calendar_event', 'appointment']) {
    const def = getObject(key);
    if (def && def.fields.some((f) => f.key === 'member_id') && def.fields.some((f) => f.key === 'start_at')) return { table: `o_${key}`, statusField: def.fields.some((f) => f.key === 'status') };
  }
  return null;
}

async function chooseMembers(ctx: Ctx, input: BatchInput, settings: EligibilitySettings, system: boolean): Promise<{ ids: string[]; criteria: Row }> {
  const today = todayIn(ctx.agency.timezone);
  let ids: string[] = [];
  let criteria: Row = { kind: input.kind };
  if (input.kind === 'members') {
    ids = [...new Set((input.memberIds ?? []).filter(isUuid))];
    if (!ids.length) throw badRequest('Choose at least one member.');
  } else if (input.kind === 'appointments') {
    const source = appointmentSource();
    if (!source) throw badRequest('Appointment scheduling isn’t set up. Select members instead.');
    const days = Math.min(Math.max(1, Math.floor(input.days ?? 1)), 60);
    const rows = await query<{ member_id: string }>(
      `select distinct member_id from ${source.table} where agency_id = $1 and deleted_at is null and member_id is not null and start_at >= $2 and start_at < $3 ${source.statusField ? `and coalesce(status, '') not in ('cancelled', 'canceled', 'no_show')` : ''}`,
      [ctx.agency.id, now(), new Date(now().getTime() + days * 86_400_000)],
    );
    ids = rows.map((r) => r.member_id);
    criteria = { ...criteria, days };
  } else {
    const days = input.kind === 'monthly' ? null : Math.min(Math.max(1, Math.floor(input.days ?? settings.recheckDays)), 365);
    const params: unknown[] = [ctx.agency.id, addDays(today, -31)];
    let where = '';
    if (days !== null) { params.push(addDays(today, -days)); where += ` and (c.last_verified_on is null or c.last_verified_on < $${params.length}::date)`; }
    if (input.payerId) { params.push(input.payerId); where += ` and c.payer_id = $${params.length}`; }
    const rows = await query<{ id: string }>(
      `select distinct c.member_id as id from o_coverage c where c.agency_id = $1 and ${coverageInUseSql('c', '$2::date')} ${where}`,
      params,
    );
    ids = rows.map((r) => r.id);
    criteria = { ...criteria, ...(days !== null ? { days } : { month: input.month ?? today.slice(0, 7) }) };
  }
  if (ids.length > MAX_BATCH) throw badRequest(`${count(ids.length, 'member')} selected. A batch can include up to ${MAX_BATCH}; filter by payer.`);
  if (!ids.length) return { ids, criteria };
  const rows = await query<{ id: string; name: string }>(
    `select id, concat_ws(', ', last_name, first_name) as name from o_member where agency_id = $1 and deleted_at is null and id = any($2::uuid[]) order by last_name, first_name`,
    [ctx.agency.id, ids],
  );
  let allowed = rows;
  // Keep only members this person may see (roles limited to their own or their team's members).
  if (!system && reachOf(ctx, 'member') !== 'all') {
    const visible = await listRecords(ctx, 'member', { pageSize: 10_000 });
    const seen = new Set(visible.records.map((r) => r.id));
    allowed = rows.filter((r) => seen.has(r.id));
  }
  return { ids: allowed.map((r) => r.id), criteria: { ...criteria, names: Object.fromEntries(allowed.map((r) => [r.id, r.name])) } };
}

const running = new Set<string>();

/** Active members with no coverage in force: a run cannot ask about them, so it says so (ELIG-105). */
async function uncovered(ctx: Ctx, ids: string[]): Promise<Array<{ id: string; name: string }>> {
  return query<{ id: string; name: string }>(`select m.id, concat_ws(', ', m.last_name, m.first_name) as name from o_member m where m.agency_id = $1 and m.deleted_at is null and m.status = 'active' and not (m.id = any($2::uuid[])) and exists (select 1 from o_episode e where e.member_id = m.id and e.deleted_at is null and coalesce(e.stage, '') <> 'closed')
      and not exists (select 1 from o_coverage c where c.member_id = m.id and c.deleted_at is null and coalesce(c.status, 'active') = 'active' and (c.end_date is null or c.end_date >= $3::date)) order by m.last_name, m.first_name limit 500`, [ctx.agency.id, ids, todayIn(ctx.agency.timezone)]);
}
/** A run nobody started by hand tells the administrators and billing when members are left without an answer. */
async function tellAboutRun(ctx: Ctx, batch: Row, items: BatchItem[]): Promise<void> {
  const open = items.filter((i) => i.state === 'failed').length; if (!open || !(batch.criteria as Row | null)?.automatic) return;
  const { notifyUsers } = await import('../scheduling/notify.js'); const who = await holdersOf(ctx.agency.id, ['agency_admin', 'billing_specialist', 'billing_manager']);
  await notifyUsers(ctx.agency.id, who.map((x) => x.user_id), { kind: 'eligibility', event: 'eligibility.change', title: `Eligibility run ${str(batch.number)}: ${count(open, 'member')} without an answer`, body: 'Open it to retry.', link: `/eligibility?tab=batches&batch=${str(batch.id)}` });
}
/** Whether a payer may be asked at this hour. */
const askable = (s: EligibilitySettings, zone: string, at: Date): boolean => { if (s.askFrom === null && s.askTo === null) return true; const h = hourIn(zone, at); const from = s.askFrom ?? 0; const to = s.askTo ?? 24; return from < to ? h >= from && h < to : h >= from || h < to; };

export async function createBatch(ctx: Ctx, input: BatchInput, options: { system?: boolean; start?: boolean } = {}, deps: ServiceDeps = {}): Promise<RecordRow> {
  const settings = eligibilitySettings(ctx);
  const serviceDate = input.serviceDate ? dateOnly(input.serviceDate) : todayIn(ctx.agency.timezone);
  if (!isRealDate(serviceDate)) throw badRequest('Enter a valid date of service.');
  if (input.payerId && !isUuid(input.payerId)) throw badRequest('Choose a payer.');
  const { ids, criteria } = await chooseMembers(ctx, input, settings, Boolean(options.system));
  if (!ids.length) throw badRequest(input.kind === 'unverified' ? 'All members were checked recently.' : input.kind === 'appointments' ? 'No members have appointments in that period.' : 'No members to check.');
  const names = (criteria.names ?? {}) as Record<string, string>;
  delete criteria.names;
  if (input.way === 'live') criteria.way = 'live';
  const items: BatchItem[] = ids.map((id) => ({ member_id: id, member_name: names[id] ?? '', state: 'queued', check_id: null, result: null, result_label: null, message: null, changed: false }));
  const left: BatchItem[] = ['monthly', 'unverified'].includes(input.kind) && !input.payerId && (options.system || reachOf(ctx, 'member') === 'all') ? (await uncovered(ctx, ids)).map((m) => ({ member_id: m.id, member_name: m.name, state: 'skipped', check_id: null, result: null, result_label: null, message: 'No coverage on file', changed: false })) : []; items.push(...left);
  const titles: Record<BatchInput['kind'], string> = {
    members: `${ids.length} chosen member${ids.length === 1 ? '' : 's'}`, appointments: `Appointments in the next ${String(criteria.days)} day${criteria.days === 1 ? '' : 's'}`,
    unverified: `Not checked in ${count(String(criteria.days), 'day')}`, monthly: `Monthly re-check for ${String(criteria.month)}`,
  };
  const batch = await createRecord(ctx, 'eligibility_batch', {
    title: str(input.title) || titles[input.kind], kind: input.kind, status: 'queued', service_date: serviceDate, service_type: (input.serviceTypes?.length ? input.serviceTypes : settings.defaultServiceTypes).join(','),
    payer_id: input.payerId ?? null, criteria: { ...criteria, ...(options.system ? { automatic: true } : {}) }, total: items.length, done: left.length, active_count: 0, inactive_count: 0, not_found_count: 0, failed_count: 0, skipped_count: left.length, changed_count: 0, items,
    ...(options.system && input.kind === 'monthly' ? {} : { requested_by: ctx.user.id }),
  }, { system: true });
  if (options.start !== false) setImmediate(() => inBackground(processBatch(ctx, batch.id, deps)));
  return batch;
}

/** Works through a batch a few members at a time. Safe to call again after a restart: finished members are skipped. */
export async function processBatch(ctx: Ctx, batchId: string, deps: ServiceDeps = {}): Promise<void> {
  if (running.has(batchId)) return;
  running.add(batchId);
  try {
    const batch = await rawRecord('o_eligibility_batch', ctx.agency.id, batchId);
    if (!batch || !['queued', 'running'].includes(str(batch.status))) return;
    if (str(batch.status) === 'queued') await updateRecord(ctx, 'eligibility_batch', batchId, { status: 'running', started_at: now().toISOString() }, { system: true });
    const items = (batch.items ?? []) as BatchItem[];
    const serviceTypes = str(batch.service_type).split(',').filter(Boolean);
    const monthly = str(batch.kind) === 'monthly';
    let cancelled = false; let paused = false; const settings = eligibilitySettings(ctx);
    let cursor = 0;

    // Members whose payer takes batch files go in a file; the rest are asked one at a time.
    const { sendByFile } = await import('./batch-files.js');
    await sendByFile(ctx, batch, items, deps);
    const worker = async () => {
      while (!cancelled) {
        const index = cursor; cursor += 1;
        const item = items[index];
        if (!item) return;
        if (item.state !== 'queued') continue;
        // Outside the hours in which payers may be asked the rest waits; the hourly job takes it up again.
        if (paused || !askable(settings, ctx.agency.timezone, now())) { paused = true; return; }
        const state = await query<{ status: string }>(`select status from o_eligibility_batch where id = $1 and agency_id = $2`, [batchId, ctx.agency.id]);
        if (state[0]?.status !== 'running') { cancelled = true; return; }
        const next: BatchItem = { ...item };
        const counts = { active: 0, inactive: 0, not_found: 0, failed: 0, skipped: 0, changed: 0 };
        try {
          const result = await runCheck(ctx, {
            memberId: item.member_id, payerId: str(batch.payer_id) || null, serviceDate: dateOnly(batch.service_date), serviceTypes, batchId, system: true, background: true,
            reason: monthly ? 'monthly' : 'batch', ...((batch.criteria as Row | null)?.automatic ? { scheduledBy: settings.scheduleApprovedBy } : {}), idempotencyKey: `batch:${batchId}:${item.member_id}`,
          }, deps);
          const status = str(result.check.status);
          next.check_id = result.check.id; next.result = status; next.result_label = statusLabels[status] ?? status; next.message = str(result.check.headline) || null; next.changed = result.changes.length > 0;
          next.state = DEFINITIVE.includes(status) ? 'done' : status === 'queued' ? 'waiting' : 'failed';
          if (status === 'active') counts.active = 1; else if (status === 'inactive') counts.inactive = 1; else if (status === 'not_found') counts.not_found = 1; else if (status !== 'queued') counts.failed = 1;
          if (next.changed) counts.changed = 1;
        } catch (error) {
          const manual = error instanceof HttpError && error.code === 'manual_check';
          const expected = error instanceof HttpError && error.statusCode < 500;
          next.state = expected ? 'skipped' : 'failed';
          next.message = expected ? (manual && !(error as { details?: unknown }).details ? 'No electronic check for this payer.' : (error as Error).message) : 'Couldn’t check this member.';
          if (expected) counts.skipped = 1; else { counts.failed = 1; console.error('Eligibility batch item failed', batchId, error); }
        }
        items[index] = next;
        await query(
          `update o_eligibility_batch set items = jsonb_set(items, $3::text[], $4::jsonb), done = coalesce(done, 0) + 1, active_count = coalesce(active_count, 0) + $5, inactive_count = coalesce(inactive_count, 0) + $6,
                  not_found_count = coalesce(not_found_count, 0) + $7, failed_count = coalesce(failed_count, 0) + $8, skipped_count = coalesce(skipped_count, 0) + $9, changed_count = coalesce(changed_count, 0) + $10, updated_at = $11
            where id = $1 and agency_id = $2`,
          [batchId, ctx.agency.id, [String(index)], JSON.stringify(next), counts.active, counts.inactive, counts.not_found, counts.failed, counts.skipped, counts.changed, now()],
        );
      }
    };
    const concurrency = Math.min(Math.max(1, Math.floor(numberEnv('ELIGIBILITY_BATCH_CONCURRENCY', 3))), 8);
    await Promise.all(Array.from({ length: concurrency }, worker));
    if (cancelled || paused) return;
    if (items.some((i) => i.file_id) || (await query(`select 1 from o_eligibility_batch b, jsonb_array_elements(b.items) i where b.id = $1 and b.agency_id = $2 and i->>'state' = 'waiting' limit 1`, [batchId, ctx.agency.id])).length) { const { refresh } = await import('./batch-files.js'); await refresh(ctx, batchId); const [after] = await query<{ items: BatchItem[]; status: string }>(`select items, status from o_eligibility_batch where id = $1 and agency_id = $2`, [batchId, ctx.agency.id]); if (after && !['queued', 'running'].includes(after.status) && !after.items.some((i) => i.state === 'waiting')) await tellAboutRun(ctx, batch, after.items); return; }
    const problems = items.some((i) => i.state === 'failed' || i.state === 'skipped');
    await updateRecord(ctx, 'eligibility_batch', batchId, { status: problems ? 'completed_with_problems' : 'completed', finished_at: now().toISOString() }, { system: true });
    await tellAboutRun(ctx, batch, items);
  } catch (error) {
    console.error('Eligibility batch stopped', batchId, error);
  } finally {
    running.delete(batchId);
  }
}

/** Where a batch stands while files are with a payer. */
export const FILE_STATES = ['built', 'sent', 'envelope_acknowledged', 'format_accepted', 'partly_answered', 'answer_overdue'];
export async function cancelBatch(ctx: Ctx, batchId: string): Promise<RecordRow> {
  const batch = await getRecord(ctx, 'eligibility_batch', batchId);
  if (!['queued', 'running', ...FILE_STATES].includes(str(batch.status))) throw badRequest('This batch has already finished.');
  const { cancelFiles } = await import('./batch-files.js'); await cancelFiles(ctx, batchId);
  return updateRecord(ctx, 'eligibility_batch', batchId, { status: 'cancelled', finished_at: now().toISOString() }, { system: true });
}

/** Puts the members that could not be checked back in the queue and runs them again. */
export async function retryBatch(ctx: Ctx, batchId: string, deps: ServiceDeps = {}): Promise<RecordRow> {
  const batch = await getRecord(ctx, 'eligibility_batch', batchId);
  if (['queued', 'running'].includes(str(batch.status))) throw badRequest('This batch is still running.');
  const items = ((batch.items ?? []) as BatchItem[]).map((i) => (i.state === 'failed' ? { ...i, state: 'queued' as const, message: null, file_id: undefined, st: undefined } : i));
  const again = items.filter((i) => i.state === 'queued').length;
  if (!again) throw badRequest('No failed checks to retry in this batch.');
  // A new key per retry, so the earlier failed check is not handed back as a duplicate.
  const saved = await updateRecord(ctx, 'eligibility_batch', batchId, { status: 'running', items, done: items.length - again, failed_count: 0, finished_at: null }, { system: true });
  await query(`update o_eligibility_check set idempotency_key = idempotency_key || ':retried:' || $3 where agency_id = $1 and batch_id = $2 and status not in ('active', 'inactive', 'not_found')`, [ctx.agency.id, batchId, String(now().getTime())]);
  setImmediate(() => inBackground(processBatch(ctx, batchId, deps)));
  return saved;
}

// ---------- Jobs ----------

/** A context for work the system does by itself, attributed to an agency administrator. */
export async function systemContext(agencyId: string, preferredUserId?: string | null): Promise<Ctx | null> {
  const rows = await query<Row>(
    `select m.id as m_id, m.user_id, m.role_id, m.team_id, u.name, u.email, r.key as r_key, r.name as r_name, row_to_json(a) as agency
       from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id join agency a on a.id = m.agency_id
      where m.agency_id = $1 and m.status = 'active' and a.status <> 'suspended'
      order by (m.user_id = $2) desc, (coalesce(r.based_on, r.key) = 'agency_admin') desc, m.created_at asc limit 1`,
    [agencyId, preferredUserId ?? ''],
  );
  const row = rows[0];
  if (!row) return null;
  const mine = row.user_id === preferredUserId;
  return {
    user: { id: String(row.user_id), name: mine ? String(row.name) : 'SupportSync (automatic)', email: String(row.email) },
    agency: row.agency as Ctx['agency'], membership: { id: String(row.m_id), role_id: String(row.role_id), team_id: (row.team_id as string | null) ?? null, title: null, credentials: null, preferences: {} },
    role: { id: String(row.role_id), key: String(row.r_key), name: String(row.r_name), record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'system', userAgent: 'eligibility-job',
  };
}

/** Picks up batches that were cut short by a restart. */
export async function resumeBatches(deps: ServiceDeps = {}): Promise<number> {
  const rows = await query<{ id: string; agency_id: string; requested_by: string | null }>(`select id, agency_id, requested_by from o_eligibility_batch where status in ('queued', 'running') and deleted_at is null`);
  for (const row of rows) await inAgency(row.agency_id, async () => {
    const ctx = await systemContext(row.agency_id, row.requested_by);
    if (ctx) inBackground(processBatch(ctx, row.id, deps));
  });
  return rows.length;
}

/**
 * Medi-Cal eligibility is decided month by month, so every active member is checked again at the
 * day of the month the agency chose, in its own time zone. One batch per agency per month.
 */
/** `options.agencyIds` limits the run, and `options.start: false` leaves the batches for the caller to process (tests). */
export async function runMonthlyRecheck(at: Date = now(), deps: ServiceDeps = {}, options: { agencyIds?: string[]; start?: boolean } = {}): Promise<string[]> {
  const started: string[] = [];
  const agencies = await query<{ id: string; timezone: string }>(`select id, timezone from agency where ${moduleOn('id', 'eligibility')} and ($1::uuid[] is null or id = any($1::uuid[]))`, [options.agencyIds ?? null]);
  for (const agency of agencies) await inAgency(agency.id, async () => {
    try {
      const today = todayIn(agency.timezone, at);
      const month = today.slice(0, 7);
      const exists = await query(`select 1 from o_eligibility_batch where agency_id = $1 and kind = 'monthly' and criteria->>'month' = $2 and deleted_at is null limit 1`, [agency.id, month]);
      if (exists.length) return;
      const ctx = await systemContext(agency.id);
      if (!ctx) return; const s = eligibilitySettings(ctx); const dayNow = Number(today.slice(8, 10));
      // Three days to start in, should the server be down on the first; never before the chosen hour.
      if (!s.monthlyRecheck || dayNow < s.monthlyDay || dayNow > s.monthlyDay + 2 || (dayNow === s.monthlyDay && hourIn(agency.timezone, at) < s.runHour)) return;
      const batch = await createBatch(ctx, { kind: 'monthly', serviceDate: today, month }, { system: true, ...(options.start === false ? { start: false } : {}) }, deps);
      started.push(batch.id);
    } catch (error) {
      // "No members to check" is normal for a new agency.
      if (!(error instanceof HttpError && error.statusCode === 400)) console.error('Monthly eligibility re-check failed for agency', agency.id, error);
    }
  });
  return started;
}

export async function askForStaleRechecks(at: Date = now(), options: { agencyIds?: string[] } = {}): Promise<number> {
  let made = 0;
  const agencies = await query<{ id: string; timezone: string }>(`select id, timezone from agency where ${moduleOn('id', 'eligibility')} and ($1::uuid[] is null or id = any($1::uuid[]))`, [options.agencyIds ?? null]);
  for (const agency of agencies) await inAgency(agency.id, async () => {
    try {
      const ctx = await systemContext(agency.id); if (!ctx) return;
      const today = todayIn(agency.timezone, at); const settings = eligibilitySettings(ctx);
      // The shortest interval in use narrows the search; each member is then held to the interval of their payer and program.
      const own = await query<{ days: number | null }>(`select min(eligibility_recheck_days)::int as days from o_payer where agency_id = $1 and deleted_at is null`, [agency.id]);
      const shortest = Math.min(settings.recheckDays, own[0]?.days ?? settings.recheckDays, ...settings.rules.map((r) => (r.on && r.intervalDays) || settings.recheckDays));
      // Members with an open case whose newest answer has passed the interval. Checks never run are the monthly run's work.
      const stale = await query<{ coverage_id: string; member_id: string; verified: string; care_manager_id: string | null; episode_id: string; payer: string; payer_id: string; payer_days: number | null; programs: string[] }>(
        `select distinct on (c.member_id) c.id as coverage_id, c.member_id, to_char(c.last_verified_on, 'YYYY-MM-DD') as verified, e.care_manager_id, e.id as episode_id, coalesce(p.short_name, p.name) as payer, p.id as payer_id, p.eligibility_recheck_days::int as payer_days,
                array(select distinct x.program_id from o_episode x where x.agency_id = c.agency_id and x.member_id = c.member_id and x.deleted_at is null and coalesce(x.stage, '') <> 'closed' and x.program_id is not null) as programs
           from o_coverage c join o_payer p on p.id = c.payer_id join o_episode e on e.agency_id = c.agency_id and e.member_id = c.member_id and e.deleted_at is null and coalesce(e.stage, '') <> 'closed'
          where c.agency_id = $1 and c.last_verified_on < $2::date and ${coverageInUseSql('c', '$3::date')} order by c.member_id, coalesce(c.rank, 1) limit 1000`, [agency.id, addCalendarDays(today, -shortest), today]);
      const { createTask } = await import('../clinical/common.js');
      // The intake coordinator asks; without one, the care manager.
      const [intake] = await holdersOf(agency.id, 'intake_coordinator');
      for (const row of stale) {
        const interval = intervalFor(settings.rules, row.payer_id, row.programs) ?? row.payer_days ?? settings.recheckDays;
        const assignee = intake?.user_id ?? row.care_manager_id;
        if (!assignee || row.verified >= addCalendarDays(today, -interval)) continue;
        await createTask(ctx, { subject: `Check eligibility again with ${row.payer}`, assignee_id: assignee, member_id: row.member_id, episode_id: row.episode_id, due_date: today, source: 'Eligibility', source_key: `eligibility:${row.coverage_id}:stale:${row.verified}` });
        made += 1;
      }
    } catch (error) { console.error('Re-check tasks failed for agency', agency.id, error); }
  });
  return made;
}

/** The members with a scheduled or confirmed visit in the coming business days, by the month of the visit. */
async function upcomingVisits(agency: { id: string; timezone: string }, days: number, at: Date): Promise<Map<string, Map<string, string | null>>> {
  // The days are business days: on a Friday, one day ahead is Monday.
  const { addBusinessDays } = await import('../workflow/calendar.js'); const { agencySetup } = await import('../workflow/store.js');
  const last = addBusinessDays(todayIn(agency.timezone, at), days, (await agencySetup(agency.id)).calendar); const to = new Date(Date.parse(`${last}T00:00:00Z`) + 2 * 86_400_000);
  const { loadRows, expandRows } = await import('../scheduling/events.js');
  const rows = await loadRows(agency.id, at, to, { where: `t.kind = 'appointment' and t.status in ('scheduled', 'confirmed')` });
  const { instances } = await expandRows(agency.id, rows, at, to, agency.timezone);
  const typeIds = [...new Set(instances.map((i) => i.row.appointment_type_id).filter(Boolean))] as string[];
  const asks = new Map((typeIds.length ? await query<{ id: string; codes: string }>(`select id, eligibility_service_types as codes from o_appointment_type where agency_id = $1 and id = any($2::uuid[]) and eligibility_service_types is not null`, [agency.id, typeIds]) : []).map((t) => [t.id, t.codes]));
  // Per month of the visit, each member with the service types their first visit's type asks about, or none.
  const visits = new Map<string, Map<string, string | null>>();
  for (const i of instances) {
    const day = todayIn(agency.timezone, i.start);
    if (day > last) continue;
    for (const m of [i.row.member_id, ...(i.row.roster ?? []).filter((r) => r.status === 'enrolled').map((r) => r.member_id)]) if (m) { const month = visits.get(day.slice(0, 7)) ?? new Map<string, string | null>(); visits.set(day.slice(0, 7), month); month.set(m, month.get(m) ?? asks.get(String(i.row.appointment_type_id)) ?? null); }
  }
  return visits;
}

/** The runs the agency set up per payer and program, once on each day they are due. */
export async function runRecheckRules(at: Date = now(), deps: ServiceDeps = {}, options: { agencyIds?: string[]; start?: boolean } = {}): Promise<string[]> {
  const started: string[] = [];
  for (const agency of await query<{ id: string; timezone: string }>(`select id, timezone from agency where ${moduleOn('id', 'eligibility')} and ($1::uuid[] is null or id = any($1::uuid[]))`, [options.agencyIds ?? null])) await inAgency(agency.id, async () => {
    const ctx = await systemContext(agency.id); if (!ctx) return; const today = todayIn(agency.timezone, at);
    for (const rule of eligibilitySettings(ctx).rules) {
      try {
        if (!ruleDue(rule, today, hourIn(agency.timezone, at))) continue;
        const [first] = await query(`insert into startup_step (key, agency_id, done_at) values ($1, $2, $3) on conflict do nothing returning 1`, [`recheck_rule:${rule.id}:${today}`, agency.id, at]);
        if (!first) continue;
        await query(`delete from startup_step where agency_id = $1 and key like 'recheck_rule:%' and done_at < $2`, [agency.id, new Date(at.getTime() - 40 * 86_400_000)]);
        const visits = rule.every === 'before_visit' ? await upcomingVisits(agency, rule.daysBefore ?? 2, at) : new Map([[today.slice(0, 7), null]]);
        const [payer] = await query<{ name: string }>(`select coalesce(short_name, name) as name from o_payer where agency_id = $1 and id = $2 and deleted_at is null`, [agency.id, rule.payerId]);
        if (!payer) continue;
        for (const [month, members] of visits) {
          // Nobody already answered today is asked again.
          const ids = (await query<{ id: string }>(`select distinct c.member_id as id from o_coverage c where c.agency_id = $1 and c.payer_id = $2 and ${coverageInUseSql('c', '$3::date')}
              and ($4::uuid[] is null or c.member_id = any($4::uuid[]))
              and ($5::uuid is null or exists (select 1 from o_episode e where e.agency_id = c.agency_id and e.member_id = c.member_id and e.deleted_at is null and coalesce(e.stage, '') <> 'closed' and e.program_id = $5))
              and not exists (select 1 from o_eligibility_check k where k.agency_id = c.agency_id and k.member_id = c.member_id and k.deleted_at is null and k.active is not null and to_char(k.service_date, 'YYYY-MM') = $6 and k.created_at > $7)`,
          [agency.id, rule.payerId, today, members ? [...members.keys()] : null, rule.programId, month, new Date(at.getTime() - 86_400_000)])).map((r) => r.id);
          if (!ids.length) continue;
          const batch = await createBatch(ctx, { kind: 'members', memberIds: ids, serviceDate: month === today.slice(0, 7) ? today : `${month}-01`, title: `Scheduled: ${payer.name}` }, { system: true, ...(options.start === false ? { start: false } : {}) }, deps);
          started.push(batch.id);
        }
      } catch (error) { if (!(error instanceof HttpError && error.statusCode === 400)) console.error('Scheduled eligibility check failed for agency', agency.id, error); }
    }
  });
  return started;
}

/**
 * Members with an appointment in the coming days are checked each morning, for the month of the visit, unless that month was
 * already answered within the days the agency chose. The batch says it was automatic; its results show on the day sheet and the visit.
 */
export async function runAppointmentCheck(at: Date = now(), deps: ServiceDeps = {}, options: { agencyIds?: string[]; start?: boolean } = {}): Promise<string[]> {
  const started: string[] = [];
  for (const agency of await query<{ id: string; timezone: string }>(`select id, timezone from agency where ${moduleOn('id', 'eligibility')} and ($1::uuid[] is null or id = any($1::uuid[]))`, [options.agencyIds ?? null])) await inAgency(agency.id, async () => {
    try {
      const ctx = await systemContext(agency.id); const settings = ctx ? eligibilitySettings(ctx) : null; const days = settings?.appointmentDays ?? null;
      if (!ctx || !settings || !days || hourIn(agency.timezone, at) < settings.runHour) return;
      const today = todayIn(agency.timezone, at);
      const [first] = await query(`insert into startup_step (key, agency_id) values ($1, $2) on conflict do nothing returning 1`, [`appointment_eligibility:${today}`, agency.id]);
      if (!first) return;
      await query(`delete from startup_step where agency_id = $1 and key like 'appointment_eligibility:%' and done_at < $2`, [agency.id, new Date(at.getTime() - 30 * 86_400_000)]);
      const visits = await upcomingVisits(agency, days, at);
      for (const [month, members] of visits) {
        const done = new Set((await query<{ member_id: string }>(`select distinct member_id from o_eligibility_check where agency_id = $1 and deleted_at is null and member_id = any($2::uuid[]) and to_char(service_date, 'YYYY-MM') = $3 and active is not null and created_at > $4`, [agency.id, [...members.keys()], month, new Date(at.getTime() - settings.freshDays * 86_400_000)])).map((r) => r.member_id));
        const ids = (await query<{ id: string }>(`select m.id from o_member m where m.agency_id = $1 and m.id = any($2::uuid[]) and m.deleted_at is null and exists (select 1 from o_coverage c where c.member_id = m.id and c.deleted_at is null and coalesce(c.status, 'active') = 'active')`, [agency.id, [...members.keys()].filter((m) => !done.has(m))])).map((r) => r.id);
        // One run for each set of service types the visits ask about.
        for (const codes of new Set(ids.map((id) => members.get(id) ?? null))) {
          const mine = ids.filter((id) => (members.get(id) ?? null) === codes);
          const batch = await createBatch(ctx, { kind: 'members', memberIds: mine, ...(codes ? { serviceTypes: codes.toUpperCase().split(/[\s,;]+/).filter(Boolean) } : {}), serviceDate: month === today.slice(0, 7) ? today : `${month}-01`, title: `Automatic: appointments in the next ${count(days, 'day')}` }, { system: true, ...(options.start === false ? { start: false } : {}) }, deps);
          started.push(batch.id);
        }
      }
    } catch (error) { if (!(error instanceof HttpError && error.statusCode === 400)) console.error('Appointment eligibility check failed for agency', agency.id, error); }
  });
  return started;
}

let timer: Job | null = null;
/** Batch files of every agency: unsent ones are tried again, and ones with no answer are told about. */
export async function runFileWork(deps: ServiceDeps = {}, options: { agencyIds?: string[] } = {}): Promise<{ sent: number; overdue: number }> {
  const out = { sent: 0, overdue: 0 };
  const rows = await query<{ agency_id: string }>(`select distinct agency_id from o_eligibility_batch where status = any($1::text[]) and deleted_at is null and ($2::uuid[] is null or agency_id = any($2::uuid[]))`, [['running', ...FILE_STATES], options.agencyIds ?? null]);
  const { workFiles } = await import('./batch-files.js');
  for (const row of rows) await inAgency(row.agency_id, async () => {
    const ctx = await systemContext(row.agency_id); if (!ctx || !jobMayRun(ctx.agency, 'eligibility')) return;
    const done = await workFiles(ctx, deps); out.sent += done.sent; out.overdue += done.overdue;
  });
  return out;
}

async function dropEmptyEverywhere(): Promise<void> {
  const { dropEmptyChecks } = await import('./latest.js');
  for (const agency of await query<{ id: string }>(`select id from agency where ${moduleOn('id', 'eligibility')}`)) await inAgency(agency.id, async () => { const ctx = await systemContext(agency.id); if (ctx) await dropEmptyChecks(ctx); });
}

export function startEligibilityJobs(log: { info: (o: object, m: string) => void; error: (o: object, m: string) => void }): void {
  if (timer) return;
  const tick = () => Promise.all([
      resumeBatches().catch((error: Error) => log.error({ error: error.message }, 'Could not resume eligibility batches')),
      runMonthlyRecheck().then((ids) => { if (ids.length) log.info({ batches: ids.length }, 'Monthly eligibility re-check started'); }).catch((error: Error) => log.error({ error: error.message }, 'Monthly eligibility re-check failed')),
      askForStaleRechecks().catch((error: Error) => log.error({ error: error.message }, 'Eligibility re-check tasks failed')),
      escalateChanges().catch((error: Error) => log.error({ error: error.message }, 'Coverage change escalation failed')),
      runRecheckRules().catch((error: Error) => log.error({ error: error.message }, 'Scheduled eligibility checks failed')),
      runQueuedChecks().catch((error: Error) => log.error({ error: error.message }, 'Waiting eligibility checks failed')),
      runFileWork().catch((error: Error) => log.error({ error: error.message }, 'Eligibility batch files failed')),
      dropEmptyEverywhere().catch((error: Error) => log.error({ error: error.message }, 'Coverage verifications could not catch up')),
      runAppointmentCheck().catch((error: Error) => log.error({ error: error.message }, 'Appointment eligibility check failed')),
  ]);
  resumeBatches().then((count) => { if (count) log.info({ batches: count }, 'Resumed eligibility batches'); }).catch((error: Error) => log.error({ error: error.message }, 'Could not resume eligibility batches'));
  once(tick, 30_000);
  timer = every(tick, 60 * 60 * 1000);
}
export function stopEligibilityJobs(): void { if (timer) timer.stop(); timer = null; }
