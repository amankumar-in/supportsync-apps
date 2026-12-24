// Checks that sit beside the payer rules in checks.ts: rules an agency writes itself, holds placed on a whole payer, program, staff
// member, member or code, two services at the same time, and diagnosis codes that do not fit the member. Plain calculation on facts
// handed in. An agency rule can only add a finding; nothing here can remove one that a built-in check made.
import type { FindingLevel } from './checks.js';

export interface ExtraFinding { code: string; level: FindingLevel; reason: string; message: string; owner: string }

// ---------- Rules an agency writes ----------

export const RULE_OWNERS = { billing: 'Billing specialist', care_manager: 'Lead care manager', supervisor: 'Supervisor', intake: 'Intake coordinator', administrator: 'Agency administrator', privacy: 'Privacy officer', writer: 'Staff member who wrote the note' } as const;
export type RuleOwner = keyof typeof RULE_OWNERS;
export const RULE_TEXT_FIELDS = ['payer', 'program', 'staff', 'code', 'modifier', 'diagnosis', 'place_of_service', 'staff_classification', 'contact_method'] as const;
export const RULE_NUMBER_FIELDS = ['units', 'minutes', 'charge', 'days_since_service', 'member_age'] as const;
export const RULE_FIELDS = [...RULE_TEXT_FIELDS, ...RULE_NUMBER_FIELDS] as const;
export type RuleField = (typeof RULE_FIELDS)[number];
export const RULE_OPS = ['is', 'is_not', 'more_than', 'less_than', 'is_empty', 'is_not_empty'] as const;
export type RuleOp = (typeof RULE_OPS)[number];
export interface RuleCondition { field: RuleField; op: RuleOp; values: string[] }
/** What a rule does: stop, warn, ask for a field that is empty, or put a value on the charge. */
export const RULE_EFFECTS = ['hold', 'warning', 'require', 'set'] as const;
export type RuleEffect = (typeof RULE_EFFECTS)[number];
/** What a rule can ask for on a charge, with the words of the form. */
export const REQUIRED_WORDS = { referring_provider: 'Referring provider', supervising_provider: 'Supervising provider', place_of_service: 'Place of service', modifier: 'Modifier', diagnosis: 'Diagnosis', authorization: 'Authorization', minutes: 'Minutes', start_time: 'Start time', line_note: 'Line note' } as const;
export type RequiredField = keyof typeof REQUIRED_WORDS;
export const REQUIRED_FIELDS = Object.keys(REQUIRED_WORDS) as RequiredField[];
export const SET_FIELDS = ['place_of_service', 'modifier'] as const;
/** What is known about an appointment when it is booked. */
export const BOOKING_FIELDS = ['payer', 'program', 'staff', 'staff_classification', 'code', 'minutes', 'member_age'] as const;
export interface AgencyRule {
  id: string; name: string; version: number; applies: Array<'charge' | 'appointment'>; conditions: RuleCondition[]; level: RuleEffect; message: string; owner: RuleOwner;
  /** The field it asks for, or the one it fills with `value`. */
  field?: string | null; value?: string | null; hold_reason?: string | null; effective_from?: string | null; effective_to?: string | null;
}
/** What a rule can look at. Lists (modifiers, diagnoses) match when any of their values does. */
export type RuleFacts = Partial<Record<RuleField | RequiredField, string | number | null | string[]>>;

const isNumber = (field: RuleField): boolean => (RULE_NUMBER_FIELDS as readonly string[]).includes(field);
const plain = (v: string) => v.trim().toUpperCase().replace(/\./g, '');
/** A value ending in * stands for everything that starts with it: F1* is every code from F10 to F19. */
const same = (rule: string, value: string) => { const a = plain(rule); const b = plain(value); return a.endsWith('*') ? b.startsWith(a.slice(0, -1)) : a === b; };

