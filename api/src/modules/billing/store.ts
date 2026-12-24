// Shared helpers for the billing services: settings, record access on the system's behalf,
// control numbers and small conversions.
import { defaultCostCode } from '../time/cost-codes.js';
import { licenseProblem } from '../workforce/logic.js';
import { agencyToday } from '../../lib/agency-date.js';
import { createHash } from 'node:crypto';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { isUuid } from '../../lib/context.js';
import { ifMissing, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import type { FacilityInput } from './facility.js';
import { defaultContractualCarcs } from './reference.js';

export type Row = Record<string, any>;

export interface SinglePersonException {
  status: 'off' | 'requested' | 'on';
  reason: string | null;
  requestedBy: string | null; requestedByName: string | null; requestedAt: string | null;
  approvedBy: string | null; approvedByName: string | null; approvedAt: string | null;
}

export const EXCEPTION_OFF: SinglePersonException = { status: 'off', reason: null, requestedBy: null, requestedByName: null, requestedAt: null, approvedBy: null, approvedByName: null, approvedAt: null };

export interface BillingSettings {
  /** The person who prepared a claim cannot be the one who approves it. */
  separationOfDuty: boolean;
  /** The person who wrote the note cannot approve the claim for it. */
  documenterCannotApprove: boolean;
  /**
   * Two different people are always needed for a rate or rule change, a write-off, a refund and reopening a closed month,
   * unless this exception is on. Turning it on itself needs a second person's approval (BILL-275).
   */
  singlePersonException: SinglePersonException;
  /** Where the billed charge on a claim line comes from: the payer contract (rate or its billed charge) or the agency's fee schedule (BILL-013). */
  chargePolicy: 'contract' | 'fee_schedule';
  /** The agency's own denial category for a payer reason code (CARC), used before the standard grouping (BILL-200). */
  denialCategoryMap: Record<string, string>;
  /** Contact methods that count as phone or telehealth (modifier GQ). */
  telehealthMethods: string[];
  /** Note types that are outreach attempts. Services before enrollment are outreach as well. */
  outreachNoteTypes: string[];
  /** How close to the date of service an eligibility check must be to count. */
  /** service_date: the answer was asked for that date, or its own dates include it. */
  eligibilityWindow: 'service_date' | 'same_day' | 'same_month';
  /** Bill a contact attempt that reached no one when the member is already enrolled (outreach attempts are always billable). */
  billUnreachedAttempts: boolean;
  filingWarnDays: number;
  /** A charge on hold for longer than this is told to the supervisors. 0: never. */
  holdEscalationDays: number;
  /** Days after the service by which a ready charge should be on a claim. */
  claimTargetDays: number;
  /** Only charges a person approved go on claims. */
  chargeApproval: boolean;
  /** A charge waits until billing confirmed the units of its note (Notes, To code). */
  confirmNoteUnits: boolean;
  maxLinesPerClaim: number;
  underpaymentTolerance: number;
  /** Reason codes that mean the plan paid as agreed (posted as contractual adjustments, never as denials). */
  contractualCarcs: string[];
  /** Reason codes this agency's plans use for "paid under the case rate". Starts empty; built from real remittances. */
  caseRateCarcs: string[];
  autoPost: boolean;
  /** Payers whose remittances post by themselves, or never do, whatever `autoPost` says. */
  autoPostPayers: Record<string, boolean>;
  autoSecondary: boolean;
  overpaymentReturnDays: number;
  noResponseDays: number;
  /** The first month of the financial year, 1 for January. Its periods are the months. */
  financialYearStart: number;
  /** An entry dated in a closed month is refused, or goes to the first day of the open one. */
  lateEntries: 'refuse' | 'move';
  /** Ask payers by itself about sent claims without a decision after this many days, and once a week from then on. Empty: only when a person asks. */
  statusCheckAfterDays: number | null;
  claimsPerBatch: number;
  /** Check eligibility for every member with unbilled charges on a schedule. */
  unbilledEligibility: 'off' | 'daily' | 'weekly';
  unbilledEligibilityLastRun: string | null;
  /** Place of service for contacts not made at a site, by contact method. Which code a plan expects is not confirmed (BILL-059). */
  posByContactMethod: Record<string, string>;
  /** How many days before a follow-up item's last day its owner and the approvers are told. */
  followUpWarnDays: number;
  /** Write-offs above this amount need a person who may approve large write-offs. Empty: one approver is enough for any amount. */
  writeOffSeniorAbove: number | null;
  /** Who gets new follow-up items and billing hold tasks with no other owner. Empty: the first billing specialist. */
  followUpOwnerId: string | null;
  /** Standing values for facility claims (type of bill, revenue code and so on), used when neither the contract nor the site has one (CUST-019). */
  facility: FacilityInput;
  edi: {
    senderId: string | null; senderQualifier: string; submitterName: string | null; submitterId: string | null;
    contactName: string | null; contactPhone: string | null; contactEmail: string | null;
    /** T sends every file marked as a test. Change to P only when the payer has approved production. */
    usageIndicator: 'T' | 'P';
    transport: 'download' | 'stedi' | 'sftp';
  };
}

export const defaultSettings: BillingSettings = {
  separationOfDuty: true, documenterCannotApprove: false, singlePersonException: EXCEPTION_OFF, denialCategoryMap: {}, chargePolicy: 'contract',
  telehealthMethods: ['phone', 'video', 'text', 'email'], outreachNoteTypes: ['outreach'], eligibilityWindow: 'service_date', billUnreachedAttempts: false,
  filingWarnDays: 30, holdEscalationDays: 7, claimTargetDays: 7, chargeApproval: false, confirmNoteUnits: false, maxLinesPerClaim: 50, underpaymentTolerance: 0.01, contractualCarcs: defaultContractualCarcs, caseRateCarcs: [],
  autoPost: false, autoPostPayers: {}, autoSecondary: true, overpaymentReturnDays: 60, noResponseDays: 30, financialYearStart: 1, lateEntries: 'refuse', statusCheckAfterDays: null, claimsPerBatch: 100, unbilledEligibility: 'off', unbilledEligibilityLastRun: null, followUpOwnerId: null, followUpWarnDays: 14, writeOffSeniorAbove: null, facility: {}, posByContactMethod: { phone: '02', video: '02', text: '02', email: '02', street: '27', home: '12', in_person_home: '12' },
  edi: { senderId: null, senderQualifier: 'ZZ', submitterName: null, submitterId: null, contactName: null, contactPhone: null, contactEmail: null, usageIndicator: 'T', transport: 'download' },
};

export function billingSettings(ctx: Ctx): BillingSettings {
  const saved = (ctx.agency.settings?.billing ?? {}) as Partial<BillingSettings>;
  return { ...defaultSettings, ...saved, edi: { ...defaultSettings.edi, ...(saved.edi ?? {}) }, maxLinesPerClaim: Math.min(50, Math.max(1, Number(saved.maxLinesPerClaim ?? 50))) };
}

export async function saveBillingSettings(ctx: Ctx, patch: Partial<BillingSettings>): Promise<BillingSettings> {
  const current = billingSettings(ctx);
  const next = { ...current, ...patch, edi: { ...current.edi, ...(patch.edi ?? {}) } };
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{billing}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]);
  ctx.agency.settings = { ...ctx.agency.settings, billing: next };
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: 'Changed billing settings', changes: { billing: { from: current, to: next } }, ip: ctx.ip });
  return next;
}

