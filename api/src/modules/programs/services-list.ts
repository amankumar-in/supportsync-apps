// The services that are contracted one by one, each with the program type it belongs to. Names: DHCS Community Supports Policy Guide and the Medi-Cal provider manual.
export interface PlanService { key: string; label: string; program: string; /** The start of its name in the billing code table, when that differs. */ code?: string }
const cs = (key: string, label: string): PlanService => ({ key, label, program: 'cs' });
export const PLAN_SERVICES: PlanService[] = [
  cs('housing_navigation', 'Housing Transition Navigation Services'), cs('housing_deposits', 'Housing Deposits'), cs('housing_tenancy', 'Housing Tenancy and Sustaining Services'), cs('post_hospital_housing', 'Short-Term Post-Hospitalization Housing'),
  cs('recuperative_care', 'Recuperative Care'), cs('respite', 'Respite Services'), cs('day_habilitation', 'Day Habilitation Programs'), cs('assisted_living', 'Assisted Living Facility Transitions'), cs('community_transition', 'Community or Home Transition Services'),
  cs('personal_care', 'Personal Care and Homemaker Services'), cs('home_modification', 'Environmental Accessibility Adaptations'), cs('meals', 'Medically Tailored Meals and Medically Supportive Food'), cs('sobering', 'Sobering Centers'), cs('asthma_remediation_cs', 'Asthma Remediation'), cs('transitional_rent', 'Transitional Rent'),
  { key: 'chw', label: 'Community Health Worker Services', program: 'chw' }, { key: 'doula', label: 'Doula Services', program: 'doula' },
  { key: 'asthma_education', label: 'Asthma Education', program: 'asthma' }, { key: 'asthma_home_assessment', label: 'Asthma Home Assessment', program: 'asthma' }, { key: 'asthma_remediation', label: 'Asthma Remediation (preventive benefit)', program: 'asthma' },
  { key: 'field_medicine', label: 'Field Medicine', program: 'street' }, { key: 'parenting_class', label: 'Parenting Classes', program: 'capts' }, { key: 'county_counseling', label: 'County-Referred Counseling', program: 'capts' }, { key: 'dv_survivor', label: 'Domestic Violence Survivor Group', program: 'capts' }, { key: 'dv_accountability', label: 'Domestic Violence Accountability Group', program: 'capts' },
  { key: 'bh_plan', label: 'Behavioral Health, Health Plan', program: 'bh' }, { key: 'bh_county', label: 'Behavioral Health, County', program: 'bh' }, { key: 'bh_ffs', label: 'Behavioral Health, Fee-for-Service', program: 'bh' },
];
/** Domestic violence groups: a roster of its own, neutral words, and a safe-contact check before every message. */
export const DV = ['dv_survivor', 'dv_accountability'];
export const isDvService = (key: unknown): boolean => DV.includes(String(key ?? ''));
export const planService = (key: unknown): PlanService | undefined => PLAN_SERVICES.find((s) => s.key === key);
export const servicesOf = (programType: string | null | undefined): PlanService[] => PLAN_SERVICES.filter((s) => s.program === programType);
/** Program types whose services an agency may give only under a contract for that service. */
export const CONTRACTED = ['cs', 'chw', 'doula', 'asthma', 'street', 'bh'];
// Behavioral health has three routes, each with a contract, forms and codes of its own. A member may be on more than one: each is a case (PROG-230).
