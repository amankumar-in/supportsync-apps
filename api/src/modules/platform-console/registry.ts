// Reference lists the platform console works from. Health plan IDs come from the research plan registry
// (readiness/plans.csv, P01 to P24) and are never renumbered. An operator adds others in the console (registry-added.ts).

export interface PlanEntry { id: string; name: string; shortName: string; formsCollected: boolean }

/** Plans for which no forms have been collected cannot be offered above level 0 (research: P07, P18, P24). */
const NO_FORMS = new Set(['P07', 'P18', 'P24']);

export const PLANS: PlanEntry[] = ([
  ['P01', 'Alameda Alliance for Health', 'Alameda Alliance'], ['P02', 'Anthem Blue Cross Partnership Plan', 'Anthem'],
  ['P03', 'Blue Shield of California Promise', 'Blue Shield Promise'], ['P04', 'CalOptima Health', 'CalOptima'],
  ['P05', 'CalViva Health', 'CalViva'], ['P06', 'CenCal Health', 'CenCal'],
  ['P07', 'Central California Alliance for Health', 'Central California Alliance'], ['P08', 'Community Health Group', 'Community Health Group'],
  ['P09', 'Community Health Plan of Imperial Valley', 'Imperial Valley'], ['P10', 'Contra Costa Health Plan', 'Contra Costa'],
  ['P11', 'Gold Coast Health Plan', 'Gold Coast'], ['P12', 'Health Net Community Solutions', 'Health Net'],
  ['P13', 'Health Plan of San Joaquin / Mountain Valley Health Plan', 'HPSJ and Mountain Valley'], ['P14', 'Health Plan of San Mateo', 'San Mateo'],
  ['P15', 'Inland Empire Health Plan', 'IEHP'], ['P16', 'Kaiser Foundation Health Plan', 'Kaiser'],
  ['P17', 'Kern Family Health Care', 'Kern'], ['P18', 'L.A. Care Health Plan', 'L.A. Care'],
  ['P19', 'Molina Healthcare of California', 'Molina'], ['P20', 'Partnership HealthPlan of California', 'Partnership'],
  ['P21', 'San Francisco Health Plan', 'San Francisco'], ['P22', 'Santa Clara Family Health Plan', 'Santa Clara'],
  ['P23', 'AHF / Positive Healthcare', 'Positive Healthcare'], ['P24', 'SCAN Connections', 'SCAN'],
] as const).map(([id, name, shortName]) => ({ id, name, shortName, formsCollected: !NO_FORMS.has(id) }));

const flat = (s: unknown) => String(s ?? '').toLowerCase().replace(/health plan|of california|[^a-z0-9]/g, '');
/** The plan a payer's name means, or null: never the nearest one. */
export const planNamed = (...names: unknown[]): string | null => { const said = names.map(flat).filter(Boolean); return PLANS.find((p) => said.includes(flat(p.name)) || said.includes(flat(p.shortName)))?.id ?? null; };
export const planById = (id: string) => PLANS.find((p) => p.id === id);

export interface ProgramEntry {
  key: string; name: string;
  /** The program "type" value used on the agency's Program record. */
  recordType: string;
  /** Statewide parts the program needs for level 1. null = statewide rules not yet researched (stays at level 0). */
  statewide: string[] | null;
}

/** Statewide components (research work items A2 to A7). */
export const STATEWIDE_COMPONENTS: Record<string, string> = {
  A2_ECM_REFERRAL: 'ECM referral standard and plan alias maps',
  A3_ECM_FILES: 'ECM Member Information File and Return Transmission File',
  A3_CS_FILES: 'Community Supports Authorization Status File and Return Transmission File',
  A4_CODES: 'ECM and Community Supports service code table',
  A5_CLR: 'Closed-loop referral statuses',
  A6_MH_TOOLS: 'DHCS 8765 A/B/C screening and transition tools',
  A7_ASCMI: 'ASCMI consent and revocation',
};