const SYSTEM_WRITE = Symbol.for('supportsync.system_write');
export const sys = { system: true } as const;

/** True unless the agency's single-person exception was approved by a second person and is on (BILL-275). */
export const twoPeopleRequired = (ctx: Ctx): boolean => billingSettings(ctx).singlePersonException?.status !== 'on';
// A visit with a sensitive tag is billed like any other, so these reach every record. What a person reads of it is decided where it is shown
// (restricted.ts hides the code; a list for choosing adds `tagsSql`).
export const get = (ctx: Ctx, object: string, id: string) => openTags('billing', () => getRecord(ctx, object, id, sys));
export const find = async (ctx: Ctx, object: string, id: unknown): Promise<RecordRow | null> => {
  if (!isUuid(id)) return null;
  return get(ctx, object, id).catch(ifMissing(null));
};
export async function create(ctx: Ctx, object: string, data: Row): Promise<RecordRow> {
  // A new charge starts with the cost code of its health plan and program.
  const coded = object === 'service_line' && !data.cost_code && data.payer_id && data.program_id ? { cost_code: await defaultCostCode(ctx.agency.id, data.payer_id, data.program_id) } : {};
  return openTags('billing', () => createRecord(ctx, object, { ...data, ...coded, [SYSTEM_WRITE]: true }, sys));
}
/** Saves a change the billing engine makes itself (status, totals, links); passes the locks meant for hand edits. */
export const update = (ctx: Ctx, object: string, id: string, patch: Row, reason?: string) => openTags('billing', () => updateRecord(ctx, object, id, { ...patch, [SYSTEM_WRITE]: true }, { system: true, reason }));

