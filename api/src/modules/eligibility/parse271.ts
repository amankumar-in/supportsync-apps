// Reads an eligibility answer (X12 271) into structured data, then into the handful of facts staff
// act on. Also reads the two acknowledgments a payer may send instead of an answer (999 and TA1).
import { nameWords } from '../../lib/words.js';
import {
  ackStatusCodes, activeBenefitCodes, benefitCodes, coverageLevels, dateQualifiers, elementErrorCodes, entityCodes, explainRejection, followUpActions, groupErrorCodes,
  inactiveBenefitCodes, insuranceTypes, quantityQualifiers, referenceQualifiers, relationshipCodes, segmentErrorCodes, serviceTypeLabel, ta1AckCodes, ta1NoteCodes, timePeriods, transactionErrorCodes,
} from './codes.js';
import { checkStructure, el, parseDateRange, parseX12, parts, readEnvelope, toIsoDate, toNumber, type Delimiters, type EnvelopeInfo, type Segment } from './x12.js';

export interface Rejection {
  /** Where in the answer the rejection sits. */
  level: 'payer' | 'provider' | 'subscriber' | 'dependent' | 'benefit';
  /** AAA01: Y means the request itself was readable. */
  requestValid: boolean;
  code: string;
  meaning: string;
  fix: string;
  retry: boolean;
  followUpCode: string;
  followUp: string;
}

export interface Reference { qualifier: string; label: string; value: string; description: string }
export interface DateInfo { qualifier: string; label: string; from: string | null; to: string | null }
export interface Trace { type: string; number: string; originator: string }
export interface Address { line1: string; line2: string; city: string; state: string; zip: string; countyCode: string }
export interface Contact { name: string; phone: string; fax: string; email: string; url: string }

export interface Party {
  entityCode: string; entityLabel: string; entityType: string;
  name: string; firstName: string; lastName: string; middleName: string;
  idQualifier: string; id: string;
  address: Address | null; contacts: Contact[]; references: Reference[];
  providerCode: string; taxonomy: string;
}

export interface Benefit {
  code: string; label: string;
  coverageLevel: string; coverageLevelLabel: string;
  serviceTypeCodes: string[]; serviceTypes: string[];
  insuranceType: string; insuranceTypeLabel: string;
  planDescription: string;
  timePeriod: string; timePeriodLabel: string;
  amount: number | null;
  /** 0.2 means 20%. */
  percent: number | null;
  quantityQualifier: string; quantityLabel: string; quantity: number | null;
  /** Y, N or U (unknown); empty when the payer did not say. */
  authorizationRequired: string;
  inNetwork: string;
  procedure: { qualifier: string; code: string; modifiers: string[] } | null;
  dates: DateInfo[]; references: Reference[]; messages: string[];
  deliveries: Array<{ quantityQualifier: string; quantity: number | null; unit: string; period: string; periodCount: number | null }>;
  /** People and organizations named under this benefit: other payers, primary care provider, managed care plan. */
  entities: Party[];
  rejections: Rejection[];
}

export interface PersonInfo extends Party {
  memberId: string;
  dateOfBirth: string | null; gender: string;
  relationshipCode: string; relationship: string;
  dates: DateInfo[]; traces: Trace[]; rejections: Rejection[]; benefits: Benefit[]; messages: string[];
}

export interface Parsed271 {
  kind: '271';
  delimiters: Delimiters;
  envelope: EnvelopeInfo;
  transaction: { controlNumber: string; version: string; purpose: string; referenceId: string; date: string | null; time: string };
  payer: (Party & { rejections: Rejection[] }) | null;
  provider: (Party & { rejections: Rejection[] }) | null;
  subscriber: PersonInfo | null;
  dependent: PersonInfo | null;
  /** Who the answer is about. */
  patient: 'subscriber' | 'dependent';
  rejections: Rejection[];
  /** Problems with counts and control numbers; the content was still read. */
  structureIssues: string[];
  segmentCount: number;
}

const emptyParty = (): Party => ({ entityCode: '', entityLabel: '', entityType: '', name: '', firstName: '', lastName: '', middleName: '', idQualifier: '', id: '', address: null, contacts: [], references: [], providerCode: '', taxonomy: '' });

function readName(segment: Segment): Party {
  const type = el(segment, 2);
  const last = el(segment, 3);
  const first = el(segment, 4);
  const middle = el(segment, 5);
  const code = el(segment, 1);
  return {
    ...emptyParty(), entityCode: code, entityLabel: entityCodes[code] ?? code, entityType: type, lastName: last, firstName: first, middleName: middle,
    name: type === '1' ? [first, middle, last].filter(Boolean).join(' ') + (el(segment, 7) ? ` ${el(segment, 7)}` : '') : last,
    idQualifier: el(segment, 8), id: el(segment, 9),
  };
}

