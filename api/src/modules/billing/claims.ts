// Claims: built from ready charges, checked, approved by a person, batched into a file and sent.
// What was approved is frozen; a correction is always a new linked claim, never an edit of a sent one.
import { beforeLeaving } from '../platform-console/outside.js';
import { priorAsOriginal, priorLeftOut } from './prior-claims.js';
import { syncUnitEntries } from '../casework/auth-history.js';
import { billedInPriorSystem } from '../migration/project.js';
import { sendGate, type GateAnswer } from '../platform-console/send-gate.js';
import { closeTask, createTask, notify } from '../clinical/common.js';
import { fieldError } from '../../platform/actions.js';
import { count, usDays } from '../../lib/words.js';
import { isMedicareB, practitionerEnrollment } from './medicare.js';
import { claimMac, macFor, macsOf, servicePlace } from './medicare-mac.js';
import { billingPeople, daysOfRule, providerFor, reportedOn, rulesOf } from './payer-rules.js';
import { withIdentity } from './claim-identity.js';
import { codeInForce, codeListed, codeMeaning, primeCodeSets } from './code-sets.js';
import { markRouteUsed, requireRoute } from './route-register.js';
import { routeForHand, WAY_WORDS, wayOf, routeMissing } from './claim-hand.js';
import { CHECKER_VERSION, claimSources, noteCheck, placedFindings, placedRejection, sourcedBoxes, sourcesOf, type SourcedBox, named } from './claim-record.js';
import { atOnce, query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { addDays, agencyDay } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, HttpError } from '../../lib/errors.js';
import type { RecordRow } from '../../platform/types.js';
import { scrubClaim, validNpi, type ScrubResult } from './claim-scrub.js';
import { diffClaimDocs } from './claim-diff.js';
import { filingStatus, filingTerms } from './deadlines.js';
import { logged } from './denials.js';
import './claim-decision.js';
import { build837P, placed, validate837P, type Adjustment, type ClaimDoc, type ClaimExtra, type ClaimLineDoc, type InterchangeOptions, type OtherPayerDoc, type RenderingProvider } from './edi837.js';
import { build837I, validate837I, VERSION_837I } from './edi837i.js';
import { billTypeDigits, DEFAULT_KEYS, NEEDED_FOR, needsAdmissionDate, resolveFacility, type FacilityDoc, type FacilityInput, type ProviderInput } from './facility.js';
import { countyWork } from './claim-county.js';
import { countyFormat, countySheets, invoiceSheets, oneDayOneProvider, templateFor } from './claim-invoice.js';
import { attachmentsOf } from './claim-attachments.js';
import { approvedRoute } from './route-register.js';
import { cms1500, invoicePayload, portalWorksheet, type FormBox } from './forms.js';
import { ub04 } from './ub04.js';
import { checkTypedUnits, overrideCheck, recheckLine, recomputeAuthorization, repriceLine } from './lines.js';
import { billingSettings, clockTime, create, find, get, isoDate, logBilling, modifiersOf, n, nextControl, ofCategory, round2, rows, sha256, staffFacts, today, update, type Row } from './store.js';
import { noteDiagnoses } from './note-codes.js';
import { transportFor, transportStatus } from './transports.js';
import { countAnswers, holdForSending, notWaiting, waitingIn } from './batch-work.js';
import { assertPlanMayKnow, planLimit } from '../compliance/limits.js';

const SENT = ['submitted', 'accepted', 'adjudicated', 'closed'];
const filingIndicatorFor = (payerType: unknown) => ({ medi_cal_mcp: 'MC', medi_cal_ffs: 'MC', medicare_b: 'MB', medicare_advantage: '16', commercial: 'CI', county: 'ZZ', grant: 'ZZ', self_pay: 'ZZ' } as Record<string, string>)[String(payerType)] ?? 'ZZ';
const normDx = (code: string) => code.toUpperCase().replace(/\./g, '');
const raw = async (ctx: Ctx, object: string, id: unknown): Promise<Row | null> => (id ? (await openTags('billing', () => query<Row>(`select * from o_${object} where id = $1 and agency_id = $2 and deleted_at is null`, [id, ctx.agency.id])))[0] ?? null : null);

export async function loadClaimLines(ctx: Ctx, claim: Row): Promise<Row[]> {
  if (claim.primary_claim_id) {
    const ids = ((claim.prior_payments?.lines ?? []) as Row[]).map((l) => l.lineId);
    return ids.length ? rows(ctx, 'service_line', 't.id = any($2::uuid[])', [ids], 'order by t.service_date asc, t.number asc') : [];
  }
  return rows(ctx, 'service_line', 't.claim_id = $2', [claim.id], 'order by t.service_date asc, t.number asc');
}

/**
 * The charges a claim billed when it was sent. A replaced claim's charges have moved to the replacement,
 * so for it they are read from the copy frozen at approval. A payer's reversal of the original is matched with these.
 */
export async function linesAsSent(ctx: Ctx, claim: Row): Promise<Row[]> {
  const current = await loadClaimLines(ctx, claim);
  if (current.length || !['superseded', 'voided'].includes(String(claim.status))) return current;
  const ids = (((claim.snapshot as Row | null)?.lines ?? []) as Row[]).map((l) => l.serviceLineId).filter(Boolean);
  return ids.length ? rows(ctx, 'service_line', 't.id = any($2::uuid[])', [ids], 'order by t.service_date asc, t.number asc') : [];
}

/** The billing provider for the claim: the one it names, else the one in effect on its first date of service. */
const claimProvider = async (ctx: Ctx, claim: Row, contract: Row | null, lines: Row[]): Promise<Row | null> => (await raw(ctx, 'billing_provider', claim.billing_provider_id)) ?? (await providerFor(ctx, contract, String(isoDate(lines[0]?.service_date ?? claim.service_from) ?? today(ctx)))).provider;

/** Where each facility value on a claim came from, so the screen can say which ones were filled in. */
export type FacilitySource = 'claim' | 'contract' | 'site' | 'agency' | 'charges' | 'episode' | 'member';

const personName = (name: string): { firstName: string | null; lastName: string } => { const parts = name.trim().split(/\s+/); return { lastName: parts.length > 1 ? parts[parts.length - 1]! : parts[0] ?? '', firstName: parts.length > 1 ? parts.slice(0, -1).join(' ') : null }; };

/** A provider named on a facility claim: a staff member's name and NPI from their staff record, or a person outside the agency as typed. */
async function facilityProvider(ctx: Ctx, p: ProviderInput | null | undefined): Promise<RenderingProvider | null> {
  if (!p) return null;
  if (p.user_id) { const staff = await staffFacts(ctx, p.user_id); return staff ? { ...personName(String(staff.name)), npi: staff.npi ?? '', taxonomy: staff.taxonomy ?? null } : null; }
  return p.last_name ? { lastName: p.last_name, firstName: p.first_name ?? null, npi: p.npi ?? '', taxonomy: p.taxonomy ?? null } : null;
}

/** The facility part of a claim: what was entered on the claim, then the contract's, the site's and the agency's standing values. */
async function facilityOf(ctx: Ctx, claim: Row, facts: { contract: Row | null; member: Row | null; provider: Row | null; lines: Row[] }): Promise<{ doc: FacilityDoc; input: FacilityInput; sources: Record<string, FacilitySource> }> {
  const { contract, member, provider, lines } = facts;
  const own = (claim.facility ?? {}) as FacilityInput;
  const ids = async (object: string, list: unknown[]) => { const unique = [...new Set(list.filter(Boolean))]; return unique.length === 1 ? raw(ctx, object, unique[0]) : null; };
  const episode = await ids('episode', lines.map((l) => l.episode_id));
  const noteSites = await Promise.all([...new Set(lines.map((l) => l.note_id).filter(Boolean))].map(async (id) => (await raw(ctx, 'note', id))?.site_id));
  const site = (await ids('site', noteSites)) ?? (noteSites.some(Boolean) ? null : await raw(ctx, 'site', episode?.site_id));
  const levels: Array<[FacilitySource, FacilityInput]> = [['contract', (contract?.facility_defaults ?? {}) as FacilityInput], ['site', { bill_type: billTypeDigits(site?.bill_type) }], ['agency', billingSettings(ctx).facility as FacilityInput]];
  const input = resolveFacility(own, ...levels.map(([, v]) => v));
  const sources: Record<string, FacilitySource> = {};
  for (const key of Object.keys(input) as Array<keyof FacilityInput>) sources[key] = key in own ? 'claim' : levels.find(([, v]) => { const x = v[key]; return !(x === null || x === undefined || x === '' || (Array.isArray(x) && !x.length)); })?.[0] ?? 'claim';
  const dates = lines.map((l) => String(l.service_date)).sort();
  const fill = <K extends keyof FacilityInput>(key: K, value: FacilityInput[K] | null | undefined, source: FacilitySource) => { if (!(key in own) && !input[key] && value) { input[key] = value as FacilityInput[K]; sources[key] = source; } };
  const bill = billTypeDigits(input.bill_type) ?? '';
  fill('statement_from', dates[0], 'charges'); fill('statement_to', dates[dates.length - 1], 'charges');
  fill('medical_record_number', member?.number as string, 'member');
  if (needsAdmissionDate(bill.slice(0, 3))) fill('admission_date', isoDate(episode?.enrolled_on), 'episode');
  const sameAddress = !site?.street || String(site.street).trim().toUpperCase() === String(provider?.street ?? '').trim().toUpperCase();
  return {
    input, sources,
    doc: {
      billType: bill.slice(0, 3), billFrequency: bill.slice(3) || '1', statementFrom: input.statement_from ?? '', statementTo: input.statement_to ?? '', admissionDate: input.admission_date ?? null, admissionHour: input.admission_hour ?? null, admissionType: input.admission_type ?? null,
      pointOfOrigin: input.point_of_origin ?? null, dischargeHour: input.discharge_hour ?? null, dischargeStatus: input.discharge_status ?? null, medicalRecordNumber: input.medical_record_number ?? null, conditionCodes: input.condition_codes ?? [], occurrences: input.occurrences ?? [],
      occurrenceSpans: input.occurrence_spans ?? [], values: input.values ?? [], accidentState: input.accident_state ?? null, admittingDiagnosis: input.admitting_diagnosis ?? null, visitReasons: input.visit_reasons ?? [], externalCauses: input.external_causes ?? [],
      presentOnAdmission: Object.fromEntries(Object.entries(input.present_on_admission ?? {}).map(([k, v]) => [normDx(k), v])), drg: input.drg ?? null, principalProcedure: input.principal_procedure ?? null, otherProcedures: input.other_procedures ?? [],
      attending: await facilityProvider(ctx, input.attending), operating: await facilityProvider(ctx, input.operating), otherOperating: await facilityProvider(ctx, input.other_operating), referring: await facilityProvider(ctx, input.referring), reportRendering: Boolean(input.report_rendering),
      serviceFacility: site && !sameAddress && site.city && site.state && site.zip ? { name: String(site.name), npi: validNpi(site.npi) && site.npi !== provider?.npi ? String(site.npi) : null, street: String(site.street), unit: site.unit ?? null, city: String(site.city), state: String(site.state), zip: String(site.zip) } : null,
    },
  };
}

/** The facility details a person edits on a draft: the values in use and where each came from. */
export async function facilityForm(ctx: Ctx, claim: Row): Promise<{ values: FacilityInput; sources: Record<string, FacilitySource> } | null> {
  if (claim.form !== '837i') return null;
  const contract = await raw(ctx, 'payer_contract', claim.contract_id);
  const lines = await loadClaimLines(ctx, claim); const provider = await claimProvider(ctx, claim, contract, lines);
  const { input, sources } = await facilityOf(ctx, claim, { contract, provider, member: await raw(ctx, 'member', claim.member_id), lines });
  return { values: input, sources };
}

/** Saves the billing type or the facility details of a draft claim and checks it again. A value cleared here is empty on this claim, whatever the default. */
/** The extra details entered on a claim, in the form's own shape. */
export const EXTRA_FIELDS = ['accident_type', 'accident_date', 'accident_state', 'onset_date', 'initial_treatment_date', 'unable_from', 'unable_to', 'admitted_on', 'admitted_at', 'discharged_on', 'discharged_at', 'referral_number', 'epsdt', 'epsdt_referral', 'special_program', 'outside_lab', 'outside_lab_amount', 'outside_lab_npi', 'claim_note'] as const;
function extraOf(claim: Row): ClaimExtra | null {
  if (!EXTRA_FIELDS.some((k) => claim[k])) return null;
  const day = (k: string) => isoDate(claim[k]);
  return {
    accident: claim.accident_type ? { type: claim.accident_type, date: day('accident_date'), state: claim.accident_state ?? null } : null, onsetDate: day('onset_date'), initialTreatmentDate: day('initial_treatment_date'), unableFrom: day('unable_from'), unableTo: day('unable_to'),
    admittedOn: day('admitted_on'), dischargedOn: day('discharged_on'), referralNumber: claim.referral_number ?? null, epsdt: claim.epsdt === true, epsdtReferral: claim.epsdt_referral ?? null, specialProgram: claim.special_program ?? null,
    outsideLab: claim.outside_lab === true ? { amount: n(claim.outside_lab_amount), npi: (claim.outside_lab_npi as string) ?? null } : null,
  };
}

export async function saveFacility(ctx: Ctx, claimId: string, input: { form?: '837p' | '837i'; facility?: FacilityInput; reset?: boolean }): Promise<RecordRow> {
  const claim = await get(ctx, 'claim', claimId);
  if (claim.status !== 'draft') throw badRequest('Only a draft claim can be changed. Return it to draft first.');
  if (claim.frequency === '8') throw badRequest('A void repeats the claim it cancels and cannot be changed.');
  const patch: Row = {};
  if (input.form && input.form !== claim.form) {
    if (claim.frequency === '7') throw badRequest('A replacement has the same billing type as the claim it replaces. To change the type, void the original and bill again.');
    if (claim.form === 'invoice') throw badRequest('An invoice has no billing type.');
    patch.form = input.form;
  }
  if (input.reset) patch.facility = null;
  else if (input.facility) {
    // Only what differs from the standing values is kept on the claim, so a corrected default still reaches the others.
    const before = await facilityForm(ctx, { ...claim, form: '837i' });
    const own: Row = { ...((claim.facility ?? {}) as Row) };
    for (const [key, value] of Object.entries(input.facility)) {
      const was = (before?.values as Row | undefined)?.[key];
      const blank = (v: unknown) => v === null || v === undefined || v === '' || v === false || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v as object).length);
      if (key in own || !(blank(was) && blank(value)) && JSON.stringify(was ?? null) !== JSON.stringify(value ?? null)) own[key] = value ?? null;
    }
    patch.facility = own;
  }
  if (!Object.keys(patch).length) return claim;
  await update(ctx, 'claim', claimId, patch, patch.form ? `Billing type changed to ${patch.form === '837i' ? 'institutional (837I, UB-04)' : 'professional (837P, CMS-1500)'}` : input.reset ? 'Institutional details set back to the defaults' : 'Institutional details changed');
  return (await scrub(ctx, claimId)).claim;
}

/** Only these may be standing values; the rest belong to one claim. */
export const facilityDefaults = (value: FacilityInput): FacilityInput => Object.fromEntries(Object.entries(value).filter(([k]) => (DEFAULT_KEYS as readonly string[]).includes(k))) as FacilityInput;

