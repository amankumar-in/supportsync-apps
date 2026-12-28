// What the list of states starts with: research of public pages, checked on December 27, 2026. How sure each fact is was carried over as it was: `read` in the source itself, `excerpt` seen only in a
// search summary, `unconfirmed` not settled by any source and therefore without a value. No Operator has confirmed any of it. No amounts of money: where a rate is published, that is said with its source.
import type { FactorKey, Stage } from './states-method.js';

export type Certainty = 'read' | 'excerpt' | 'unconfirmed'; export type GapKind = 'carries' | 'setting' | 'rebuild'; export type AskWhom = 'state' | 'plan' | 'agency' | 'lawyer';
export interface SeedSource { title: string; link: string; /** The date on the page, in its own words. */ dated: string | null }
export interface SeedFact { program: string; label: string; value: string | null; certainty: Certainty; source: SeedSource | null }
export interface SeedGap { key: string; kind: GapKind; title: string; note: string | null }
export interface SeedState { code: string; stage: Stage; next: string | null; base?: true; facts: SeedFact[]; scores?: Record<FactorKey, [points: 0 | 1 | 2 | null, reason: string]>; /** What differs from the list of California, by its key. */ gaps?: Record<string, string>; questions?: Array<[AskWhom, string]> }
export const CHECKED_ON = '2026-12-27';

const source = (title: string, link: string, dated: string | null): SeedSource => ({ title, link, dated }); const CMS = 'https://www.medicaid.gov/medicaid/section-1115-demonstrations';
/** The facts of one program, each: name, value, source. */
const of = (program: string) => ({
  read: (label: string, value: string, s: SeedSource): SeedFact => ({ program, label, value, certainty: 'read', source: s }), excerpt: (label: string, value: string, s: SeedSource | null = null): SeedFact => ({ program, label, value, certainty: 'excerpt', source: s }),
  open: (...labels: string[]): SeedFact[] => labels.map((label) => ({ program, label, value: null, certainty: 'unconfirmed', source: null })),
});

// ---------- North Carolina ----------
const NC = { manual: source('Tailored Care Management Provider Manual', 'https://medicaid.ncdhhs.gov/tcm-provider-manual-2026/download', 'Oct 30, 2026, effective Dec 8, 2026'), rate: source('Notice on the end of the temporary rate extension', 'https://medicaid.ncdhhs.gov/blog/2025/07/02/tailored-care-management-temporary-rate-extension-ended', 'Jul 2, 2025'),
  bulletin: source('Bulletin on the provider manual updates', 'https://medicaid.ncdhhs.gov/blog/2026/12/10/tailored-care-management-provider-manual-updates', 'Dec 10, 2026'), pilots: source('State release on the Healthy Opportunities Pilots', 'https://www.ncdhhs.gov/news/press-releases/2026/11/09/north-carolina-announces-plan-relaunch-innovative-healthy-opportunities-pilot-program', 'Nov 9, 2026') };
const tcm = of('Tailored Care Management'); const hop = of('Healthy Opportunities Pilots');
// ---------- Nevada ----------
const NV = { enroll: source('Web Announcement 3942', 'https://www.medicaid.nv.gov/Downloads/provider/web_announcement_3942_20260615.pdf', 'Jun 15, 2026'), type: source('Web Announcement 3934', 'https://www.medicaid.nv.gov/Downloads/provider/web_announcement_3934_20260605.pdf', 'Jun 5, 2026'),
  reentry: source('Reentry approval, terms and conditions', 'https://medicaid.gov/medicaid/section-1115-demonstrations/downloads/nv-reentry-1115-demo-al-stc-09232026.pdf', 'Sep 23, 2026'), respite: source('Medical respite request', `${CMS}/downloads/NV-HA-1115-Med-Respite-Amend-09032026.pdf`, 'Sep 3, 2026'),
  plans: source('Nevada Medicaid 101, state presentation', 'https://www.dpbh.nv.gov/siteassets/boards/rdac/2026-meeting/medicaid-101-for-rdac.pdf', 'Aug 7, 2026') };
const ilos = of('In lieu of services'); const nvReentry = of('Reentry'); const respite = of('Medical respite');
// ---------- Washington ----------
const WA = { profile: source('CMS state profile, Health Home', 'https://www.medicaid.gov/state-resource-center/medicaid-state-technical-assistance/health-home-information-resource-center/downloads/HH_IRC_State_Profile-Washington-2026', '2026'), report: source('Waiver monitoring report', 'https://www.hca.wa.gov/assets/program/mtp-annual-monitoring-report-dy9.pdf', 'Feb 11, 2026'),
  rules: source('State rules, chapter 182-557', 'https://lawfilesext.leg.wa.gov/Law/WACPDF/WAC%20182%20%20TITLE/WAC%20182%20-557%20%20CHAPTER/WAC%20182%20-557%20%20COMBINEDCHAPTER.pdf', 'Last update Jan 29, 2025') };