function readRejection(segment: Segment, level: Rejection['level']): Rejection {
  const code = el(segment, 3);
  const advice = explainRejection(code);
  const followUpCode = el(segment, 4);
  // A payer that says "do not resend" or "correct and resend" must not be retried automatically.
  const retry = Boolean(advice.retry) && !['C', 'N', 'S', 'Y'].includes(followUpCode);
  return { level, requestValid: el(segment, 1) !== 'N', code, meaning: advice.meaning, fix: advice.fix, retry, followUpCode, followUp: followUpActions[followUpCode] ?? '' };
}

const readReference = (segment: Segment): Reference => ({ qualifier: el(segment, 1), label: referenceQualifiers[el(segment, 1)] ?? `Reference ${el(segment, 1)}`, value: el(segment, 2), description: el(segment, 3) });
const readDate = (segment: Segment): DateInfo => ({ qualifier: el(segment, 1), label: dateQualifiers[el(segment, 1)] ?? `Date ${el(segment, 1)}`, ...parseDateRange(el(segment, 2), el(segment, 3)) });

function readContact(segment: Segment): Contact {
  const contact: Contact = { name: el(segment, 2), phone: '', fax: '', email: '', url: '' };
  for (const position of [3, 5, 7]) {
    const kind = el(segment, position);
    const value = el(segment, position + 1);
    if (!value) continue;
    if (kind === 'TE' || kind === 'WP' || kind === 'HP' || kind === 'CP') contact.phone ||= value;
    else if (kind === 'FX') contact.fax ||= value;
    else if (kind === 'EM') contact.email ||= value;
    else if (kind === 'UR') contact.url ||= value;
    else if (kind === 'EX' && contact.phone) contact.phone += ` ext. ${value}`;
  }
  return contact;
}

function readBenefit(segment: Segment, delimiters: Delimiters): Benefit {
  const code = el(segment, 1);
  const serviceTypeCodes = parts(segment, 3, delimiters.repetition);
  const composite = parts(segment, 13, delimiters.component);
  const quantityQualifier = el(segment, 9);
  return {
    code, label: benefitCodes[code] ?? `Unrecognized code ${code}`,
    coverageLevel: el(segment, 2), coverageLevelLabel: coverageLevels[el(segment, 2)] ?? '',
    serviceTypeCodes, serviceTypes: serviceTypeCodes.map(serviceTypeLabel),
    insuranceType: el(segment, 4), insuranceTypeLabel: insuranceTypes[el(segment, 4)] ?? '',
    planDescription: el(segment, 5),
    timePeriod: el(segment, 6), timePeriodLabel: timePeriods[el(segment, 6)] ?? '',
    amount: toNumber(el(segment, 7)), percent: toNumber(el(segment, 8)),
    quantityQualifier, quantityLabel: quantityQualifiers[quantityQualifier] ?? '', quantity: toNumber(el(segment, 10)),
    authorizationRequired: el(segment, 11), inNetwork: el(segment, 12),
    procedure: composite.length >= 2 ? { qualifier: composite[0]!, code: composite[1]!, modifiers: composite.slice(2, 6).filter(Boolean) } : null,
    dates: [], references: [], messages: [], deliveries: [], entities: [], rejections: [],
  };
}

const newPerson = (party: Party): PersonInfo => ({ ...party, memberId: party.id, dateOfBirth: null, gender: '', relationshipCode: '', relationship: '', dates: [], traces: [], rejections: [], benefits: [], messages: [] });