/** The site a charge was given at: its own, else its note's. */
const siteOf = async (ctx: Ctx, line: Row): Promise<Row | null> => (await raw(ctx, 'site', line.site_id)) ?? raw(ctx, 'site', (await raw(ctx, 'note', line.note_id))?.site_id);

/** The claim as it would be sent. A claim that has been approved always returns its frozen copy. */
export async function buildClaimDoc(ctx: Ctx, claim: Row): Promise<ClaimDoc> {
  if (claim.snapshot && (claim.status !== 'draft' || claim.frequency === '8')) return claim.snapshot as ClaimDoc;
  const [member, payer, coverage, contract, lines, original] = await Promise.all([
    raw(ctx, 'member', claim.member_id), raw(ctx, 'payer', claim.payer_id), raw(ctx, 'coverage', claim.coverage_id), raw(ctx, 'payer_contract', claim.contract_id),
    loadClaimLines(ctx, claim), raw(ctx, 'claim', claim.original_claim_id),
  ]);
  const provider = await claimProvider(ctx, claim, contract, lines);
  // The payer's recorded rules on the first date: which providers are named, and where taxonomy codes stand (BILL-005, 007, 041).
  const payerRules = await rulesOf(ctx, claim.payer_id, claim.contract_id, String(isoDate(lines[0]?.service_date ?? claim.service_from) ?? today(ctx))); const taxonomyRule = String(payerRules.find((r) => r.kind === 'taxonomy')?.report_as ?? 'both');
  const useProviderAddress = Boolean(member?.confidential_address) || (Boolean(member?.no_fixed_address) && !member?.street);
  const addressOf = useProviderAddress ? provider : member;

  const manual = typeof claim.diagnosis_codes === 'string' && claim.diagnosis_codes.trim() ? claim.diagnosis_codes.split(/[\s,;]+/).filter(Boolean).map((d: string) => d.toUpperCase()) : null;
  const diagnoses: string[] = manual ? [...manual] : [];
  if (!manual) for (const l of lines) for (const d of [l.diagnosis_1, l.diagnosis_2, l.diagnosis_3, l.diagnosis_4]) if (d && !diagnoses.some((x) => normDx(x) === normDx(d))) diagnoses.push(String(d).toUpperCase());
  // A charge holds four codes; the claim names up to twelve, so the rest of what billing coded on the notes follows.
  if (!manual) for (const x of lines.length ? await rows(ctx, 'note', 't.id = any($2::uuid[])', [lines.map((l) => l.note_id).filter(Boolean)]) : []) for (const d of noteDiagnoses(x).slice(4)) if (diagnoses.length < 12 && !diagnoses.some((y) => normDx(y) === normDx(d))) diagnoses.push(d);

  const authCache = new Map<string, string | null>();
  const authNumber = async (id: string | null) => {
    if (!id) return null;
    if (!authCache.has(id)) { const a = await raw(ctx, 'authorization', id); authCache.set(id, (a?.plan_reference as string) ?? null); }
    return authCache.get(id) ?? null;
  };
  const staffCache = new Map<string, RenderingProvider | null>();
  const renderingOf = async (l: Row): Promise<RenderingProvider | null> => {
    if (!l.rendering_npi || !validNpi(l.rendering_npi)) return null;
    const key = `${l.rendering_user_id}|${l.rendering_npi}`;
    if (!staffCache.has(key)) {
      const staff = await staffFacts(ctx, l.rendering_user_id);
      const parts = (staff?.name ?? '').trim().split(/\s+/);
      staffCache.set(key, { lastName: parts.length > 1 ? parts[parts.length - 1]! : parts[0] ?? 'PROVIDER', firstName: parts.length > 1 ? parts.slice(0, -1).join(' ') : null, npi: l.rendering_npi, taxonomy: staff?.taxonomy ?? null });
    }
    return staffCache.get(key) ?? null;
  };

  // A Medicare service by staff who are not enrolled is billed under the supervising provider, named as the payer's rule says.
  const named = (name: string, npi: string): RenderingProvider => { const parts = name.trim().split(/\s+/); return { lastName: parts.length > 1 ? parts[parts.length - 1]! : parts[0] ?? 'PROVIDER', firstName: parts.length > 1 ? parts.slice(0, -1).join(' ') : null, npi }; };
  const providersOf = async (l: Row): Promise<{ rendering: RenderingProvider | null; supervising: RenderingProvider | null }> => {
    const own = await renderingOf(l);
    if (!isMedicareB(payer)) {
      const how = await reportedOn(ctx, { line: l, payer, rules: payerRules, staff: await staffFacts(ctx, l.rendering_user_id, String(l.service_date)), form: claim.form ?? null, date: String(l.service_date) });
      if (!how || (how.rendering === 'person' && !how.supervising)) return { rendering: own, supervising: null };
      const over = how.supervisor?.npi && validNpi(how.supervisor.npi) ? { ...named(how.supervisor.name, how.supervisor.npi), taxonomy: how.supervisor.taxonomy } : null;
      return { rendering: how.rendering === 'none' ? null : how.rendering === 'supervisor' ? over : own, supervising: how.supervising ? over : null };
    }
    if (!l.supervising_user_id) return { rendering: own, supervising: null };
    const date = String(l.service_date);
    if (await practitionerEnrollment(ctx, l.rendering_user_id, date)) return { rendering: own, supervising: null };
    const enrolled = await practitionerEnrollment(ctx, l.supervising_user_id, date);
    const staff = await staffFacts(ctx, l.supervising_user_id);
    if (!enrolled?.npi || !staff) return { rendering: own, supervising: null };
    const supervisor = named(String(staff.name), String(enrolled.npi));
    return payer?.incident_to_reporting === 'rendering_plus_supervisor' ? { rendering: own, supervising: supervisor } : { rendering: supervisor, supervising: null };
  };
  const referringOf = async (l: Row): Promise<RenderingProvider | null> => {
    const c = await raw(ctx, 'contact', l.referring_provider_id);
    return c?.npi ? { lastName: String(c.last_name), firstName: (c.first_name as string) ?? null, npi: String(c.npi) } : null;
  };
  const facility = claim.form === '837i' ? await facilityOf(ctx, claim, { contract, member, provider, lines }) : null;
  if (facility) await primeCodeSets(ctx.agency.id);
  // Revenue code: the one on the charge, its rate's, its service code's, then the standing one for the contract or agency.
  const revenueOf = async (l: Row): Promise<{ code: string | null; name: string | null }> => {
    const rate = await raw(ctx, 'rate', l.rate_id);
    const service = l.service_code ? (await rows(ctx, 'service_code', `t.code = $2 and coalesce(t.modifier_1, '') = $3`, [l.service_code, l.modifier_1 ?? ''], 'limit 1'))[0] ?? (await rows(ctx, 'service_code', 't.code = $2', [l.service_code], 'limit 1'))[0] : null;
    const code = (l.revenue_code || rate?.revenue_code || service?.revenue_code || facility!.input.revenue_code || null) as string | null;
    return { code, name: (code ? codeMeaning(ctx.agency.id, 'revenue_code', code, String(l.service_date))?.description : null) ?? (rate?.description as string) ?? (service?.name as string) ?? null };
  };
  // Every payer that decided before this one, in the order they paid.
  const priors = claim.prior_payments ? [...((claim.prior_payments.earlier ?? []) as Row[]), claim.prior_payments as Row] : [];
  const lineDocs: ClaimLineDoc[] = [];
  for (const [i, l] of lines.entries()) {
    const own = [l.diagnosis_1, l.diagnosis_2, l.diagnosis_3, l.diagnosis_4].filter(Boolean).map((d: string) => diagnoses.findIndex((x) => normDx(x) === normDx(d)) + 1).filter((p: number) => p > 0);
    const decided = priors.flatMap((p) => { const x = ((p.lines ?? []) as Row[]).find((y) => y.lineId === l.id); return x ? [{ payerId: String(p.payerId ?? ''), paid: n(x.paid), paidDate: x.paidDate ?? p.paidDate ?? null, units: x.units ?? null, adjustments: (x.adjustments ?? []) as Adjustment[] }] : []; });
    const revenue = facility ? await revenueOf(l) : null;
    lineDocs.push({
      ...(revenue ? { revenueCode: revenue.code, revenueName: revenue.name, nonCovered: l.non_covered ? n(l.non_covered) : null } : {}),
      lineNumber: i + 1, controlNumber: String(l.number), serviceLineId: l.id, serviceDate: String(l.service_date), ...(l.service_to ? { serviceDateTo: String(l.service_to) } : {}), ...(l.line_note ? { note: String(l.line_note) } : {}), code: String(l.service_code ?? ''), modifiers: modifiersOf(l), description: null,
      charge: n(l.charge), units: n(l.units), minutes: l.minutes ?? null, ...(l.ndc ? { drug: { ndc: String(l.ndc), quantity: n(l.ndc_quantity), unit: String(l.ndc_unit) } } : {}), placeOfService: l.place_of_service ?? null, pointers: own.length ? own.slice(0, 4) : diagnoses.length ? [1] : [],
      authorizationNumber: await authNumber(l.authorization_id), authorizationExempt: Boolean(contract?.auth_exempt_outreach) && Boolean(l.is_outreach), ...(await providersOf(l)), referring: await referringOf(l),
      ...(decided.length ? { adjudication: decided } : {}),
    });
  }
  // A charge that needs no authorization does not stop the others' number from standing on the claim.
  const auths = [...new Set(lineDocs.filter((l) => !l.authorizationExempt || l.authorizationNumber).map((l) => l.authorizationNumber ?? ''))];
  const claimAuth = (claim.authorization_number as string) || (auths.length === 1 && auths[0] ? auths[0] : null);
  const renderings = [...new Set(lineDocs.map((l) => l.rendering?.npi ?? ''))];
  const posCount = new Map<string, number>();
  for (const l of lineDocs) if (l.placeOfService) posCount.set(l.placeOfService, (posCount.get(l.placeOfService) ?? 0) + 1);
  const pos = (claim.place_of_service as string) || [...posCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  const dates = lineDocs.map((l) => l.serviceDate).sort();
  const otherPayers: OtherPayerDoc[] = priors.map((prior, i) => ({
    responsibility: i === 0 ? 'P' as const : 'S' as const, name: String(prior.payerName ?? ''), payerId: String(prior.payerId ?? ''), filingIndicator: String(prior.filingIndicator ?? 'ZZ'), memberId: String(prior.memberId ?? ''),
    subscriberLastName: String(member?.last_name ?? ''), subscriberFirstName: (member?.first_name as string) ?? null, groupNumber: prior.groupNumber ?? null,
    paidAmount: n(prior.paidAmount), paidDate: prior.paidDate ?? null, adjustments: (prior.adjustments ?? []) as Adjustment[],
  }));
  // The agency's own enrollment with this payer, when it says that claims carry its number.
  const [enrolled] = await query<{ provider_number: string }>(`select provider_number from o_payer_enrollment where agency_id = $1 and deleted_at is null and payer_id = $2 and kind in ('group', 'site_addition') and on_claims = true and status = 'approved' and coalesce(provider_number, '') <> '' and (effective_date is null or effective_date <= $3) and (end_date is null or end_date >= $3) order by (kind = 'group') desc, effective_date desc nulls last limit 1`, [ctx.agency.id, claim.payer_id, dates[0] ?? today(ctx)]);
  const attached = (await attachmentsOf(ctx, claim.id)).map((a) => ({ kind: a.kind, way: a.way, control: a.control }));
  const payerProviderNumber = enrolled?.provider_number ?? null;
  const sex = member?.sex_at_birth === 'F' || member?.sex_at_birth === 'M' ? member.sex_at_birth : 'U';
  // Medicare Part B: the contractor of the place of service, with its own IDs (BILL-293).
  const mac = isMedicareB(payer) && claim.form !== 'invoice' ? claimMac(await macsOf(ctx, payer!.id), await Promise.all(lines.map(async (l) => ({ date: String(l.service_date), place: servicePlace(l, { member, provider, site: await siteOf(ctx, l) }) })))) : null;
  const doc: ClaimDoc = {
    claimId: claim.id, claimNumber: String(claim.number), frequency: (['7', '8'].includes(claim.frequency) ? claim.frequency : '1') as ClaimDoc['frequency'], originalPayerClaimNumber: ['7', '8'].includes(claim.frequency) ? (original?.payer_claim_number as string) ?? (claim.prior_payer_claim_number as string) ?? null : null,
    billingProvider: {
      name: String(provider?.legal_name ?? ''), clia: (provider?.clia_number as string) ?? null, npi: String(provider?.npi ?? ''), taxId: (provider?.tax_id as string) ?? null, taxonomy: provider?.taxonomy ?? null, street: provider?.street ?? null, unit: provider?.unit ?? null,
      city: provider?.city ?? null, state: provider?.state ?? null, zip: provider?.zip ?? null, phone: provider?.phone ?? null, contactName: provider?.contact_name ?? null, payerProviderNumber,
      payTo: provider?.pay_to_street ? { street: provider.pay_to_street, unit: provider.pay_to_unit ?? null, city: provider.pay_to_city ?? null, state: provider.pay_to_state ?? null, zip: provider.pay_to_zip ?? null } : null,
    },
    subscriber: {
      memberId: String(coverage?.member_number_text ?? member?.cin ?? member?.plan_member_id ?? ''), lastName: String(member?.last_name ?? ''), firstName: String(member?.first_name ?? ''), middleName: member?.middle_name ?? null,
      dob: isoDate(member?.date_of_birth), sex, street: addressOf?.street ?? null, unit: addressOf?.unit ?? null, city: addressOf?.city ?? null, state: addressOf?.state ?? null, zip: addressOf?.zip ?? null,
      groupNumber: coverage?.group_number ?? null, phone: useProviderAddress ? null : member?.phone ?? null,
    },
    ...(mac ? { mac: mac.mac, ...(mac.problem ? { macProblem: { message: mac.problem, place: /is needed/.test(mac.problem) ? mac.place?.from ?? null : null, id: mac.place?.id ?? null } } : {}) } : {}),
    payer: { name: mac?.mac?.name ?? String(payer?.name ?? ''), payerId: mac?.mac?.payerId ?? String(payer?.payer_id ?? ''), filingIndicator: String(contract?.claim_filing_indicator || filingIndicatorFor(payer?.type)), responsibility: priors.length ? (priors.length > 1 ? 'T' : 'S') : n(claim.payer_rank) >= 3 ? 'T' : n(claim.payer_rank) === 2 ? 'S' : 'P', address: payer?.claims_address ?? null },
    placeOfService: pos, diagnoses, authorizationNumber: claimAuth, totalCharge: round2(lineDocs.reduce((sum, l) => sum + l.charge, 0)), serviceFrom: dates[0] ?? '', serviceTo: dates[dates.length - 1] ?? '',
    ...(attached.length ? { attachments: attached } : {}), delayReason: claim.delay_reason ?? null, note: (claim.claim_note as string) || null, extra: facility ? null : extraOf(claim), rendering: renderings.length === 1 && renderings[0] ? lineDocs[0]!.rendering ?? null : null,
    referring: new Set(lineDocs.map((l) => l.referring?.npi ?? '')).size === 1 && lineDocs[0]?.referring?.npi ? lineDocs[0].referring : null,
    supervising: new Set(lineDocs.map((l) => l.supervising?.npi ?? '')).size === 1 && lineDocs[0]?.supervising?.npi ? lineDocs[0].supervising : null, otherPayers, ...(facility ? { facility: facility.doc } : {}), lines: lineDocs,
  };
  return placed(await withIdentity(ctx, doc, claim, provider, lines), taxonomyRule as InterchangeOptions['taxonomy']);
}

/** Brings a claim's totals up to date from its charges and the ledger. */
export async function recomputeClaim(ctx: Ctx, claimId: string): Promise<RecordRow> {
  const claim = await get(ctx, 'claim', claimId);
  if (claim.frequency === '8') return claim;
  const tx0 = await query<{ type: string; total: number }>(`select type, coalesce(sum(amount), 0)::float as total from o_billing_transaction where agency_id = $1 and deleted_at is null and claim_id = $2 and status = 'posted' group by type`, [ctx.agency.id, claimId]);
  if (['superseded', 'voided'].includes(String(claim.status))) {
    // A replaced or voided claim keeps what it billed as sent; its charges now belong to the replacement (or are not billable),
    // so it carries no balance of its own. Its ledger totals still show what was posted to it, reversals included.
    const s0 = (...types: string[]) => round2(tx0.filter((t) => types.includes(t.type)).reduce((sum, t) => sum + t.total, 0));
    return update(ctx, 'claim', claimId, { total_paid: s0('payment', 'recoupment'), total_adjusted: s0('adjustment', 'other_adjustment'), written_off: s0('write_off'), patient_responsibility: s0('patient_responsibility'), balance: 0 });
  }
  const lines = await loadClaimLines(ctx, claim);
  const tx = await query<{ type: string; total: number }>(`select type, coalesce(sum(amount), 0)::float as total from o_billing_transaction where agency_id = $1 and deleted_at is null and claim_id = $2 and status = 'posted' group by type`, [ctx.agency.id, claimId]);
  const sum = (...types: string[]) => round2(tx.filter((t) => types.includes(t.type)).reduce((s, t) => s + t.total, 0));
  const dates = lines.map((l) => String(l.service_date)).sort();
  const deadlines = lines.map((l) => l.filing_deadline as string | null).filter(Boolean).sort();
  const patch: Row = {
    total_charge: round2(lines.reduce((s, l) => s + n(l.charge), 0)), total_expected: round2(lines.reduce((s, l) => s + n(l.expected), 0)), line_count: lines.length,
    total_paid: sum('payment', 'recoupment'), total_adjusted: sum('adjustment', 'other_adjustment'), written_off: sum('write_off'), patient_responsibility: sum('patient_responsibility'),
    balance: round2(lines.reduce((s, l) => s + n(l.balance), 0)), service_from: dates[0] ?? null, service_to: dates[dates.length - 1] ?? null, filing_deadline: deadlines[0] ?? null,
  };
  if (['adjudicated', 'closed'].includes(String(claim.status))) patch.status = patch.balance <= 0.005 ? 'closed' : 'adjudicated';
  return update(ctx, 'claim', claimId, patch);
}

// ---------- Building ----------

export interface BuildOptions { lineIds?: string[]; payerId?: string; payerCategory?: string; programId?: string; memberId?: string; through?: string }

/** Lines that say the same service of the same person on the same day. */
const dayKey = (l: Row): string => [l.service_date, l.service_code ?? l.revenue_code, ...modifiersOf(l), l.rate_id ?? '', l.rendering_user_id ?? ''].join('|');

export async function buildClaims(ctx: Ctx, options: BuildOptions = {}): Promise<{ claims: RecordRow[]; skipped: Array<{ line: string; reason: string }> }> {
  const settings = billingSettings(ctx);
  const where = [`t.status in ('ready', 'encounter_only')`, 't.claim_id is null']; if (settings.chargeApproval) where.push('t.approved_at is not null');
  const params: unknown[] = [];
  const p = (value: unknown) => { params.push(value); return `$${params.length + 1}`; };
  if (options.lineIds?.length) where.push(`t.id = any(${p(options.lineIds)}::uuid[])`);
  if (options.payerId) where.push(`t.payer_id = ${p(options.payerId)}`);
  if (options.payerCategory) where.push(ofCategory('t.payer_id', p(options.payerCategory)));
  if (options.programId) where.push(`t.program_id = ${p(options.programId)}`);
  if (options.memberId) where.push(`t.member_id = ${p(options.memberId)}`);
  if (options.through) where.push(`t.service_date <= ${p(options.through)}`);
  const lines = await rows(ctx, 'service_line', where.join(' and '), params, 'order by t.service_date asc, t.number asc limit 5000');
  const skipped: Array<{ line: string; reason: string }> = [];
  if (options.lineIds?.length) {
    const found = new Set(lines.map((l) => l.id));
    for (const id of options.lineIds) if (!found.has(id)) skipped.push({ line: id, reason: settings.chargeApproval ? 'This charge is not approved yet, or is already on a claim.' : 'This charge is not ready to bill or is already on a claim.' });
  }

  const contracts = new Map<string, Row | null>(); const byInvoice = new Map<string, boolean>(); const macs = new Map<string, Row[]>();
  const groups = new Map<string, { lines: Row[]; contract: Row | null; providerId: string | null; period: string }>();
  for (const line of lines) {
    if (!line.payer_id) { skipped.push({ line: line.number, reason: 'The charge has no payer.' }); continue; }
    // Charges that replace a claim of the prior system go on one claim, all of them or none: what is left out, the payer would take back.
    if (line.prior_payer_claim_number) { const left = await priorLeftOut(ctx, line, lines); if (left) { skipped.push({ line: line.number, reason: left }); continue; } }
    const prior = line.prior_payer_claim_number ? null : await billedInPriorSystem(ctx.agency.id, line.payer_id, String(isoDate(line.service_date))); if (prior) { skipped.push({ line: line.number, reason: prior }); continue; }
    if (!contracts.has(line.contract_id ?? '')) contracts.set(line.contract_id ?? '', await raw(ctx, 'payer_contract', line.contract_id));
    const contract = contracts.get(line.contract_id ?? '') ?? null;
    const date = String(line.service_date);
    // An invoice to a plan holds one member, day and provider; a county's format says itself what goes together.
    if (!byInvoice.has(line.payer_id)) byInvoice.set(line.payer_id, (await approvedRoute(ctx, line.payer_id, 'claims_out'))?.route_type === 'invoice');
    const invoiced = !contract?.invoice_format && ((line.claim_form ?? contract?.claim_form) === 'invoice' || byInvoice.get(line.payer_id));
    const grouping = invoiced ? 'invoice' : contract?.claim_grouping ?? 'member_month';
    const period = grouping === 'invoice' ? `${date}|${line.rendering_user_id ?? ''}` : grouping === 'member_day' ? date : grouping === 'per_line' ? line.id : grouping === 'member_authorization' ? `${date.slice(0, 7)}|${line.authorization_id ?? ''}` : date.slice(0, 7);
    const { provider, problem } = await providerFor(ctx, contract, date, line); if (problem) { skipped.push({ line: line.number, reason: problem }); continue; }
    // Services of two Medicare contractors never share a claim.
    if (!macs.has(line.payer_id)) macs.set(line.payer_id, isMedicareB(await raw(ctx, 'payer', line.payer_id)) ? await macsOf(ctx, line.payer_id) : []);
    const contractors = macs.get(line.payer_id)!; const mac = contractors.length ? macFor(contractors, servicePlace(line, { provider, member: await raw(ctx, 'member', line.member_id), site: await siteOf(ctx, line) }), date)?.id ?? 'none' : '';
    const key = line.prior_payer_claim_number ? ['prior', line.member_id, line.payer_id, line.prior_payer_claim_number].join('|') : [mac, line.member_id, line.payer_id, line.coverage_id ?? '', line.contract_id ?? '', provider?.id ?? '', period, contract?.invoice_format ? '' : line.claim_form ?? ''].join('|');
    if (!groups.has(key)) groups.set(key, { lines: [], contract, providerId: provider?.id ?? null, period: date.slice(0, 7) });
    groups.get(key)!.lines.push(line);
  }

  const claims: RecordRow[] = [];
  for (const group of groups.values()) {
    const max = Math.min(group.contract?.claim_form === '837i' ? 999 : 50, Math.max(1, n(group.contract?.max_lines_per_claim) || settings.maxLinesPerClaim));
    for (let i = 0; i < group.lines.length; i += max) {
      const chunk = group.lines.slice(i, i + max);
      const first = chunk[0]!;
      const claim = await create(ctx, 'claim', {
        member_id: first.member_id, payer_id: first.payer_id, coverage_id: first.coverage_id ?? null, billing_provider_id: group.providerId, contract_id: first.contract_id ?? null,
        form: group.contract?.invoice_format ? 'invoice' : first.claim_form ?? group.contract?.claim_form ?? '837p', ...(first.prior_payer_claim_number ? { frequency: '7', rebilled: true, prior_payer_claim_number: first.prior_payer_claim_number } : { frequency: '1' }), status: 'draft', payer_rank: 1, prepared_by: ctx.user.id, claim_period: group.period, owner_id: ctx.user.id,
      });
      for (const line of chunk) await update(ctx, 'service_line', line.id, { claim_id: claim.id, status: 'on_claim', hold_reason: null, hold_detail: null });
      await recomputeClaim(ctx, claim.id);
      await scrub(ctx, claim.id);
      // The contract says whether the same service twice in a day goes as one line (BILL-054).
      if (group.contract?.same_day_lines === 'combined' && new Set(chunk.map(dayKey)).size < chunk.length) await combineLines(ctx, claim.id);
      claims.push(await get(ctx, 'claim', claim.id));
    }
  }
  if (claims.length) await logBilling(ctx, `Built ${claims.length} ${claims.length === 1 ? 'claim' : 'claims'} from ${lines.length - skipped.length} charges`);
  return { claims, skipped };
}

/** Runs the claim checks and stores the result on the claim. */
/** What a claim is found by besides its own fields: the staff and sites of its charges and why any of them is on hold. */
const distinct = (list: unknown[]) => [...new Set(list.filter(Boolean).map(String))].sort();
const findBy = (lines: Row[]) => ({ staff_ids: distinct(lines.map((l) => l.rendering_user_id)), site_ids: distinct(lines.map((l) => l.site_id)), hold_reasons: distinct(lines.flatMap((l) => ((l.check_results?.findings ?? []) as Row[]).filter((f) => f.level === 'hold' || f.level === 'refuse').map((f) => f.reason))) });
export async function scrub(ctx: Ctx, claimId: string): Promise<ScrubResult & { claim: RecordRow }> {
  let claim = await get(ctx, 'claim', claimId);
  // A draft made before the county's own invoice format was on the contract becomes an invoice.
  if (claim.status === 'draft' && claim.form !== 'invoice' && await countyFormat(ctx, claim)) claim = await update(ctx, 'claim', claimId, { form: 'invoice' }, 'The county contract accepts only its own invoice');
  // A charge whose rate or fee was missing when it was made gets it now; a price somebody typed stays (BILL-088).
  if (claim.status === 'draft' && claim.frequency !== '8' && !claim.primary_claim_id) {
    let filled = false; for (const l of await loadClaimLines(ctx, claim)) if (l.charge === null || l.charge === undefined) filled = (await repriceLine(ctx, l.id)).charge !== null || filled;
    if (filled) claim = await recomputeClaim(ctx, claimId);
  }
  const doc = await buildClaimDoc(ctx, claim);
  const [contract, payer, lines] = await Promise.all([raw(ctx, 'payer_contract', claim.contract_id), raw(ctx, 'payer', claim.payer_id), loadClaimLines(ctx, claim)]);
  const settings = billingSettings(ctx);
  const isVoid = claim.frequency === '8';
  const lineWarnings: Array<{ line: string; message: string; staff_user_id?: string }> = [];
  const heldLines: string[] = [];
  if (!isVoid && !claim.primary_claim_id) {
    for (const l of lines) {
      const findings = ((l.check_results?.findings ?? []) as Row[]);
      if (findings.some((x) => x.level === 'hold' || x.level === 'refuse')) heldLines.push(String(l.number));
      for (const x of findings) if (x.level === 'warning' && !['terms_not_confirmed', 'filing_due_soon', 'late_filing_reduction', 'no_filing_rule'].includes(x.code)) lineWarnings.push({ line: String(l.number), message: String(x.message), ...(l.rendering_user_id && /^(staff_|provider_)/.test(String(x.code)) ? { staff_user_id: String(l.rendering_user_id) } : {}) });
    }
  }
  const sent = SENT.includes(String(claim.status)) || isVoid || claim.frequency === '7';
  const filing = doc.serviceFrom && !sent ? filingStatus(doc.serviceFrom, filingTerms(contract, payer), today(ctx), payer ? daysOfRule(await rulesOf(ctx, payer.id, null, today(ctx)), 'filing_alert', settings.filingWarnDays) : settings.filingWarnDays) : { state: 'on_time', message: '' };
  const other = !isVoid && !claim.primary_claim_id && lines.length ? await query<{ number: string }>(
    `select c.number from o_claim c where c.agency_id = $1 and c.deleted_at is null and c.id <> $2 and c.status not in ('voided', 'superseded') and c.primary_claim_id is null and coalesce(c.frequency, '1') <> '8'
        and exists (select 1 from o_service_line l where l.claim_id = c.id and l.deleted_at is null and l.member_id = $3 and (l.service_date, coalesce(l.service_code, l.revenue_code)) in (select service_date, coalesce(service_code, revenue_code) from o_service_line where claim_id = $2 and deleted_at is null)
                      and coalesce(l.modifier_1, '') || coalesce(l.modifier_2, '') in (select coalesce(modifier_1, '') || coalesce(modifier_2, '') from o_service_line x where x.claim_id = $2 and x.deleted_at is null and x.service_date = l.service_date and coalesce(x.service_code, x.revenue_code) = coalesce(l.service_code, l.revenue_code))) limit 1`,
    [ctx.agency.id, claimId, claim.member_id]) : [];
  const ownProvider = await raw(ctx, 'billing_provider', claim.billing_provider_id); const lastDay = doc.serviceTo || doc.serviceFrom;
  const providerDates = ownProvider && claim.status === 'draft' && doc.serviceFrom && ((ownProvider.effective_from && String(isoDate(ownProvider.effective_from)) > doc.serviceFrom) || (ownProvider.effective_to && String(isoDate(ownProvider.effective_to)) < lastDay));
  const noRendering = (await rulesOf(ctx, claim.payer_id, claim.contract_id, doc.serviceFrom || today(ctx))).some((r) => ['rendering_provider', 'no_npi'].includes(String(r.kind)) && r.report_as === 'billing_only');
  await primeCodeSets(ctx.agency.id);
  const attachments = await attachmentsOf(ctx, claimId);
  const result = scrubClaim(doc, {
    knownPlace: (code) => codeInForce(ctx.agency.id, 'place_of_service', code, doc.serviceFrom ?? null),
    listed: (set, code) => codeListed(ctx.agency.id, set, code, doc.serviceFrom || null),
    route: (await wayOf(ctx, claim)).way, maxLines: doc.facility ? 999 : 50, authorizationRequired: Boolean(contract?.auth_required), termsConfirmed: contract ? Boolean(contract.terms_confirmed) : true,
    heldLines, lineWarnings, filing, today: today(ctx), duplicateOf: other[0]?.number ?? null, payerActive: payer?.status !== 'inactive', noRendering,
  });
  if (doc.macProblem && !isVoid) { result.errors.push({ code: 'medicare_mac', field: doc.macProblem.place ?? 'medicare_mac', message: doc.macProblem.message }); result.passed = false; }
  if (providerDates) { result.errors.push({ code: 'billing_provider_dates', field: 'billing_provider', message: `${String(ownProvider!.legal_name)} is not in effect on every date of service of this claim. Correct the dates of the billing provider, or take the charges off and build the claim again.` }); result.passed = false; }
  // Lines already accepted as separate contacts are not a duplicate claim.
  if (result.errors.some((e) => e.code === 'duplicate_claim') && lines.every((l) => ((l.overrides ?? []) as Row[]).some((o) => o.code === 'possible_duplicate'))) {
    result.errors = result.errors.filter((e) => e.code !== 'duplicate_claim'); result.passed = result.errors.length === 0;
  }
  if (!isVoid && !claim.primary_claim_id) {
    const county = await countyWork(ctx, claim, lines, doc.serviceFrom, doc.serviceTo);
    if (county.byLine.size && !(await countyFormat(ctx, claim))) county.problems.push({ code: 'county_format', field: 'contract', message: 'The county contract has no invoice format. Classes go to the county only as an invoice in its own format.' });
    if (county.problems.length) { result.errors.push(...county.problems); result.passed = false; }
  }
  for (const f of [...result.errors, ...result.warnings]) f.message = usDays(f.message);
  if (attachments.some((a) => a.way !== 'AA' && !a.name)) result.warnings.push({ code: 'attachment_missing', message: 'An attachment of this claim was deleted. Take it off the list or upload it again.' });
  result.checked_at = now().toISOString(); result.version = CHECKER_VERSION;
  await noteCheck(ctx, claimId, result);
  const saved = await update(ctx, 'claim', claimId, { scrub_results: result, scrub_passed: result.passed, ...(doc.mac !== undefined ? { mac_name: doc.mac?.name ?? null } : {}), ...findBy(lines), ...(claim.status === 'draft' ? { diagnosis_codes: doc.diagnoses.join(', ') || null, authorization_number: doc.authorizationNumber ?? null, place_of_service: doc.placeOfService || null } : {}) });
  return { ...result, claim: saved };
}

export async function approveClaim(ctx: Ctx, claimId: string, input: { acknowledgeWarnings?: boolean; reason?: string | null; reasons?: Record<string, string>; /** What the payer corrected on its side, when an unchanged claim goes again after a rejection. */ payerFixed?: string | null } = {}): Promise<RecordRow> {
  const claim = await get(ctx, 'claim', claimId);
  if (claim.status !== 'draft') throw badRequest('Only a draft claim can be approved.');
  const settings = billingSettings(ctx);
  if (settings.separationOfDuty && claim.prepared_by === ctx.user.id) throw forbidden('You prepared this claim, so someone else must approve it. (Your agency requires two people.)');
  if (settings.documenterCannotApprove) {
    const lines = await loadClaimLines(ctx, claim);
    if (lines.some((l) => l.rendering_user_id === ctx.user.id)) throw forbidden('You documented a service on this claim, so someone else must approve it.');
  }
  const result = await scrub(ctx, claimId);
  if (!result.passed) throw badRequest(`This claim cannot be approved yet. ${result.errors.map((e) => e.message).join(' ')}`);
  if (result.warnings.length && !input.acknowledgeWarnings) throw badRequest(`Read and accept the warnings before approving. ${result.warnings.map((w) => w.message).join(' ')}`);
  // Each warning is accepted with its own reason (BILL-083); one reason given for all fills any warning without its own.
  const why = (code: string) => (input.reasons?.[code] ?? input.reason ?? '').trim();
  const unexplained = result.warnings.filter((w) => why(w.code).length < 3);
  if (unexplained.length) throw badRequest(`Give a reason for accepting each warning: ${unexplained.map((w) => w.message).join(' ')}`);
  const doc = await buildClaimDoc(ctx, result.claim);
  // A claim the payer rejected is not sent again as it was. When the payer fixed its own side, the person says so.
  const same = Boolean(claim.rejected_content) && claim.rejected_content === contentOf(doc); const fixed = (input.payerFixed ?? '').trim();
  if (same && fixed.length < 5) throw new HttpError(409, 'unchanged_after_rejection', 'Nothing on this claim changed since the payer rejected it. Correct it first. If the payer corrected its own setup, say what it changed.');
  const at = now().toISOString();
  return update(ctx, 'claim', claimId, {
    status: 'approved', approved_by: ctx.user.id, approved_at: at, approved_way: (await wayOf(ctx, claim)).way, approved_checker: CHECKER_VERSION, snapshot: doc, snapshot_sources: await sourcesOf(ctx, claim, await loadClaimLines(ctx, claim)), total_charge: doc.totalCharge,
    warnings_acknowledged: result.warnings.length ? { by: ctx.user.id, by_name: ctx.user.name, at, warnings: result.warnings.map((w) => ({ ...w, reason: why(w.code) })), reason: input.reason?.trim() || null } : null,
  }, same ? `Approved unchanged after a rejection. The payer corrected its setup: ${fixed}` : 'Reviewed and approved for sending');
}
/** What a payer reads on a claim, as a fingerprint. */
const ordered = (v: unknown): unknown => (Array.isArray(v) ? v.map(ordered) : v && typeof v === 'object' && !(v instanceof Date) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== null).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, ordered(x)])) : v);
export const contentOf = (doc: unknown): string => sha256(JSON.stringify(ordered(doc)));