const waHome = of('Health Home'); const hubs = of('Community Care Hubs'); const waReentry = of('Reentry');
// ---------- New York ----------
const NY = { lead: source('Lead Health Home page', 'https://healthweb-back.health.ny.gov/health_care/medicaid/program/medicaid_health_homes/lead_hhc.htm', 'Revised June 2026'), waiver: source('Waiver extension request', `${CMS}/downloads/ny-mrt-app-09302026.pdf`, 'Sep 30, 2026') };
const nyHome = of('Health Homes'); const networks = of('Social Care Networks');
// ---------- The others ----------
const HI = source('Implementation plan for housing supports', `${CMS}/downloads/hi-quest-hrsn-implmntn-pln-g-10212026.pdf`, 'Approved Oct 21, 2026'); const cis = of('Housing supports (CIS+)');
const OR = source('Memo on the change of social needs services', 'https://www.oregon.gov/oha/HSD/OHP/Announcements/HRSN-Transition0826.pdf', 'Aug 28, 2026'); const orNeeds = of('Social needs benefit');
const AZ = source('State page on the waiver renewal', 'https://azahcccs.gov/Resources/Federal/waiverrenewalrequest.html', null); const h2o = of('Housing program (H2O)');
const PA = source('State page on investments in health', 'https://www.pa.gov/agencies/dhs/resources/investments-in-health', null); const paWaiver = of('Waiver services'); const ilWaiver = of('Waiver services');

