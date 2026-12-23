// Shared helpers for the billing services: settings, record access on the system's behalf,
// control numbers and small conversions.
import { agencyToday } from '../../lib/agency-date.js';
import { createHash } from 'node:crypto';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { isUuid } from '../../lib/context.js';
import { ifMissing, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import { defaultContractualCarcs } from './reference.js';
export const EXCEPTION_OFF = { status: 'off', reason: null, requestedBy: null, requestedByName: null, requestedAt: null, approvedBy: null, approvedByName: null, approvedAt: null };
export const defaultSettings = {
    separationOfDuty: true, documenterCannotApprove: false, singlePersonException: EXCEPTION_OFF, denialCategoryMap: {}, chargePolicy: 'contract',
    telehealthMethods: ['phone', 'video', 'text', 'email'], outreachNoteTypes: ['outreach'], eligibilityWindow: 'service_date', billUnreachedAttempts: false,
    filingWarnDays: 30, holdEscalationDays: 7, claimTargetDays: 7, chargeApproval: false, maxLinesPerClaim: 50, underpaymentTolerance: 0.01, contractualCarcs: defaultContractualCarcs, caseRateCarcs: [],
    autoPost: false, autoSecondary: true, overpaymentReturnDays: 60, noResponseDays: 30, claimsPerBatch: 100, unbilledEligibility: 'off', unbilledEligibilityLastRun: null, followUpOwnerId: null, followUpWarnDays: 14, writeOffSeniorAbove: null, facility: {}, posByContactMethod: { phone: '02', video: '02', text: '02', email: '02', street: '27', home: '12', in_person_home: '12' },
    edi: { senderId: null, senderQualifier: 'ZZ', submitterName: null, submitterId: null, contactName: null, contactPhone: null, contactEmail: null, usageIndicator: 'T', transport: 'download' },
};
export function billingSettings(ctx) {
    const saved = (ctx.agency.settings?.billing ?? {});
    return { ...defaultSettings, ...saved, edi: { ...defaultSettings.edi, ...(saved.edi ?? {}) }, maxLinesPerClaim: Math.min(50, Math.max(1, Number(saved.maxLinesPerClaim ?? 50))) };
}
export async function saveBillingSettings(ctx, patch) {
    const current = billingSettings(ctx);
    const next = { ...current, ...patch, edi: { ...current.edi, ...(patch.edi ?? {}) } };
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{billing}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]);
    ctx.agency.settings = { ...ctx.agency.settings, billing: next };
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: 'Changed billing settings', changes: { billing: { from: current, to: next } }, ip: ctx.ip });
    return next;
}
const SYSTEM_WRITE = Symbol.for('supportsync.system_write');
export const sys = { system: true };
/** True unless the agency's single-person exception was approved by a second person and is on (BILL-275). */
export const twoPeopleRequired = (ctx) => billingSettings(ctx).singlePersonException?.status !== 'on';
export const get = (ctx, object, id) => getRecord(ctx, object, id, sys);
export const find = async (ctx, object, id) => {
    if (!isUuid(id))
        return null;
    return getRecord(ctx, object, id, sys).catch(ifMissing(null));
};
export const create = (ctx, object, data) => createRecord(ctx, object, { ...data, [SYSTEM_WRITE]: true }, sys);
/** Saves a change the billing engine makes itself (status, totals, links); passes the locks meant for hand edits. */
export const update = (ctx, object, id, patch, reason) => updateRecord(ctx, object, id, { ...patch, [SYSTEM_WRITE]: true }, { system: true, reason });
/** Rows straight from a record type's table, for sums and bulk reads. Always scoped to the agency. */
export async function rows(ctx, object, where, params = [], tail = '') {
    return query(`select t.* from o_${object} t where t.agency_id = $1 and t.deleted_at is null and (${where}) ${tail}`, [ctx.agency.id, ...params]);
}
export const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
export const round2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
export const n = (value) => { const x = Number(value); return Number.isFinite(x) ? x : 0; };
export const isoDate = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : typeof value === 'string' && value ? value.slice(0, 10) : null);
export const modifiersOf = (row) => [row.modifier_1, row.modifier_2, row.modifier_3, row.modifier_4].filter((m) => typeof m === 'string' && m.length > 0);
/** Today's date in the agency's time zone. */
export function today(ctx) {
    return agencyToday(ctx);
}
export function clockTime(ctx) {
    return new Intl.DateTimeFormat('en-GB', { timeZone: ctx.agency.timezone || 'America/Los_Angeles', hour: '2-digit', minute: '2-digit', hour12: false }).format(now()).replace(':', '').slice(0, 4);
}
/** The next number in a sequence kept per agency (control numbers for files). */
export async function nextControl(agencyId, key) {
    const result = await query(`insert into counter (agency_id, key, value) values ($1, $2, 1) on conflict (agency_id, key) do update set value = counter.value + 1 returning value`, [agencyId, key]);
    return Number(result[0].value);
}
/** License types DHCS lists for clinical ECM staff (modifier U1). Matched on the credential's name, for example "LCSW license". */
const CLINICAL_LICENSE = /\b(LCSW|LMFT|LPCC|LEP|PSYCHOLOGIST|PSY\.?\s?D|RN|LVN|NP|PA-?C?|PHYSICIAN|MD|DO|PHARM\.?D|ASW|AMFT|APCC)\b/i;
/**
 * A staff member's facts for billing, as of a date of service. The staff type comes from their licenses and
 * certifications in Workforce when any are on file: an active, verified license of a clinical type means clinical;
 * a certification without a license means non-clinical; an expired or unverified license is a problem that holds
 * the charge (BILL-049, BILL-050). With nothing on file it falls back to the classification set on the staff profile.
 */