const ECM_PARTS = ['A2_ECM_REFERRAL', 'A3_ECM_FILES', 'A4_CODES', 'A5_CLR', 'A7_ASCMI'];

export const PROGRAMS: ProgramEntry[] = [
  { key: 'ECM', name: 'Enhanced Care Management', recordType: 'ecm', statewide: ECM_PARTS },
  { key: 'CS', name: 'Community Supports', recordType: 'cs', statewide: ['A3_CS_FILES', 'A4_CODES', 'A5_CLR', 'A7_ASCMI'] },
  { key: 'BH', name: 'Behavioral health', recordType: 'bh', statewide: null },
  { key: 'FOSTER', name: 'Foster care', recordType: 'foster', statewide: null },
  { key: 'MH_SCREENING', name: 'Mental health screening and transition tools', recordType: 'bh', statewide: ['A6_MH_TOOLS'] },
  { key: 'CHW', name: 'Community health worker services', recordType: 'chw', statewide: null },
  { key: 'DOULA', name: 'Doula services', recordType: 'doula', statewide: null },
  { key: 'CCM', name: 'Complex care management', recordType: 'ccm', statewide: null },
  { key: 'TCS', name: 'Transitional care services', recordType: 'tcs', statewide: null },
  { key: 'FIELD_MEDICINE', name: 'Field medicine', recordType: 'street', statewide: null },
  { key: 'ASTHMA', name: 'Asthma preventive services', recordType: 'asthma', statewide: null },
  { key: 'MATERNAL', name: 'Maternal and perinatal services', recordType: 'maternal', statewide: null },
  { key: 'REENTRY', name: 'Justice-involved ECM after release', /* It is ECM for one population of focus (DHCS ECM Policy Guide). */ recordType: 'reentry', statewide: ECM_PARTS },
  { key: 'PRERELEASE', name: 'Justice-involved pre-release', recordType: 'prerelease', statewide: null },
  { key: 'COUNTY', name: 'County-contracted services', recordType: 'capts', statewide: null },
  { key: 'MEDICARE', name: 'Medicare care management', recordType: 'medicare', statewide: null },
];

export const programByKey = (key: string) => PROGRAMS.find((p) => p.key === key);

/** Programs a prospect can tick on the public demo form (wider than the cell program list: it is sales information only). */
export const DEMO_PROGRAM_OPTIONS = [
  { value: 'ecm', label: 'Enhanced Care Management (ECM)' }, { value: 'community_supports', label: 'Community Supports' },
  { value: 'chw', label: 'Community health worker services' }, { value: 'doula', label: 'Doula services' },
  { value: 'behavioral_health', label: 'Behavioral health' }, { value: 'ccm', label: 'Complex care management' },
  { value: 'transitional_care', label: 'Transitional care' }, { value: 'field_medicine', label: 'Field medicine' },
  { value: 'foster_care', label: 'Foster care' }, { value: 'county_contract', label: 'County contracts' }, { value: 'other', label: 'Something else' },
];
export const STAFF_SIZE_OPTIONS = ['1 to 10', '11 to 25', '26 to 50', '51 to 100', '101 to 250', 'More than 250'];

/** Sales pipeline stages for SupportSync's own sales. Stored as data in pc_setting so the sales team can rename and reorder. */
export const DEFAULT_SALES_STAGES = [
  { key: 'new', label: 'New', probability: 5, kind: 'open' }, { key: 'contacted', label: 'Contacted', probability: 10, kind: 'open' },
  { key: 'demo_booked', label: 'Demo booked', probability: 25, kind: 'open' }, { key: 'demo_done', label: 'Demo done', probability: 40, kind: 'open' },
  { key: 'proposal', label: 'Proposal', probability: 60, kind: 'open' }, { key: 'contract', label: 'Contract', probability: 85, kind: 'open' },
  { key: 'won', label: 'Won', probability: 100, kind: 'won' }, { key: 'lost', label: 'Lost', probability: 0, kind: 'lost' },
] as const;