/** Rows straight from a record type's table, for sums and bulk reads. Always scoped to the agency. */
export async function rows<T = Row>(ctx: Ctx, object: string, where: string, params: unknown[] = [], tail = ''): Promise<T[]> {
  return openTags('billing', () => query<T>(`select t.* from o_${object} t where t.agency_id = $1 and t.deleted_at is null and (${where}) ${tail}`, [ctx.agency.id, ...params]));
}

export const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
/** Only payers of one category. $1 is the agency in every query that uses this. */
export const ofCategory = (column: string, value: string) => `${column} in (select y.id from o_payer y where y.agency_id = $1 and y.deleted_at is null and y.category = ${value})`;
export const round2 = (value: number) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
export const n = (value: unknown) => { const x = Number(value); return Number.isFinite(x) ? x : 0; };
export const isoDate = (value: unknown): string | null => (value instanceof Date ? value.toISOString().slice(0, 10) : typeof value === 'string' && value ? value.slice(0, 10) : null);
export const modifiersOf = (row: Row): string[] => [row.modifier_1, row.modifier_2, row.modifier_3, row.modifier_4].filter((m): m is string => typeof m === 'string' && m.length > 0);

/** Today's date in the agency's time zone. */
export function today(ctx: Ctx): string {
  return agencyToday(ctx);
}
export function clockTime(ctx: Ctx): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: ctx.agency.timezone || 'America/Los_Angeles', hour: '2-digit', minute: '2-digit', hour12: false }).format(now()).replace(':', '').slice(0, 4);
}

/** The next number in a sequence kept per agency (control numbers for files). */
export async function nextControl(agencyId: string, key: string): Promise<number> {
  const result = await query<{ value: number }>(
    `insert into counter (agency_id, key, value) values ($1, $2, 1) on conflict (agency_id, key) do update set value = counter.value + 1 returning value`,
    [agencyId, key],
  );
  return Number(result[0]!.value);
}

/** License types DHCS lists for clinical ECM staff (modifier U1). Matched on the credential's name, for example "LCSW license". */
const CLINICAL_LICENSE = /\b(LCSW|LMFT|LPCC|LEP|PSYCHOLOGIST|PSY\.?\s?D|RN|LVN|NP|PA-?C?|PHYSICIAN|MD|DO|PHARM\.?D|ASW|AMFT|APCC)\b/i;

export interface StaffFacts {
  name: string; npi: string | null; credentials: string | null; taxonomy: string | null;
  /** Clinical or non-clinical on the date asked about; null when it cannot be established. */
  classification: string | null;
  /** Where the classification came from: a license or certification on file, or the switch set by hand. */
  source: 'license' | 'certification' | 'manual' | null;
  /** Why the classification is not usable on the date (expired or unverified license), for the hold message. */
  problem: string | null;
  /** The person works under the agency's Trainee role: their charges wait for the agency's trainee rule (BILL-050). */
  trainee?: boolean;
}