export const SEED_STATES: SeedState[] = [
  { code: 'CA', stage: 'open', base: true, next: null, facts: [] },
  { code: 'NC', stage: 'researching', next: 'Ask the state whether certification opens again', facts: [
    tcm.read('Who pays', 'Tailored Plans and LME/MCOs (managed care)', NC.manual), tcm.read('Authority', 'State plan, Health Home option. Not a waiver', NC.manual),
    tcm.read('Who may deliver', 'State-certified primary care practices (AMH+), certified Care Management Agencies, or the plan itself. An agency’s main purpose must be other Medicaid or state-funded behavioral health, I/DD or brain injury services', NC.manual),
    // Read, but the research does not say on which page, so that is left open instead of guessed.
    tcm.excerpt('Certification', 'Round 4 is closed. NCQA is no longer the certification partner'), ...tcm.open('A new round of certification'),
    tcm.read('Rate', 'Rate published, for each month, effective July 1, 2025. An add-on applies to certain waiver and 1915(i) members', NC.manual), tcm.read('What earns the payment', 'One qualifying member contact in the month', NC.manual), tcm.excerpt('Temporary rate extension', 'Ended', NC.rate), ...tcm.open('Rate for fiscal 2027'),
    tcm.read('Consent', 'Best effort within 30 days of assignment', NC.manual), tcm.read('Assessment', 'Within 90 days of consent, and at least yearly', NC.manual), tcm.read('Care plan', 'Within 30 days of the assessment, and at least yearly', NC.manual), tcm.read('Reassessment', 'Within 30 days of certain events', NC.manual),
    tcm.read('Staffing', 'A supervisor has at most eight care managers and no caseload. Community health workers and peers may help as extenders', NC.manual), tcm.read('Forms', 'The state fixes what the assessment must contain. No single required state form was found', NC.manual),
    tcm.read('Systems and files', 'A clinical record and a care management data system are both required. Also admission and discharge alerts, NCCARE360 referrals, state file layouts and the Patient Risk List', NC.manual), ...tcm.open('The agency’s free choice of software'),
    tcm.read('Newest provider manual', 'Released, effective December 8, 2026', NC.bulletin), hop.read('Status', 'Stopped July 1, 2025. A smaller restart is planned for early 2027, with food boxes only, in 33 counties', NC.pilots),
  ], scores: { footing: [2, 'In the state plan, as a Health Home benefit'], money: [1, 'A rate is published. The rate for fiscal 2027 is not confirmed'], door: [1, 'The last certification round is closed. Agencies that are certified already can take part'], software: [null, 'Whether an agency may choose its own software is not confirmed'], fit: [2, 'A monthly payment, a required assessment and care plan, and a required data system, much like ECM'], rules: [2, 'The provider manual is new and public, and the state has its own file layouts'], customer: [0, 'None yet. The first would be agencies that are certified already'] },
  gaps: { deadlines: 'Assessment within 90 days of consent, care plan within 30 days after it, and at most eight care managers for each supervisor.', files: 'State file layouts and the Patient Risk List.', billing: 'One payment a month, earned by one qualifying member contact.', forms: 'The state fixes what the assessment must contain. No single required form was found.' },
  questions: [['state', 'Will certification open again, and when?'], ['state', 'May a certified agency choose its own care management data system?'], ['state', 'What is the rate for fiscal 2027?']] },
  { code: 'NV', stage: 'researching', next: 'Find out about money, software and rules', facts: [
    ilos.read('Services', 'Specialized Case Management, housing transition, housing sustaining, housing deposits and nutrition', NV.enroll), ilos.read('Who pays', 'Medicaid managed care plans', NV.type), ilos.excerpt('Number of plans', 'The state says it contracts with five', NV.plans), ilos.excerpt('Managed care', 'Statewide since January 1, 2026'),
    ilos.read('Who may deliver', 'Community organizations, under the new provider type 50', NV.enroll), ilos.read('Enrollment', 'Open since June 15, 2026. It may be backdated to January 1, 2026', NV.enroll), ilos.excerpt('Whether a plan must offer them', 'One state page describes housing supports as the plan’s choice'),
    ...ilos.open('Whether every plan must offer the services', 'Rates', 'Assessment', 'Authorization form', 'File layouts'), ilos.excerpt('Codes', 'An undated state document names T1023 with modifier XU for screening'), ...ilos.open('All other codes'),
    ilos.excerpt('Policy text', 'Medicaid Services Manual chapter 3600, section 3603.15, effective January 1, 2026. A person must open it on the state’s site'),
    nvReentry.read('Approval', 'October 1, 2026 to September 30, 2031', NV.reentry), nvReentry.read('Who may deliver', 'Community or correctional providers may deliver case management', NV.reentry), ...nvReentry.open('First day of service'),
    respite.read('Status', 'Asked of CMS on September 3, 2026, to start July 1, 2027, for fee-for-service and managed care', NV.respite), ...respite.open('Decision of CMS'),
  ], scores: { footing: [1, 'In lieu of services are in force. The plan usually chooses whether to offer them'], money: [null, 'Rates are not confirmed'], door: [2, 'Community organizations can enroll since June 2026'], software: [null, 'Nothing was found about an agency’s own software'], fit: [1, 'The services resemble ECM and Community Supports. Forms and files are unknown'], rules: [null, 'The assessment, the authorization form and the file layouts are not confirmed'], customer: [0, 'None yet'] },
  gaps: { files: 'File layouts are not confirmed.', services: 'New provider type 50. One code is known from an excerpt, the others are not confirmed.', forms: 'The authorization form is not confirmed.' },
  questions: [['state', 'Must every plan offer Specialized Case Management?'], ['state', 'What are the codes, rates, forms and file rules?'], ['state', 'When does reentry start?']] },
  { code: 'WA', stage: 'researching', next: 'Ask for the current rates and the Health Action Plan form', facts: [
    waHome.read('Program', 'In the state plan since July 1, 2013, statewide. Members may opt out', WA.profile), waHome.read('Who pays', 'Managed care plans, or lead entities for fee-for-service members. Payment has three levels', WA.profile), waHome.read('Who may deliver', 'Care Coordination Organizations under contract with a lead', WA.profile),
    waHome.read('Who qualifies', 'A chronic condition and a state risk score of 1.5 or more', WA.rules), waHome.read('Fixed documents', 'A Health Action Plan with the member’s goals', WA.rules), ...waHome.open('The current Health Action Plan form', 'Rates'), waHome.excerpt('Funding', 'Reported through calendar 2027'),
    hubs.read('Program', 'Social needs case management since January 2025, through nine Community Care Hubs and a Native Hub', WA.report), hubs.read('Authority', 'A waiver that ends June 30, 2028', WA.report), hubs.read('Community information exchange', 'A statewide one is planned', WA.report), ...hubs.open('The agency’s free choice of software'),
    waReentry.read('Program', 'Up to 90 days before release. The first eight facilities started July 1, 2025', WA.report),
  ], scores: { footing: [2, 'In the state plan since 2013'], money: [1, 'Paid in three levels. Current rates are not confirmed'], door: [1, 'Under contract with a lead'], software: [null, 'Whether an agency may choose its own software is not confirmed'], fit: [1, 'Care coordination is alike. The risk score and the Health Action Plan are the state’s own'], rules: [1, 'State rules are public. The current form and the rates are not confirmed'], customer: [0, 'None yet'] },
  gaps: { forms: 'A Health Action Plan. The current form is not confirmed.', eligibility: 'The state’s risk score decides who qualifies.', billing: 'Payment has three levels.' },
  questions: [['state', 'What are the current rates and the Health Action Plan form?'], ['state', 'Do leads or hubs require a certain system?']] },
  { code: 'NY', stage: 'researching', next: 'Watch for the decision of CMS on the waiver', facts: [
    nyHome.read('Program', 'Since January 1, 2012, statewide', NY.lead), nyHome.read('Payment', 'Monthly. It varies by region and need', NY.lead), nyHome.read('Who may deliver', 'Care management agencies under a lead Health Home. No new leads are accepted, but an agency can join an existing network', NY.lead),
    nyHome.read('Fixed forms', 'Consent DOH-5055 (adults) and DOH-5200 (children). Notices DOH-5234, 5235 and 5236', NY.lead), nyHome.read('Fixed systems', 'The state’s MAPP tracking system. For children, CANS-NY in the state’s assessment system every six months', NY.lead),
    networks.read('Program', 'Nine networks with a standard screening tool. Their three technology vendors are already chosen', NY.waiver), networks.read('Authority', 'The waiver ends March 31, 2027. The state asked for an extension to 2032', NY.waiver), ...networks.open('Decision of CMS on the extension'),
  ], scores: { footing: [2, 'Health Homes run since 2012. The waiver of the Social Care Networks ends in March 2027'], money: [1, 'Paid each month, by region and need. The decision on the waiver is not confirmed'], door: [1, 'No new leads, but an agency can join a network'], software: [null, 'Not settled for an agency. The state’s own tracking system is required'], fit: [0, 'The state fixes the forms and the tracking system'], rules: [2, 'Forms and program rules are public'], customer: [0, 'None yet'] },
  gaps: { files: 'The state has its own files and the MAPP tracking system.', forms: 'Two consent forms and three notices are fixed by the state.', eligibility: 'Children have the CANS-NY in the state’s own assessment system, every six months.' } },
  { code: 'HI', stage: 'researching', next: 'Wait for status codes, the fee schedule and the reentry plan', facts: [
    cis.read('Program', 'Housing supports through health plans, with consent forms, housing assessments, action plans and quarterly reports', HI), cis.read('Authority', 'A waiver to December 31, 2029', HI),
  ], scores: { footing: [1, 'A waiver to the end of 2029'], money: [1, 'Through health plans. The fee schedule is still to come'], door: [1, 'Through health plans'], software: [null, 'Nothing was found about an agency’s own software'], fit: [1, 'Consent, assessment and action plan are alike, for housing supports only'], rules: [1, 'The implementation plan is public. Status codes and the fee schedule are still to come'], customer: [0, 'None yet. A small market'] },
  gaps: { forms: 'Consent forms, housing assessments and action plans for housing supports.' } },
  { code: 'OR', stage: 'watching', next: 'Wait for the renewal to be filed', facts: [
    orNeeds.excerpt('Authority', 'Through coordinated care organizations. It ends September 30, 2027'), orNeeds.read('Members who move', 'About 102,000 members move to fee-for-service on January 1, 2027', OR) ] },
  { code: 'AZ', stage: 'watching', next: 'Wait for the renewal to be filed again', facts: [
    h2o.read('Authority', 'To September 30, 2027. The renewal was withdrawn on October 15, 2026, after CMS found it incomplete', AZ), ...h2o.open('New filing of the renewal') ] },
  { code: 'PA', stage: 'watching', next: 'Wait for provider rules on housing and food', facts: [
    paWaiver.excerpt('Authority', 'A waiver to December 31, 2029', PA), paWaiver.excerpt('Reentry', 'The plan is approved', PA), paWaiver.excerpt('Housing and food', 'In development', PA) ] },
  { code: 'IL', stage: 'watching', next: 'Wait for approved implementation plans', facts: [
    ilWaiver.excerpt('Authority', 'A waiver to June 30, 2029'), ilWaiver.excerpt('Social needs and reentry', 'In planning') ] },
];

