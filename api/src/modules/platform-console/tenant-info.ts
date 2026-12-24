// Facts SupportSync keeps about an agency as a tenant. They live on agency.settings.platform so that every part of
// the product can read them from the agency row it already has.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { notFound } from '../../lib/errors.js';

export type TenantKind = 'production' | 'demo' | 'trial' | 'practice' | 'template';
export const TENANT_KINDS: Record<TenantKind, string> = { production: 'Production', demo: 'Demo', trial: 'Trial', practice: 'Practice', template: 'Template' };

export interface Agreements { baaSignedOn: string | null; /** Where its exhibits stand, in the Operator's words. */ baaExhibits: string | null; servicesReference: string | null; servicesSignedOn: string | null; /** The qualified service organization clause of 42 CFR 2.11. */ part2Reference: string | null; part2SignedOn: string | null; /** Messaging vendors: nothing real goes to a person before these are on record (COMM-212, 244). */ textVendorSignedOn: string | null; textRegisteredOn: string | null; textReviewedOn: string | null; emailVendorSignedOn: string | null }
export const NO_AGREEMENTS: Agreements = { baaSignedOn: null, baaExhibits: null, servicesReference: null, servicesSignedOn: null, part2Reference: null, part2SignedOn: null, textVendorSignedOn: null, textRegisteredOn: null, textReviewedOn: null, emailVendorSignedOn: null };

/** What is still missing before texts or emails may reach a real person through a vendor. */
export function vendorMissing(settings: Record<string, unknown>, channel: 'sms' | 'email'): string | null {
  const a = platformInfo({ settings }).agreements;
  const missing = channel === 'sms' ? [!a.textVendorSignedOn && 'the texting vendor agreement', !a.textRegisteredOn && 'the registration of the number', !a.textReviewedOn && 'the legal review of the texting rules'] : [!a.emailVendorSignedOn && 'the email vendor agreement'];
  const list = missing.filter(Boolean).join(', ');
  return list ? `${channel === 'sms' ? 'Texting' : 'Email'} is not turned on for your agency. SupportSync has not recorded ${list}.` : null;
}

export interface PlatformInfo {
  kind: TenantKind;
  /** Reference of the signed business associate agreement. Until it exists the agency may hold fictional records only. */
  baaReference: string | null; baaRecordedBy: string | null; baaRecordedAt: string | null;
  /** The register of agreements with the agency, by document reference and date signed (PLAT-194). The reference of the business associate agreement stays above. */
  agreements: Agreements;
  orderReference: string | null; trialEndsOn: string | null; prospectId: string | null;
  /** The workspace SupportSync's own sales team works in. It holds business contacts, never members. */
  company: boolean;
  suspendedReason: string | null;
  /** The owner's written go-ahead for real sending. Without it nothing leaves for a payer, a plan or a registry. */
  goAhead: { reference: string; by: string; at: string } | null;
  /** Payer record to health plan of the registry, or "other" for a payer outside it that may be sent to. Not in here: no sending. */
  payerPlans: Record<string, string>;
  /** What counts as an active member. The owner decides; until then nothing is counted. */
  activeMember: 'open_case' | 'service' | 'enrolled_last_day' | null;
  /** How seats are counted in a month and what happens over a limit, in the words of the contract. Shown, never applied. */
  seatCounting: 'assigned' | 'peak' | null; overLimit: string | null;
  /** The agency this one is a test copy of, and whether its fictional records are put back every night. */
  copyOf: string | null; resetNightly: boolean;
  graceDays: number | null; flags: Record<string, boolean>; planningFacts: Record<string, unknown>;
  compliance: Record<string, { on: boolean; question?: string; answer?: unknown; by?: string; at?: string; note?: string }>;
}

interface AgencyLike { settings?: Record<string, unknown> | null }

export function platformInfo(agency: AgencyLike): PlatformInfo {
  const raw = (agency.settings?.platform ?? {}) as Partial<PlatformInfo>;
  return {
    // An agency created before the console existed is treated as a demo: it holds fictional records only.
    kind: raw.kind ?? 'demo', baaReference: raw.baaReference ?? null, baaRecordedBy: raw.baaRecordedBy ?? null, baaRecordedAt: raw.baaRecordedAt ?? null,
    agreements: { ...NO_AGREEMENTS, ...raw.agreements }, orderReference: raw.orderReference ?? null, trialEndsOn: raw.trialEndsOn ?? null, prospectId: raw.prospectId ?? null, suspendedReason: raw.suspendedReason ?? null, company: raw.company === true, goAhead: raw.goAhead ?? null, payerPlans: raw.payerPlans ?? {}, graceDays: raw.graceDays ?? null, copyOf: raw.copyOf ?? null, resetNightly: raw.resetNightly === true, activeMember: raw.activeMember ?? null, seatCounting: raw.seatCounting ?? null, overLimit: raw.overLimit ?? null,
    flags: raw.flags ?? {}, planningFacts: raw.planningFacts ?? {}, compliance: raw.compliance ?? {},
  };
}

/** Only a production agency with a recorded BAA may hold real member records. Everything else is fictional (names start ZZTEST). */
export const isFictionalOnly = (agency: AgencyLike): boolean => { const info = platformInfo(agency); return info.kind !== 'production' || !info.baaReference; };

/** A built-in stand-in for a payer may answer only where every record is fictional. A real agency gets this sentence instead of a made-up answer. */
export function noSimulator(agency: AgencyLike, payer: string, what: string): string | null { return isFictionalOnly(agency) ? null : `No electronic connection for ${what} is set up with ${payer}, so nothing was sent. Use the plan’s portal or phone, and record the answer here.`; }

/**
 * The same rule, for the parts of the product that refuse real data and hold back messages. It applies once an agency has
 * been given a kind in the console; an agency made before that keeps working as it did.
 */
export const mustBeFictional = (agency: AgencyLike): boolean => Boolean((agency.settings?.platform as { kind?: string } | undefined)?.kind) && isFictionalOnly(agency);

export interface AgencyRecord { id: string; name: string; slug: string; legal_name: string | null; npi: string | null; tax_id: string | null; timezone: string; phone: string | null; address: Record<string, string> | null; branding: Record<string, string>; settings: Record<string, unknown>; status: string; created_at: string; updated_at: string }

export async function loadAgency(id: string): Promise<AgencyRecord> {
  const [row] = await query<AgencyRecord>(`select * from agency where id = $1`, [id]);
  if (!row) throw notFound('Agency');
  return row;
}

/** Merges a change into agency.settings.platform and returns the new value. */
export async function patchPlatformInfo(agencyId: string, patch: Partial<PlatformInfo>): Promise<PlatformInfo> {
  const agency = await loadAgency(agencyId);
  const next = { ...platformInfo(agency), ...patch };
  await query(`update agency set settings = jsonb_set(settings, '{platform}', $2::jsonb), updated_at = $3 where id = $1`, [agencyId, JSON.stringify(next), now()]);
  return next;
}