export function parse271(input: string): Parsed271 {
  const { segments, delimiters } = parseX12(input);
  const st = segments.find((s) => s.id === 'ST');
  if (!st || el(st, 1) !== '271') throw new Error('This message is not an eligibility response (271).');
  const bht = segments.find((s) => s.id === 'BHT');
  const out: Parsed271 = {
    kind: '271', delimiters, envelope: readEnvelope(segments),
    transaction: { controlNumber: el(st, 2), version: el(st, 3) || readEnvelope(segments).version, purpose: el(bht, 2), referenceId: el(bht, 3), date: toIsoDate(el(bht, 4)), time: el(bht, 5) },
    payer: null, provider: null, subscriber: null, dependent: null, patient: 'subscriber', rejections: [], structureIssues: checkStructure(segments), segmentCount: segments.length,
  };

  let level = '';
  let benefit: Benefit | null = null;
  /** The party the next N3/N4/PER/PRV belongs to. */
  let party: Party | null = null;
  let entity: Party | null = null;
  let traces: Trace[] = [];

  const person = (): PersonInfo | null => (level === '23' ? out.dependent : level === '22' ? out.subscriber : null);
  const levelName = (): Rejection['level'] => (benefit ? 'benefit' : level === '20' ? 'payer' : level === '21' ? 'provider' : level === '23' ? 'dependent' : 'subscriber');

  for (const s of segments) {
    switch (s.id) {
      case 'HL':
        level = el(s, 3);
        benefit = null; party = null; entity = null; traces = [];
        break;
      case 'AAA': {
        const rejection = readRejection(s, levelName());
        out.rejections.push(rejection);
        if (benefit) benefit.rejections.push(rejection);
        else if (level === '20' && out.payer) out.payer.rejections.push(rejection);
        else if (level === '21' && out.provider) out.provider.rejections.push(rejection);
        else person()?.rejections.push(rejection);
        break;
      }
      case 'NM1': {
        const named = readName(s);
        if (benefit) { entity = named; benefit.entities.push(named); party = named; break; }
        if (level === '20') { out.payer = { ...named, rejections: out.payer?.rejections ?? [] }; party = out.payer; }
        else if (level === '21') { out.provider = { ...named, rejections: out.provider?.rejections ?? [] }; party = out.provider; }
        else if (level === '22') { out.subscriber = { ...newPerson(named), traces }; party = out.subscriber; }
        else if (level === '23') { out.dependent = { ...newPerson(named), traces }; party = out.dependent; out.patient = 'dependent'; }
        break;
      }
      case 'TRN': {
        const trace = { type: el(s, 1), number: el(s, 2), originator: el(s, 3) };
        const who = person();
        if (who) who.traces.push(trace); else traces.push(trace);
        break;
      }
      case 'REF': {
        const reference = readReference(s);
        if (benefit && !entity) benefit.references.push(reference);
        else if (party) party.references.push(reference);
        break;
      }
      case 'N3':
        if (party) party.address = { line1: el(s, 1), line2: el(s, 2), city: '', state: '', zip: '', countyCode: '' };
        break;
      case 'N4':
        if (party) party.address = { ...(party.address ?? { line1: '', line2: '' }), city: el(s, 1), state: el(s, 2), zip: el(s, 3), countyCode: el(s, 5) === 'CY' ? el(s, 6) : '' };
        break;
      case 'PER':
        if (party) party.contacts.push(readContact(s));
        break;
      case 'PRV':
        if (party) { party.providerCode = el(s, 1); party.taxonomy = el(s, 3); }
        break;
      case 'DMG': {
        const who = person();
        if (who) { who.dateOfBirth = toIsoDate(el(s, 2)); who.gender = el(s, 3); }
        break;
      }
      case 'INS': {
        const who = person();
        if (who) { who.relationshipCode = el(s, 2); who.relationship = relationshipCodes[el(s, 2)] ?? ''; }
        break;
      }
      case 'DTP':
        if (benefit) benefit.dates.push(readDate(s));
        else person()?.dates.push(readDate(s));
        break;
      case 'EB': {
        const who = person();
        benefit = readBenefit(s, delimiters);
        entity = null; party = null;
        who?.benefits.push(benefit);
        break;
      }
      case 'HSD':
        benefit?.deliveries.push({ quantityQualifier: el(s, 1), quantity: toNumber(el(s, 2)), unit: el(s, 3), period: timePeriods[el(s, 5)] ?? el(s, 5), periodCount: toNumber(el(s, 6)) });
        break;
      case 'MSG':
        if (benefit) benefit.messages.push(el(s, 1));
        else person()?.messages.push(el(s, 1));
        break;
      case 'LE':
        entity = null; party = null;
        break;
      default:
        break;
    }
  }
  return out;
}

// ---------- The facts staff act on ----------

export type EligibilityStatus = 'active' | 'inactive' | 'not_found' | 'rejected' | 'payer_unavailable' | 'unknown';

export interface CostShare {
  kind: 'copay' | 'coinsurance' | 'deductible' | 'out_of_pocket' | 'share_of_cost' | 'limitation';
  label: string;
  serviceTypes: string[]; serviceTypeCodes: string[];
  amount: number | null; percent: number | null;
  period: string; coverageLevel: string;
  inNetwork: string; authorizationRequired: string;
  notes: string[];
  /** Visits, days or other quantities the payer named, in words: "12 visits per calendar year". */
  limits?: string[];
}

export interface CoveragePeriod { plan: string; insuranceType: string; status: 'active' | 'inactive'; from: string | null; to: string | null }
export interface NamedContact { role: string; name: string; id: string; phone: string }

export interface OtherPayer {
  name: string; id: string;
  /** primary, secondary, tertiary, or empty when the payer did not rank it. */
  rank: string;
  insuranceType: string;
  policyNumber: string; groupNumber: string;
  from: string | null; to: string | null;
  notes: string[];
}