/** Why a condition makes no sense, or null. Asked before a rule is saved. */
export function conditionProblem(c: RuleCondition): string | null {
  const bare = c.op === 'is_empty' || c.op === 'is_not_empty';
  if (bare) return null;
  if (!c.values.length || c.values.some((v) => !v.trim())) return 'Enter a value.';
  if (isNumber(c.field)) {
    if (!['more_than', 'less_than', 'is', 'is_not'].includes(c.op)) return 'Choose is greater than, is less than, is, or is not.';
    return c.values.length === 1 && Number.isFinite(Number(c.values[0])) ? null : 'Enter one number.';
  }
  return c.op === 'more_than' || c.op === 'less_than' ? 'Greater than and less than work only with numbers.' : null;
}

export function conditionMet(c: RuleCondition, facts: RuleFacts): boolean {
  const raw = facts[c.field]; const list = (Array.isArray(raw) ? raw : [raw]).filter((v) => v !== null && v !== undefined && v !== '');
  if (c.op === 'is_empty') return list.length === 0;
  if (c.op === 'is_not_empty') return list.length > 0;
  if (isNumber(c.field)) {
    if (!list.length) return false;
    const have = Number(list[0]); const want = Number(c.values[0]);
    return c.op === 'more_than' ? have > want : c.op === 'less_than' ? have < want : c.op === 'is' ? have === want : have !== want;
  }
  const hit = list.some((v) => c.values.some((w) => same(w, String(v))));
  return c.op === 'is_not' ? !hit : hit;
}

/** A rule speaks when every one of its conditions is met. A rule with no condition never speaks. */
export const ruleFindings = (rules: AgencyRule[], facts: RuleFacts, date: string): ExtraFinding[] => rules
  .filter((r) => ruleInUse(r, date)).flatMap((r) => ruleFinding(r, facts) ?? []);
/** Its dates cover the day of the service. */
export const ruleInUse = (r: Pick<AgencyRule, 'effective_from' | 'effective_to'>, date: string): boolean => (!r.effective_from || r.effective_from <= date) && (!r.effective_to || r.effective_to >= date);
/** Every condition is true. The modifier that a rule itself adds is not looked at, or the rule would let go of what it did. */
export function ruleMet(r: Pick<AgencyRule, 'conditions' | 'level' | 'field' | 'value'>, facts: RuleFacts): boolean {
  const seen = r.level === 'set' && r.field === 'modifier' && Array.isArray(facts.modifier) ? { ...facts, modifier: facts.modifier.filter((m) => m !== r.value) } : facts;
  return r.conditions.length > 0 && r.conditions.every((c) => conditionMet(c, seen));
}
/** What a rule says about a charge, with its name and version, or null. A rule that fills in a value says nothing here. */
export function ruleFinding(r: AgencyRule, facts: RuleFacts): ExtraFinding | null {
  if (r.level === 'set' || !ruleMet(r, facts)) return null;
  if (r.level === 'require') { const have = facts[r.field as RequiredField]; if (Array.isArray(have) ? have.length > 0 : have !== null && have !== undefined && have !== '') return null; }
  return { code: `agency_rule:${r.id}`, level: r.level === 'warning' ? 'warning' : 'hold', reason: r.hold_reason || 'agency_rule', message: `${r.name}, version ${r.version}: ${r.message}`, owner: RULE_OWNERS[r.owner] };
}

// ---------- Holds on everything of one payer, program, staff member, member or code ----------

export const HOLD_SCOPES = ['payer', 'program', 'staff', 'member', 'code'] as const;
export type HoldScope = (typeof HOLD_SCOPES)[number];
export interface GroupHold { id: string; scope: HoldScope; target: string; target_label: string; reason: string; reason_label: string; note: string | null; until: string | null; by_name: string }

export function groupHoldFindings(holds: GroupHold[], line: Record<HoldScope, string | null>, today: string): ExtraFinding[] {
  return holds.filter((h) => line[h.scope] === h.target && (!h.until || h.until >= today)).map((h) => ({
    code: `group_hold:${h.id}`, level: 'hold' as const, reason: h.reason, owner: 'Billing specialist',
    // A member's name is not written into a finding: findings travel to lists and tasks.
    message: `${h.scope === 'member' ? 'All charges of this member are' : `All charges for ${h.target_label} are`} on hold: ${h.reason_label}${h.note ? `. ${h.note}` : ''}. Put on hold by ${h.by_name}.`,
  }));
}

