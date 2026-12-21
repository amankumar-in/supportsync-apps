// Shared helpers for the billing services: settings, record access on the system's behalf,
// control numbers and small conversions.
import { createHash } from 'node:crypto';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { isUuid } from '../../lib/context.js';
import { notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { defaultContractualCarcs } from './reference.js';

export type Row = Record<string, any>;

export interface BillingSettings {
  /** The person who prepared a claim cannot be the one who approves it. */
  separationOfDuty: boolean;
  /** The person who wrote the note cannot approve the claim for it. */
  documenterCannotApprove: boolean;
  /** A write-off must be approved by someone other than the person who asked for it. */
  writeOffSecondPerson: boolean;
  /** Contact methods that count as phone or telehealth (modifier GQ). */
  telehealthMethods: string[];
  /** Note types that are outreach attempts. Services before enrollment are outreach as well. */
  outreachNoteTypes: string[];
  /** How close to the date of service an eligibility check must be to count. */
  eligibilityWindow: 'same_day' | 'same_month';
  /** Bill a contact attempt that reached no one when the member is already enrolled (outreach attempts are always billable). */
  billUnreachedAttempts: boolean;
  filingWarnDays: number;
  maxLinesPerClaim: number;
  underpaymentTolerance: number;
  /** Reason codes that mean the plan paid as agreed (posted as contractual adjustments, never as denials). */
  contractualCarcs: string[];
  /** Reason codes this agency's plans use for "paid under the case rate". Starts empty; built from real remittances. */
  caseRateCarcs: string[];
  autoPost: boolean;
  autoSecondary: boolean;
  overpaymentReturnDays: number;
  noResponseDays: number;
  claimsPerBatch: number;
  /** Check eligibility for every member with unbilled charges on a schedule. */
  unbilledEligibility: 'off' | 'daily' | 'weekly';
  unbilledEligibilityLastRun: string | null;
  edi: {
    senderId: string | null; senderQualifier: string; submitterName: string | null; submitterId: string | null;
    contactName: string | null; contactPhone: string | null; contactEmail: string | null;
    /** T sends every file marked as a test. Change to P only when the payer has approved production. */
    usageIndicator: 'T' | 'P';
    transport: 'download' | 'stedi' | 'sftp';
  };
}

export const defaultSettings: BillingSettings = {
  separationOfDuty: true, documenterCannotApprove: false, writeOffSecondPerson: true,
  telehealthMethods: ['phone', 'video', 'text', 'email'], outreachNoteTypes: ['outreach'], eligibilityWindow: 'same_month', billUnreachedAttempts: false,
  filingWarnDays: 30, maxLinesPerClaim: 50, underpaymentTolerance: 0.01, contractualCarcs: defaultContractualCarcs, caseRateCarcs: [],
  autoPost: true, autoSecondary: true, overpaymentReturnDays: 60, noResponseDays: 30, claimsPerBatch: 100, unbilledEligibility: 'off', unbilledEligibilityLastRun: null,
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
export const get = (ctx: Ctx, object: string, id: string) => getRecord(ctx, object, id, sys);
export const find = async (ctx: Ctx, object: string, id: unknown): Promise<RecordRow | null> => {
  if (!isUuid(id)) return null;
  try { return await getRecord(ctx, object, id, sys); } catch { return null; }
};
export const create = (ctx: Ctx, object: string, data: Row) => createRecord(ctx, object, { ...data, [SYSTEM_WRITE]: true }, sys);
/** Saves a change the billing engine makes itself (status, totals, links); passes the locks meant for hand edits. */
export const update = (ctx: Ctx, object: string, id: string, patch: Row, reason?: string) => updateRecord(ctx, object, id, { ...patch, [SYSTEM_WRITE]: true }, { system: true, reason });

/** Rows straight from a record type's table, for sums and bulk reads. Always scoped to the agency. */
export async function rows<T = Row>(ctx: Ctx, object: string, where: string, params: unknown[] = [], tail = ''): Promise<T[]> {
  return query<T>(`select t.* from o_${object} t where t.agency_id = $1 and t.deleted_at is null and (${where}) ${tail}`, [ctx.agency.id, ...params]);
}

export const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
export const round2 = (value: number) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
export const n = (value: unknown) => { const x = Number(value); return Number.isFinite(x) ? x : 0; };
export const isoDate = (value: unknown): string | null => (value instanceof Date ? value.toISOString().slice(0, 10) : typeof value === 'string' && value ? value.slice(0, 10) : null);
export const modifiersOf = (row: Row): string[] => [row.modifier_1, row.modifier_2, row.modifier_3, row.modifier_4].filter((m): m is string => typeof m === 'string' && m.length > 0);

/** Today's date in the agency's time zone. */
export function today(ctx: Ctx): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ctx.agency.timezone || 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now());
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

export async function staffFacts(ctx: Ctx, userId: unknown): Promise<{ name: string; classification: string | null; npi: string | null; credentials: string | null; taxonomy: string | null } | null> {
  if (typeof userId !== 'string' || !userId) return null;
  const found = await query<Row>(
    `select u.name, m.npi, m.credentials, m.preferences from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2`,
    [ctx.agency.id, userId],
  );
  const row = found[0];
  if (!row) return null;
  const prefs = (row.preferences ?? {}) as Row;
  const cls = prefs.staff_classification;
  return { name: row.name, classification: cls === 'clinical' || cls === 'non_clinical' ? cls : null, npi: row.npi ?? null, credentials: row.credentials ?? null, taxonomy: typeof prefs.taxonomy === 'string' ? prefs.taxonomy : null };
}

export const need = <T>(value: T | null | undefined, what: string): T => { if (value === null || value === undefined) throw notFound(what); return value; };
export const logBilling = (ctx: Ctx, summary: string, object?: string, recordId?: string, reason?: string) =>
  audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'billing', object, recordId, summary, reason, ip: ctx.ip, userAgent: ctx.userAgent });