/** What SupportSync has for California, and how it travels. Every other state starts from this list and says only where it differs. */
export const SEED_BASE: SeedGap[] = [
  { key: 'record', kind: 'carries', title: 'Member record, tasks and outreach log', note: null }, { key: 'plan', kind: 'carries', title: 'Assessment engine, and care plan with clinician sign-off', note: null }, { key: 'documents', kind: 'carries', title: 'Referrals, documents, signatures and supervision', note: null }, { key: 'training', kind: 'carries', title: 'Training engine', note: null },
  { key: 'exclusions', kind: 'carries', title: 'Federal exclusion checks (OIG and SAM)', note: null }, { key: 'privacy', kind: 'carries', title: 'Audit trail, and safeguards for HIPAA and 42 CFR Part 2', note: null }, { key: 'console', kind: 'carries', title: 'Setup packs and the console', note: null },
  { key: 'state', kind: 'setting', title: 'The state on agencies, plans, counties and rules', note: 'Counties are known by name only, and some names exist in several states.' }, { key: 'names', kind: 'setting', title: 'Medicaid program name and member ID format', note: null }, { key: 'zone', kind: 'setting', title: 'Time zone', note: 'An agency has its own, but many places fall back to Los Angeles.' },
  { key: 'deadlines', kind: 'setting', title: 'Deadlines, contact rules and caseload limits', note: null }, { key: 'services', kind: 'setting', title: 'Who qualifies, services, codes, modifiers and rates', note: 'Different in each state, and often in each plan.' }, { key: 'consent', kind: 'setting', title: 'Consent forms, minors’ consent, privacy and call recording', note: 'Needs a lawyer in each state.' },
  { key: 'staff', kind: 'setting', title: 'Staff qualifications and the state’s exclusion list', note: null }, { key: 'retention', kind: 'setting', title: 'How long records are kept, and languages', note: 'English and Spanish are built today.' },
  { key: 'files', kind: 'rebuild', title: 'Payer files', note: 'California’s member and return files do not apply.' }, { key: 'billing', kind: 'rebuild', title: 'Billing checks', note: null }, { key: 'forms', kind: 'rebuild', title: 'State forms and their maps', note: null }, { key: 'eligibility', kind: 'rebuild', title: 'Eligibility checks and state registries', note: null },
  { key: 'foster', kind: 'rebuild', title: 'Foster care, licensing and county behavioral health rules', note: null }, { key: 'courses', kind: 'rebuild', title: 'Courses and videos that teach California’s rules', note: null }, { key: 'location', kind: 'rebuild', title: 'Location rule for sensitive records', note: 'Some open only from California. A lawyer must decide each state’s rule first.' },
];