export interface EligibilitySummary {
  status: EligibilityStatus;
  /** One sentence a person can read aloud. */
  headline: string;
  active: boolean | null;
  planName: string; insuranceType: string; groupNumber: string;
  coverageStart: string | null; coverageEnd: string | null;
  memberId: string; memberName: string; dateOfBirth: string | null;
  /** Medi-Cal details, when the payer sent them. */
  aidCode: string; countyCode: string;
  shareOfCost: number | null; shareOfCostRemaining: number | null;
  managedCarePlan: string;
  primaryCareProvider: string; primaryCareProviderPhone: string;
  otherPayers: OtherPayer[];
  medicare: { partA: boolean; partB: boolean; partAStart: string | null; partBStart: string | null; advantagePlan: string; advantageStart?: string | null; advantageEnd?: string | null; partAEnd?: string | null; partBEnd?: string | null; advantageContract?: string; partDPlan?: string; primaryToMedicare?: boolean; deductibleRemaining?: number | null } | null;
  /** The dates the payer shows for the Qualified Medicare Beneficiary program. */
  qmb?: { from: string | null; to: string | null } | null;
  costShares: CostShare[];
  /** Every plan and period in the answer, by start date. */
  periods?: CoveragePeriod[];
  /** Other numbers the payer sent: plan number, Medicaid ID, case number. */
  identifiers?: Array<{ label: string; value: string }>;
  /** People and organizations the payer named, with how to reach them. */
  contacts?: NamedContact[];
  serviceTypes: Array<{ code: string; label: string; status: 'active' | 'inactive' | 'not_covered' | 'unknown' }>;
  messages: string[];
  rejections: Rejection[];
  payerName: string; payerId: string;
  traceNumber: string; payerTraceNumber: string;
  retryable: boolean;
  /** Service types that were asked about one by one and got no answer. */
  unanswered?: Array<{ code: string; label: string; why: string }>;
}

const inWords = (d: string): string => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
const firstDate = (dates: DateInfo[], qualifiers: string[], side: 'from' | 'to'): string | null => {
  for (const q of qualifiers) {
    const found = dates.find((d) => d.qualifier === q && d[side]);
    if (found) return found[side];
  }
  return null;
};

const costKinds: Record<string, CostShare['kind']> = { A: 'coinsurance', B: 'copay', C: 'deductible', G: 'out_of_pocket', Y: 'share_of_cost', F: 'limitation' };