// ---------- Two services at the same time ----------

export type OverlapKind = 'full' | 'part' | 'back_to_back';
/** How two services of one day lie in time. Null when they are apart or a time is missing, so nothing is claimed about them. */
export function overlapKind(aStart: string | null, aEnd: string | null, bStart: string | null, bEnd: string | null): OverlapKind | null {
  if (!aStart || !aEnd || !bStart || !bEnd) return null;
  const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const [a1, a2, b1, b2] = [m(aStart), m(aEnd), m(bStart), m(bEnd)];
  if (a1 < b2 && b1 < a2) return (a1 <= b1 && a2 >= b2) || (b1 <= a1 && b2 >= a2) ? 'full' : 'part';
  return a2 === b1 || b2 === a1 ? 'back_to_back' : null;
}

// ---------- Diagnosis codes that do not fit the member ----------

/** Housing statuses that mean the member has no home of their own to sleep in. */
export const HOMELESS = ['shelter', 'unsheltered', 'vehicle'];
const HOMELESS_CODES = ['Z5900', 'Z5901', 'Z5902'];

/** The member is recorded as homeless and the charge says nothing of it. The product only says so; a person decides on the code. */
export function homelessFinding(homeless: boolean, diagnoses: string[]): ExtraFinding[] {
  if (!homeless || diagnoses.some((d) => HOMELESS_CODES.includes(plain(d)))) return [];
  return [{ code: 'homeless_code_missing', level: 'warning', reason: 'other', owner: 'Billing specialist', message: 'The member’s housing status is homeless, and none of Z59.00, Z59.01 and Z59.02 is on the charge. Add one if it is documented.' }];
}

// Chapters and blocks of ICD-10-CM that belong to one sex or age, after the age and sex lists of the Medicare Code Editor. They only
// warn: a record of sex can be out of date, and payers have stopped refusing claims for it.
const FEMALE = /^(O|N7[0-7]|N8[0-9]|N9[0-8]|C5[1-8]|D06|D25|D26|D27|Z3[349]|Z32)/;
const MALE = /^(N4[0-9]|N5[01]|N53|C6[0-3]|D29|Z125$)/;
const OLDEST = 124;
const AGES: Array<{ codes: RegExp; from: number; to: number; words: string }> = [
  { codes: /^P/, from: 0, to: 0, words: 'a newborn' },
  { codes: /^O/, from: 9, to: 64, words: 'ages 9 to 64' },
  { codes: /^(Z0012|R62)/, from: 0, to: 17, words: 'a person under 18' },
  { codes: /^(Z0000|Z0001|R54|F03|G30)/, from: 15, to: OLDEST, words: 'an adult' },
];
export function memberFitFindings(diagnoses: string[], sex: string | null, age: number | null): ExtraFinding[] {
  const out: ExtraFinding[] = []; const kind = String(sex ?? '').toUpperCase().slice(0, 1);
  const warn = (code: string, d: string, what: string) => out.push({ code, level: 'warning', reason: 'other', owner: 'Billing specialist', message: `Diagnosis ${d} is for ${what}, which does not match the member’s record. Check the code, or the member’s details.` });
  for (const d of diagnoses) {
    const c = plain(d);
    if (kind === 'M' && FEMALE.test(c)) warn('diagnosis_sex', d, 'female members');
    if (kind === 'F' && MALE.test(c)) warn('diagnosis_sex', d, 'male members');
    const limit = age === null ? undefined : AGES.find((a) => a.codes.test(c) && (age < a.from || age > a.to));
    if (limit) warn('diagnosis_age', d, limit.words);
  }
  return out;
}

export const ageOn = (born: string | null, date: string): number | null => {
  if (!born || !/^\d{4}-\d{2}-\d{2}/.test(born)) return null;
  const years = Number(date.slice(0, 4)) - Number(born.slice(0, 4)); return date.slice(5, 10) < born.slice(5, 10) ? years - 1 : years;
};