export async function returnToDraft(ctx: Ctx, claimId: string, reason: string): Promise<RecordRow> {
  const claim = await get(ctx, 'claim', claimId);
  if (!['approved', 'rejected'].includes(String(claim.status))) throw badRequest('Only an approved claim that has not been sent, or a rejected claim, can go back to draft.');
  if (claim.frequency === '8') throw badRequest('A void cannot be edited. Discard it instead.');
  await notWaiting(ctx, claimId);
  const before = await rows(ctx, 'claim_submission', `t.claim_id = $2 and t.sent_at is not null and t.status not in ('test', 'withdrawn')`, [claimId], 'limit 1');
  const saved = await update(ctx, 'claim', claimId, { status: 'draft', ...(before.length ? { rebilled: true } : {}), approved_by: null, approved_at: null, approved_way: null, approved_checker: null, snapshot: null, snapshot_sources: null, batch_id: null, scrub_passed: false }, reason);
  await scrub(ctx, claimId);
  return saved;
}

async function releaseLines(ctx: Ctx, lines: Row[]): Promise<void> {
  for (const l of lines) {
    await update(ctx, 'service_line', l.id, { claim_id: null, status: 'held', hold_detail: 'Being checked.' });
    await recheckLine(ctx, l.id);
  }
}

export async function removeLine(ctx: Ctx, claimId: string, lineId: string): Promise<RecordRow> {
  const claim = await get(ctx, 'claim', claimId);
  if (claim.status !== 'draft') throw badRequest('Charges can only be removed from a draft claim.');
  const lines = (await loadClaimLines(ctx, claim)).filter((l) => l.id === lineId);
  if (!lines.length || claim.primary_claim_id) throw badRequest('That charge is not on this claim.');
  await releaseLines(ctx, lines);
  await recomputeClaim(ctx, claimId);
  return (await scrub(ctx, claimId)).claim;
}