/** Medi-Cal answers carry the aid code and county in free text. These patterns are our reading of that text, not a published rule. */
export function readMediCalText(text: string): { aidCode: string; countyCode: string; shareOfCost: number | null } {
  const aid = /\bAID\s*(?:CODE|CD)\b[\s:#-]*([0-9A-Z]{2})\b/i.exec(text);
  const county = /\b(?:CNTY|COUNTY|CO)\s*(?:CODE|CD)\b[\s:#-]*(\d{2})\b/i.exec(text);
  const soc = /\b(?:SOC|SHARE OF COST|SPEND[\s-]*DOWN)\b[^0-9$]{0,30}\$?\s*(\d+(?:\.\d{1,2})?)/i.exec(text);
  const none = /\bNO\s+(?:SOC|SHARE OF COST)\b/i.test(text);
  return { aidCode: aid?.[1]?.toUpperCase() ?? '', countyCode: county?.[1] ?? '', shareOfCost: none ? 0 : soc ? Number(soc[1]) : null };
}

const unitWords: Record<string, string> = { VS: 'visits', DY: 'days', HS: 'hours', UN: 'units', MN: 'months', FL: 'units' };
/** The quantities of one benefit line, in words. */
export function limitWords(b: Benefit): string[] {
  const out: string[] = []; const per = b.timePeriodLabel ? ` per ${b.timePeriodLabel.toLowerCase()}` : '';
  if (b.quantity !== null) out.push(`${b.quantity} ${(b.quantityLabel || (b.quantityQualifier ? `unrecognized unit ${b.quantityQualifier}` : 'units')).toLowerCase()}${per}`);
  for (const d of b.deliveries) if (d.quantity !== null) out.push(`${d.quantity} ${unitWords[d.quantityQualifier] ?? quantityQualifiers[d.quantityQualifier]?.toLowerCase() ?? 'units'}${d.period ? ` per ${d.periodCount && d.periodCount > 1 ? `${d.periodCount} ` : ''}${d.period.toLowerCase()}` : ''}`);
  return [...new Set(out)];
}
const START = ['356', '346', '307', '291', '348', '539']; const END = ['357', '347', '349', '540'];
function periodsOf(benefits: Benefit[]): CoveragePeriod[] {
  const seen = new Map<string, CoveragePeriod>();
  for (const b of benefits) {
    const active = activeBenefitCodes.has(b.code); if ((!active && !inactiveBenefitCodes.has(b.code)) || (b.serviceTypeCodes.length && !b.serviceTypeCodes.includes('30') && !b.dates.length)) continue;
    const from = firstDate(b.dates, START, 'from'); const to = firstDate(b.dates, END, 'to') ?? b.dates.find((d) => ['307', '291'].includes(d.qualifier) && d.to && d.from && d.to !== d.from)?.to ?? null;
    const p: CoveragePeriod = { plan: b.planDescription, insuranceType: b.insuranceTypeLabel || (b.insuranceType ? `Unrecognized code ${b.insuranceType}` : ''), status: active ? 'active' : 'inactive', from, to }; if (p.plan || p.insuranceType || from || to) seen.set(JSON.stringify(p), p);
  }
  return [...seen.values()].sort((a, b) => (a.from ?? '').localeCompare(b.from ?? '') || (a.to ?? '9999').localeCompare(b.to ?? '9999'));
}
/** Who a member may be told to call: provider, plan and the organizations that decide on services. */
const REACH = ['P3', 'Y2', 'X3', '1I', 'I3'];

export function summarize271(parsed: Parsed271): EligibilitySummary {
  const person = parsed.patient === 'dependent' && parsed.dependent ? parsed.dependent : parsed.subscriber;
  const benefits = person?.benefits ?? [];
  const rejections = parsed.rejections;
  const allDates = [...(person?.dates ?? [])];
  const references = [...(person?.references ?? []), ...(parsed.patient === 'dependent' ? parsed.subscriber?.references ?? [] : [])];

  const actives = benefits.filter((b) => activeBenefitCodes.has(b.code));
  const inactives = benefits.filter((b) => inactiveBenefitCodes.has(b.code));
  const isGeneral = (b: Benefit) => !b.serviceTypeCodes.length || b.serviceTypeCodes.includes('30');
  const generalActive = actives.find(isGeneral);
  const generalInactive = inactives.find(isGeneral);
  // The answer about the plan as a whole (service type 30) wins over answers about single services.
  const main = generalActive ?? generalInactive ?? actives[0] ?? inactives[0] ?? null;

  let status: EligibilityStatus = 'unknown';
  // The payer says both yes and no about the same thing: a person has to ask.
  const same = (a: Benefit, b: Benefit) => a.insuranceType === b.insuranceType && (a.planDescription || '') === (b.planDescription || '');
  const mixed = Boolean(generalActive && generalInactive && same(generalActive, generalInactive) && !generalInactive.dates.length);
  if (mixed) status = 'unknown';
  else if (main) status = activeBenefitCodes.has(main.code) ? 'active' : 'inactive';
  else if (rejections.length) {
    const codes = new Set(rejections.map((r) => r.code));
    if (codes.has('42') || codes.has('80')) status = 'payer_unavailable';
    else if (['75', '67', '77', '72', '64'].some((c) => codes.has(c))) status = 'not_found';
    else status = 'rejected';
  }

  const planBenefit = [main, ...actives].find((b) => b?.planDescription) ?? null;
  const dates = [...(main?.dates ?? []), ...allDates];
  // Eligibility dates describe the person; plan dates describe the product. Prefer the person.
  const coverageStart = firstDate(dates, ['356', '346', '307', '291', '348', '539'], 'from');
  const explicitEnd = firstDate(dates, ['357', '347', '349', '540'], 'to');
  const rangeEnd = dates.find((d) => ['307', '291'].includes(d.qualifier) && d.to && d.from && d.to !== d.from)?.to ?? null;
  const coverageEnd = explicitEnd ?? rangeEnd;

  const messages = [...new Set([...(person?.messages ?? []), ...benefits.flatMap((b) => b.messages)].filter(Boolean))];
  const text = messages.join(' ');
  const fromText = readMediCalText(text);
  const reference = (qualifiers: string[], describe?: RegExp) => references.find((r) => qualifiers.includes(r.qualifier) && (!describe || describe.test(r.description)))?.value ?? '';
  const countyFromAddress = person?.address?.countyCode ?? '';

  const costShares: CostShare[] = benefits.filter((b) => costKinds[b.code]).map((b) => ({
    kind: costKinds[b.code]!, label: b.label, serviceTypes: b.serviceTypes, serviceTypeCodes: b.serviceTypeCodes, amount: b.amount, percent: b.percent,
    period: b.timePeriodLabel, coverageLevel: b.coverageLevelLabel, inNetwork: b.inNetwork, authorizationRequired: b.authorizationRequired, notes: b.messages, limits: limitWords(b),
  }));
  const spendDown = benefits.filter((b) => b.code === 'Y');
  const socTotal = spendDown.find((b) => b.timePeriod !== '29' && b.amount !== null)?.amount ?? null;
  const socRemaining = spendDown.find((b) => b.timePeriod === '29' && b.amount !== null)?.amount ?? null;

  const rankOf: Record<string, string> = { PRP: 'primary', SEP: 'secondary', TTP: 'tertiary' };
  const otherPayers: OtherPayer[] = [];
  for (const b of benefits.filter((x) => x.code === 'R')) {
    const payers = b.entities.filter((e) => ['PR', 'PRP', 'SEP', 'TTP', 'P4', '2B'].includes(e.entityCode));
    const subscriber = b.entities.find((e) => e.entityCode === 'IL');
    const base = {
      insuranceType: b.insuranceTypeLabel || b.insuranceType, policyNumber: b.references.find((r) => ['IG', '1W', 'NQ', '18'].includes(r.qualifier))?.value ?? subscriber?.id ?? '',
      groupNumber: b.references.find((r) => ['6P', '1L'].includes(r.qualifier))?.value ?? '',
      from: firstDate(b.dates, ['290', '291', '346', '356', '307'], 'from'), to: b.dates.find((d) => ['290', '291', '347', '357', '307'].includes(d.qualifier) && d.to && d.to !== d.from)?.to ?? null, notes: b.messages,
    };
    if (!payers.length) otherPayers.push({ name: nameWords(b.planDescription || b.insuranceTypeLabel || 'Other coverage'), id: '', rank: '', ...base });
    for (const p of payers) otherPayers.push({ name: nameWords(p.name || b.planDescription), id: p.id, rank: rankOf[p.entityCode] ?? '', ...base });
  }

  const medicareLines = benefits.filter((b) => ['MA', 'MB'].includes(b.insuranceType) && (activeBenefitCodes.has(b.code) || b.code === 'R'));
  const partA = medicareLines.find((b) => b.insuranceType === 'MA');
  const partB = medicareLines.find((b) => b.insuranceType === 'MB');
  const advantage = benefits.find((b) => ['HN', 'HM', 'PR', 'PS', 'IN'].includes(b.insuranceType) && (b.code === 'U' || b.code === 'R') && (partA || partB));
  // One date is a start; only a range or an end date says when it ended.
  const lastDate = (b?: Benefit) => b?.dates.find((d) => ['347', '357'].includes(d.qualifier) || (['291', '307'].includes(d.qualifier) && d.from && d.to && d.to !== d.from))?.to ?? null;
  const medicare = partA || partB ? {
    partA: Boolean(partA), partB: Boolean(partB),
    partAStart: partA ? firstDate(partA.dates, ['291', '307', '346', '356'], 'from') : null, partBStart: partB ? firstDate(partB.dates, ['291', '307', '346', '356'], 'from') : null,
    partAEnd: lastDate(partA), partBEnd: lastDate(partB),
    advantagePlan: advantage ? nameWords(advantage.entities.find((e) => e.entityCode === 'PR' || e.entityCode === 'PRP')?.name ?? advantage.planDescription) : '',
    advantageStart: advantage ? firstDate(advantage.dates, ['291', '307', '346', '356'], 'from') : null, advantageEnd: advantage?.dates.find((d) => ['291', '307', '347', '357'].includes(d.qualifier) && d.to && d.to !== d.from)?.to ?? null,
    advantageContract: advantage?.references.find((r) => r.qualifier === '18')?.value ?? '',
    // Part D comes back as "other" insurance for pharmacy (service type 88).
    partDPlan: (() => { const d = benefits.find((b) => b.code === 'R' && b.insuranceType === 'OT' && b.serviceTypeCodes.includes('88')); return d ? nameWords(d.entities[0]?.name ?? d.planDescription) : ''; })(),
    primaryToMedicare: benefits.some((b) => b.code === 'R' && ['12', '13', '14', '15', '16', '41', '42', '43', '47'].includes(b.insuranceType)),
    deductibleRemaining: benefits.find((b) => b.code === 'C' && b.insuranceType === 'MB' && b.timePeriod === '29')?.amount ?? null,
  } : null;
  const qmbLine = benefits.find((b) => b.insuranceType === 'QM' && (activeBenefitCodes.has(b.code) || b.code === 'R'));
  const qmb = qmbLine ? { from: firstDate(qmbLine.dates, ['291', '307', '346', '356'], 'from'), to: qmbLine.dates.find((d) => ['291', '307', '347', '357'].includes(d.qualifier) && d.to && d.to !== d.from)?.to ?? null } : null;

  const everyEntity = benefits.flatMap((b) => b.entities.map((e) => ({ benefit: b, entity: e })));
  const pcp = everyEntity.find((x) => x.entity.entityCode === 'P3')?.entity ?? benefits.find((b) => b.code === 'L')?.entities[0] ?? null;
  const managed = benefits.find((b) => b.code === 'MC');
  const managedEntity = managed?.entities.find((e) => ['Y2', 'PR', 'PRP', '1I', 'I3', 'X3'].includes(e.entityCode)) ?? everyEntity.find((x) => x.entity.entityCode === 'Y2')?.entity ?? null;
  // Only what the payer names as the managed care plan; guessing from the plan line would raise false "plan changed" alerts.
  const managedCarePlan = nameWords(managedEntity?.name || managed?.planDescription || '');

  const serviceCodes = [...new Set(benefits.flatMap((b) => b.serviceTypeCodes))];
  const serviceTypesOut = serviceCodes.map((code) => {
    const lines = benefits.filter((b) => b.serviceTypeCodes.includes(code));
    const s: 'active' | 'inactive' | 'not_covered' | 'unknown' = lines.some((b) => activeBenefitCodes.has(b.code)) ? 'active' : lines.some((b) => inactiveBenefitCodes.has(b.code)) ? 'inactive' : lines.some((b) => b.code === 'I') ? 'not_covered' : status === 'active' ? 'active' : 'unknown';
    return { code, label: serviceTypeLabel(code), status: s };
  });

  const planName = nameWords(planBenefit?.planDescription || (main?.insuranceTypeLabel ?? ''));
  const shareOfCost = socTotal ?? fromText.shareOfCost;
  const subscriberTraces = [...(parsed.subscriber?.traces ?? []), ...(parsed.dependent?.traces ?? [])];
  const first = rejections[0];
  const headline =
    status === 'active' ? `Coverage is active${planName ? ` with ${planName}` : ''}${shareOfCost ? `, with a share of cost of $${shareOfCost.toFixed(2)}` : ''}.`
    : status === 'inactive' ? `Coverage is not active on this date${coverageEnd ? ` (ended ${inWords(coverageEnd)})` : ''}.`
    : status === 'not_found' ? first?.meaning ?? 'The payer could not find this member.'
    : status === 'payer_unavailable' ? 'The payer’s system could not answer right now. Nothing is known about coverage from this check.'
    : status === 'rejected' ? first?.meaning ?? 'The payer rejected the request.'
    : mixed ? 'The payer’s answer says both active and not active for this date. Ask the payer.'
    : 'The payer answered but did not say whether coverage is active.';

  return {
    status, headline, active: status === 'active' ? true : status === 'inactive' ? false : null,
    planName, insuranceType: main?.insuranceTypeLabel ?? '', groupNumber: reference(['6P', '1L']),
    coverageStart, coverageEnd: status === 'active' && coverageEnd && coverageStart && coverageEnd < coverageStart ? null : coverageEnd,
    memberId: parsed.subscriber?.memberId ?? '', memberName: person?.name ?? '', dateOfBirth: person?.dateOfBirth ?? null,
    aidCode: (reference(['M7', 'MRC']) || reference(['ZZ', 'CE'], /AID/i) || fromText.aidCode).toUpperCase(),
    countyCode: reference(['ZZ'], /COUNTY|CNTY/i) || countyFromAddress || fromText.countyCode,
    shareOfCost, shareOfCostRemaining: socRemaining,
    managedCarePlan, primaryCareProvider: pcp?.name ?? '', primaryCareProviderPhone: pcp?.contacts.find((c) => c.phone)?.phone ?? '',
    otherPayers, medicare, qmb, costShares, periods: periodsOf(benefits),
    identifiers: [...new Map(references.filter((r) => r.value && !['6P', '1L', 'M7', 'MRC', 'ZZ', 'CE', 'SY', 'EJ'].includes(r.qualifier)).map((r) => [`${r.qualifier}:${r.value}`, { label: r.label.startsWith('Reference ') ? `Unrecognized code ${r.qualifier}` : r.label, value: r.value }])).values()],
    contacts: [...new Map(everyEntity.filter((x) => REACH.includes(x.entity.entityCode) && x.entity.name).map(({ entity: e }) => [`${e.entityCode}:${e.name}`, { role: entityCodes[e.entityCode]!, name: e.name, id: e.id, phone: e.contacts.find((c) => c.phone)?.phone ?? '' }])).values()],
    serviceTypes: serviceTypesOut, messages, rejections,
    payerName: nameWords(parsed.payer?.name ?? ''), payerId: parsed.payer?.id ?? '',
    traceNumber: subscriberTraces.find((t) => t.type === '2')?.number ?? '', payerTraceNumber: subscriberTraces.find((t) => t.type === '1')?.number ?? '',
    retryable: status === 'payer_unavailable' && rejections.filter((r) => ['42', '80'].includes(r.code)).every((r) => r.retry),
  };
}

// ---------- Acknowledgments ----------

export interface Parsed999 {
  kind: '999';
  envelope: EnvelopeInfo;
  accepted: boolean;
  group: { functionalId: string; controlNumber: string; version: string; status: string; statusLabel: string; included: number | null; received: number | null; accepted: number | null; errors: string[] };
  transactions: Array<{
    setId: string; controlNumber: string; version: string; status: string; statusLabel: string; errors: string[];
    segmentErrors: Array<{ segment: string; position: number | null; loop: string; code: string; meaning: string; elements: Array<{ position: string; reference: string; code: string; meaning: string; value: string }> }>;
  }>;
  /** Plain-language list of everything wrong. */
  problems: string[];
}

export function parse999(input: string): Parsed999 {
  const { segments } = parseX12(input);
  if (!segments.some((s) => s.id === 'ST' && el(s, 1) === '999')) throw new Error('This message is not an acknowledgment (999).');
  const ak1 = segments.find((s) => s.id === 'AK1');
  const ak9 = segments.find((s) => s.id === 'AK9');
  const out: Parsed999 = {
    kind: '999', envelope: readEnvelope(segments), accepted: false,
    group: {
      functionalId: el(ak1, 1), controlNumber: el(ak1, 2), version: el(ak1, 3), status: el(ak9, 1), statusLabel: ackStatusCodes[el(ak9, 1)] ?? '',
      included: toNumber(el(ak9, 2)), received: toNumber(el(ak9, 3)), accepted: toNumber(el(ak9, 4)),
      errors: [5, 6, 7, 8, 9].map((i) => el(ak9, i)).filter(Boolean).map((code) => groupErrorCodes[code] ?? `Group error ${code}`),
    },
    transactions: [], problems: [],
  };
  let current: Parsed999['transactions'][number] | null = null;
  let segmentError: Parsed999['transactions'][number]['segmentErrors'][number] | null = null;
  for (const s of segments) {
    if (s.id === 'AK2') { current = { setId: el(s, 1), controlNumber: el(s, 2), version: el(s, 3), status: '', statusLabel: '', errors: [], segmentErrors: [] }; out.transactions.push(current); segmentError = null; }
    else if (s.id === 'IK3' && current) { segmentError = { segment: el(s, 1), position: toNumber(el(s, 2)), loop: el(s, 3), code: el(s, 4), meaning: segmentErrorCodes[el(s, 4)] ?? `Segment error ${el(s, 4)}`, elements: [] }; current.segmentErrors.push(segmentError); }
    else if (s.id === 'IK4' && segmentError) segmentError.elements.push({ position: el(s, 1), reference: el(s, 2), code: el(s, 3), meaning: elementErrorCodes[el(s, 3)] ?? `Element error ${el(s, 3)}`, value: el(s, 4) });
    else if (s.id === 'IK5' && current) { current.status = el(s, 1); current.statusLabel = ackStatusCodes[el(s, 1)] ?? ''; current.errors = [2, 3, 4, 5, 6].map((i) => el(s, i)).filter(Boolean).map((code) => transactionErrorCodes[code] ?? `Transaction error ${code}`); }
  }
  out.accepted = ['A', 'E'].includes(out.group.status) && out.transactions.every((t) => ['A', 'E', ''].includes(t.status));
  for (const t of out.transactions) {
    for (const e of t.segmentErrors) {
      const where = `${e.segment}${e.position ? ` (segment ${e.position})` : ''}${e.loop ? ` in loop ${e.loop}` : ''}`;
      if (e.elements.length) for (const x of e.elements) out.problems.push(`${where}, element ${x.position}: ${x.meaning}${x.value ? ` (“${x.value}”)` : ''}.`);
      else out.problems.push(`${where}: ${e.meaning}.`);
    }
    for (const e of t.errors) out.problems.push(`${e}.`);
  }
  for (const e of out.group.errors) out.problems.push(`${e}.`);
  return out;
}

export interface ParsedTA1 {
  kind: 'TA1';
  envelope: EnvelopeInfo;
  controlNumber: string; date: string | null; time: string;
  status: string; statusLabel: string; noteCode: string; note: string;
  accepted: boolean;
}

export function parseTA1(input: string): ParsedTA1 {
  const { segments } = parseX12(input);
  const ta1 = segments.find((s) => s.id === 'TA1');
  if (!ta1) throw new Error('This message is not an interchange acknowledgment (TA1).');
  const status = el(ta1, 4);
  return {
    kind: 'TA1', envelope: readEnvelope(segments), controlNumber: el(ta1, 1), date: toIsoDate(el(ta1, 2)), time: el(ta1, 3),
    status, statusLabel: ta1AckCodes[status] ?? '', noteCode: el(ta1, 5), note: ta1NoteCodes[el(ta1, 5)] ?? `Note ${el(ta1, 5)}`, accepted: status === 'A' || status === 'E',
  };
}

export type ParsedResponse = Parsed271 | Parsed999 | ParsedTA1;

/** Reads whatever came back: an answer, or an acknowledgment saying why there is no answer. */
export function parseResponse(input: string): ParsedResponse {
  const { segments } = parseX12(input);
  const set = el(segments.find((s) => s.id === 'ST'), 1);
  if (set === '271') return parse271(input);
  if (set === '999') return parse999(input);
  if (segments.some((s) => s.id === 'TA1')) return parseTA1(input);
  throw new Error(set ? `The payer sent a ${set} message, which is not an eligibility answer.` : 'The payer’s reply could not be read.');
}
