// Facts SupportSync keeps about an agency as a tenant. They live on agency.settings.platform so that every part of
// the product can read them from the agency row it already has.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { notFound } from '../../lib/errors.js';
export const TENANT_KINDS = { production: 'Production', demo: 'Demo', trial: 'Trial', practice: 'Practice', template: 'Template' };
export function platformInfo(agency) {
    const raw = (agency.settings?.platform ?? {});
    return {
        // An agency created before the console existed is treated as a demo: it holds fictional records only.
        kind: raw.kind ?? 'demo', baaReference: raw.baaReference ?? null, baaRecordedBy: raw.baaRecordedBy ?? null, baaRecordedAt: raw.baaRecordedAt ?? null,
        orderReference: raw.orderReference ?? null, trialEndsOn: raw.trialEndsOn ?? null, prospectId: raw.prospectId ?? null, suspendedReason: raw.suspendedReason ?? null, company: raw.company === true, goAhead: raw.goAhead ?? null, payerPlans: raw.payerPlans ?? {}, graceDays: raw.graceDays ?? null, copyOf: raw.copyOf ?? null, resetNightly: raw.resetNightly === true, activeMember: raw.activeMember ?? null, seatCounting: raw.seatCounting ?? null, overLimit: raw.overLimit ?? null,
        flags: raw.flags ?? {}, planningFacts: raw.planningFacts ?? {}, compliance: raw.compliance ?? {},
    };
}
/** Only a production agency with a recorded BAA may hold real member records. Everything else is fictional (names start ZZTEST). */
export const isFictionalOnly = (agency) => { const info = platformInfo(agency); return info.kind !== 'production' || !info.baaReference; };
/** A built-in stand-in for a payer may answer only where every record is fictional. A real agency gets this sentence instead of a made-up answer. */
export function noSimulator(agency, payer, what) { return isFictionalOnly(agency) ? null : `No electronic connection for ${what} is set up with ${payer}, so nothing was sent. Use the plan’s portal or phone, and record the answer here.`; }
/**
 * The same rule, for the parts of the product that refuse real data and hold back messages. It applies once an agency has
 * been given a kind in the console; an agency made before that keeps working as it did.
 */
export const mustBeFictional = (agency) => Boolean(agency.settings?.platform?.kind) && isFictionalOnly(agency);
export async function loadAgency(id) {
    const [row] = await query(`select * from agency where id = $1`, [id]);
    if (!row)
        throw notFound('Agency');
    return row;
}
/** Merges a change into agency.settings.platform and returns the new value. */
export async function patchPlatformInfo(agencyId, patch) {
    const agency = await loadAgency(agencyId);
    const next = { ...platformInfo(agency), ...patch };
    await query(`update agency set settings = jsonb_set(settings, '{platform}', $2::jsonb), updated_at = $3 where id = $1`, [agencyId, JSON.stringify(next), now()]);
    return next;
}