/** Pages where an opening would show first. How often to look is our own choice. Pages of the research without an address are not here: nobody could open them. */
export const SEED_LOOKOUT: Array<{ publisher: string; title: string; link: string; days: number; state: string | null }> = [
  { publisher: 'CMS', title: 'List of 1115 waivers: requests, approvals, endings', link: `${CMS}/index.html`, days: 7, state: null },
  { publisher: 'CMS', title: 'State plan amendments: Health Homes, case management, health workers', link: 'https://www.medicaid.gov/medicaid/medicaid-state-plan-amendments', days: 7, state: null },
  { publisher: 'CMS', title: 'Letters and bulletins', link: 'https://www.medicaid.gov/federal-policy-guidance', days: 7, state: null },
  { publisher: 'KFF', title: 'Waiver tracker, to check against the list of CMS', link: 'https://www.kff.org/medicaid/medicaid-waiver-tracker-approved-and-pending-section-1115-waivers-by-state/', days: 30, state: null },
  { publisher: 'CMS', title: 'Health Home resource center: models added or ended', link: 'https://www.medicaid.gov/resources-for-states/medicaid-state-technical-assistance/health-home-information-resource-center', days: 90, state: null },
  { publisher: 'North Carolina Medicaid', title: 'Bulletins: a new certification round, rates', link: 'https://medicaid.ncdhhs.gov/blog', days: 7, state: 'NC' },
  { publisher: 'Nevada Medicaid', title: 'Web announcements: rates, codes, start of reentry', link: 'https://www.medicaid.nv.gov/providers/newsannounce/default.aspx', days: 7, state: 'NV' },
  { publisher: 'State of Nevada', title: 'NevadaEPro: requests for plans, hubs or software', link: 'https://purchasing.nv.gov/Vendors', days: 7, state: 'NV' },
  { publisher: 'Washington Health Care Authority', title: 'Medicaid Transformation Project: hub rules, Health Home funding', link: 'https://www.hca.wa.gov/about-hca/programs-and-initiatives/medicaid-transformation-project-mtp', days: 30, state: 'WA' },
  { publisher: 'New York State', title: 'Lead Health Homes: whether new ones are accepted', link: NY.lead.link, days: 30, state: 'NY' },
  { publisher: 'Oregon Health Authority', title: 'Waiver renewal', link: 'https://www.oregon.gov/oha/HSD/Medicaid-Policy/Pages/Waiver-Renewal.aspx', days: 30, state: 'OR' },
  { publisher: 'Arizona Medicaid (AHCCCS)', title: 'Waiver renewal', link: AZ.link, days: 30, state: 'AZ' },
];