/**
 * A staff member's facts for billing, as of a date of service. The staff type comes from their licenses and
 * certifications in Workforce when any are on file: an active, verified license of a clinical type means clinical;
 * a certification without a license means non-clinical; an expired or unverified license is a problem that holds
 * the charge (BILL-049, BILL-050). With nothing on file it falls back to the classification set on the staff profile.
 */
export async function staffFacts(ctx: Ctx, userId: unknown, onDate?: string | null): Promise<StaffFacts | null> {
  if (typeof userId !== 'string' || !userId) return null;
  const found = await query<Row>(
    `select u.name, m.npi, m.credentials, m.staff_classification, m.taxonomy, case when 'trainee' = any(held_role_keys(m.agency_id, m.user_id)) then 'trainee' else coalesce(r.based_on, r.key) end as role_key from staff_account m join "user" u on u.id = m.user_id left join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2`,
    [ctx.agency.id, userId],
  );
  const row = found[0];
  if (!row) return null;
  const cls = row.staff_classification;
  const manual = cls === 'clinical' || cls === 'non_clinical' ? String(cls) : null;
  const base = { name: row.name, npi: row.npi ?? null, credentials: row.credentials ?? null, taxonomy: (row.taxonomy as string | null) || null, trainee: row.role_key === 'trainee' };
  const day = onDate ?? today(ctx);
  let creds: Row[] = [];
  try {
    creds = await query<Row>(`select name, type, issue_date::text as issue_date, expiry_date::text as expiry_date, verification_status from o_staff_credential where agency_id = $1 and deleted_at is null and user_id = $2 and type in ('professional_license', 'certification')`, [ctx.agency.id, userId]);
  } catch { creds = []; }
  if (!creds.length) return { ...base, classification: manual, source: manual ? 'manual' : null, problem: null };
  // The name on the license says whether it is a clinical one; whether it is valid on the day is the one answer every area uses.
  const inForce = (c: Row) => (!c.issue_date || c.issue_date <= day) && (!c.expiry_date || c.expiry_date >= day);
  const licenses = creds.filter((c) => c.type === 'professional_license' && CLINICAL_LICENSE.test(String(c.name ?? '')));
  const invalid = (c: Row) => licenseProblem({ name: String(c.name), issued_on: c.issue_date as string | null, expires_on: c.expiry_date as string | null, verified: c.verification_status === 'verified' }, day);
  const goodLicense = licenses.find((c) => !invalid(c));
  if (goodLicense) return { ...base, classification: 'clinical', source: 'license', problem: null };
  const current = licenses.find(inForce);
  if (current) return { ...base, classification: null, source: 'license', problem: current.expiry_date ? `${base.name}’s ${current.name} has not been verified, so the staff type on ${day} cannot be confirmed.` : `The expiration date of ${base.name}’s ${current.name} is not on file, so the staff type on ${day} cannot be confirmed.` };
  const expired = licenses.find((c) => c.expiry_date && c.expiry_date < day);
  const cert = creds.find((c) => c.type === 'certification' && inForce(c));
  if (expired && !cert) return { ...base, classification: null, source: 'license', problem: `${base.name}’s ${expired.name} expired on ${expired.expiry_date}, before the date of service ${day}.` };
  if (cert) return { ...base, classification: 'non_clinical', source: 'certification', problem: null };
  return { ...base, classification: manual, source: manual ? 'manual' : null, problem: manual ? null : `${base.name} has no license or certification in force on ${day}.` };
}

export const need = <T>(value: T | null | undefined, what: string): T => { if (value === null || value === undefined) throw notFound(what); return value; };
export const logBilling = (ctx: Ctx, summary: string, object?: string, recordId?: string, reason?: string) =>
  audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'billing', object, recordId, summary, reason, ip: ctx.ip, userAgent: ctx.userAgent });