/** Changes a charge on a draft claim (a correction before sending, or the edit inside a replacement). */
/** Accepts a check on a charge. When the charge is on a draft claim, the claim is checked again with it. */
export async function acceptCheck(ctx: Ctx, lineId: string, code: string, reason: string, basis?: string): Promise<RecordRow> {
  const line = await overrideCheck(ctx, lineId, code, reason, basis); if (line.claim_id) await scrub(ctx, String(line.claim_id)); return line;
}

export async function correctLine(ctx: Ctx, lineId: string, patch: Row, reason: string): Promise<RecordRow> {
  const line = await get(ctx, 'service_line', lineId);
  const claim = line.claim_id ? await get(ctx, 'claim', String(line.claim_id)) : null;
  if (claim && claim.status !== 'draft') throw badRequest('This charge is on a claim that has been approved or sent. Start a replacement claim to correct it.');
  const allowed = ['service_date', 'service_code', 'revenue_code', 'non_covered', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'units', 'minutes', 'charge', 'place_of_service', 'diagnosis_1', 'diagnosis_2', 'diagnosis_3', 'diagnosis_4', 'authorization_id', 'supervising_user_id', 'rendering_npi', 'service_to', 'line_note', 'start_time', 'end_time'];
  const clean: Row = {};
  for (const key of allowed) if (patch[key] !== undefined) clean[key] = patch[key];
  if (!Object.keys(clean).length) throw badRequest('Nothing to change.');
  const last = clean.service_to ?? line.service_to; if (last && String(last) < String(clean.service_date ?? line.service_date)) throw fieldError('service_to', 'The last date is before the first.');
  const touched = (...keys: string[]) => keys.some((k) => clean[k] !== undefined && String(clean[k] ?? '') !== String(line[k] ?? ''));
  const service = touched('service_date', 'service_code', 'revenue_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'units', 'minutes', 'start_time', 'end_time');
  // Hand-entered units and prices are remembered, so a later check keeps them; a new code or units without a typed
  // price is priced again from the contract (the old price never stays on new units).
  const overrides = (Array.isArray(line.overrides) ? [...(line.overrides as Row[])] : []).filter((o) => {
    const code = typeof o === 'string' ? o : String(o.code);
    if (code === 'manual_price' && clean.charge === undefined && ['service_code', 'revenue_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'units', 'minutes'].some((k) => clean[k] !== undefined)) return false;
    if (code === 'manual_units' && clean.minutes !== undefined && clean.units === undefined) return false;
    // What a person accepted was about the service as it stood. A different date, code, time or amount of it is looked at again.
    if (service && ['possible_duplicate', 'possible_overlap', 'edition_review', 'daily_maximum', 'monthly_maximum', 'units_changed', 'unit_rule_missing'].includes(code)) return false;
    if (code === 'sensitive_disclosure' && touched('diagnosis_1', 'diagnosis_2', 'diagnosis_3', 'diagnosis_4')) return false;
    if (code === 'manual_authorization' && clean.authorization_id !== undefined) return false;
    return true;
  });
  const mark = (code: string) => { if (!overrides.some((o) => (typeof o === 'string' ? o : o.code) === code)) overrides.push({ code, by: ctx.user.id, by_name: ctx.user.name, at: now().toISOString(), reason }); };
  if (clean.units !== undefined) mark('manual_units');
  if (clean.charge !== undefined) mark('manual_price');
  if (clean.authorization_id) mark('manual_authorization');
  clean.approved_at = null; clean.approved_by = null;
  clean.overrides = overrides;
  const charge = clean.charge !== undefined ? n(clean.charge) : n(line.charge);
  clean.balance = round2(charge - n(line.paid) - n(line.adjusted) - n(line.written_off));
  await update(ctx, 'service_line', lineId, clean, reason);
  if (!claim) return recheckLine(ctx, lineId);
  if (clean.charge === undefined) await repriceLine(ctx, lineId);
  const priced = await checkTypedUnits(ctx, lineId);
  await recomputeClaim(ctx, claim.id);
  await scrub(ctx, claim.id);
  return priced;
}

// ---------- Sending ----------

/**
 * Test or production for one payer, decided here and nowhere else: production only when nothing says test, neither the agency's file mode,
 * nor the payer's record, nor the payer's trading partner connection. The batch and the file inside it always carry the same answer (BILL-121).
 */
export async function fileUsage(ctx: Ctx, payer: Row | null | undefined, transaction: '837p' | '837i' | '278' | '276' = '837p'): Promise<'P' | 'T'> {
  if (!payer?.id || billingSettings(ctx).edi.usageIndicator !== 'P' || payer.edi_test_mode) return 'T';
  const { partnerFor } = await import('../edi/adapter.js'); const partner = await partnerFor(ctx, String(payer.id), transaction); return partner && partner.envelope.usage !== 'P' ? 'T' : 'P';
}

export async function envelope(ctx: Ctx, payer: Row, provider: ClaimDoc['billingProvider'], providerRow: Row | null, batchReference: string, count: number, transaction: '837p' | '837i' | '276' = '837p', usage?: 'P' | 'T', mac?: ClaimDoc['mac']): Promise<InterchangeOptions> {
  const edi = billingSettings(ctx).edi;
  // The payer's trading partner connection, when there is one, sets the envelope (IDs, qualifiers, test or production).
  const { partnerFor } = await import('../edi/adapter.js');
  const partner = payer.id ? await partnerFor(ctx, String(payer.id), transaction) : null;
  const senderId = partner?.envelope.senderId || edi.senderId || (providerRow?.submitter_id as string) || null;
  // A contractor's own receiver ID stands on a file that goes to it directly; a clearinghouse keeps its own and routes by the payer ID in the claim.
  const direct = mac && !['availity', 'stedi'].includes(partner?.route ?? '') ? mac.receiverId : null;
  const receiverId = direct || partner?.envelope.receiverId || (payer.edi_receiver_id as string) || (payer.payer_id as string) || null;
  if (!senderId) throw badRequest('Enter your sender ID (the one the payer or clearinghouse gave you) in billing settings before making an electronic file.');
  if (!receiverId) throw badRequest(`${payer.name} has no receiver ID or payer ID for electronic claims.`);
  const firstSet = await nextControl(ctx.agency.id, 'edi_set');
  for (let i = 1; i < count; i++) await nextControl(ctx.agency.id, 'edi_set');
  return {
    senderId, senderQualifier: partner?.envelope.senderQualifier || edi.senderQualifier, receiverId, receiverQualifier: partner?.envelope.receiverQualifier || 'ZZ',
    ...(partner?.profile ?? {}), ...(direct ? { applicationReceiver: direct } : partner?.envelope.applicationReceiver ? { applicationReceiver: partner.envelope.applicationReceiver } : {}), submitterName: edi.submitterName ?? provider.name, submitterId: edi.submitterId ?? senderId,
    contactName: edi.contactName ?? provider.contactName ?? null, contactPhone: edi.contactPhone ?? provider.phone ?? null, contactEmail: edi.contactEmail, receiverName: mac?.name ?? String(payer.name),
    interchangeControl: await nextControl(ctx.agency.id, 'edi_interchange'), groupControl: await nextControl(ctx.agency.id, 'edi_group'), firstSetControl: firstSet,
    usage: usage ?? await fileUsage(ctx, payer, transaction), date: today(ctx), time: clockTime(ctx), batchReference,
  };
}

/** The file kind for a claim: its builder, structure check, version and the end of its file name. */
const fileKind = (facility: boolean) => (facility ? { transaction: '837i' as const, build: build837I, validate: validate837I, version: VERSION_837I, suffix: '837I' } : { transaction: '837p' as const, build: build837P, validate: validate837P, version: '005010X222A1', suffix: '837P' });

/** A look at the claim file for one claim. Nothing is stored and the control numbers are placeholders. */
export async function preview837(ctx: Ctx, claimId: string): Promise<{ text: string; valid: boolean; errors: string[]; kind: string }> {
  const claim = await get(ctx, 'claim', claimId);
  const doc = await buildClaimDoc(ctx, claim);
  const payer = await raw(ctx, 'payer', claim.payer_id);
  const edi = billingSettings(ctx).edi;
  const kind = fileKind(Boolean(doc.facility));
  const built = kind.build([doc], {
    senderId: edi.senderId ?? 'SENDERID', receiverId: String(doc.mac?.receiverId ?? payer?.edi_receiver_id ?? payer?.payer_id ?? 'RECEIVERID'), submitterName: edi.submitterName ?? doc.billingProvider.name, submitterId: edi.submitterId ?? edi.senderId ?? 'SENDERID',
    contactName: edi.contactName ?? doc.billingProvider.contactName, contactPhone: edi.contactPhone ?? doc.billingProvider.phone, contactEmail: edi.contactEmail, receiverName: doc.payer.name,
    interchangeControl: 0, groupControl: 0, firstSetControl: 0, usage: 'T', date: today(ctx), time: clockTime(ctx), batchReference: 'PREVIEW',
  });
  const check = kind.validate(built.text);
  return { text: built.text, valid: check.ok, errors: check.errors, kind: kind.suffix };
}

export type BatchTransport = 'partner' | 'download' | 'stedi' | 'sftp';
export interface BatchInput { claimIds: string[]; transport?: BatchTransport; idempotencyKey?: string }

/** One batch is made at a time in an agency, so that two people never put the same claim in two files. */
export const createBatch = (ctx: Ctx, input: BatchInput): Promise<RecordRow> => atOnce(async () => { await query('select pg_advisory_xact_lock(hashtext($1))', [`claim-batch:${ctx.agency.id}`]); return makeBatch(ctx, input); });
async function makeBatch(ctx: Ctx, input: BatchInput): Promise<RecordRow> {
  const settings = billingSettings(ctx);
  const ids = [...new Set(input.claimIds)];
  if (!ids.length) throw badRequest('Choose at least one claim.');
  if (ids.length > settings.claimsPerBatch) throw badRequest(`A batch holds at most ${count(settings.claimsPerBatch, 'claim')}.`);
  const claims: RecordRow[] = [];
  for (const id of ids) claims.push(await get(ctx, 'claim', id));
  const routePayer = await raw(ctx, 'payer', claims[0]!.payer_id);
  const usageNow = await fileUsage(ctx, routePayer, claims[0]!.form === '837i' ? '837i' : '837p');
  // A real claim file is made only for a payer with an approved electronic route on the register (BILL-029). Test files need none.
  if (usageNow === 'P') await requireRoute(ctx, String(claims[0]!.payer_id), 'claims_out', ['direct_edi', 'clearinghouse']);
  const key = input.idempotencyKey?.trim() || sha256(`${usageNow}|${claims.map((c) => `${c.id}:${new Date(c.approved_at as string).toISOString()}`).sort().join('|')}`);
  const existing = await rows(ctx, 'billing_batch', `t.idempotency_key = $2 and t.status not in ('failed', 'test_sent', 'simulated', 'cancelled', 'rejected')`, [key], 'limit 1');
  if (existing[0]) return get(ctx, 'billing_batch', existing[0].id);
  for (const c of claims) {
    if (c.status !== 'approved') throw badRequest(`Claim ${c.number} is not approved. Only approved claims that have not been sent can go in a batch.`);
    if (c.form === 'invoice') throw badRequest(`Claim ${c.number} is an invoice, not an electronic claim.`);
    if (c.frequency === '7' || c.frequency === '8') {
      const p = await raw(ctx, 'payer', c.payer_id);
      // BILL-125: a correction goes electronically only when the payer's route says it accepts electronic replacements.
      if (p?.correction_method !== 'electronic_replacement') throw badRequest(`Claim ${c.number} is a ${c.frequency === '7' ? 'replacement' : 'void'}, and ${p?.name ?? 'this payer'} is not confirmed to accept electronic corrections. Send it by the payer’s own correction method (website or form), then record that it was sent. An administrator sets the payer’s correction method once the payer confirms it.`);
    }
    const goes = await wayOf(ctx, c);
    if (goes.way !== 'edi_837p') throw badRequest(`Claim ${c.number} goes ${WAY_WORDS[goes.way]}, not in an electronic file${goes.because ? ` (${goes.because.charAt(0).toLowerCase()}${goes.because.slice(1)})` : ''}. If it was sent, record that on the claim. If not, choose there how it goes.`);
    const open = await rows(ctx, 'claim_submission', `t.claim_id = $2 and t.status in ('drafted', 'transmitted', 'received', 'accepted')`, [c.id], 'limit 1');
    if (open[0]) throw conflict(`Claim ${c.number} is already in batch ${open[0].batch_id ?? ''}. A claim is never sent twice.`);
  }
  if (new Set(claims.map((c) => c.payer_id)).size > 1) throw badRequest('Make one batch per payer: these claims go to different payers.');
  if (new Set(claims.map((c) => c.form === '837i')).size > 1) throw badRequest('Institutional and professional claims go in separate files. Make one batch for each.');
  const kind = fileKind(claims[0]!.form === '837i');
  const payer = (await raw(ctx, 'payer', claims[0]!.payer_id))!;
  const transport = input.transport ?? await usualTransport(ctx, String(payer.id), kind.transaction);
  const docs: ClaimDoc[] = [];
  for (const c of claims) docs.push(await buildClaimDoc(ctx, c));
  if (new Set(docs.map((d) => d.mac?.id ?? '')).size > 1) throw badRequest(`Make one batch per Medicare contractor: these claims go to ${[...new Set(docs.map((d) => d.mac?.name ?? 'no contractor'))].join(' and ')}.`);
  if (isMedicareB(payer) && docs.some((d) => !d.mac)) throw badRequest('A claim in this batch has no Medicare contractor. Return it to draft and check it again.');
  const providerRow = await raw(ctx, 'billing_provider', claims[0]!.billing_provider_id);

  const batch = await create(ctx, 'billing_batch', { payer_id: payer.id, route: 'edi_837p', transport, status: 'prepared', claim_count: claims.length, total_charge: round2(docs.reduce((s, d) => s + d.totalCharge, 0)), idempotency_key: key, usage_indicator: usageNow === 'P' ? 'Production' : 'Test' });
  // A clearinghouse API takes one claim per request; a file for upload carries them all.
  const groups = transport === 'stedi' ? docs.map((d) => [d]) : [docs];
  const files: Array<{ name: string; text: string; hash: string; interchange: string; group: string; sets: Array<{ claimNumber: string; setControl: string }> }> = [];
  for (const [i, group] of groups.entries()) {
    const built = kind.build(group, await envelope(ctx, payer, group[0]!.billingProvider, providerRow, String(batch.number), group.length, kind.transaction, usageNow, transport === 'stedi' ? null : group[0]!.mac));
    const check = kind.validate(built.text);
    if (!check.ok) {
      await update(ctx, 'billing_batch', batch.id, { status: 'failed', error: check.errors.join(' ').slice(0, 5000) });
      throw badRequest(`The claim file did not pass its structure check, so nothing was prepared. ${check.errors.slice(0, 5).join(' ')}`);
    }
    files.push({ name: `${batch.number}${groups.length > 1 ? `-${i + 1}` : ''}-${kind.suffix}.edi`, text: built.text, hash: sha256(built.text), interchange: built.interchangeControl, group: built.groupControl, sets: built.sets });
  }
  const whole = files.map((f) => f.text).join('\n');
  await update(ctx, 'billing_batch', batch.id, { file_name: `${batch.number}-${kind.suffix}.edi`, file_content: whole, file_sha256: sha256(whole), interchange_control: files[0]!.interchange, group_control: files[0]!.group });
  for (const c of claims) {
    const file = files.find((f) => f.sets.some((s) => s.claimNumber === c.number))!;
    await create(ctx, 'claim_submission', {
      x12_version: kind.version, claim_id: c.id, payer_id: payer.id, route: 'edi_837p', transport, status: 'drafted', batch_id: batch.number, batch_record_id: batch.id, interchange_control: file.interchange, group_control: file.group,
      set_control: file.sets.find((s) => s.claimNumber === c.number)!.setControl, file_name: file.name, file_sha256: file.hash, file_content: file.text, idempotency_key: file.hash,
    });
    await update(ctx, 'claim', c.id, { batch_id: batch.number });
  }
  return get(ctx, 'billing_batch', batch.id);
}

/** Follow-up on a replaced claim moves with the correction: "being worked" once a replacement is started, "corrected and
 * resent" once it is sent. It stays open until the payer pays or settles the replacement (BILL-207). */
async function noteCorrection(ctx: Ctx, replacement: Row, step: 'started' | 'sent'): Promise<void> {
  if (replacement.frequency === '8' || !replacement.original_claim_id) return;
  const open = await rows(ctx, 'work_item', `t.claim_id = $2 and t.status in ('open', 'working')`, [replacement.original_claim_id]);
  for (const item of open) {
    const action = step === 'started' ? `${replacement.number} ${String(replacement.notes ?? '').replace(/^(Replaces|Billed)/, (w) => w.toLowerCase())}`.trim() : `${replacement.number} sent to the payer`;
    await update(ctx, 'work_item', item.id, { status: step === 'started' ? 'working' : 'resubmitted', action_taken: logged(ctx, item, 'Corrected the claim', action) }, action);
  }
}

/** May this batch leave by an electronic route? A batch may hold claims of several payers: the strictest answer counts. */
async function batchGate(ctx: Ctx, batch: Row, submissions: Row[]): Promise<GateAnswer> {
  const payers = [...new Set([batch.payer_id, ...submissions.map((s) => s.payer_id)].filter(Boolean).map(String))]; const answers = await Promise.all((payers.length ? payers : [null]).map((payerId) => sendGate(ctx.agency, { what: 'claims', payerId })));
  return answers.find((a) => a.go === 'stop') ?? answers.find((a) => a.go === 'simulate') ?? answers[0]!;
}
/** The batch says that nothing left. Its claims stay approved, with no date sent, and can go in a later batch. */
async function notSent(ctx: Ctx, batch: Row, submissions: Row[], gate: GateAnswer): Promise<{ batch: RecordRow; results: Array<{ file: string; ok: boolean; message: string }> }> {
  const simulated = gate.go === 'simulate'; const message = gate.message ?? 'Nothing was sent.'; if (simulated) for (const s of submissions) { await update(ctx, 'claim_submission', s.id, { status: 'simulated', errors: null }); await update(ctx, 'claim', s.claim_id, { batch_id: null }, message); }
  const saved = await update(ctx, 'billing_batch', batch.id, { status: simulated ? 'simulated' : 'stopped', error: message }); await logBilling(ctx, `Batch ${batch.number}: ${message}`, 'billing_batch', batch.id); return { batch: saved, results: [...new Set(submissions.map((s) => String(s.file_name)))].map((file) => ({ file, ok: false, message })) };
}
async function markSent(ctx: Ctx, submissions: Row[], extra: Row = {}, test = false): Promise<void> {
  const at = now().toISOString();
  for (const s of submissions) {
    if (test) {
      // A test file (ISA15 = T) is never a submission of the claim: the claim stays approved and free for a production batch.
      await update(ctx, 'claim_submission', s.id, { status: 'test', sent_at: at, sent_by: ctx.user.id, ...extra });
      await update(ctx, 'claim', s.claim_id, { batch_id: null }, 'Sent in a test file only; still waiting for a production submission');
      continue;
    }
    await update(ctx, 'claim_submission', s.id, { status: 'transmitted', sent_at: at, sent_by: ctx.user.id, ...extra });
    await noteCorrection(ctx, await update(ctx, 'claim', s.claim_id, { status: 'submitted', submitted_at: at, submitted_by: ctx.user.id }), 'sent');
  }
}

/** The ways a claim file can go to this payer, each with what is missing. The payer’s own connection comes first when there is one. */
export async function transportsFor(ctx: Ctx, payerId: string, transaction: '837p' | '837i'): Promise<Array<{ key: BatchTransport; label: string; ok: boolean; message: string }>> {
  const { partnerFor } = await import('../edi/adapter.js'); const partner = await partnerFor(ctx, payerId, transaction);
  // A connection that a person carries by hand is the same as downloading the file.
  const own = partner && partner.route !== 'manual' ? await partnerTransport(ctx, payerId, transaction) : null;
  return [...(own ? [{ key: 'partner' as const, label: own.label, ...own.ready() }] : []), ...transportStatus().filter((t) => t.ok || t.key !== 'sftp')];
}
/** The payer’s own connection once it is complete, else the agency’s setting. */
async function usualTransport(ctx: Ctx, payerId: string, transaction: '837p' | '837i'): Promise<BatchTransport> { return (await transportsFor(ctx, payerId, transaction)).some((t) => t.key === 'partner' && t.ok) ? 'partner' : billingSettings(ctx).edi.transport; }

async function partnerTransport(ctx: Ctx, payerId: string, transaction: '837p' | '837i', receiverId: string | null = null) {
  const { partnerFor, readiness, sendFile } = await import('../edi/adapter.js');
  const partner = payerId ? await partnerFor(ctx, payerId, transaction) : null;
  const gaps = readiness(partner, transaction);
  return {
    key: 'download' as const, label: 'Payer’s own connection',
    ready: () => (gaps.length ? { ok: false, message: `The payer’s connection is not ready: ${gaps.join('; ')}.` } : { ok: true, message: 'Ready.' }),
    send: async (file: { name: string; text: string }) => { const r = await sendFile(ctx, payerId, transaction, { name: file.name, text: file.text, receiverId }); return { ok: r.ok, reference: r.reference, message: r.message, response: r.response }; },
  };
}

/** Sends a prepared batch, or records that a person uploaded it. The same file is never sent twice. */
export async function transmitBatch(ctx: Ctx, batchId: string, input: { reference?: string } = {}): Promise<{ batch: RecordRow; results: Array<{ file: string; ok: boolean; message: string }> }> {
  const release = await holdForSending(ctx, batchId); try { return await sendBatch(ctx, batchId, input); } finally { await release(); }
}
/** A limit on sharing agreed after the claim was made still keeps it from the plan. The void of a claim takes information back, so it goes. */
const planMayGet = async (ctx: Ctx, claim: Row): Promise<void> => { if (claim.frequency !== '8' && claim.member_id && claim.payer_id) await assertPlanMayKnow(ctx, String(claim.member_id), String(claim.payer_id), { from: String(isoDate(claim.service_from) ?? today(ctx)), to: isoDate(claim.service_to) }); };
async function sendBatch(ctx: Ctx, batchId: string, input: { reference?: string }): Promise<{ batch: RecordRow; results: Array<{ file: string; ok: boolean; message: string }> }> {
  const batch = await get(ctx, 'billing_batch', batchId); const left = await waitingIn(ctx, batchId);
  if (batch.status === 'test_sent') throw conflict(`Batch ${batch.number} was a test file and was already sent. Prepare a new batch for production.`);
  if (batch.status === 'cancelled') throw conflict(`Batch ${batch.number} was canceled. Its claims can go in a new batch.`);
  if (batch.status === 'rejected') throw conflict(`The payer refused the file of batch ${batch.number}. Its claims can go in a new batch.`);
  if (['transmitted', 'acknowledged'].includes(String(batch.status)) && !left.length) throw conflict(`Batch ${batch.number} was already sent. To send a claim again, correct it and make a new batch.`);
  if (batch.status === 'simulated') throw conflict(`Batch ${batch.number} was simulated. Prepare a new batch to send its claims.`);
  if (!['prepared', 'failed', 'stopped', 'transmitted', 'acknowledged'].includes(String(batch.status)) || !batch.file_content) throw badRequest('This batch has no file to send.');
  if (!left.length) throw conflict('Nothing in this batch is waiting to be sent.');
  // The file holds each claim as it was approved. A claim that changed since then does not leave in it.
  for (const s of left) { const c = await get(ctx, 'claim', s.claim_id); if (c.status !== 'approved' || c.batch_id !== batch.number) throw conflict(`Claim ${c.number} changed after this batch was made, so its file is out of date. Cancel the batch and make a new one.`); await planMayGet(ctx, c); }
  const same = await rows(ctx, 'billing_batch', `t.file_sha256 = $2 and t.id <> $3 and t.status in ('transmitted', 'acknowledged')`, [batch.file_sha256, batchId], 'limit 1');
  if (same[0]) throw conflict(`This exact file was already sent as batch ${same[0].number}.`);
  const submissions = await rows(ctx, 'claim_submission', 't.batch_record_id = $2', [batchId], 'order by t.number asc');
  // "partner": the payer's own trading partner connection decides the route (direct SFTP, Availity mailbox, ...).
  if (String(batch.transport ?? 'download') !== 'download') { const gate = await batchGate(ctx, batch, submissions); if (gate.go !== 'real') return notSent(ctx, batch, submissions, gate); }
  const transport = batch.transport === 'partner' ? await partnerTransport(ctx, String(batch.payer_id ?? ''), String(batch.file_content).includes(VERSION_837I) ? '837i' : '837p', (await buildClaimDoc(ctx, await get(ctx, 'claim', left[0]!.claim_id))).mac?.receiverId ?? null) : transportFor(String(batch.transport ?? 'download'));
  const readiness = transport.ready();
  if (!readiness.ok) throw badRequest(readiness.message);
  const usage = batch.usage_indicator === 'Production' ? 'P' : 'T';
  const register = usage === 'P' ? await requireRoute(ctx, String(batch.payer_id ?? ''), 'claims_out', ['direct_edi', 'clearinghouse']) : null;
  if (register) await markRouteUsed(ctx, register.id);
  const results: Array<{ file: string; ok: boolean; message: string }> = [];
  const byFile = new Map<string, Row[]>();
  for (const s of left) { if (!byFile.has(s.file_sha256)) byFile.set(s.file_sha256, []); byFile.get(s.file_sha256)!.push(s); }
  let failed = '';
  let lastReference: string | null = input.reference ?? null;
  for (const group of byFile.values()) {
    const first = group[0]!;
    const claimNumbers: string[] = [];
    for (const s of group) claimNumbers.push(String((await get(ctx, 'claim', s.claim_id)).number));
    if (String(batch.transport ?? 'download') !== 'download') await beforeLeaving(ctx.agency.id, 'claims', ['stedi', 'availity'].includes(transport.key) ? { service: 'clearinghouse', provider: transport.key } : undefined);
    const result = await transport.send({ name: first.file_name, text: first.file_content, sha256: first.file_sha256, claimNumbers }, { usage });
    results.push({ file: first.file_name, ok: result.ok, message: result.message });
    if (result.ok) { await markSent(ctx, group, { transport_response: result.response ?? null, portal_confirmation: result.reference ?? input.reference ?? null }, usage === 'T'); lastReference = result.reference ?? lastReference; }
    else { failed = result.message; for (const s of group) await update(ctx, 'claim_submission', s.id, { errors: result.message.slice(0, 5000), transport_response: result.response ?? null }); }
  }
  const anySent = results.some((r) => r.ok);
  const saved = await update(ctx, 'billing_batch', batchId, {
    status: failed ? (anySent || batch.sent_at ? (usage === 'T' ? 'test_sent' : batch.status === 'acknowledged' ? 'acknowledged' : 'transmitted') : 'failed') : usage === 'T' ? 'test_sent' : 'transmitted', error: failed ? failed.slice(0, 5000) : null, transport_reference: lastReference,
    ...(anySent && !batch.sent_at ? { sent_at: now().toISOString(), sent_by: ctx.user.id } : {}),
  });
  // Nobody has to look for a file that did not go: the biller and the billing owner hear of it, and it stays ready to send again.
  if (failed) await reportFailure(ctx, saved, failed); else await closeTask(ctx, `billing_batch:${batchId}:failed`);
  await logBilling(ctx, `Batch ${batch.number}: ${results.filter((r) => r.ok).length} of ${count(results.length, 'file')} sent by ${transport.label}`, 'billing_batch', batchId);
  return { batch: saved, results };
}

/** Nobody has to look for a file that did not go or that the payer refused: the billing owner gets a task and hears of it. */
export async function reportFailure(ctx: Ctx, batch: Row, why: string, refused = false): Promise<void> {
  const people = await billingPeople(ctx, { payerId: batch.payer_id }); const owner = people[0] ?? ctx.user.id;
  await createTask(ctx, { subject: `${refused ? `Send the claims of batch ${batch.number} in a new batch` : `Send batch ${batch.number} again`}: ${why}`.slice(0, 240), assignee_id: owner, due_date: today(ctx), priority: 'high', source: 'Billing', source_key: `billing_batch:${batch.id}:failed` });
  for (const who of new Set([owner, ...people, String(batch.created_by ?? '')])) if (who) await notify(ctx, who, refused ? `The payer refused batch ${batch.number}` : `Batch ${batch.number} was not sent`, refused ? 'Open it to see why. Its claims can go in a new batch.' : 'Open it to see why and send it again.', `/billing/batches/${batch.id}`);
}

/** What an invoice says of the member beside the claim: whether they have a home, and their record number. */
export async function invoiceMember(ctx: Ctx, claim: Row): Promise<{ homelessIndicator: boolean; mrn: string | null }> { const m = await find(ctx, 'member', claim.member_id); return { homelessIndicator: ['unsheltered', 'shelter', 'vehicle'].includes(String(m?.housing_status ?? '')) || Boolean(m?.no_fixed_address), mrn: (m?.mrn as string) ?? null }; }

/** The invoice as sent, with the workbook's own rows, so that it can be given out again unchanged. */
async function invoiceSent(ctx: Ctx, claim: Row, doc: ClaimDoc, invoice: { number: string; date: string }) {
  const payload = invoicePayload(doc, { ...invoice, ...(await invoiceMember(ctx, claim)) }); const county = await countyFormat(ctx, claim);
  const lines = await loadClaimLines(ctx, claim); const work = county ? await countyWork(ctx, claim, lines, doc.serviceFrom, doc.serviceTo) : null;
  return { ...payload, ...(work ? { classes: [...work.byLine.values(), ...work.listed].map((c) => c.event_id) } : {}), sheets: county ? await countySheets(ctx, claim, doc, lines, invoice, county) : invoiceSheets([payload], await templateFor(ctx, String(claim.payer_id))) };
}
/** The agency's approved wording for the signature boxes of a printed claim; null leaves them empty. */
export async function printedSignature(ctx: Ctx, claim: Row): Promise<string | null> { const route = await approvedRoute(ctx, String(claim.payer_id), 'claims_out'); return route?.route_type === 'paper' && route.printed_form === 'accepted' ? (route.signature_wording as string) || null : null; }

/** For claims that leave by portal, paper or invoice: stores what was entered or mailed and marks the claim sent. */
export async function recordManualSubmission(ctx: Ctx, claimId: string, input: { route: 'portal' | 'paper' | 'invoice' | 'edi_837p'; payerClaimNumber?: string | null; sentAt?: string | null; confirmation?: string | null; proofDocumentId?: string | null }): Promise<{ claim: RecordRow; submission: RecordRow }> {
  const claim = await get(ctx, 'claim', claimId);
  if (claim.status !== 'approved') throw badRequest(SENT.includes(String(claim.status)) ? 'This claim was already sent. To send it again, start a replacement.' : 'Approve the claim before recording that it was sent.');
  if (!input.sentAt) await planMayGet(ctx, claim);
  await notWaiting(ctx, claimId, 'so the claim isn\'t sent twice');
  if (!input.payerClaimNumber && !input.confirmation?.trim() && !input.proofDocumentId) throw fieldError('confirmation', 'Proof is required: a number from the payer, or a file such as the mailing receipt.');
  if (input.sentAt && new Date(input.sentAt).getTime() > now().getTime() + 600_000) throw fieldError('sentAt', 'The date submitted cannot be in the future.');
  if (input.proofDocumentId) { const { getDocument } = await import('../documents/files.js'); await getDocument(ctx, input.proofDocumentId, { viaRecord: true }); const [linked] = await query(`select 1 from doc_link where document_id = $1 and object = 'claim' and record_id = $2`, [input.proofDocumentId, claimId]); if (!linked) throw badRequest('Upload the file on this claim.'); }
  // Recording a submission needs the approved route for this way of sending (BILL-029), today or on the day it went.
  // A claim that went out electronically outside SupportSync (the payer's own upload, a clearinghouse's screen) is recorded only where the payer's approved route is an electronic one, and with proof like every submission by hand.
  const register = input.route === 'edi_837p' ? await requireRoute(ctx, String(claim.payer_id), 'claims_out', ['direct_edi', 'clearinghouse'])
    : await routeForHand(ctx, claim, input.route, input.sentAt ? new Date(input.sentAt).toISOString() : now().toISOString());
  if (register) await markRouteUsed(ctx, register.id);
  const doc = await buildClaimDoc(ctx, claim);
  if (input.route === 'invoice') await oneDayOneProvider(ctx, claim, await loadClaimLines(ctx, claim));
  const invoice = input.route === 'invoice' ? { number: String(await nextControl(ctx.agency.id, 'invoice_number')).padStart(10, '0'), date: today(ctx) } : null;
  const payload = input.route === 'edi_837p' ? { sent_outside: true, claim: doc } : input.route === 'portal' ? portalWorksheet(doc) : input.route === 'paper' ? (doc.facility ? ub04(doc) : cms1500(doc, await printedSignature(ctx, claim))) : await invoiceSent(ctx, claim, doc, invoice!);
  const text = JSON.stringify(payload);
  const at = input.sentAt ? new Date(input.sentAt).toISOString() : now().toISOString();
  const submission = await create(ctx, 'claim_submission', {
    claim_id: claimId, payer_id: claim.payer_id, route: input.route, transport: 'manual', status: input.payerClaimNumber ? 'received' : 'transmitted', file_name: `${claim.number}-${input.route}.json`, file_content: text, file_sha256: sha256(text), idempotency_key: sha256(text),
    sent_at: at, sent_by: ctx.user.id, portal_confirmation: input.confirmation?.trim() || invoice?.number || null, proof_document_id: input.proofDocumentId ?? null,
  });
  const saved = await update(ctx, 'claim', claimId, { status: 'submitted', submitted_at: at, submitted_by: ctx.user.id, ...(input.payerClaimNumber ? { payer_claim_number: input.payerClaimNumber } : {}) });
  await noteCorrection(ctx, saved, 'sent');
  return { claim: saved, submission };
}

// ---------- Corrections ----------

/** Starts a replacement (claim frequency 7). The original is kept as sent and marked replaced. */
export async function replaceClaim(ctx: Ctx, claimId: string, reason: string): Promise<RecordRow> { return startOver(ctx, claimId, reason, '7'); }
/** The same charges on a new first claim (frequency 1), for a plan that wants a new claim instead of a replacement. Not while the plan's money is on the old one: both would be paid. */
export async function billAgain(ctx: Ctx, claimId: string, reason: string): Promise<RecordRow> { return startOver(ctx, claimId, reason, '1'); }
async function startOver(ctx: Ctx, claimId: string, reason: string, frequency: '1' | '7'): Promise<RecordRow> {
  const fresh = frequency === '1'; const original = await get(ctx, 'claim', claimId);
  if (!SENT.includes(String(original.status))) throw badRequest(original.status === 'rejected' ? 'A rejected claim was never accepted by the payer. Return it to draft, correct it and send it again.' : 'Only a claim that was sent can be replaced.');
  if (original.frequency === '8') throw badRequest('A void cannot be replaced.');
  if (original.primary_claim_id) throw badRequest('Replace the claim to the first payer; the claim to the next payer is rebuilt from it.');
  if (fresh && n(original.total_paid) > 0) throw badRequest(`The plan paid $${n(original.total_paid).toFixed(2)} on ${original.number}. Send a replacement, or bill it again after the plan has taken its payment back.`);
  const lines = await loadClaimLines(ctx, original);
  const replacement = await create(ctx, 'claim', {
    member_id: original.member_id, payer_id: original.payer_id, coverage_id: original.coverage_id ?? null, billing_provider_id: original.billing_provider_id ?? null, contract_id: original.contract_id ?? null, form: original.form ?? '837p', facility: original.facility ?? null, ...Object.fromEntries(EXTRA_FIELDS.map((k) => [k, original[k] ?? null])),
    frequency, rebilled: true, original_claim_id: original.id, status: 'draft', payer_rank: original.payer_rank ?? 1, prepared_by: ctx.user.id, claim_period: original.claim_period ?? null, diagnosis_codes: original.diagnosis_codes ?? null,
    authorization_number: original.authorization_number ?? null, place_of_service: original.place_of_service ?? null, notes: `${fresh ? 'Billed again after' : 'Replaces'} ${original.number}: ${reason}`.slice(0, 2000), owner_id: ctx.user.id,
  });
  for (const l of lines) await update(ctx, 'service_line', l.id, { claim_id: replacement.id, status: 'on_claim' }, `Moved to ${fresh ? 'new' : 'replacement'} claim ${replacement.number}`);
  await update(ctx, 'claim', original.id, { status: 'superseded', balance: 0 }, reason);
  await noteCorrection(ctx, replacement, 'started');
  await recomputeClaim(ctx, replacement.id);
  return (await scrub(ctx, replacement.id)).claim;
}

export interface RebillRow { claimId: string; type: 'corrected' | 'new_claim' | 'resend' | 'void' | 'next_payer'; payerClaimNumber?: string | null; /** How the new claim will go, when not by the payer's usual route. */ sendBy?: 'edi_837p' | 'paper' | 'portal' | null }
export interface RebillResult { claimId: string; number: string; ok: boolean; message: string; newClaimId: string | null; newNumber: string | null }

/**
 * Rebills many claims in one action (BILL-212). Each row says what to do with its claim: a corrected claim that
 * replaces it, the same claim fixed and sent again after a rejection, a void, or the claim to the next payer. Each
 * row stands alone: one that cannot be done is reported with its reason and the others go on. Nothing is sent; the
 * new claims are drafts for a person to check, approve and batch.
 */
export async function rebillMany(ctx: Ctx, input: RebillRow[], reason: string): Promise<RebillResult[]> {
  const out: RebillResult[] = [];
  for (const row of input) {
    let number = '';
    try {
      const claim = await get(ctx, 'claim', row.claimId);
      number = String(claim.number ?? '');
      const payerNumber = row.payerClaimNumber?.trim();
      // A corrected claim or a void must carry the payer's own number for the original.
      if (payerNumber && payerNumber !== claim.payer_claim_number) await update(ctx, 'claim', claim.id, { payer_claim_number: payerNumber.slice(0, 50) }, 'Payer’s claim number entered for rebilling');
      let made: RecordRow | null = null;
      let message = '';
      if (row.type === 'corrected') {
        if (!payerNumber && !claim.payer_claim_number) throw badRequest('Enter the payer’s claim number for the original; a corrected claim must name it.');
        made = await replaceClaim(ctx, claim.id, reason);
        message = `Corrected claim ${String(made.number)} started; it replaces ${number}.`;
      } else if (row.type === 'new_claim') {
        made = await billAgain(ctx, claim.id, reason);
        message = `New claim ${String(made.number)} started for the charges of ${number}.`;
      } else if (row.type === 'resend') {
        made = await returnToDraft(ctx, claim.id, reason);
        message = `${number} is a draft again, to fix and send.`;
      } else if (row.type === 'void') {
        const result = await voidClaim(ctx, claim.id, reason);
        made = result.voidClaim ?? result.claim;
        message = result.voidClaim ? `Void ${String(result.voidClaim.number)} made for ${number}; it still has to be sent.` : `${number} was canceled before it was sent.`;
      } else {
        made = await createSecondaryClaim(ctx, claim.id);
        if (!made) throw badRequest('There is no next payer on file for this member on these dates.');
        message = `Claim ${String(made.number)} to the next payer started from ${number}.`;
      }
      if (made && row.sendBy && made.status === 'draft' && made.send_by !== row.sendBy) made = await update(ctx, 'claim', made.id, { send_by: row.sendBy }, row.sendBy === 'paper' ? 'To go on paper' : row.sendBy === 'portal' ? 'To be entered in the payer’s portal' : 'To go electronically');
      out.push({ claimId: row.claimId, number, ok: true, message, newClaimId: made?.id ?? null, newNumber: made ? String(made.number ?? '') : null });
    } catch (error) {
      out.push({ claimId: row.claimId, number, ok: false, message: error instanceof Error ? error.message : 'Could not rebill this claim.', newClaimId: null, newNumber: null });
    }
  }
  return out;
}

/** Cancels a claim. One that was never sent simply releases its charges; one that was sent gets a void claim (frequency 8) to send. */
export async function voidClaim(ctx: Ctx, claimId: string, reason: string): Promise<{ claim: RecordRow; voidClaim: RecordRow | null; overpayment: RecordRow | null }> {
  const claim = await get(ctx, 'claim', claimId);
  if (['voided', 'superseded'].includes(String(claim.status))) throw badRequest('This claim is already voided or replaced.');
  const lines = claim.primary_claim_id ? [] : await loadClaimLines(ctx, claim);
  const at = now().toISOString();
  if (!SENT.includes(String(claim.status))) {
    await notWaiting(ctx, claimId);
    if (claim.frequency !== '8' && claim.original_claim_id) {
      // Dropping an unsent replacement or new claim puts the charges back on the original claim.
      for (const l of lines) await update(ctx, 'service_line', l.id, { claim_id: claim.original_claim_id });
      const original = await get(ctx, 'claim', String(claim.original_claim_id));
      await update(ctx, 'claim', original.id, { status: original.adjudicated_at ? 'adjudicated' : original.payer_claim_number ? 'accepted' : 'submitted' }, 'Replacement discarded');
      await recomputeClaim(ctx, original.id);
    } else if (claim.frequency !== '8') await releaseLines(ctx, lines);
    if (claim.frequency === '8' && claim.original_claim_id) throw badRequest('This void is ready to send. If the original claim should stand after all, contact the payer; the original was already marked voided.');
    // A discarded void of a prior system claim cancels nothing, so nothing is owed for it.
    if (claim.frequency === '8') for (const c of await rows(ctx, 'overpayment_case', `t.claim_id = $2 and t.status = 'open'`, [claimId])) await update(ctx, 'overpayment_case', c.id, { status: 'closed' }, 'The void was discarded');
    const saved = await update(ctx, 'claim', claimId, { status: 'voided', voided_at: at, void_reason: reason.slice(0, 250), balance: 0 }, reason);
    return { claim: saved, voidClaim: null, overpayment: null };
  }
  const doc = await buildClaimDoc(ctx, claim);
  const voided = await create(ctx, 'claim', {
    member_id: claim.member_id, payer_id: claim.payer_id, coverage_id: claim.coverage_id ?? null, billing_provider_id: claim.billing_provider_id ?? null, contract_id: claim.contract_id ?? null, form: claim.form ?? '837p', facility: claim.facility ?? null, ...Object.fromEntries(EXTRA_FIELDS.map((k) => [k, claim[k] ?? null])),
    frequency: '8', original_claim_id: claim.id, status: 'draft', payer_rank: claim.payer_rank ?? 1, prepared_by: ctx.user.id, claim_period: claim.claim_period ?? null, diagnosis_codes: claim.diagnosis_codes ?? null,
    authorization_number: claim.authorization_number ?? null, place_of_service: claim.place_of_service ?? null, service_from: claim.service_from ?? null, service_to: claim.service_to ?? null,
    total_charge: doc.totalCharge, line_count: doc.lines.length, notes: `Voids ${claim.number}: ${reason}`.slice(0, 2000), owner_id: ctx.user.id,
    snapshot: { ...doc, claimId: undefined, frequency: '8', originalPayerClaimNumber: claim.payer_claim_number ?? null, claimNumber: '' },
  });
  await update(ctx, 'claim', voided.id, { snapshot: { ...doc, claimId: voided.id, claimNumber: String(voided.number), frequency: '8', originalPayerClaimNumber: claim.payer_claim_number ?? null } });
  const auths = new Set<string>();
  for (const l of lines) {
    await update(ctx, 'service_line', l.id, { status: 'non_billable', voided_at: at, void_reason: reason.slice(0, 250), non_billable_reason: `Voided with claim ${claim.number}`, auth_counted: false, expected: 0, balance: 0 }, reason);
    if (l.authorization_id) auths.add(l.authorization_id);
  }
  for (const l of await query<{ line_id: string }>(`select distinct line_id from auth_unit_ledger where agency_id = $1 and authorization_id = any($2::uuid[])`, [ctx.agency.id, [...auths]])) await syncUnitEntries(ctx, l.line_id);
  for (const id of auths) await recomputeAuthorization(ctx, id);
  let overpayment: RecordRow | null = null;
  if (n(claim.total_paid) > 0) {
    overpayment = await create(ctx, 'overpayment_case', { status: 'open', cause: 'service_corrected_or_voided', amount: n(claim.total_paid), claim_id: claim.id, member_id: claim.member_id, payer_id: claim.payer_id, identified_on: today(ctx), notes: `Claim ${claim.number} was voided after the payer paid ${n(claim.total_paid).toFixed(2)}.` });
  }
  const saved = await update(ctx, 'claim', claimId, { status: 'voided', voided_at: at, void_reason: reason.slice(0, 250), balance: 0 }, reason);
  await scrub(ctx, voided.id);
  return { claim: saved, voidClaim: await get(ctx, 'claim', voided.id), overpayment };
}

/** After the first payer has decided, builds the claim to the member's next payer, carrying the first payer's decision. */
export async function createSecondaryClaim(ctx: Ctx, primaryClaimId: string, options: { /** Bill the next payer although the first forwarded the claim (no remittance came). */ afterCrossover?: boolean } = {}): Promise<RecordRow | null> {
  const primary = await get(ctx, 'claim', primaryClaimId);
  if (primary.frequency === '8') return null;
  if (!['adjudicated', 'closed'].includes(String(primary.status))) throw badRequest('The first payer has not decided this claim yet.');
  const existing = await rows(ctx, 'claim', `t.primary_claim_id = $2 and t.status not in ('voided', 'superseded')`, [primaryClaimId], 'limit 1');
  if (existing[0]) return get(ctx, 'claim', existing[0].id);
  // The first payer sent the claim on itself (a Medicare crossover): the next payer already has it, so it is not billed again.
  if (primary.crossover_forwarded_on && !options.afterCrossover) throw badRequest(`The first payer forwarded this claim to the next payer on ${usDays(String(isoDate(primary.crossover_forwarded_on)))}. Wait for that payer’s remittance. Bill it again only if none arrives.`);
  const date = String(primary.service_from ?? '');
  const primaryCoverage = await raw(ctx, 'coverage', primary.coverage_id);
  // The payers before are not billed again. Medi-Cal comes after every other coverage, wherever it stands in the list (BILL-198).
  const before = [String(primary.payer_id)]; for (let at = primary.primary_claim_id; at && before.length < 5;) { const c = await get(ctx, 'claim', String(at)); before.push(String(c.payer_id)); at = c.primary_claim_id; }
  const mediCal = `exists (select 1 from o_payer p where p.id = t.payer_id and p.type in ('medi_cal_mcp', 'medi_cal_ffs'))`; const [paidBy] = await rows(ctx, 'payer', 't.id = $2', [primary.payer_id]); const fromMediCal = ['medi_cal_mcp', 'medi_cal_ffs'].includes(String(paidBy?.type));
  const next = (await rows(ctx, 'coverage', `t.member_id = $2 and coalesce(t.status, 'active') = 'active' and t.effective_date <= $3 and (t.end_date is null or t.end_date >= $3) and t.payer_id <> all($4::uuid[]) and (coalesce(t.rank, 1) > $5 or (not $6::boolean and ${mediCal}))`, [primary.member_id, date, before, n(primaryCoverage?.rank) || 1, fromMediCal], `order by ${mediCal} asc, coalesce(t.rank, 1) asc limit 1`))[0];
  // A plan that the member asked us not to tell about this care gets no claim, 45 CFR 164.522(a).
  if (!next || await planLimit(ctx.agency.id, String(primary.member_id), String(next.payer_id), { from: date })) return null;
  const lines = await loadClaimLines(ctx, primary);
  const remitLines = await rows(ctx, 'remittance_line', 't.claim_id = $2 and t.posted and not coalesce(t.reversed, false) and not coalesce(t.is_reversal, false)', [primaryClaimId]);
  const remits = new Map<string, Row | null>();
  const priorLines: Row[] = [];
  let paidDate: string | null = null;
  for (const l of lines) {
    const mine = remitLines.filter((r) => r.service_line_id === l.id);
    for (const r of mine) { if (!remits.has(r.remittance_id)) remits.set(r.remittance_id, await raw(ctx, 'remittance', r.remittance_id)); paidDate = isoDate(remits.get(r.remittance_id)?.payment_date) ?? paidDate; }
    priorLines.push({ lineId: l.id, paid: round2(mine.reduce((s, r) => s + n(r.paid), 0)), paidDate, units: mine[0]?.units_paid ?? l.units, adjustments: mine.flatMap((r) => (r.adjustments ?? []) as Adjustment[]) });
  }
  if (!priorLines.some((l) => l.adjustments.length || l.paid)) return null;
  const primaryPayer = await raw(ctx, 'payer', primary.payer_id);
  const primaryContract = await raw(ctx, 'payer_contract', primary.contract_id);
  const contract = await rows(ctx, 'payer_contract', `t.payer_id = $2 and coalesce(t.status, 'active') = 'active' and t.effective_from <= $3 and (t.effective_to is null or t.effective_to >= $3)`, [next.payer_id, date], 'limit 1');
  const claim = await create(ctx, 'claim', {
    member_id: primary.member_id, payer_id: next.payer_id, coverage_id: next.id, billing_provider_id: primary.billing_provider_id ?? null, ...Object.fromEntries(EXTRA_FIELDS.map((k) => [k, primary[k] ?? null])), contract_id: contract[0]?.id ?? null, form: contract[0]?.claim_form && contract[0].claim_form !== 'invoice' ? contract[0].claim_form : primary.form ?? '837p', facility: primary.facility ?? null, frequency: '1', status: 'draft',
    payer_rank: Math.max(n(primary.payer_rank) + 1, n(next.rank), 2), primary_claim_id: primary.id, prepared_by: ctx.user.id, claim_period: primary.claim_period ?? null, diagnosis_codes: primary.diagnosis_codes ?? null, place_of_service: primary.place_of_service ?? null,
    prior_payments: { payerName: primaryPayer?.name ?? '', payerId: primaryPayer?.payer_id ?? '', filingIndicator: primaryContract?.claim_filing_indicator || filingIndicatorFor(primaryPayer?.type), memberId: primaryCoverage?.member_number_text ?? '', groupNumber: primaryCoverage?.group_number ?? null,
      paidAmount: round2(priorLines.reduce((s, l) => s + n(l.paid), 0)), paidDate, adjustments: [], lines: priorLines,
      // A claim to a third payer carries both decisions before it.
      ...(primary.prior_payments ? { earlier: [...(((primary.prior_payments as Row).earlier ?? []) as Row[]), { ...(primary.prior_payments as Row), earlier: undefined }] } : {}) },
    notes: `Claim to the next payer after ${primary.number}.`, owner_id: ctx.user.id,
  });
  await recomputeClaim(ctx, claim.id);
  return (await scrub(ctx, claim.id)).claim;
}

/**
 * Recalculates the stored "file by" date on charges and claims from the current filing rule of their contract (or
 * payer), so lists, the deadline-risk tab and reports never keep a date from an older rule. Paid and written-off
 * charges are left as they were.
 */
export async function refreshFilingDeadlines(ctx: Ctx, scope: { contractId?: string; payerId?: string } = {}): Promise<{ charges: number; claims: number }> {
  const where = [`t.status not in ('paid', 'written_off', 'non_billable')`];
  const params: unknown[] = [];
  if (scope.contractId) { params.push(scope.contractId); where.push(`t.contract_id = $${params.length + 1}`); }
  if (scope.payerId) { params.push(scope.payerId); where.push(`t.payer_id = $${params.length + 1}`); }
  const lines = await rows(ctx, 'service_line', where.join(' and '), params);
  const terms = new Map<string, ReturnType<typeof filingTerms>>();
  const touchedClaims = new Set<string>();
  let changedCharges = 0;
  for (const l of lines) {
    const key = `${l.contract_id ?? ''}|${l.payer_id ?? ''}`;
    if (!terms.has(key)) terms.set(key, filingTerms(await raw(ctx, 'payer_contract', l.contract_id), await raw(ctx, 'payer', l.payer_id)));
    const status = filingStatus(String(l.service_date).slice(0, 10), terms.get(key)!, today(ctx), billingSettings(ctx).filingWarnDays);
    if ((isoDate(l.filing_deadline) ?? null) !== (status.deadline ?? null)) {
      await update(ctx, 'service_line', l.id, { filing_deadline: status.deadline }, 'File-by date recalculated with the current filing rule');
      changedCharges++;
      if (l.claim_id) touchedClaims.add(String(l.claim_id));
    }
  }
  for (const id of touchedClaims) await recomputeClaim(ctx, id);
  return { charges: changedCharges, claims: touchedClaims.size };
}

// ---------- Splitting and combining a draft claim ----------

function assertSplittable(claim: Row): void {
  if (claim.status !== 'draft') throw badRequest('Only a draft claim can be split or have lines combined. Return an approved claim to draft first.');
  if (claim.original_claim_id) throw badRequest('A claim that corrects or follows another must carry the same lines as the claim it corrects, so it cannot be split.');
  if (claim.primary_claim_id) throw badRequest('A claim to the next payer follows the first payer’s claim; split that one instead.');
}

/**
 * Splits a draft claim: the chosen lines, or each service date or each staff member after the first, move to new draft
 * claims with the same member, payer and provider. Both claims are checked again and the split is kept on each history.
 */
export async function splitClaim(ctx: Ctx, claimId: string, input: { lineIds?: string[]; by?: 'date' | 'staff' }): Promise<{ claims: RecordRow[] }> {
  const claim = await get(ctx, 'claim', claimId);
  assertSplittable(claim);
  const lines = await loadClaimLines(ctx, claim);
  if (lines.length < 2) throw badRequest('A claim with one line cannot be split.');
  let groups: Row[][];
  if (input.lineIds?.length) {
    const moving = lines.filter((l) => input.lineIds!.includes(l.id));
    if (!moving.length) throw badRequest('None of those charges are on this claim.');
    if (moving.length === lines.length) throw badRequest('Leave at least one line on this claim.');
    groups = [moving];
  } else {
    const keyOf = (l: Row) => (input.by === 'staff' ? String(l.rendering_user_id ?? '') : String(l.service_date));
    const map = new Map<string, Row[]>();
    for (const l of lines) { const k = keyOf(l); map.set(k, [...(map.get(k) ?? []), l]); }
    if (map.size < 2) throw badRequest(input.by === 'staff' ? 'Every line has the same staff member.' : 'Every line has the same date of service.');
    groups = [...map.values()].slice(1);
  }
  const made: RecordRow[] = [];
  for (const group of groups) {
    const next = await create(ctx, 'claim', {
      member_id: claim.member_id, payer_id: claim.payer_id, coverage_id: claim.coverage_id ?? null, billing_provider_id: claim.billing_provider_id ?? null, contract_id: claim.contract_id ?? null,
      form: claim.form ?? '837p', facility: claim.facility ?? null, ...Object.fromEntries(EXTRA_FIELDS.map((k) => [k, claim[k] ?? null])), frequency: '1', status: 'draft', payer_rank: claim.payer_rank ?? 1, prepared_by: ctx.user.id, claim_period: claim.claim_period ?? null, delay_reason: claim.delay_reason ?? null,
      notes: `Split from ${claim.number}.`, owner_id: ctx.user.id,
    });
    for (const l of group) await update(ctx, 'service_line', l.id, { claim_id: next.id }, `Moved from claim ${claim.number} to ${next.number} (split)`);
    await recomputeClaim(ctx, next.id);
    made.push((await scrub(ctx, next.id)).claim);
  }
  await recomputeClaim(ctx, claimId);
  await scrub(ctx, claimId);
  await logBilling(ctx, `Split claim ${claim.number}${input.by ? ` by ${input.by === 'staff' ? 'staff member' : 'date of service'}` : ''}: ${made.map((c) => c.number).join(', ')}`, 'claim', claimId);
  return { claims: [await get(ctx, 'claim', claimId), ...made] };
}

/**
 * Combines lines for one member, day, code and modifiers into one line with summed units and charge, where the payer
 * wants one line per day. The kept line carries the totals; the others leave the claim marked "combined" (never deleted).
 * With no line ids, every group of same-day lines on the claim is combined.
 */
export async function combineLines(ctx: Ctx, claimId: string, lineIds?: string[]): Promise<{ claim: RecordRow; combined: number }> {
  const claim = await get(ctx, 'claim', claimId);
  assertSplittable(claim);
  const lines = await loadClaimLines(ctx, claim);
  const keyOf = dayKey;
  const pool = lineIds?.length ? lines.filter((l) => lineIds.includes(l.id)) : lines;
  const groups = new Map<string, Row[]>();
  for (const l of pool) groups.set(keyOf(l), [...(groups.get(keyOf(l)) ?? []), l]);
  if (lineIds?.length && groups.size > 1) throw badRequest('Only lines with the same date, code, modifiers and staff member can be combined.');
  let combined = 0;
  const auths = new Set<string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const [keep, ...rest] = group;
    const sum = (f: string) => round2(group.reduce((t, l) => t + n(l[f]), 0));
    const minutes = group.every((l) => l.minutes === null || l.minutes === undefined) ? null : sum('minutes');
    const overrides = Array.isArray(keep!.overrides) ? [...(keep!.overrides as Row[])] : [];
    for (const code of ['manual_units', 'manual_price']) if (!overrides.some((o) => o.code === code)) overrides.push({ code, by: ctx.user.id, by_name: ctx.user.name, at: now().toISOString(), reason: `Combined with ${rest.map((r) => r.number).join(', ')}` });
    await update(ctx, 'service_line', keep!.id, { units: sum('units'), minutes, charge: sum('charge'), expected: sum('expected'), balance: round2(sum('charge') - sum('paid') - sum('adjusted')), overrides }, `Combined with ${rest.map((r) => r.number).join(', ')} (one line per day)`);
    for (const r of rest) {
      await update(ctx, 'service_line', r.id, { claim_id: null, status: 'non_billable', voided_at: now().toISOString(), void_reason: `Combined into ${keep!.number}`, non_billable_reason: `Combined into ${keep!.number} on claim ${claim.number}`, auth_counted: false, expected: 0, balance: 0 }, `Combined into ${keep!.number}`);
      combined++;
      if (r.authorization_id) auths.add(String(r.authorization_id));
    }
    if (keep!.authorization_id) auths.add(String(keep!.authorization_id));
  }
  if (!combined) throw badRequest('There are no lines with the same date, code, modifiers and staff member to combine.');
  for (const l of await query<{ line_id: string }>(`select distinct line_id from auth_unit_ledger where agency_id = $1 and authorization_id = any($2::uuid[])`, [ctx.agency.id, [...auths]])) await syncUnitEntries(ctx, l.line_id);
  for (const a of auths) await recomputeAuthorization(ctx, a);
  await recomputeClaim(ctx, claimId);
  const checked = await scrub(ctx, claimId);
  await logBilling(ctx, `Combined ${combined} ${combined === 1 ? 'line' : 'lines'} on claim ${claim.number} into one line per day`, 'claim', claimId);
  return { claim: checked.claim, combined };
}

/** Adds and removes agency-defined tags on claims (any status: tags are for the agency's own work, not the payer). */
export async function tagClaims(ctx: Ctx, claimIds: string[], add: string[], remove: string[]): Promise<RecordRow[]> {
  const out: RecordRow[] = [];
  for (const id of claimIds) {
    const claim = await get(ctx, 'claim', id);
    const current = Array.isArray(claim.tags) ? (claim.tags as string[]) : [];
    const next = [...new Set([...current.filter((t) => !remove.includes(t)), ...add])];
    out.push(next.length === current.length && next.every((t) => current.includes(t)) ? claim : await update(ctx, 'claim', id, { tags: next }));
  }
  return out;
}

/** Marks claims as worked (or not), with who and when, so worked claims can be filtered out of a list. */
export async function markWorked(ctx: Ctx, claimIds: string[], worked: boolean): Promise<RecordRow[]> {
  const out: RecordRow[] = [];
  for (const id of claimIds) out.push(await update(ctx, 'claim', id, worked ? { worked: true, worked_at: now().toISOString(), worked_by: ctx.user.id } : { worked: false, worked_at: null, worked_by: null }, worked ? 'Marked worked' : 'Marked not worked'));
  return out;
}

/**
 * When a Medi-Cal plan has to pay a claim it has not decided yet: 9 of 10 clean claims within 30 days of receiving them and
 * 99 of 100 within 90 (42 CFR 447.45(d), which plan contracts carry). The plan's deadline, never the agency's own.
 */
async function planPayment(ctx: Ctx, claim: Row, submissions: Row[]) {
  if (!['submitted', 'accepted'].includes(String(claim.status)) || claim.adjudicated_at || !claim.submitted_at || !claim.payer_id) return null;
  if ((await find(ctx, 'payer', String(claim.payer_id)))?.type !== 'medi_cal_mcp') return null;
  const heard = submissions.map((s) => s.ack_277_at ?? s.ack_999_at ?? s.answered_on).filter(Boolean).map(String).sort()[0];
  const received_on = agencyDay(ctx, heard ?? claim.submitted_at)!;
  return { received_on, mostly_by: addDays(received_on, 30), nearly_all_by: addDays(received_on, 90) };
}

/** Everything a claim screen needs in one call. */
export async function claimDetail(ctx: Ctx, claimId: string) {
  const claim = await get(ctx, 'claim', claimId); const way = await wayOf(ctx, claim);
  const [doc, lines, submissions, transactions, workItems, remittanceLines, related] = await Promise.all([
    buildClaimDoc(ctx, claim), linesAsSent(ctx, claim), rows(ctx, 'claim_submission', 't.claim_id = $2', [claimId], 'order by t.created_at desc'),
    rows(ctx, 'billing_transaction', 't.claim_id = $2', [claimId], 'order by t.posted_on asc, t.created_at asc'), rows(ctx, 'work_item', 't.claim_id = $2', [claimId], 'order by t.created_at desc'),
    rows(ctx, 'remittance_line', 't.claim_id = $2', [claimId], 'order by t.created_at asc'), rows(ctx, 'claim', '(t.original_claim_id = $2 or t.primary_claim_id = $2 or t.id = $3 or t.id = $4)', [claimId, claim.original_claim_id ?? null, claim.primary_claim_id ?? null]),
  ]);
  // A correction shows what it changes against the claim it replaces, as approved and sent (BILL-207).
  const original = claim.frequency !== '8' && claim.original_claim_id ? await find(ctx, 'claim', String(claim.original_claim_id)) : null;
  const difference = original?.snapshot ? { against: { id: original.id, number: original.number }, changes: diffClaimDocs(original.snapshot as ClaimDoc, (claim.snapshot as ClaimDoc | null) ?? doc) } : null;
  return {
    claim, way, plan_payment: await planPayment(ctx, claim, submissions), route_missing: await routeMissing(ctx, claim, way.way), findings: await placedFindings(ctx, claim, doc), rejection: placedRejection(submissions, claim, doc), attachments: await attachmentsOf(ctx, claimId), sources: await claimSources(ctx, claim, lines), document: doc, facility: await facilityForm(ctx, claim).then((f) => f && { ...f, needed_for: NEEDED_FOR }), lines, difference, submissions: await named(ctx, submissions.map(({ file_content: _file, ...s }) => s), ['sent_by', 'answered_by']), ledger: await named(ctx, transactions, ['approved_by', 'created_by']), workItems: await named(ctx, workItems, ['assignee_id']), remittanceLines: await named(ctx, remittanceLines, []),
    related: related.map((c) => ({ id: c.id, number: c.number, status: c.status, frequency: c.frequency, relation: c.id === claim.original_claim_id ? 'original' : c.id === claim.primary_claim_id ? 'earlier_payer' : c.original_claim_id === claimId ? (c.frequency === '8' ? 'void' : c.frequency === '1' ? 'new_claim' : 'replacement') : 'later_payer' })),
  };
}

/** A claim that was sent is printed or shown again as a copy, never as a new claim (BILL-098). */
export async function isCopy(ctx: Ctx, claimId: string): Promise<string | null> {
  const claim = await get(ctx, 'claim', claimId);
  return claim.submitted_at && !['draft', 'approved', 'rejected'].includes(String(claim.status)) ? 'Copy of submitted claim' : null;
}
export async function boxesWithSource(ctx: Ctx, claimId: string, kind: 'cms1500' | 'ub04', boxes: FormBox[]): Promise<SourcedBox[]> {
  const claim = await get(ctx, 'claim', claimId); return sourcedBoxes(kind, boxes, claim, await claimSources(ctx, claim, await linesAsSent(ctx, claim)));
}

/**
 * The data a payer's own correction form or website correction asks for (BILL-208): who bills, the member, the claim being
 * corrected with the payer's claim number, what changes field by field, the corrected lines and the reason. Laid out
 * like the common payer claim correction and claims inquiry forms; the agency copies it onto the payer's form.
 */
export async function correctionForm(ctx: Ctx, claimId: string) {
  const claim = await get(ctx, 'claim', claimId);
  if (!['7', '8'].includes(String(claim.frequency)) || !(claim.original_claim_id || claim.prior_payer_claim_number)) throw badRequest('Only a replacement or a void has a correction to send.');
  const original = claim.original_claim_id ? await get(ctx, 'claim', String(claim.original_claim_id)) : await priorAsOriginal(ctx, claim);
  const payer = await find(ctx, 'payer', claim.payer_id);
  const doc = (claim.snapshot as ClaimDoc | null) ?? await buildClaimDoc(ctx, claim);
  const before = original.snapshot as ClaimDoc | null;
  const changes = before && claim.frequency === '7' ? diffClaimDocs(before, doc) : [];
  const method = String(payer?.correction_method ?? 'not_confirmed');
  const us = (d: string | null | undefined) => (d ? `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}` : null);
  const name = String(payer?.name ?? 'the payer');
  return {
    layout: method === 'paper_form' ? `Data for ${name}’s correction form` : method === 'payer_portal' ? `Data for a correction on ${name}’s website` : 'Data for the payer’s correction method (not confirmed yet: check with the payer)',
    method,
    'Billing provider': { Name: doc.billingProvider.name, NPI: doc.billingProvider.npi, 'Tax ID': doc.billingProvider.taxId, Address: [doc.billingProvider.street, doc.billingProvider.city, doc.billingProvider.state, doc.billingProvider.zip].filter(Boolean).join(', '), Phone: doc.billingProvider.phone ?? null },
    Member: { Name: `${doc.subscriber.lastName}, ${doc.subscriber.firstName}`, 'Member ID': doc.subscriber.memberId, 'Date of birth': us(doc.subscriber.dob) },
    'Claim being corrected': {
      'Type of correction': claim.frequency === '8' ? 'Cancel (void) the whole claim' : 'Replace the claim with the corrected one',
      'Payer’s claim number (ICN/CCN)': original.payer_claim_number ?? claim.payer_claim_number ?? null,
      'Our claim number': original.number,
      'Dates of service': [us(String(original.service_from ?? '')), us(String(original.service_to ?? ''))].filter(Boolean).join(' to '),
      'Billed on the original': `$${n(original.total_charge).toFixed(2)}`,
      'Paid on the original': `$${n(original.total_paid).toFixed(2)}`,
    },
    'What to correct': claim.frequency === '8' ? [{ Where: 'Claim', What: 'Whole claim', Was: 'Billed', Now: 'Canceled' }] : changes.map((c) => ({ Where: c.line === null ? 'Claim' : `Line ${c.line}`, What: c.label, Was: c.before ?? '—', Now: c.after ?? '—' })),
    'Corrected lines': claim.frequency === '8' ? [] : doc.lines.map((l) => ({ Line: l.lineNumber, 'Date of service': us(l.serviceDate), Code: [l.code, ...l.modifiers].join(' '), Units: l.units, Charge: `$${l.charge.toFixed(2)}`, 'Place of service': l.placeOfService ?? doc.placeOfService })),
    Reason: { 'Reason for the correction': String(claim.notes ?? '').replace(/^Replaces [^:]+: /, '') || null, 'Signed by': null, Date: null },
  };
}

export { find as findRecord };