export async function staffFacts(ctx, userId, onDate) {
    if (typeof userId !== 'string' || !userId)
        return null;
    const found = await query(`select u.name, m.npi, m.credentials, m.staff_classification, m.taxonomy, r.key as role_key from staff_account m join "user" u on u.id = m.user_id left join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agency.id, userId]);
    const row = found[0];
    if (!row)
        return null;
    const cls = row.staff_classification;
    const manual = cls === 'clinical' || cls === 'non_clinical' ? String(cls) : null;
    const base = { name: row.name, npi: row.npi ?? null, credentials: row.credentials ?? null, taxonomy: row.taxonomy || null, trainee: row.role_key === 'trainee' };
    const day = onDate ?? today(ctx);
    let creds = [];
    try {
        creds = await query(`select name, type, issue_date::text as issue_date, expiry_date::text as expiry_date, verification_status from o_staff_credential where agency_id = $1 and deleted_at is null and user_id = $2 and type in ('professional_license', 'certification')`, [ctx.agency.id, userId]);
    }
    catch {
        creds = [];
    }
    if (!creds.length)
        return { ...base, classification: manual, source: manual ? 'manual' : null, problem: null };
    const inForce = (c) => (!c.issue_date || c.issue_date <= day) && (!c.expiry_date || c.expiry_date >= day);
    const licenses = creds.filter((c) => c.type === 'professional_license' && CLINICAL_LICENSE.test(String(c.name ?? '')));
    const goodLicense = licenses.find((c) => inForce(c) && c.verification_status === 'verified');
    if (goodLicense)
        return { ...base, classification: 'clinical', source: 'license', problem: null };
    const current = licenses.find(inForce);
    if (current)
        return { ...base, classification: null, source: 'license', problem: `${base.name}’s ${current.name} has not been verified, so the staff type on ${day} cannot be confirmed.` };
    const expired = licenses.find((c) => c.expiry_date && c.expiry_date < day);
    const cert = creds.find((c) => c.type === 'certification' && inForce(c));
    if (expired && !cert)
        return { ...base, classification: null, source: 'license', problem: `${base.name}’s ${expired.name} expired on ${expired.expiry_date}, before the date of service ${day}.` };
    if (cert)
        return { ...base, classification: 'non_clinical', source: 'certification', problem: null };
    return { ...base, classification: manual, source: manual ? 'manual' : null, problem: manual ? null : `${base.name} has no license or certification in force on ${day}.` };
}
export const need = (value, what) => { if (value === null || value === undefined)
    throw notFound(what); return value; };
export const logBilling = (ctx, summary, object, recordId, reason) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'billing', object, recordId, summary, reason, ip: ctx.ip, userAgent: ctx.userAgent });
