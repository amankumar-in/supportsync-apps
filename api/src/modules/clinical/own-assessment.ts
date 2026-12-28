// SupportSync's own comprehensive assessment: one set of questions for every agency and health plan, asked as a conversation in ten topics. It is the next
// version of the built-in form `ecm_comprehensive_assessment`; an agency gets it when the release flag `own_assessment` is on (forms.ts, ownQuestions).
// Everything is data: who is asked what, in which words, what an answer says about a need, and which reasons a plan gives for its contact tiers. An agency
// changes it in the form builder, and every version stays with the assessments made on it. A key never changes its meaning: the forms of the plans are filled from it.
//
// Where the words come from:
// - The questions marked `exact` with a state number: DHCS PHM Policy Guide, July 2026, Appendix 3. They are read as written. The state has no wording for a parent; ours are drafts.
// - The contact tiers: page 18 of the plan's own assessment form, word for word.
// - Everything else is a draft of the client's clinicians. It is approved in the form builder before real use.
import type { Condition, ContactPart, ContactTiers, FindingRule, FormDefinition, FormField, FormOption, PlanWords, FormPage, FormSection } from './forms-eval.js';
import { FIRST, MORE } from './own-goals.js';

type Extra = Partial<FormField>;
const id = (label: string) => label.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 48).replace(/_$/, '');
const eq = (field: string, value: unknown): Condition => ({ field, op: 'eq', value });
const has = (field: string, value: string): Condition => ({ field, op: 'contains', value });
const oneOf = (field: string, ...value: string[]): Condition => ({ field, op: 'in', value });
const yes = (field: string): Condition => eq(field, 'yes'); const no = (field: string): Condition => eq(field, 'no');
const all = (...c: Condition[]): Condition => ({ all: c }); const any = (...c: Condition[]): Condition => ({ any: c });
const age = (op: 'gte' | 'lt', value: number): Condition => ({ field: '$ctx.member.age', op, value });

// ---------- Who is asked ----------
const ADULT = eq('visit_version', 'adult'); const YOUNG = eq('visit_version', 'under_21');
const SCHOOL = all(YOUNG, age('gte', 5), age('lt', 19)); const TEEN = all(YOUNG, age('gte', 12));
const HOMELESS = eq('home_living', 'homeless');
const PREGNANT = eq('pregnancy_now', 'now'); const RECENT = eq('pregnancy_now', 'last_12_months'); const EITHER = any(PREGNANT, RECENT);
const BABY = all(eq('after_outcome', 'living'), yes('baby_lives_with')); const BABY_OR_COMING = any(PREGNANT, BABY);
/** The ECM populations of focus on the case: what only one of them needs is asked only there, or where an answer says the same. */
const GROUP = (...value: string[]): Condition => any(...value.map((v) => has('eligibility_populations', v)));
const JUSTICE = any(GROUP('justice_adult', 'justice_child'), yes('legal_jail'), has('legal_involved', 're_entry_program')); const SERIOUS_MIND = any(GROUP('smi_sud_adult', 'smi_sud_child'), yes('mind_ever_hospital'), yes('mind_hospital_6_months'));
const IN_CCS = all(YOUNG, any(GROUP('ccs'), has('services_connected', 'ccs'))); const IN_CENTER = has('services_connected', 'regional_center'); const IHSS = any(has('services_connected', 'ihss'), yes('daily_ihss_worker'));

/** Anything on the list was picked, and not only that none of it fits. */
const some = (key: string): Condition => all({ field: key, op: 'answered' }, { not: has(key, 'none_of_these') }, { not: has(key, 'none') }, { not: has(key, 'nothing_now') });

// ---------- Kinds of questions ----------
const NONE = 'None of these';
const opts = (labels: Array<string | [string, string]>): FormOption[] => labels.map((l) => {
  const [value, label] = Array.isArray(l) ? l : [id(l), l];
  return { value, label, ...(['None of these', 'None', 'Nothing now', 'Neither', 'None yet', 'No thanks'].includes(label) ? { exclusive: true } : {}), ...(/^Other\b.*\(say/.test(label) || label === 'Other' ? { other: true } : {}) };
});
/** Choices that differ by version: one list, each choice offered where it belongs. */
const split = (adult: Array<string | [string, string]>, young: Array<string | [string, string]>): FormOption[] => {
  const a = opts(adult); const y = opts(young); const inA = new Set(a.map((o) => o.value)); const inY = new Set(y.map((o) => o.value));
  return [...a.map((o) => (inY.has(o.value) ? o : { ...o, showIf: ADULT })), ...y.filter((o) => !inA.has(o.value)).map((o) => ({ ...o, showIf: YOUNG }))].sort((x, z) => Number(Boolean(x.other || x.exclusive)) - Number(Boolean(z.other || z.exclusive)));
};
/** "Declined to answer" is offered only where Health Net's assessment asks the same thing and offers it: on its adult form, its child and youth form, or both. */
const DECLINES: Record<string, 'both' | 'adult' | 'young'> = {
  rep_has: 'adult', home_eviction_risk: 'both', culture_has: 'both', growing_worries: 'young', money_runs_out: 'both', food_skipped: 'adult', food_ate_less: 'adult', money_rides: 'young',
  health_pain: 'both', hospital_last_30: 'both', hospital_er_6_months: 'both', hospital_stays_6_months: 'both', understand_medicines: 'adult', understand_forms: 'both', understand_visits: 'both',
  daily_enough_help: 'young', daily_family_can_help: 'adult', house_move_safely: 'both', care_advance_directive: 'both', care_advance_info: 'both',
  pregnancy_now: 'both', after_outcome: 'both', after_loss_support: 'adult', baby_feeding_help: 'both', pregnancy_smoke_or_use: 'both', pregnancy_dental: 'both',
  mind_hospital_6_months: 'adult', mind_hard_happened: 'adult', mind_hard_past: 'adult', mind_memory_change: 'young', mind_memory_worry: 'young', use_any: 'both', use_tobacco: 'both', use_cut_down: 'both', use_wants_to_talk: 'adult', safety_afraid: 'young', safety_money: 'young',
  member_relationship: 'adult', family_in_ecm: 'adult', health_general: 'both', health_year: 'adult', hospital_rehab_12_months: 'adult', connect_how_often: 'both', work_situation: 'adult', work_worries: 'adult', daily_ihss_worker: 'adult',
  baby_dentist: 'adult', pregnancy_mood_support: 'adult', mind_ever_hospital: 'adult', mind_past_treatment: 'adult', learning_told: 'adult', use_treatment: 'adult', safety_home: 'young', legal_jail: 'adult', legal_gang: 'adult', legal_officer_has: 'young',
};
const declines = (key: string): FormOption[] => { const who = DECLINES[key]; return who ? [{ value: 'declined', label: 'Declined to answer', ...(who === 'both' ? {} : { showIf: who === 'adult' ? ADULT : YOUNG }) }] : []; };
/** "Not sure" follows the same rule: only where Health Net's own question offers it. */
const UNSURE: Record<string, 'both' | 'adult' | 'young'> = {
  // Whoever might be pregnant is offered a test: that choice stays, and says what it means.
  health_last_doctor_about: 'adult', health_dentist_about: 'adult', hospital_er_6_months: 'adult', hospital_stays_6_months: 'adult', baby_special_care: 'adult', baby_feeding: 'both', mind_hospital_6_months: 'adult', use_wants_to_talk: 'adult',
  learning_told: 'adult',
};
const unsure = (key: string): FormOption[] => { const who = UNSURE[key]; return who ? [{ value: 'not_sure', label: 'Not sure', ...(who === 'both' ? {} : { showIf: who === 'adult' ? ADULT : YOUNG }) }] : []; };
const TIMES: Array<[string, string]> = [['none', 'None'], ['1_time', '1 time'], ['2_times', '2 times'], ['3_or_more_times', '3 or more times']];
/** About how long ago: few people know the day of their last visit. */
const SEEN = ['under_3_months', 'months_3_to_6', 'months_6_to_12', 'over_a_year'];
const LAST_SEEN: Array<[string, string]> = [['under_3_months', 'Under 3 months ago'], ['months_3_to_6', '3 to 6 months ago'], ['months_6_to_12', '6 to 12 months ago'], ['over_a_year', 'Over a year ago']];
const YN = opts([['yes', 'Yes'], ['no', 'No']]); const EACH = opts([['yes', 'Yes'], ['no', 'No']]);
/** The words to a parent, when the member is under 21. */
const parent = (label: string, help?: string): Extra => ({ wordings: [{ when: YOUNG, label, ...(help ? { help } : {}) }] });
const yn = (key: string, label: string, x: Extra = {}): FormField => ({ key, label, type: 'single_choice', options: [...YN, ...unsure(key), ...declines(key)], ...x });
const one = (key: string, label: string, options: FormOption[] | Array<string | [string, string]>, x: Extra = {}): FormField => ({ key, label, type: 'single_choice', options: [...(typeof options[0] === 'object' && !Array.isArray(options[0]) ? options : opts(options as string[])) as FormOption[], ...unsure(key), ...declines(key)], ...x });
const many = (key: string, label: string, options: FormOption[] | Array<string | [string, string]>, x: Extra = {}): FormField => { const f = one(key, label, options, x); return { ...f, type: 'multi_choice', options: f.options!.map((o) => (o.value === 'declined' ? { ...o, exclusive: true } : o)) }; };
const each = (key: string, label: string, rows: Array<string | { key?: string; label: string; group?: string; showIf?: Condition }>, x: Extra = {}): FormField => ({ key, label, type: 'matrix', options: EACH, rows: rows.map((r) => (typeof r === 'string' ? { key: id(r), label: r } : { key: id(r.label), ...r })), ...x });
const words = (key: string, label: string, x: Extra = {}): FormField => ({ key, label, type: 'long_text', ...x });
const text = (key: string, label: string, x: Extra = {}): FormField => ({ key, label, type: 'short_text', ...x });
const when = (key: string, label: string, x: Extra = {}): FormField => ({ key, label, type: 'date', about: true, validation: { notFuture: true }, ...x });
const contact = (key: string, label: string, parts: ContactPart[], x: Extra = {}): FormField => ({ key, label, type: 'contact', contact: { parts }, ...x });
/** A doctor or dentist: many people know the office and not the person’s name, so either one answers it. */
const office = (key: string, label: string, parts: ContactPart[], x: Extra = {}): FormField => ({ ...contact(key, label, parts, x), contact: { parts, office: true } });
/** One name for each kind of helper that was picked, and only for those. */
const named = (list: string, start: string, who: Array<[value: string, label: string, role: string, child?: string]>): FormField[] => who.map(([value, label, role, child]) => office(`${start}_${value}`, label, ['name', 'phone'], { showIf: has(list, value), team: { role }, ...(child ? parent(child) : {}) }));
/** The same, for names that people often can’t give. */
const orUnknown = (fields: FormField[]): FormField[] => fields.map((f) => ({ ...f, contact: { ...f.contact!, unknown: true } }));
const tool = (key: string, label: string, tools: string[], x: Extra = {}): FormField => ({ key, label, type: 'tool', tools, exact: true, ...x });
const detail = (key: string, label: string, of: string, x: Extra = {}): FormField => text(key, label, { showIf: yes(of), ...x });
/** The pages of the health plan's forms with the same questions, by part: Form C for adults and Form H under 21. A part that is on neither has our own questions. The state's own come from its guide. */
const ON_FORM: Record<string, { C?: number[]; H?: number[] }> = {
  visit: { C: [1], H: [1] }, member: { C: [1], H: [1] }, services: { C: [2, 16], H: [2, 14] }, agency: { C: [1], H: [1] }, housing: { C: [1, 14], H: [1, 10, 11] }, strengths: { C: [2, 3], H: [2] }, culture: { C: [3], H: [3] }, money: { C: [14], H: [11] }, food: { C: [14], H: [11] }, connection: { C: [15], H: [12] },
  your_health: { H: [4] }, hospital: { C: [4], H: [3] }, conditions: { C: [6, 7], H: [4] }, medicines: { C: [8], H: [5] }, understanding: { C: [4], H: [3] }, daily: { C: [11], H: [8] }, home_safety: { C: [12], H: [9] }, senses: { C: [5] }, checkups: { C: [5], H: [4] }, equipment: { C: [6, 7, 13], H: [10] }, serious: { C: [8, 16], H: [5, 13] },
  mental_health: { C: [9], H: [6] }, memory: { C: [10], H: [6] }, substance_use: { C: [9], H: [6] }, safety: { C: [10], H: [7] }, legal: { C: [15], H: [13] }, goals: { C: [17], H: [15, 16] }, finish: { C: [18], H: [17] },
};
export const STATE_SOURCE = 'DHCS PHM Policy Guide, Appendix 3 (July 2026)';
const sourcesOf = (key: string, fields: FormField[]): NonNullable<FormSection['sources']> => {
  const pages = (n: number[]) => (n.length === 1 ? `page ${n[0]}` : `pages ${n.slice(0, -1).join(', ')} and ${n.at(-1)}`); const on = ON_FORM[key]; const state = fields.filter((f) => /^State question/.test(String(f.note ?? ''))).length;
  return [...(['C', 'H'] as const).map((form) => ({ when: form === 'C' ? ADULT : YOUNG, name: on?.[form] ? `CenCal Form ${form}, ${pages(on[form])}` : state ? '' : 'Our own questions' })).filter((s) => s.name), ...(state ? [{ name: STATE_SOURCE }] : [])];
};
const section = (key: string, title: string, fields: FormField[], showIf?: Condition): FormSection => ({ key, title, fields, ...(showIf ? { showIf } : {}), ...(key.startsWith('help_') ? {} : { sources: sourcesOf(key, fields) }) });
const quiet = (fields: FormField[]): FormField[] => fields.map((f) => ({ ...f, sensitive: true, private: true }));
const STATE = (n: string): Extra => ({ exact: true, note: `State question ${n}` });

// ---------- 1. Check their details ----------
const LANGUAGES = ['English', 'Spanish', 'Mixteco', 'Vietnamese', 'Chinese (Traditional)', 'Chinese (Simplified)', 'Armenian', 'Russian', 'Farsi', 'Korean', 'Arabic', 'Tagalog', 'Hmong', 'Khmer', 'Punjabi', 'American Sign Language', 'Other'];
const asIs = (labels: string[]): FormOption[] => labels.map((l) => ({ value: l, label: l }));
const SERVICES = ['D-SNP', 'Hospice', 'FIDE-SNP', 'PACE', 'MSSP', 'Self-Determination Program', 'Assisted Living Waiver', 'California Community Transitions', 'HCBA Waiver', 'Medi-Cal Waiver Program', 'Respite', 'Meals on Wheels', 'IHSS', 'VA', 'CCS', 'CBAS', 'CalFresh', 'County specialty mental health', 'CalAIM Community Supports', 'Non-medical rides', 'Subsidized housing', 'Independent Living Resource Center', 'Energy help', 'Free government phone', 'Regional Center'];
/** What the abbreviations stand for. The value and the label stay as they are: the plans' forms are filled from them. */
const STANDS_FOR: Record<string, string> = {
  'D-SNP': 'Dual Eligible Special Needs Plan', 'FIDE-SNP': 'Fully Integrated Dual Eligible Special Needs Plan', PACE: 'Program of All-Inclusive Care for the Elderly', MSSP: 'Multipurpose Senior Services Program', 'HCBA Waiver': 'Home and Community-Based Alternatives',
  IHSS: 'In-Home Supportive Services', VA: 'Veterans Affairs', CCS: 'California Children’s Services', CBAS: 'Community-Based Adult Services', WIC: 'Women, Infants, and Children',
};
/** Long lists stand under headings, so that a person finds their line without reading all of them. The headings are only drawn: the words of the choices stay as they are. */
const SERVICE_GROUPS: Array<[group: string, services: string[]]> = [
  ['Health plans', ['D-SNP', 'FIDE-SNP', 'PACE']],
  ['Care at home and waivers', ['Hospice', 'Palliative care', 'MSSP', 'Self-Determination Program', 'Assisted Living Waiver', 'California Community Transitions', 'HCBA Waiver', 'Medi-Cal Waiver Program', 'Respite', 'IHSS', 'CBAS']],
  ['Health and therapy', ['VA', 'CCS', 'County specialty mental health', 'Treatment or counseling', 'Regional Center', 'School district special education']],
  ['Food', ['Meals on Wheels', 'CalFresh', 'WIC', 'Food bank']],
  ['Home, rides and bills', ['CalAIM Community Supports', 'Non-medical rides', 'Subsidized housing', 'Independent Living Resource Center', 'Energy help', 'Free government phone']],
];
const grouped = (options: FormOption[], groups: Array<[group: string, labels: string[]]>): FormOption[] => options.map((o) => { const group = groups.find(([, labels]) => labels.includes(String(o.label)))?.[0]; return group ? { ...o, group } : o; });
const spelledOut = (options: FormOption[]): FormOption[] => options.map((o) => { const hint = typeof o.label === 'string' ? STANDS_FOR[o.label] : undefined; return hint ? { ...o, hint } : o; });
const known: FormPage = {
  key: 'known', title: 'Check their details', picture: 'known',
  opening: [{ text: 'I have a few details already, so you won’t have to repeat them. Can you tell me if they’re right?' }],
  sections: [
    section('visit', 'This visit', [
      one('visit_version', 'Questions for', [['adult', 'Adult'], ['under_21', 'Child or youth under 21']], { required: true, staffOnly: true }),
      { key: 'visit_date', label: 'Assessment date', type: 'date', required: true, staffOnly: true, validation: { notFuture: true } }, text('lcm_name', 'Lead Care Manager name', { readOnly: true, staffOnly: true }),
      one('visit_method', 'How the assessment was done', ['In person', 'Phone', 'Both', 'Video'], { required: true, staffOnly: true }),
      one('visit_location', 'Where did you meet?', ['Home', 'Shelter or street', 'School', 'Clinic', 'Hospital or nursing facility', 'Our office', ['other', 'Other (say where)']], { staffOnly: true, showIf: oneOf('visit_method', 'in_person', 'both') }),
      one('visit_not_in_person', 'Why not in person?', [['choice', 'Member’s choice'], ['barrier', 'Something got in the way']], { staffOnly: true, showIf: oneOf('visit_method', 'phone', 'video') }), text('visit_barrier', 'What got in the way?', { staffOnly: true, showIf: all(oneOf('visit_method', 'phone', 'video'), eq('visit_not_in_person', 'barrier')) }),
      one('visit_type', 'First assessment or a reassessment', ['Initial', 'Reassessment'], { required: true, staffOnly: true }),
      many('visit_answered_with', 'Who is answering with us today?', ['Member', 'Mother', 'Father', 'Other Authorized Representative', 'Foster parent', 'Grandparent', ['other', 'Other (say who)']], { showIf: YOUNG }),
    ]),
    section('member', 'Member details', [
      text('member_cin', 'Medi-Cal number (CIN)', { readOnly: true }), text('member_authorization', 'ECM authorization number', { readOnly: true }),
      text('member_first_name', 'First name', { readOnly: true }), text('member_last_name', 'Last name', { readOnly: true }), { key: 'member_birth_date', label: 'Date of birth', type: 'date', readOnly: true, showAge: true },
      { key: 'member_phone', label: 'Best phone number', type: 'phone', record: 'member.phone' },
      { key: 'member_language', label: 'Language you like to speak and read', type: 'dropdown', options: asIs(LANGUAGES), record: 'member.spoken_language' },
      one('member_interpreter', 'Would an interpreter help?', [['yes', 'Yes'], ['no', 'No']], { record: 'member.interpreter_needed' }),
      text('member_address', 'Address, or where we can usually find you'),
      contact('member_emergency_contact', 'Who should we call in an emergency?', ['name', 'phone', 'relationship']),
      one('rep_has', 'Does someone have legal authority to act for you (an Authorized Representative)?', YN), contact('rep_contact', 'Who acts for you?', ['name', 'relationship', 'phone'], { showIf: yes('rep_has') }),
      many('rep_kind', 'What kind of authority do they have?', ['Authorized Representative', 'Conservator', 'Power of attorney', ['other', 'Other (say what)']], { showIf: all(ADULT, yes('rep_has')) }), yn('rep_supporter', 'Do you have someone who helps you make decisions?', { showIf: all(ADULT, no('rep_has')), help: 'This is sometimes called a supported decision-maker.' }), contact('rep_supporter_who', 'Who helps you?', ['name', 'relationship', 'phone'], { showIf: all(ADULT, no('rep_has'), yes('rep_supporter')), team: { role: 'Family supporter' } }),
      office('pcp', 'Your regular doctor or clinic (PCP)', ['name', 'phone'], { team: { role: 'Primary care provider' } }),
      one('member_education', 'Highest level of school finished', ['Less than high school', 'High school or GED', 'More than high school'], { showIf: ADULT }),
    ]),
    section('reaching', 'How to reach them', [
      yn('member_phone_works', 'Do you have a working phone, with enough minutes and data?', parent('Do you or your child have a working phone, with enough minutes and data?')),
      many('member_ok_to_contact', 'Is it safe to text or leave a voicemail? Does anyone else see your phone?', ['OK to text', 'OK to leave a voicemail', 'Neither']),
      { key: 'member_email', label: 'Email', type: 'email', record: 'member.email' }, text('member_mail', 'Where should we send your mail?'),
      text('member_best_contact', 'What is the best way and time to reach you?', { record: 'member.best_time' }),
      yn('member_in_person_ok', 'Is it OK to meet in person?', { help: 'Most ECM visits are in person.' }), many('member_meet_where', 'Where would you like to meet?', ['My home', 'Our office', 'My doctor’s office', 'A library or park', 'A shelter or program', ['other', 'Other (say where)']], { showIf: yes('member_in_person_ok'), ...parent('Where would you like us to meet with you and your child?') }),
      contact('member_backup_contact', 'If we lose touch, who would know how to find you?', ['name', 'phone']),
    ]),
    section('rights', 'Rights and privacy', [
      contact('family_medical_consent', 'Who can legally agree to medical care for this child?', ['name', 'relationship']), contact('family_education_rights', 'Who makes school decisions?', ['name', 'relationship'], { showIf: SCHOOL }),
      yn('family_sharing_limits', 'Are there court orders or safety reasons not to share information with someone?'), detail('family_sharing_limits_who', 'With whom, and why?', 'family_sharing_limits'),
    ], YOUNG),
    section('services', 'Services they have now', [
      many('services_connected', 'Which programs or services do you have now?', grouped(spelledOut(split([...SERVICES, 'Other'], [...SERVICES, 'WIC', 'Food bank', 'Treatment or counseling', 'School district special education', 'Palliative care', 'Other'])), SERVICE_GROUPS), parent('Which programs or services does your child or family have now?')),
      ...named('services_connected', 'services_who', [['regional_center', 'Who is your Regional Center coordinator?', 'Social worker', 'Who is your child’s Regional Center coordinator?'], ['cbas', 'Which adult day program do you go to?', 'Other'], ['respite', 'Who gives your caregiver a break?', 'Other', 'Who gives you a break?']]),
      many('eligibility_populations', 'Which ECM populations of focus fit this member?', split(
        [['homeless_adult', 'Adults and families experiencing homelessness'], ['avoidable_utilization', 'At risk for avoidable hospital or ED use'], ['smi_sud_adult', 'Adults with serious mental health or substance use needs'], ['justice_adult', 'Adults transitioning from incarceration'], ['ltc_risk', 'Adults at risk of long-term care institutionalization'], ['nf_transition', 'Nursing facility residents transitioning to the community'], ['birth_equity', 'Birth equity: pregnant and postpartum people']],
        [['homeless_child', 'Children and youth experiencing homelessness'], ['avoidable_utilization', 'At risk for avoidable hospital or ED use'], ['smi_sud_child', 'Children and youth with serious mental health or substance use needs'], ['justice_child', 'Youth transitioning from a youth correctional facility'], ['ccs', 'Children in CCS or CCS Whole Child Model with additional needs'], ['child_welfare', 'Children and youth involved in child welfare'], ['birth_equity', 'Birth equity: pregnant and postpartum people']]), { staffOnly: true }),
      many('services_other_programs', 'Is the member in any of these already?', [{ value: 'complex_case', label: 'The health plan’s Complex Case Management' }, { value: 'county_tcm', label: 'County Targeted Case Management' }, { value: 'icf_dd', label: 'A home for people with developmental disabilities', hint: 'ICF-DD: Intermediate Care Facility for the Developmentally Disabled' }, { value: 'other_ecm', label: 'ECM with another agency' }, { value: 'none', label: 'None', exclusive: true }, { value: 'not_checked', label: 'Not checked yet', exclusive: true }], { staffOnly: true, help: 'Any of these may overlap with ECM.' }),
      yn('family_in_ecm', 'Is anyone else in your family in ECM?', { help: 'ECM is Enhanced Care Management, the kind of help we give.', ...parent('Is anyone else in your child’s family in ECM?', 'ECM is Enhanced Care Management, the kind of help we give.') }), text('family_in_ecm_who', 'Who is it, and which agency helps them?', { showIf: yes('family_in_ecm'), help: 'For example: my son, with another agency.' }),
      when('services_center_plan', 'About when was your last Regional Center plan?', { optional: true, showIf: IN_CENTER, help: 'Staff may know it as the IPP, or the IFSP for a child under 3.', ...parent('About when was your child’s last Regional Center plan?', 'Staff may know it as the IPP, or the IFSP for a child under 3.') }),
    ]),
    section('agency', 'Agency details', [
      text('org_name', 'ECM agency name', { readOnly: true }), { key: 'org_phone', label: 'ECM agency phone', type: 'phone', readOnly: true }, { key: 'lcm_phone', label: 'Lead Care Manager phone', type: 'phone', readOnly: true }, { key: 'lcm_email', label: 'Lead Care Manager email', type: 'email', readOnly: true },
    ]),
  ],
};

// ---------- 2. Home, family and strengths ----------
const FACILITY = ['residential_treatment', 'board_and_care', 'assisted_living_or_nursing_home', 'pediatric_nursing_facility'];
const IN_FACILITY = oneOf('home_living', ...FACILITY); const WITH_OTHERS = eq('home_living', 'with_others'); const FOR_NOW = all(WITH_OTHERS, eq('home_settled', 'for_now'));
/** Staying with others after losing a home or for lack of money, or having to leave within 30 days: DHCS ECM Policy Guide, September 2026, pages 13 to 15. The rest of the rule differs for adults and
 * for families with somebody under 21, so it is only pointed out, and staff decide. */
const MAY_BE_HOMELESS = any(all(FOR_NOW, any(oneOf('home_here_why', 'lost_housing', 'money'), yes('home_must_leave'))), all({ not: HOMELESS }, { not: FOR_NOW }, yes('home_eviction_risk'), yes('home_leave_soon')));
/** Told us so: no home, or staying somewhere for now because the housing or the money was lost. */
const WITHOUT_HOME = any(HOMELESS, all(FOR_NOW, oneOf('home_here_why', 'lost_housing', 'money')));
const NO_HOME = any(HOMELESS, MAY_BE_HOMELESS, GROUP('homeless_adult', 'homeless_child'));
/** Said under the name question, so that it is clear why we ask. */
const OWN_WORDS = 'In their own words';
/** A question that is answered in the person's own words, with ideas to offer when they would like some. The ideas are written so that each one leads to something that can be done, and none of them closes the question. */
const open = (key: string, label: string, ideas: FormOption[], own: NonNullable<NonNullable<FormField['forPlan']>['own']>, x: Extra = {}, steps: Omit<NonNullable<FormField['forPlan']>, 'own'> = {}): FormField[] => [
  words(key, label, { placeholder: OWN_WORDS, forPlan: { own }, ...x }),
  { key: `${key}_ideas`, label: `Ideas chosen: ${label}`, type: 'multi_choice', options: ideas, ideasFor: key, optional: true, ...(x.showIf ? { showIf: x.showIf } : {}), ...(Object.keys(steps).length ? { forPlan: steps } : {}) },
];
const idea = (label: string, plan?: PlanWords, x: Partial<FormOption> = {}): FormOption => ({ value: id(label), label, ...(plan ? { plan } : {}), ...x });
const GOOD_AT: FormOption[] = [
  idea('My family', { strength: 'Proud of family' }), idea('Caring for others', { strength: 'Cares for others' }), idea('Work or a skill', { strength: 'Has work skills' }, { showIf: ADULT }), idea('School', { strength: 'Proud of school' }, { showIf: YOUNG }), idea('Cooking, art or music', { strength: 'Enjoys cooking, art or music' }), idea('My faith', { strength: 'Strong faith' }),
  idea('Taking care of my health', { strength: 'Takes care of own health' }), idea('Learning new things', { strength: 'Likes to learn' }), idea('Making people laugh', { strength: 'Good sense of humor' }), idea('Sticking with a change I made', { strength: 'Sticks with changes' }),
];
const HARD_TIMES: FormOption[] = [
  idea('Leaned on family or friends', { strength: 'Leans on family or friends' }), idea('Prayed or used my faith', { strength: 'Uses faith in hard times' }), idea('Asked for help', { strength: 'Asks for help' }), idea('Talked to a counselor or group', { strength: 'Open to a counselor or group' }), idea('Kept a routine', { strength: 'Keeps a routine' }),
  idea('Took it one day at a time', { strength: 'Takes things one day at a time' }), idea('Stayed active or busy', { strength: 'Stays active in hard times' }), idea('Used music, art or nature', { strength: 'Uses music, art or nature' }), idea('Made a plan', { strength: 'Makes a plan' }),
];
const COPING: FormOption[] = [
  idea('Talking to someone', { strength: 'Talking to someone helps', step: 'Call or visit one person every week' }), idea('Prayer or faith', { strength: 'Prayer or faith helps', step: 'Set aside time for prayer or a service every week' }), idea('Music', { strength: 'Music helps', step: 'Play music for 10 minutes a day' }), idea('Getting outside', { strength: 'Getting outside helps', step: 'Go outside for 10 minutes, 3 days a week' }),
  idea('Moving my body', { strength: 'Moving helps', step: 'Walk or stretch for 10 minutes, 3 days a week' }), idea('Quiet time or breathing', { strength: 'Quiet time or breathing helps', step: 'Take 5 quiet minutes every day' }), idea('Writing or drawing', { strength: 'Writing or drawing helps', step: 'Write or draw 3 days a week' }), idea('Keeping busy at home', { strength: 'Keeping busy helps', step: 'Finish one small task a day' }),
  idea('Nothing helps right now', { follow: 'Nothing helps when sad or worried. Bring this up with the mood questions.' }, { exclusive: true }),
];
const FUN: FormOption[] = [
  idea('Time with family or friends', { strength: 'Enjoys family or friends', step: 'Plan one get-together a week' }), idea('Cooking or baking', { strength: 'Enjoys cooking', step: 'Cook one favorite meal a week' }), idea('Music or dancing', { strength: 'Enjoys music or dancing', step: 'Go to one music or dance activity a month' }), idea('Walking or sports', { strength: 'Enjoys walking or sports', step: 'Join one walk or game a week' }),
  idea('Crafts or making things', { strength: 'Enjoys making things', step: 'Spend one hour a week on a project' }), idea('Parks or gardening', { strength: 'Enjoys parks or gardening', step: 'Visit a park or garden once a week' }), idea('Church or community events', { strength: 'Enjoys church or community events', step: 'Go to one event a month' }), idea('Reading, games or movies', { strength: 'Enjoys reading, games or movies', step: 'Go to one library or game day a month' }),
  idea('Nothing right now', { follow: 'Nothing is fun right now. Bring this up with the mood questions.' }, { exclusive: true }),
];
const HAS_FUN = any({ field: 'strengths_fun', op: 'answered' }, { field: 'strengths_fun_ideas', op: 'answered' });
const FUN_HELP: FormOption[] = [
  idea('A ride', { staff: 'Set up a ride' }), idea('Someone to go with', { staff: 'Find a group or a person to go with' }), idea('Free or low cost', { staff: 'Find a free or low-cost choice' }), idea('Knowing what is nearby', { staff: 'Share two places nearby' }), idea('Help at home while I’m out', { staff: 'Look for help at home during that time' }), idea('Feeling better first', { staff: 'Start smaller, and tell the doctor' }),
];
const HEALTH_CHANGE: FormOption[] = [
  idea('Sleep better', { step: 'Go to bed at the same time 5 nights a week' }), idea('Have less pain', { step: 'See the doctor about pain this month', staff: 'Book the visit about pain' }), idea('Move more', { step: 'Walk for 10 minutes, 3 days a week' }), idea('Eat healthier', { step: 'Add one fruit or vegetable a day' }), idea('Take medicines on time', { step: 'Use a pill box or phone reminder every day', staff: 'Get the pill box or set the reminder together' }),
  idea('Get to my appointments', { step: 'Go to the next two visits', staff: 'Book each visit and its ride together' }), idea('Manage a health condition', { step: 'Do the checks the doctor asked for', staff: 'Ask the doctor which checks, and how often' }), idea('Have less stress', { step: 'Do one thing that helps every day' }), idea('Smoke or vape less', { step: 'Call a free quit line this month', staff: 'Make the first call to the quit line together' }),
];
const CULTURE: FormOption[] = [
  idea('Prayer or faith practices', { culture: 'Prayer or faith practices matter to them' }), idea('Food rules or fasting', { culture: 'Follows food rules or fasting' }, { hint: 'Like halal or kosher' }), idea('A provider of a certain gender', { culture: 'Prefers a provider of a certain gender', staff: 'Ask which gender, and tell the providers' }), idea('Family or elders help decide', { culture: 'Family or elders help decide about care' }),
  idea('Traditional healing or remedies', { culture: 'Uses traditional healing or remedies', staff: 'Help them tell the doctor about any remedies' }), idea('Holidays that affect visits', { culture: 'Holidays affect visits', staff: 'Ask which days, and plan visits around them' }),
];
const READY_HELP: FormOption[] = [
  idea('Help with cost', { barrier: 'Cost', staff: 'Look for free or low-cost choices' }), idea('A ride', { barrier: 'Getting rides', staff: 'Set up a ride' }), idea('Reminders for medicines', { barrier: 'Remembering medicines', staff: 'Set up a pill box or reminder together' }),
  idea('Someone to support me', { barrier: 'Not enough help', staff: 'Find a person or group for support' }), idea('Knowing where to start', { barrier: 'Knowing what to do', staff: 'Pick one small first step together' }), idea('Help with stress or feeling down', { barrier: 'Stress or feeling down', staff: 'Offer a visit with a counselor' }),
  idea('Help with pain or low energy', { barrier: 'Low energy or pain', staff: 'Book a doctor visit about pain or energy' }), idea('Help with food or housing first', { barrier: 'Food or housing worries', staff: 'Work on food or housing first' }), idea('More time to think', { follow: 'Ask again how ready they feel' }),
];
const HOSPITAL_COUNTS = ['hospital_er_6_months', 'hospital_stays_6_months'];
/** A visit in the last 6 months that was not in the last 30 days, and more than one visit of the same kind in the last 6 months. */
const HOSPITAL_BEFORE = all(no('hospital_last_30'), any(...HOSPITAL_COUNTS.map((k) => oneOf(k, '1_time', '2_times', '3_or_more_times')))); const HOSPITAL_AGAIN = any(...HOSPITAL_COUNTS.map((k) => oneOf(k, '2_times', '3_or_more_times')));
const IN_FOSTER = any(oneOf('foster_status', 'now', 'in_the_past_12_months', 'aged_out_18_to_26'), GROUP('child_welfare'));
const OFTEN_THERE = any(HOSPITAL_BEFORE, HOSPITAL_AGAIN, all(GROUP('avoidable_utilization'), yes('hospital_last_30')));
const NAME_USE = 'We use this name when we text, call or visit. The legal name stays on health plan papers.';
const home: FormPage = {
  key: 'home', title: 'Home, family and strengths', picture: 'home', opening: [{ text: 'Tell me about home. Who’s there with you?' }],
  sections: [
    section('you', 'About them', [
      one('member_name_right', 'Is your first name what you like to be called?', [['yes', 'Yes'], ['another', 'Another name']], { help: `We have it as {{member.first_name}}. ${NAME_USE}`, ...parent('Is your child’s first name what they like to be called?', `We have it as {{member.first_name}}. ${NAME_USE}`) }),
      text('member_preferred_name', 'What name do you like to be called?', { showIf: eq('member_name_right', 'another'), help: 'A first name or nickname.', record: 'member.preferred_name', ...parent('What name does your child like to be called?', 'A first name or nickname.') }),
      one('member_pronouns', 'Which pronouns should we use for you? You can skip this one.', asIs(['She/her', 'He/him', 'They/them', 'Other', 'Declined to answer']), { optional: true, help: 'We use these when we write notes and the care plan.', record: 'member.pronouns', ...parent('Which pronouns should we use for your child? You can skip this one.') }),
      many('member_race', 'How do you describe your race or ethnicity? You can skip this one.', asIs(['American Indian or Alaska Native', 'Asian', 'Black or African American', 'Native Hawaiian or Pacific Islander', 'White', 'Other', 'Declined to answer']), { optional: true, record: 'member.race' }),
      one('member_relationship', 'What is your relationship status? You can skip this one.', ['Single', 'Married', 'Domestic partnership', 'Divorced', 'Widowed', ['other', 'Other (say what)']], { optional: true, showIf: ADULT }),
    ]),
    section('housing', 'Home', [
      one('home_living', 'Tell me about home. Where are you staying, and who is there with you?', split(
        [['alone', 'Alone in own home'], ['with_others', 'With family or in someone else’s home'], 'Residential treatment', 'Board and care', 'Assisted living or nursing home', 'Protective housing', 'Homeless'],
        [['alone', 'Alone in own home'], ['with_others', 'With family or in someone else’s home'], 'Residential treatment', 'Homeless', 'Pediatric nursing facility', 'Protective housing', 'Foster care', ['other', 'Other (say what)']]),
      { required: true, ...parent('Tell me about home. Where is your child staying, and who is there with them?') }),
      one('home_staying_at', 'Where have you been sleeping?', split(['Recuperative care', 'Motel', 'Vehicle', 'Shelter or with a friend', ['unsheltered', 'Unsheltered']], ['Motel', 'Vehicle', 'Shelter or with a friend', ['unsheltered', 'Streets']]).map((o) => (o.value === 'unsheltered' ? { value: 'unsheltered', label: 'Outside or unsheltered' } : o)), { showIf: HOMELESS }),
      many('home_people', 'Who lives with you?', [['partner', 'Spouse or partner'], ['children', 'My children'], ['relatives', 'Other relatives'], ['friends', 'Friends'], ['caregiver', 'Caregiver'], ['someone_else', 'Someone else']], { showIf: all(ADULT, WITH_OTHERS) }),
      text('home_people_about', 'How are they related to you, and how old are they?', { optional: true, help: 'For example: daughter, 34, and grandson, 9.', showIf: WITH_OTHERS, ...parent('Who lives there with your child, and how old are they?', 'For example: mother, 34, and brother, 9.') }),
      yn('home_children_elsewhere', 'Do you have children who don’t live with you?', { showIf: ADULT }), text('home_children_ages', 'How old are they?', { showIf: all(ADULT, yes('home_children_elsewhere')), help: 'Share only what you want to.' }),
      one('home_settled', 'Is this your regular home, or are you staying there for now?', [['regular', 'Regular home'], ['for_now', 'Just for now']], { showIf: WITH_OTHERS, ...parent('Is this your child’s regular home, or are they staying there for now?') }),
      one('home_here_why', 'What brought you there?', [['lost_housing', 'Lost housing'], ['money', 'Money trouble'], ['another_reason', 'Another reason']], { showIf: FOR_NOW, ...parent('What brought your child there?') }),
      yn('home_must_leave', 'Do you have to leave in the next 30 days?', { showIf: FOR_NOW, ...parent('Does your child have to leave in the next 30 days?') }),
      one('homeless_how_long', 'About how long have you been without a home of your own?', [['under_1_month', 'Less than a month'], ['months_1_to_6', '1 to 6 months'], ['months_6_to_12', '6 to 12 months'], ['over_a_year', 'Over a year']], { showIf: WITHOUT_HOME, ...parent('About how long has your family been without a home?') }),
      one('homeless_times', 'How many times has that happened in the last 3 years?', [['1_time', '1 time'], ['2_times', '2 times'], ['3_times', '3 times'], ['4_or_more_times', '4 or more times']], { showIf: WITHOUT_HOME, help: 'Count this time too.' }),
      text('home_facility_name', 'What is the name of the place?', { showIf: IN_FACILITY }), when('home_facility_since', 'About when did you move in?', { showIf: IN_FACILITY, ...parent('About when did your child move in?') }),
      yn('home_facility_plan', 'Is anyone helping you plan your move home?', { showIf: IN_FACILITY, ...parent('Is anyone helping to plan your child’s move home?') }), contact('home_facility_planner', 'Who is helping?', ['name', 'phone'], { showIf: all(IN_FACILITY, yes('home_facility_plan')), team: { role: 'Other' } }),
      one('family_lives_with', 'Who does your child live with most of the time?', ['Both parents', 'One parent', 'Grandparent or relative', 'Foster parent', 'Group home', 'On their own', 'Other'], { showIf: YOUNG }),
      yn('home_eviction_risk', 'Are you worried about being evicted or losing your place?', { showIf: all({ field: 'home_living', op: 'answered' }, { not: HOMELESS }) }), text('home_eviction_why', 'What is going on with your housing?', { showIf: yes('home_eviction_risk') }),
      yn('home_leave_soon', 'Could you have to leave in the next 30 days?', { showIf: all({ not: HOMELESS }, { not: FOR_NOW }, yes('home_eviction_risk')), ...parent('Could your family have to leave in the next 30 days?') }),
      yn('home_has_helper', 'Is anyone helping you with housing, like a housing navigator or case manager?'), contact('home_helper', 'Who is helping?', ['name', 'organization', 'phone'], { showIf: yes('home_has_helper'), team: { role: 'Housing provider' } }),
      yn('home_waitlist', 'Are you on a waiting list for housing?'), one('home_waitlist_where', 'Which list?', ['County', 'City', ['other', 'Other (say which)']], { showIf: yes('home_waitlist') }),
      yn('homeless_county_system', 'Are you signed up with the county’s housing system?', { showIf: NO_HOME, help: 'It is called Coordinated Entry.', ...parent('Is your family signed up with the county’s housing system?', 'It is called Coordinated Entry.') }),
      many('homeless_papers', 'Which of these do you have with you now?', [{ value: 'id', label: 'Photo ID', showIf: { not: age('lt', 16) } }, ...opts([['social_security', 'Social Security card'], ['birth_certificate', 'Birth certificate'], 'None of these'])], { showIf: NO_HOME, ...parent('Which of these do you have for your child now?') }),
      many('homeless_supports', 'Which Community Supports should we ask for?', ['Housing Transition Navigation', 'Housing Deposits', 'Tenancy Sustaining Services', 'Recuperative Care', 'Transitional Rent', 'None'], { staffOnly: true, showIf: any(NO_HOME, yes('home_eviction_risk')) }),
      when('home_housed_since', 'If you moved into permanent housing in the last 6 months, about when?', { optional: true, showIf: all({ field: 'home_living', op: 'answered' }, { not: HOMELESS }) }),
      { key: 'home_housed_days', label: 'Days since moving in', type: 'calculated', formula: 'datediff(home_housed_since, today(), "days")', showIf: { field: 'home_housed_since', op: 'answered' } },
      text('home_comment', 'Anything else about home we should know?'),
    ]),
    section('foster', 'Foster care', [
      one('foster_status', 'Is your child in foster care, or were they in the past 12 months?', ['Now', 'In the past 12 months', 'Aged out (18 to 26)', 'No']),
      contact('foster_team', 'Who is on the child’s team? Social worker, CASA volunteer, Child and Family Team', ['name', 'relationship', 'organization', 'phone'], { showIf: all({ field: 'foster_status', op: 'answered' }, { field: 'foster_status', op: 'ne', value: 'no' }), team: { role: 'Social worker' } }),
      many('foster_records', 'What do we have on file?', ['Health and Education Passport', ['jv_220', 'Court form for mental health medicine (JV-220), if it applies'], 'Latest CANS', 'None yet'], { staffOnly: true, showIf: IN_FOSTER }),
      words('foster_case_goals', 'What are the goals of the case plan?', { showIf: IN_FOSTER, help: 'The social worker’s plan for the child and family.' }),
      one('foster_moves', 'How many times has your child moved to a new home in the last 12 months?', TIMES, { showIf: IN_FOSTER }),
      yn('foster_nurse', 'Does your child have a foster care public health nurse?', { showIf: IN_FOSTER, help: 'From the Health Care Program for Children in Foster Care.' }), contact('foster_nurse_who', 'Who is the nurse?', ['name', 'phone'], { showIf: all(IN_FOSTER, yes('foster_nurse')), team: { role: 'Specialist' } }),
      yn('foster_wraparound', 'Does your family have a Wraparound team?', { showIf: IN_FOSTER, help: 'A team that plans extra support around the child and family.' }),
    ], YOUNG),
    section('strengths', 'Strengths', [
      { key: 'strengths_tip', label: 'Ask, then wait for their answer. Open Ideas only if they’d like some. Their own words always count.', type: 'instructions', staffOnly: true },
      ...open('strengths_good_at', 'What are you good at, or proud of?', GOOD_AT, 'strength', parent('What is your child good at, or proud of? What are you proud of as a parent?')),
      ...open('strengths_hard_times', 'Think of a hard time you got through. What did you do?', HARD_TIMES, 'strength', { help: 'You can share what happened if you want. What helped matters most here.', ...parent('Think of a hard time your family got through. What did you do?', 'You can share what happened if you want. What helped matters most here.') }),
      ...open('strengths_coping', 'When you feel sad or worried, what helps?', COPING, 'strength', parent('When your child feels sad or worried, what helps?')),
      ...open('strengths_fun', 'What do you do for fun?', FUN, 'strength', parent('What does your child do for fun?'), { steps: oneOf('strengths_fun_next', 'keep', 'more'), keep: eq('strengths_fun_next', 'keep') }),
      one('strengths_fun_next', 'Would you like to keep it up, do more, or try something new?', [{ value: 'keep', label: 'Keep it up' }, { value: 'more', label: 'Do more' }, { value: 'new', label: 'Try something new', plan: { step: 'Try one new activity this month' } }, { value: 'not_now', label: 'Not now' }], { showIf: HAS_FUN, ...parent('Would they like to keep it up, do more, or try something new?') }),
      ...open('strengths_fun_help', 'What would help you do it?', FUN_HELP, 'staff', { showIf: all(HAS_FUN, oneOf('strengths_fun_next', 'keep', 'more', 'new')), ...parent('What would help them do it?') }),
      ...open('strengths_improve', 'What would you like to change about your health?', HEALTH_CHANGE, 'step', parent('What would you like to change about your child’s health?')),
      words('strengths_improve_why', 'How would that help you?', { placeholder: OWN_WORDS, forPlan: { own: 'why' }, showIf: any({ field: 'strengths_improve', op: 'answered' }, { field: 'strengths_improve_ideas', op: 'answered' }), ...parent('How would that help them?') }),
      one('strengths_purpose', 'How much does this fit you: “My life has meaning and purpose”?', ['Agree', 'Disagree', ['dont_know', 'Don’t know']], parent('How much does this fit you: “My life has meaning and purpose”?', 'Ask the youth and the caregiver.')),
      one('strengths_ready', 'How ready are you to do what it takes to take care of your health?', [{ value: 'not_ready', label: 'Not ready' }, { value: 'thinking', label: 'Thinking about it' }, { value: 'ready', label: 'Ready now', plan: { strength: 'Ready to take care of their health' } }], { showIf: ADULT }),
      ...open('strengths_ready_help', 'What would help?', READY_HELP, 'staff', { showIf: all(ADULT, oneOf('strengths_ready', 'not_ready', 'thinking')) }),
    ]),
    section('culture', 'Culture', [yn('culture_has', 'Are there cultural, religious or spiritual beliefs that matter for your health and care?', parent('Are there cultural, religious or spiritual beliefs that matter for your child’s health and care?')), ...open('culture_detail', 'Tell me what we should know, so we can respect it.', CULTURE, 'culture', { showIf: yes('culture_has') })]),
  ],
};

// ---------- 3. School and development ----------
const school: FormPage = {
  key: 'school', title: 'School and development', picture: 'school', showIf: YOUNG, opening: [{ text: 'What do your days look like?' }],
  sections: [
    section('school', 'School', [
      text('school_name_grade', 'Where do they go to school, and what grade?'), words('school_how_is_it', 'How is school going? Any worries about grades, learning or getting in trouble?'),
      { key: 'school_missed_days', label: 'About how many days did they miss last month?', type: 'number', validation: { min: 0, max: 31, integer: true } },
      one('school_support_plan', 'Do they have a school support plan?', ['IEP', '504 plan', 'School health plan', 'Asked for one', ['none', 'No plan']]),
      yn('homeless_school_liaison', 'Is the school’s homeless liaison helping?', { showIf: HOMELESS }),
    ], SCHOOL),
    section('growing', 'Growing and learning', [
      yn('growing_worries', 'Any worries about how they talk, move, learn or get along with others?'), detail('growing_worries_what', 'What have you noticed?', 'growing_worries'),
      many('growing_services', 'Do they get any of these?', ['Early Start', 'Regional Center', 'Speech, occupational or physical therapy', 'ABA', 'Head Start or preschool', 'None']),
    ]),
    section('adult_life', 'Getting ready for adult life', [many('teen_next_steps', 'What do you want help with?', ['A job or training', 'ID, Social Security card or birth certificate', 'Making my own appointments', 'Moving to adult doctors', 'Housing', 'Nothing now'])], all(YOUNG, age('gte', 14))),
  ],
};

// ---------- 4. Money, food, rides and connection ----------
const WORKING = any(has('work_situation', 'full_time'), has('work_situation', 'part_time'), has('work_situation', 'day_labor'));
const money: FormPage = {
  key: 'money', title: 'Money, food, rides and connection', picture: 'money', opening: [{ text: 'Lots of people run short before the month ends. How has that been for you?' }],
  sections: [
    section('money', 'Money', [
      yn('money_runs_out', 'Do you sometimes run out of money to pay for food, rent, bills, and medicine?', STATE('9')),
      { key: 'money_income', label: 'About how much comes in each month?', type: 'currency', validation: { min: 0, max: 100_000 } }, many('money_source', 'Where does it come from?', ['Job', 'SSI', 'SSDI', ['other', 'Other (say what)'], 'None']),
      many('money_benefits_help', 'Which benefits would you like help getting or fixing?', spelledOut(opts(['CalFresh', 'WIC', 'SSI or SSDI', 'CalWORKs', 'Help with electric or gas bills', 'Free or low-cost phone', 'Child care', ['other', 'Other (say what)'], 'None'])), parent('Which benefits would your family like help getting or fixing?')),
      yn('money_caseworker', 'Do you have a benefits caseworker?', { help: 'Someone at the county who handles CalFresh, CalWORKs or other benefits.' }), contact('money_caseworker_who', 'Who is it?', ['name', 'phone'], { showIf: yes('money_caseworker'), team: { role: 'Other' } }),
    ]),
    section('work', 'Work and school', [
      many('work_situation', 'Are you working, in school or looking for work?', [['full_time', 'Working full time'], ['part_time', 'Working part time'], ['day_labor', 'Day work, or hours that change'], ['school', 'In school or job training'], ['looking', 'Looking for work'], ['retired', 'Retired'], ['not_working', 'Not working now']], { help: 'Pick all that fit.' }),
      yn('work_worries', 'Is anything about your job hard right now?', { showIf: WORKING }), text('work_worries_what', 'What makes it hard?', { showIf: all(WORKING, yes('work_worries')) }),
    ], ADULT),
    section('food', 'Food', [
      yn('food_skipped', 'In the last 12 months, did you or another adult at home eat smaller meals or skip meals because there wasn’t enough money for food?', parent('In the last 12 months, did anyone in your family eat smaller meals or skip meals because there wasn’t enough money for food?')),
      one('food_hungry', 'How often are you hungry because there isn’t enough food at home?', ['Often', 'Not often', 'Never']), yn('food_ate_less', 'Do you eat less than you think you should because there isn’t enough food?', { showIf: ADULT }),
      yn('food_bank', 'Do you use a food bank or a meal program?', { showIf: ADULT }), contact('food_bank_which', 'Which one?', ['name', 'phone'], { showIf: all(ADULT, yes('food_bank')), team: { role: 'Other' } }),
    ]),
    section('rides', 'Rides', [
      yn('money_rides', 'Have you missed care because you had no ride?'),
      many('ride_service', 'Do you use any of these rides?', [{ value: 'plan', label: 'Rides through the health plan' }, { value: 'paratransit', label: 'Paratransit', hint: 'Rides for people who can’t use the regular bus' }, { value: 'other', label: 'Other (say what)', other: true }, { value: 'none', label: 'None', exclusive: true }], parent('Does your family use any of these rides?')), contact('ride_service_who', 'Which ride company comes?', ['name', 'phone'], { optional: true, showIf: some('ride_service'), team: { role: 'Other' } }),
    ]),
    section('connection', 'Family and friends', [
      one('connect_lonely', 'Over the past month (30 days), how many days have you felt lonely?', [['none', 'None – I never feel lonely'], ['less_5', 'Less than five days'], ['more_half', 'More than half the days (more than 15)'], ['most', 'Most days – I always feel lonely']], { ...STATE('10'), ...parent('In the last 30 days, about how many days did your child feel lonely?') }),
      one('connect_how_often', 'How often do you see or talk to people you feel close to?', [['under_1', 'Less than once a week'], ['1_or_2', '1 or 2 times a week'], ['3_to_5', '3 to 5 times a week'], ['over_5', 'More than 5 times a week']], { showIf: { not: age('lt', 5) }, help: 'Calls, visits, church or a club all count.', ...parent('How often does your child see or talk to people they feel close to?', 'Calls, visits, church or a club all count.') }),
      one('connect_support_strength', 'How strong is the support around you right now?', ['Strong', ['new', 'New in the last few months'], 'Some', ['little_or_none', 'Little or none']], parent('How strong is the support around your family right now?')),
      many('connect_supports', 'Who or what do you lean on?', ['Family', 'Adult day care', 'Friendship Line', 'Regional Center', 'Friendly visitor', 'Caregiver', 'Faith community', 'Group meals', 'Support group', 'None', ['other', 'Other (say what)']], { showIf: ADULT }),
      many('connect_child_supports', 'Who or what does your child lean on?', ['Family, guardian or foster parent', 'Child care or preschool', 'Youth education or leadership program', 'Regional Center', 'Peer club', 'Friends', 'Church', 'Team sports', 'School counseling', 'None', ['other', 'Other (say what)']], { showIf: YOUNG }),
    ]),
  ],
};

// ---------- 5. Physical health and daily living ----------
const BOTH_AGES = new Set(['Getting Dressed', 'Taking a Bath or Shower', 'Using a Toilet', 'Brushing Teeth, Brushing Hair, Shaving', 'Eating', 'Walking', 'Going Up Stairs', 'Getting out of Bed or a Chair']);
const ACTIVITIES = ['Taking a Bath or Shower', 'Using a Toilet', 'Getting Dressed', 'Brushing Teeth, Brushing Hair, Shaving', 'Walking', 'Getting out of Bed or a Chair', 'Going Up Stairs', 'Eating', 'Making Meals or Cooking', 'Shopping and Getting Food', 'Writing Checks or Keeping Track of Money', 'Keeping Track of Appointments', 'Using the Phone', 'Doing Housework or Yard Work', 'Washing Dishes or Laundry', 'Going out to Visit Family or Friends', 'Getting a Ride to the Doctor or to See your Friends'];
const ACTIVITY_GROUPS: Array<[group: string, last: string]> = [['Taking care of yourself', 'Brushing Teeth, Brushing Hair, Shaving'], ['Getting around', 'Going Up Stairs'], ['Food', 'Shopping and Getting Food'], ['Money, appointments and phone', 'Using the Phone'], ['Home', 'Washing Dishes or Laundry'], ['Going out', 'Getting a Ride to the Doctor or to See your Friends']];
/** The heading an activity stands under: the first group that ends with it or later. */
const activityGroup = (label: string): string => ACTIVITY_GROUPS.find(([, last]) => ACTIVITIES.indexOf(label) <= ACTIVITIES.indexOf(last))![0];
const anyActivity = any(...ACTIVITIES.map((a) => yes(`daily_activities.${id(a)}`)));
const ever = (kind: string) => `Has a doctor ever told you that you have any of these? (${kind})`;
const CONDITIONS: Array<[key: string, kind: string, list: string[]]> = [
  ['conditions_heart_lungs', 'heart and lungs', ['Heart failure', 'Cystic fibrosis', 'High blood pressure', 'Asthma, COPD or emphysema']], ['conditions_hormones', 'blood sugar and hormones', ['Type 1 diabetes', 'Type 2 diabetes']],
  ['conditions_kidney_liver', 'kidneys, liver and stomach', ['Kidney disease', 'Dialysis', 'Cirrhosis or hepatitis B or C']], ['conditions_bones', 'bones and joints', ['Osteoarthritis', 'Rheumatoid arthritis', 'Recent fracture or amputation']],
  ['conditions_brain_nerves', 'brain and nerves', ['Alzheimer’s, dementia or memory loss', 'Stroke', 'Seizures', 'Parkinson’s', 'Chronic pain', 'Muscular dystrophy or MS', 'ALS', 'Paralysis', 'Traumatic brain injury']],
  ['conditions_more', 'a few more', ['HIV or AIDS', 'Organ transplant, recent or waiting', 'High-risk pregnancy', 'Cancer', 'Traumatic brain injury']],
];
const SPELLED: Record<string, string> = { ALS: 'Amyotrophic lateral sclerosis, or Lou Gehrig’s disease' };
const OTHER: [string, string] = ['other', 'Other (say what)'];
const EQUIPMENT_NEED = opts([['use', 'Uses it'], ['need', 'Needs it'], ['both', 'Both'], ['neither', 'Neither']]).map((o) => ({ value: o.value, label: o.label }));
const useOrNeed = (key: string, label: string, rows: string[], x: Extra = {}): FormField => ({ key, label, type: 'matrix', help: 'Needs it: they don’t have one. Both: they use one now and need a new or better one.', options: EQUIPMENT_NEED, rows: rows.map((r) => ({ key: id(r), label: r })), ...x });
const ADULT_EQUIPMENT = ['Glasses', 'Walker', 'Grab bars', 'Raised toilet seat or chair', 'Urinary catheters', 'Cane', 'Lift device', 'Shower chair', 'Incontinence supplies', 'Hearing aids', 'Wheelchair', 'Hospital bed', 'Power chair'];
const CHILD_EQUIPMENT = ['Diabetic supplies', 'Urinary catheter supplies', 'Tracheostomy supplies', 'Suction machine', 'Walker', 'Wheelchair', 'Oxygen', 'Nebulizer', 'Tube feeding', 'Orthotic (foot, leg or knee brace)', 'Hoyer lift', 'Shower chair or transfer bench', 'Hospital bed'];
const CHILD_CONDITIONS = ['Autism', 'Cancer', 'Cerebral palsy', 'Cleft palate or cleft lip', 'Congenital deformity', 'Diabetes', 'Developmental delay', 'Kidney disease or failure', 'On dialysis', 'Ear infections', 'Epilepsy or seizures', 'Hearing loss', 'Heart defect', 'Leukemia', 'Born early', 'Breathing condition, like asthma', 'Injury with lasting effects', 'Vision loss'];
const SERIOUS = any(has('conditions_more', 'cancer'), has('conditions_heart_lungs', 'heart_failure'), has('conditions_brain_nerves', 'als'), has('conditions_brain_nerves', 'alzheimers_dementia_or_memory_loss'), has('conditions_kidney_liver', 'dialysis'), has('conditions_heart_lungs', 'cystic_fibrosis'), has('conditions_child', 'cancer'), has('conditions_child', 'leukemia'), has('conditions_child', 'on_dialysis'), has('conditions_child', 'heart_defect'));
const ER_HELP: FormOption[] = [
  idea('Seeing my doctor the same day', { staff: 'Ask the doctor’s office how to get a same-day visit' }), idea('A nurse to call', { staff: 'Share the health plan’s nurse line' }), idea('Knowing when to go', { staff: 'Go over what needs the emergency room and what can wait' }), idea('Medicines filled on time', { staff: 'Set up refills or delivery' }),
  idea('A ride', { barrier: 'Getting rides', staff: 'Set up rides to the doctor' }), idea('Help with pain', { staff: 'Book a visit about pain' }), idea('Someone to talk to when I’m worried', { staff: 'Agree on who to call first' }), idea('A safe place to stay', { staff: 'Work on housing first' }), idea('Something to eat', { staff: 'Share the nearest food pantry, and apply for CalFresh together' }),
];
/** Somebody in a facility, or at risk of having to move to one. */
const LIVING_CHOICE = any(IN_FACILITY, GROUP('ltc_risk', 'nf_transition'));
const WOMENS = all(ADULT, { field: '$ctx.member.sex_at_birth', op: 'ne', value: 'M' });
const health: FormPage = {
  key: 'health', title: 'Physical health and daily living', picture: 'health', opening: [{ text: 'How has your body been feeling lately?' }], pause: 'This is a good moment for a break, or to stop for today. Everything is saved.',
  sections: [
    section('your_health', 'Your health', [
      one('health_general', 'In general, how is your health?', [{ value: 'excellent', label: 'Excellent', showIf: YOUNG }, ...opts(['Very good', 'Good', 'Fair', 'Poor'])], parent('In general, how is your child’s health?')), text('health_general_why', 'What makes you say that?', { showIf: oneOf('health_general', 'excellent', 'very_good', 'good', 'fair', 'poor') }),
      one('health_year', 'How is it compared to a year ago?', [['much_better', 'Much better'], ['better', 'A little better'], ['same', 'About the same'], ['worse', 'A little worse'], ['much_worse', 'Much worse']], parent('How is it compared to a year ago?')),
      words('health_worry', 'What worries you most about your health right now?', parent('What worries you most about your child’s health right now?')),
      yn('health_pain', 'Does pain get in the way of your day?', parent('Does pain get in the way of your child’s day?')),
      one('health_last_doctor_about', 'When did you last see your regular doctor?', [...LAST_SEEN, ['no_doctor', 'No regular doctor']], parent('When did your child last see their regular doctor?')),
      when('health_last_doctor_visit', 'If you know the date, about when was it?', { optional: true, showIf: oneOf('health_last_doctor_about', ...SEEN) }), { key: 'health_doctor_months', label: 'Months since the last doctor visit', type: 'calculated', formula: 'datediff(health_last_doctor_visit, today(), "months")', showIf: { field: 'health_last_doctor_visit', op: 'answered' } },
      many('health_specialists', 'Do you see any of these doctors?', [['heart', 'Heart'], ['lungs', 'Lungs'], ['nerves', 'Brain and nerves'], ['stomach', 'Stomach and digestion'], ['hormones', 'Diabetes and hormones'], ['kidney', 'Kidneys'], ['cancer', 'Cancer'], ['bones', 'Bones and joints'], ['therapy', 'Physical, speech or other therapy'], ['other', 'Another specialist (say which)'], 'None'].map((l) => (l[0] === 'other' ? { value: 'other', label: l[1]!, other: true } : opts([l as string | [string, string]])[0]!)), parent('Does your child see any of these doctors?')),
      ...named('health_specialists', 'specialist', ([['heart', 'heart'], ['lungs', 'lung'], ['nerves', 'brain and nerve'], ['stomach', 'stomach'], ['hormones', 'diabetes or hormone'], ['kidney', 'kidney'], ['cancer', 'cancer'], ['bones', 'bone and joint']] as const).map(([v, w]): [string, string, string, string] => [v, `Who is your ${w} doctor?`, 'Specialist', `Who is your child’s ${w} doctor?`])), ...named('health_specialists', 'specialist', [['therapy', 'Who do you see for therapy?', 'Specialist', 'Who does your child see for therapy?'], ['other', 'Who is the other specialist?', 'Specialist']]),
      contact('care_ccs', 'Do they have a California Children’s Services (CCS) case manager? For what condition?', ['name', 'relationship', 'phone'], { showIf: YOUNG, help: 'Write the condition beside the name.' }),
      yn('ccs_therapy_school', 'Does your child get physical or occupational therapy through CCS at school?', { showIf: IN_CCS, help: 'It is called the Medical Therapy Program.' }), yn('ccs_at_21', 'Is there a plan for when CCS ends at 21?', { showIf: all(IN_CCS, age('gte', 14)) }), text('ccs_at_21_plan', 'What is the plan?', { showIf: all(IN_CCS, age('gte', 14), yes('ccs_at_21')) }),
      text('ccs_social_factor', 'Which social need makes this child fit ECM?', { staffOnly: true, showIf: IN_CCS, help: 'Use the plan’s rules for children in CCS.' }),
      yn('care_action_plan', 'Is there an action plan for asthma, seizures or diabetes, at home and at school?', { showIf: all(YOUNG, any(has('conditions_child', 'breathing_condition_like_asthma'), has('conditions_child', 'epilepsy_or_seizures'), has('conditions_child', 'diabetes'))) }),
    ]),
    section('hospital', 'Hospital', [
      yn('hospital_last_30', 'Have you been to the emergency room or stayed in a hospital in the last 30 days?', parent('Has your child been to the emergency room or stayed in a hospital in the last 30 days?')),
      many('hospital_kind', 'Was it the emergency room, a hospital stay, or both?', [['er', 'Emergency room'], ['stay', 'Hospital stay']], { showIf: yes('hospital_last_30'), help: 'Pick both if both happened.' }),
      one('hospital_when', 'About when did you get home?', [['last_7_days', 'In the last 7 days'], ['days_8_to_30', '8 to 30 days ago'], ['still_there', 'Still there']], { showIf: yes('hospital_last_30'), ...parent('About when did your child get home?') }),
      text('hospital_name', 'Which hospital was it?', { showIf: yes('hospital_last_30') }), words('hospital_reason', 'What happened?', { showIf: yes('hospital_last_30') }),
      one('hospital_follow_up', 'Did you see a doctor within 7 days after you got home?', [['yes', 'Yes'], ['booked', 'Not yet, but it’s booked'], ['no', 'No']], { showIf: all(yes('hospital_last_30'), oneOf('hospital_when', 'last_7_days', 'days_8_to_30')), ...parent('Did your child see a doctor within 7 days after getting home?') }),
      one('hospital_er_6_months', 'How many times have you been to the emergency room in the last 6 months?', TIMES, parent('How many times has your child been to the emergency room in the last 6 months?')),
      one('hospital_stays_6_months', 'How many times have you stayed in a hospital in the last 6 months?', TIMES, parent('How many times has your child stayed in a hospital in the last 6 months?')),
      words('hospital_other_visits', 'What were the visits for?', { showIf: OFTEN_THERE, help: 'Add where and about when, if you remember.', wordings: [{ when: yes('hospital_last_30'), label: 'What were the other visits for?', help: 'Add where and about when, if you remember.' }] }),
      text('hospital_leads_to', 'What usually leads to a visit?', { showIf: OFTEN_THERE }), ...open('hospital_instead', 'What could help before it gets that far?', ER_HELP, 'staff', { showIf: OFTEN_THERE }),
      one('hospital_rehab_12_months', 'In the last 12 months, how many times have you stayed in a nursing home, rehab or recuperative care?', [['none', 'None'], ['1_time', '1 time'], ['2_or_more_times', '2 or more times']], parent('In the last 12 months, how many times has your child stayed in a nursing facility or rehab?')), text('hospital_rehab_where', 'Where was it, and about when?', { showIf: oneOf('hospital_rehab_12_months', '1_time', '2_or_more_times') }),
    ]),
    section('conditions', 'Health conditions', [
      yn('conditions_new', 'Did you get a new diagnosis or start a new treatment in the last 30 days?', parent('Did your child get a new diagnosis or start a new treatment in the last 30 days?')),
      ...CONDITIONS.map(([key, kind, list]) => many(key, ever(kind), opts([...list, OTHER, NONE]).map((o) => (SPELLED[o.label as string] ? { ...o, hint: SPELLED[o.label as string] } : o)), { showIf: ADULT, ...(key === 'conditions_more' ? { sensitive: true } : {}) })),
      yn('conditions_cancer_treatment', 'Are you in cancer treatment now?', { showIf: has('conditions_more', 'cancer') }), yn('conditions_wheelchair_bed', 'Do you use a wheelchair or spend most of your time in bed?', { showIf: ADULT }),
      many('conditions_child', 'Has a doctor or other medical provider ever told you that your child has any of these?', [...CHILD_CONDITIONS, OTHER, NONE], { showIf: YOUNG }), text('conditions_dialysis_center', 'Which dialysis center?', { showIf: has('conditions_child', 'on_dialysis') }),
      one('conditions_ear_infections', 'Do the ear infections happen often, or do they keep coming back?', ['Frequent', 'Recurrent'], { showIf: has('conditions_child', 'ear_infections') }),
    ]),
    section('medicines', 'Medicines', [
      one('medicine_list', 'Can we go through your medicines together?', [['done', 'Yes, go through them now'], ['later', 'We’ll do this later'], ['none', 'Takes no medicines']], parent('Can we go through your child’s medicines together?')),
      // The list itself stands on the member's record and is written there from this screen. The finished assessment keeps a copy as it was on that day.
      { key: 'medicine_items', label: 'Medicines', type: 'table', chart: 'medication', readOnly: true, optional: true, columns: [text('name', 'Name, or what it’s for'), text('dose', 'Dose'), text('often', 'How often'), text('taken', 'How it’s taken'), text('prescriber', 'Who prescribed it')] },
      one('medicine_more', 'Do you take any others?', [['no', 'No, that’s all'], ['later', 'Yes, we’ll add them later']], { showIf: eq('medicine_list', 'done'), ...parent('Does your child take any others?') }),
      yn('medicine_missed', 'Lots of people miss doses. In the past week, were there days you didn’t take your medicine the way it was prescribed?', { showIf: { not: eq('medicine_list', 'none') }, ...parent('Lots of families miss doses. In the past week, were there days your child didn’t get their medicine the way it was prescribed?') }),
      yn('medicine_trouble', 'Do you have trouble getting or filling your medicines?', { showIf: { not: eq('medicine_list', 'none') }, ...parent('Do you have trouble getting or filling your child’s medicines?') }),
      many('medicine_why', 'What gets in the way?', ['Cost', 'Rides', 'Forgetting', 'Side effects', 'Confusing directions', 'Lost or stolen', 'Nowhere to keep it', ['pharmacy', 'Problems at the pharmacy'], 'Other'], { showIf: any(yes('medicine_missed'), yes('medicine_trouble')), ...parent('What gets in the way of getting or giving it?') }),
      yn('medicine_review', 'Should a nurse, pharmacist or doctor go over the full medicine list?', { staffOnly: true, showIf: { not: eq('medicine_list', 'none') }, help: 'For example after a hospital stay, or when two doctors prescribe.' }),
      one('medicine_keeping_up', 'How is it going with keeping up with medicine, treatment and appointments?', [['doing_well', 'Doing well for a while'], ['new', 'Doing well, but that’s new'], ['often_misses', 'Often misses']]),
    ]),
    section('understanding', 'Help with forms and reading', [
      yn('understand_medicines', 'Do you need help taking your medicines?', { ...STATE('3a'), ...parent('Do you want help giving your child their medicines?') }), yn('understand_forms', 'Do you need help filling out health forms?', STATE('3b')),
      yn('understand_visits', 'Do you need help answering questions during a doctor’s visit?', { ...STATE('3c'), ...parent('Do you want help answering questions at your child’s doctor visits?') }),
      one('understand_reading', 'How often is it hard to understand what your doctor’s office gives you in writing?', ['Always', 'Often', 'Sometimes', 'Occasionally', 'Never']),
    ]),
    section('daily', 'Daily living', [
      each('daily_activities', 'Do you need help with any of these actions?', ACTIVITIES.map((label) => ({ label, group: activityGroup(label), ...(BOTH_AGES.has(label) ? {} : { showIf: ADULT }) })), { ...STATE('1'), ...parent('Walk me through a normal day. Does your child need help with any of these because of a health condition, not because of their age?') }),
      text('daily_other', 'Anything else you need help with?'),
      yn('daily_enough_help', 'If yes, are you getting all the help you need with these actions?', { ...STATE('1'), showIf: anyActivity, ...parent('Is your child getting all the help they need?') }),
      yn('daily_family_can_help', 'Do you have family members or others willing and able to help you when you need it?', { ...STATE('4'), ...parent('Is there family, or someone else, who can help your child when needed?') }),
      { ...yn('daily_caregiver_strain', 'Do you ever think your caregiver has a hard time giving you all the help you need?', { ...STATE('5'), ...parent('Is it ever hard to give your child all the help they need?') }), options: [...YN, { value: 'none', label: 'No caregiver' }] },
      yn('daily_family_care', 'Does a family member help you with daily care?', { showIf: ADULT }), contact('daily_family_care_who', 'Who helps you?', ['name', 'relationship', 'phone'], { showIf: all(ADULT, yes('daily_family_care')), team: { role: 'Caregiver' } }),
      yn('daily_ihss_worker', 'Do you have an In-Home Supportive Services (IHSS) worker?', { showIf: { not: has('services_connected', 'ihss') }, ...parent('Does your child have an In-Home Supportive Services (IHSS) worker?') }), contact('daily_ihss_who', 'Who is your IHSS worker?', ['name', 'phone'], { showIf: IHSS, team: { role: 'Caregiver' }, ...parent('Who is the IHSS worker?') }),
      { key: 'daily_ihss_hours', label: 'About how many IHSS hours do you get each month?', type: 'number', validation: { min: 0, max: 744 }, showIf: IHSS, ...parent('About how many IHSS hours does your child get each month?') },
      yn('daily_nurse_home', 'Does a nurse or home health worker come to your home?', parent('Does a nurse or home health worker come to your home for your child?')), office('daily_nurse_home_who', 'Who comes, or which agency?', ['name', 'phone'], { showIf: yes('daily_nurse_home'), team: { role: 'Specialist' } }),
      yn('daily_others_worry', 'Do friends or family worry about how you’re managing on your own?', parent('Do friends or family worry about how your child is managing?')),
      yn('daily_cares_for', 'Do you take care of anyone else, or any pets?', { showIf: any(ADULT, TEEN), ...parent('Does your child help take care of anyone, or any pets?') }), text('daily_cares_for_who', 'Who do you take care of?', { showIf: all(any(ADULT, TEEN), yes('daily_cares_for')), ...parent('Who do they take care of?') }),
      one('caregiver_overwhelmed', 'Caring for a child is a lot. How are you holding up? Would a break or parenting support help?', [['ok', 'Doing OK'], ['wants_help', 'Overwhelmed, wants help'], ['no_help_now', 'Overwhelmed, no help wanted now']], { showIf: YOUNG }),
    ]),
    section('home_safety', 'Home safety and falls', [
      yn('house_move_safely', 'Can you live safely and move easily around in your home?', { ...STATE('2'), showIf: { not: eq('home_staying_at', 'unsheltered') }, ...parent('Can your child move around your home safely and easily?') }),
      each('house_has', 'If no, does the place where you live have:', ['Good Lighting', 'Good Heating', 'Good Cooling', 'Rails for any Stairs or Ramps', 'Hot Water', 'Indoor Toilet', 'A door to the outside that locks', 'Elevator', 'Space to use a wheelchair', 'Clear Ways to Exit Home', 'Stairs to get into your home or stairs inside your home'], { ...STATE('2'), showIf: no('house_move_safely') }),
      many('house_problems', 'Does your place have any of these problems?', ['Mold', 'Mice, roaches or other pests', 'No heat', 'Lead paint', 'Too many people for the space', ['other', 'Other (say what)'], 'None of these'], { showIf: { not: eq('home_staying_at', 'unsheltered') } }),
      yn('falls_last_month', 'Have you fallen in the last month?', { ...STATE('8a'), ...parent('Has your child fallen in the last month? More than usual for their age?') }), yn('falls_afraid', 'Are you afraid of falling?', { ...STATE('8b'), ...parent('Is your child afraid of falling?') }),
      one('falls_6_months', 'How many times have you fallen in the last 6 months?', TIMES, { showIf: any(ADULT, yes('falls_last_month')), ...parent('How many times has your child fallen in the last 6 months?') }),
      yn('house_locked_up', 'Are medicines, chemicals and any guns locked away?', { showIf: YOUNG }), one('house_safe_sleep', 'Where and how does the baby sleep?', [['safe', 'Alone, on their back, in a crib or bassinet'], ['other', 'Another way (say how)']], { showIf: all(YOUNG, age('lt', 1)) }),
    ]),
    section('senses', 'Eyes, ears and mouth', [
      one('health_dentist_about', 'When did you last see a dentist?', [...LAST_SEEN, ['no_dentist', 'No dentist']], parent('When did your child last see a dentist?')),
      when('health_dentist_visit', 'If you know the date, about when was it?', { optional: true, showIf: oneOf('health_dentist_about', ...SEEN) }),
      office('health_dentist', 'Who is your dentist, or what office do you go to?', ['name', 'phone'], { showIf: { not: eq('health_dentist_about', 'no_dentist') }, ...parent('Who is your child’s dentist, or what office do they go to?'), team: { role: 'Specialist' } }),
      each('body_senses', 'Any trouble with these?', ['Vision', 'Hearing', 'Dentures that don’t fit', 'Mouth pain or tooth decay'], { showIf: ADULT }), yn('health_eye_doctor', 'Do you have an eye doctor?', parent('Does your child have an eye doctor?')), office('health_eye_doctor_who', 'Who is your eye doctor, or what office do you go to?', ['name', 'phone'], { showIf: yes('health_eye_doctor'), ...parent('Who is the eye doctor, or what office do you go to?'), team: { role: 'Specialist' } }),
      yn('body_eating', 'Any trouble eating, like a poor appetite, or trouble chewing or swallowing?', parent('Does your child have any trouble eating, like a poor appetite, or trouble chewing or swallowing?')), detail('body_eating_what', 'What makes eating hard?', 'body_eating'),
      text('body_other', 'Anything else bothering you?', { showIf: ADULT }),
    ]),
    section('checkups', 'Checkups', [
      each('checkups_done', 'In the last 12 months, have you had each of these?', [{ key: 'physical_with_your_pcp', label: 'Physical with your PCP (primary care physician)' }, 'Blood sugar check', 'Cholesterol check'], { showIf: ADULT }), each('checkups_vaccines', 'Have you had each of these vaccines?', ['COVID', 'Flu', 'Shingles', 'Pneumonia'], { showIf: ADULT }), yn('checkups_vaccine_help', 'Would you like help getting any vaccines?', { showIf: ADULT }),
      yn('checkups_diabetic_eye', 'Have you had a diabetic eye exam in the last year?', { showIf: any(all(ADULT, any(has('conditions_hormones', 'type_1_diabetes'), has('conditions_hormones', 'type_2_diabetes'))), all(YOUNG, has('conditions_child', 'diabetes'))), ...parent('Has your child had a diabetic eye exam in the last year?') }),
      yn('health_womens', 'Do you have a doctor for women’s health?', { showIf: WOMENS, help: 'Such as a gynecologist (OB-GYN).' }), office('health_womens_who', 'Who is it, or what office do you go to?', ['name', 'phone'], { showIf: all(WOMENS, yes('health_womens')), team: { role: 'Specialist' } }),
      many('checkups_screenings_due', 'Which screenings should the member ask the PCP about, based on age and risk?', ['Colorectal (50+)', 'Breast (40+)', 'Bone density (65+)', 'Cervical (25+)', 'Prostate (50+)', 'Tuberculosis', 'None'], { showIf: ADULT, staffOnly: true }),
      yn('checkups_immunizations', 'Are your child’s vaccines up to date?', { showIf: YOUNG }), when('checkups_last_physical', 'When was the last physical exam?', { showIf: YOUNG }), when('checkups_last_dental', 'When was the last dental exam?', { showIf: YOUNG }), when('checkups_last_eye', 'When was the last eye exam?', { showIf: YOUNG }),
      many('growing_screening', 'Growth, hearing, vision, lead and development checks due for their age', ['Growth', 'Hearing', 'Vision', 'Lead', 'Development', 'None'], { showIf: YOUNG, staffOnly: true }),
    ]),
    section('equipment', 'Equipment', [
      many('equipment_breathing', 'Do you use any of these at home? (breathing)', ['Oxygen', 'Nebulizer', 'Tracheostomy', 'Ventilator', 'CPAP or BiPAP', OTHER, NONE], { showIf: ADULT }), many('equipment_tubes', 'Do you use any of these at home? (feeding and bathroom)', ['Feeding tube', 'NG tube', 'PEG tube', 'Foley catheter', 'Suprapubic catheter', 'Ostomy', NONE], { showIf: ADULT }),
      useOrNeed('equipment_everyday', 'Do you use or need any of these?', ADULT_EQUIPMENT, { showIf: ADULT }), useOrNeed('equipment_child', 'Does your child use or need any of these?', CHILD_EQUIPMENT, { showIf: YOUNG }), text('equipment_other', 'Any other equipment used or needed?'),
      one('equipment_wheelchair_type', 'What kind of wheelchair?', ['Manual', 'Electric or scooter'], { showIf: all(YOUNG, oneOf('equipment_child.wheelchair', 'use', 'need', 'both')) }),
      yn('equipment_company', 'Do you get supplies from a medical supply company?', parent('Do you get supplies for your child from a medical supply company?')), contact('equipment_company_who', 'Which company?', ['name', 'phone'], { showIf: yes('equipment_company'), team: { role: 'Other' } }),
    ]),
    section('living_choice', 'Living where you want', [
      words('living_wish', 'Where would you like to live?', parent('Where would you like your child to live?')), words('living_care', 'What care would you still need at home?', { help: 'For example: a nurse, wound care, therapy or tube feeding.', ...parent('What care would your child still need at home?', 'For example: a nurse, wound care, therapy or tube feeding.') }),
      many('living_referrals', 'Which referrals fit?', [{ value: 'ihss', label: 'IHSS', hint: STANDS_FOR.IHSS! }, { value: 'cbas', label: 'CBAS', hint: STANDS_FOR.CBAS! }, { value: 'transition', label: 'Nursing Facility Transition or Diversion' }, { value: 'alw', label: 'Assisted Living Waiver' }, { value: 'respite', label: 'Respite' }, { value: 'home_changes', label: 'Home modifications' }, { value: 'none', label: 'None', exclusive: true }], { staffOnly: true }),
    ], LIVING_CHOICE),
    section('serious', 'Care wishes', [
      one('care_palliative', 'Palliative care status, using the member’s plan rules', [['enrolled', 'Enrolled'], ['no_fit', 'Doesn’t meet the rules'], ['needs_referral', 'Meets them, needs a referral'], ['declined', 'Meets them, said no']], { staffOnly: true, showIf: SERIOUS }),
      one('care_private_duty_nursing', 'Private Duty Nursing status, using the member’s plan rules', [['no_fit', 'Doesn’t meet the rules'], ['enrolled', 'Enrolled'], ['needs_referral', 'Meets them, needs a referral'], ['declined', 'Declined help with a referral']], { staffOnly: true, showIf: all(YOUNG, any(...['tracheostomy_supplies', 'suction_machine', 'oxygen', 'tube_feeding'].map((k) => oneOf(`equipment_child.${k}`, 'use', 'need', 'both')))) }),
      yn('care_advance_directive', 'Do you have an advance directive, or a paper that says what care you want if you can’t speak for yourself?', { wordings: [{ when: YOUNG, label: 'Is there a paper that says what care your child should get in a serious illness?', help: 'Ask only when it fits.' }], showIf: any(ADULT, SERIOUS) }),
      yn('care_advance_info', 'Would you like information about that?', { showIf: any(ADULT, SERIOUS) }),
    ]),
  ],
};

// ---------- 6. Pregnancy and baby ----------
const LOSS = oneOf('after_outcome', 'loss', 'ended');
const pregnancy: FormPage = {
  key: 'pregnancy', title: 'Pregnancy and baby', picture: 'pregnancy', showIf: all(age('gte', 12), age('lt', 60), { field: '$ctx.member.sex_at_birth', op: 'ne', value: 'M' }),
  before: 'Ask in private, never in front of a parent or partner. They never have to answer. If they describe a warning sign now, get medical help first.',
  // The first words never mention a baby. After a loss they stay careful.
  opening: [{ when: LOSS, text: 'Thank you for telling me. How are you doing with everything?' }, { when: PREGNANT, text: 'How are you doing with the pregnancy?' }, { when: BABY, text: 'How are you and the baby doing?' }, { text: 'This next part is private. You can skip anything you don’t want to talk about.' }],
  sections: [
    section('pregnancy', 'Pregnancy', quiet([
      one('pregnancy_now', 'Are you pregnant now, or have you been in the last 12 months?', [['now', 'Pregnant now'], ['last_12_months', 'In the last 12 months'], ['not_sure', 'Might be pregnant'], ['no', 'No']], parent('Are you pregnant now, or have you been in the last 12 months?', 'Ask the youth in private. Never ask in front of a parent.')),
      yn('pregnancy_test', 'Would you like a pregnancy test, and someone to talk it through with?', { showIf: eq('pregnancy_now', 'not_sure') }),
      words('pregnancy_feelings', 'How are you feeling about being pregnant?', { showIf: PREGNANT }), yn('pregnancy_options', 'Would you like information about all of your options?', { showIf: PREGNANT }),
      { key: 'pregnancy_due_date', label: 'When is your due date?', type: 'date', about: true, showIf: PREGNANT }, one('pregnancy_care_started', 'Have you started prenatal care?', ['Started', 'Not yet'], { showIf: PREGNANT }),
      contact('pregnancy_care', 'Who do you see, and when is the next visit?', ['name', 'organization', 'phone', 'next_visit'], { showIf: eq('pregnancy_care_started', 'started'), team: { role: 'Specialist' } }),
      words('pregnancy_history', 'Have you been pregnant before? Share only what you want me to know.', { showIf: PREGNANT }),
      many('pregnancy_health_risks', 'Has your doctor or midwife told you to watch for anything?', ['High blood pressure or preeclampsia', 'Diabetes in pregnancy', 'Early birth before', 'Twins or more', 'C-section before', 'Another health condition', OTHER, NONE], { showIf: PREGNANT }),
      yn('pregnancy_vitamins', 'Are you taking prenatal vitamins?', { showIf: PREGNANT }),
      yn('pregnancy_screening', 'Has anyone offered you prenatal screening tests?', { showIf: PREGNANT, help: 'The California Prenatal Screening Program offers blood tests before 21 weeks. They are a choice.' }),
      one('pregnancy_warning_signs', 'Can you tell me when you would call your doctor or 911 right away?', ['Knows the signs', 'We went over them together'], { showIf: PREGNANT }),
    ])),
    section('birth', 'Getting ready for birth', quiet([
      text('birth_place', 'Where do you plan to have the baby?'), words('birth_wishes', 'What matters most to you for the birth? Who do you want with you?'),
      many('birth_ready', 'Which of these do you still need help with?', ['Knowing when to go in', 'A ride', 'Care for my other children', 'A birth plan', 'Leave from work', 'Nothing now']),
    ]), PREGNANT),
    section('after', 'After pregnancy', quiet([
      one('after_outcome', 'I want to be careful with this next part. Is it OK to ask how the pregnancy ended?', [['living', 'Baby was born living'], ['loss', 'Loss'], ['ended', 'The pregnancy was ended']]),
      yn('after_loss_support', 'I’m so sorry. Would you like support from someone who understands?', { showIf: eq('after_outcome', 'loss') }), when('after_when', 'About when was that?'),
      many('after_recovery', 'How has your body been healing? Did anything go wrong that needs follow-up?', ['High blood pressure or preeclampsia', 'Diabetes in pregnancy', 'Heavy bleeding', 'Infection', 'C-section healing', OTHER, NONE]),
      one('after_checkup', 'Have you had your checkup after pregnancy?', ['Done', 'Scheduled', 'Not yet']), one('after_follow_up_tests', 'Follow-up blood pressure or diabetes check', ['Done', 'Scheduled', 'Not yet'], { showIf: any(has('after_recovery', 'high_blood_pressure_or_preeclampsia'), has('after_recovery', 'diabetes_in_pregnancy')) }),
      yn('after_work_return', 'Are you going back to work or school?', { showIf: eq('after_outcome', 'living') }), yn('after_family_leave', 'Would you like to know about Paid Family Leave?', { showIf: eq('after_outcome', 'living'), help: 'It pays part of your wages while you bond with a new baby.' }),
      one('after_warning_signs', 'Can you tell me when you would call your doctor or 911 right away?', ['Knows the signs', 'We went over them together']),
    ]), RECENT),
    section('baby', 'Baby', quiet([
      yn('baby_lives_with', 'Is the baby living with you?', { showIf: eq('after_outcome', 'living') }), words('baby_joys_worries', 'How are things going with the baby? What do you enjoy, and what is hard?', { showIf: BABY }),
      office('baby_doctor', 'Who is the baby’s doctor, or what office do you go to?', ['name', 'phone'], { showIf: BABY }), when('baby_doctor_visit', 'If you know the date, about when was the last visit?', { showIf: BABY, optional: true }), yn('baby_special_care', 'Does the baby need any special care or follow-up?', { showIf: BABY }), text('baby_special_care_what', 'What does the baby need?', { showIf: all(BABY, yes('baby_special_care')) }),
      one('baby_dentist', 'Does the baby have a dentist?', [['yes', 'Yes'], ['no', 'No'], ['no_teeth', 'No teeth yet']], { showIf: BABY, help: 'The first visit is by the first tooth or the first birthday.' }), office('baby_dentist_who', 'Who is the baby’s dentist?', ['name', 'phone'], { showIf: all(BABY, eq('baby_dentist', 'yes')) }),
      yn('baby_medi_cal', 'Is the baby signed up for Medi-Cal?', { showIf: BABY }), one('baby_feeding', 'How is feeding going, or how do you plan to feed the baby?', ['Breast', 'Formula', 'Both'], { showIf: BABY_OR_COMING }), yn('baby_feeding_help', 'Would help with feeding be useful?', { showIf: BABY_OR_COMING }),
      many('baby_supplies', 'Which of these do you still need?', ['Car seat', 'Safe place to sleep', 'Diapers and supplies', 'Breast pump', 'Child care', 'Nothing now'], { showIf: BABY_OR_COMING }),
    ]), any(PREGNANT, eq('after_outcome', 'living'))),
    section('around', 'Support and health', quiet([
      one('after_help', 'Who is helping you right now? Do you feel supported?', ['Enough help', 'Some help', 'Not enough help'], { showIf: EITHER }), tool('after_mood_screen', 'Mood questions for pregnancy and after', ['epds'], { showIf: EITHER }),
      yn('pregnancy_mood_support', 'Would you like support with how you’re feeling, like a counselor or a group?', { showIf: all(EITHER, { not: LOSS }) }),
      text('pregnancy_birth_equity', 'Why does Birth Equity fit this member?', { staffOnly: true, showIf: all(EITHER, GROUP('birth_equity')), help: 'Pregnant or postpartum, and the group they say they belong to. Use the state’s list. Never guess it.' }),
      many('pregnancy_programs', 'Are you connected to any of these?', ['Comprehensive Perinatal Services Program (CPSP)', 'Doula', 'Home visiting', 'Birth or parenting class', 'The health plan’s pregnancy support', 'WIC', 'None'], { showIf: EITHER }),
      many('pregnancy_smoke_or_use', 'I ask everyone: any tobacco, alcohol, cannabis or drugs during the pregnancy or since? Does anyone smoke around you?', [['me', 'Me'], ['around', 'Someone around me'], ['no', 'No']], { showIf: EITHER }), yn('pregnancy_dental', 'Have you seen a dentist since you became pregnant?', { showIf: EITHER }),
      many('pregnancy_learn', 'What would you like to learn more about?', ['Body changes', 'Healing after birth', 'Baby’s growth and safe sleep', 'Vaccines', 'Parenting classes', 'Paying for child care', 'Nothing now'], { showIf: all(EITHER, { not: LOSS }) }),
      many('family_planning_wants_info', 'Would you like information about birth control, planning a pregnancy, or testing for STIs or HIV?', ['Birth control', 'Planning a pregnancy', 'STI or HIV testing', 'No thanks'], parent('Would you like information about birth control, planning a pregnancy, or testing for STIs or HIV?', 'Ask the youth in private. Never ask in front of a parent.')),
    ])),
  ],
};

// ---------- 7. Mental health and memory ----------
/** Told already, on the lists of conditions: then it is not asked again. */
const HARD_TO_TALK = any(IN_CENTER, has('growing_services', 'regional_center'), has('mind_diagnoses', 'intellectual_disability'), has('mind_diagnoses', 'autism'), has('mind_child_concerns', 'intellectual_disability'), has('conditions_child', 'autism'), has('conditions_child', 'developmental_delay'));
const TOLD = any(has('mind_diagnoses', 'adhd'), has('mind_diagnoses', 'intellectual_disability'), has('mind_diagnoses', 'autism'), has('conditions_brain_nerves', 'traumatic_brain_injury'), has('conditions_more', 'traumatic_brain_injury'));
const mind: FormPage = {
  key: 'mind', title: 'Mental health and memory', picture: 'mind', opening: [{ text: 'You’ve been handling a lot. How have you been feeling inside?' }],
  sections: [
    section('private_time', 'Private time', [one('youth_private_time', 'Some things are easier to talk about one on one. Is it OK if we take a few minutes, just us?', [['yes', 'Yes'], ['no', 'No'], ['not_right_age', 'Not the right age']], { help: 'To the youth. Mood, safety, alcohol and drugs, and pregnancy are asked in private.', sensitive: true, private: true })], TEEN),
    section('mental_health', 'Mental health', [
      tool('mind_mood_screen', 'Mood questions', ['phq2', 'phq9'], { showIf: ADULT, sensitive: true }), tool('mind_worry_screen', 'Worry questions', ['gad7'], { showIf: ADULT, sensitive: true }), tool('mind_suicide_screen', 'Suicide questions', ['cssrs_screener'], { showIf: ADULT, sensitive: true }),
      tool('mind_child_screens', 'Mood, worry and behavior questions for their age', ['phq_a', 'psc17', 'phq9', 'gad7'], { showIf: YOUNG, sensitive: true, private: true }), tool('mind_youth_suicide_screen', 'Youth suicide questions', ['cssrs_screener'], { showIf: TEEN, sensitive: true, private: true }),
      yn('mind_hospital_6_months', 'In the last 6 months, did you go to the emergency room or stay in a hospital for your mental health?', parent('In the last 6 months, did your child go to the emergency room or stay in a hospital for their mental health?')),
      yn('mind_ever_hospital', 'Have you ever stayed in a hospital for your mental health?', { showIf: { not: yes('mind_hospital_6_months') }, ...parent('Has your child ever stayed in a hospital for their mental health?') }), text('mind_ever_hospital_about', 'About when, where and why was the visit or stay? Share only what you want to.', { showIf: any(yes('mind_ever_hospital'), yes('mind_hospital_6_months')) }),
      yn('mind_crisis_12_months', 'In the last 12 months, did you stay at a crisis center?', { showIf: SERIOUS_MIND, ...parent('In the last 12 months, did your child stay at a crisis center?') }),
      many('mind_diagnoses', 'Has a doctor or counselor ever told you that you have any of these?', ['Anxiety', 'OCD', 'Bipolar disorder', 'Schizophrenia', 'Depression', 'ADHD', 'PTSD', 'Intellectual disability', 'Autism', OTHER, NONE], { showIf: ADULT }),
      many('mind_child_concerns', 'Is your child dealing with any of these?', ['ADHD or ADD', 'OCD', 'Eating disorder', 'Stress or feeling overwhelmed', 'Anxiety', 'Substance or alcohol misuse', 'Bipolar disorder', 'Smokes, vapes or chews tobacco', 'Depression', 'Intellectual disability', OTHER, NONE], { showIf: YOUNG }),
      many('mind_care_now', 'Do you get any mental health care now?', [['counseling', 'A therapist or counselor'], ['medicine', 'Mental health medicine from a doctor'], ['county', 'Care from county behavioral health'], ['peer', 'A peer support worker'], ['group', 'A support group'], NONE], parent('Does your child get any mental health care now?')),
      ...orUnknown(named('mind_care_now', 'mind_care', [['counseling', 'Who is your therapist or counselor?', 'Behavioral health provider', 'Who is your child’s therapist or counselor?'], ['medicine', 'Who prescribes the medicine?', 'Psychiatrist'], ['county', 'Who do you see at the county?', 'Behavioral health provider', 'Who does your child see at the county?'], ['peer', 'Who is your peer support worker?', 'Other', 'Who is your child’s peer support worker?'], ['group', 'Which group is it?', 'Other']])),
      yn('mind_past_treatment', 'Have you had counseling or other mental health treatment before?', { showIf: has('mind_care_now', 'none_of_these'), ...parent('Has your child had counseling or other mental health treatment before?') }),
      yn('mind_safety_plan', 'Do you have a safety plan for a hard day or a crisis?', { showIf: SERIOUS_MIND, help: 'A written plan with warning signs, what helps and who to call.', ...parent('Does your child have a safety plan for a hard day or a crisis?', 'A written plan with warning signs, what helps and who to call.') }),
      yn('mind_hard_happened', 'Has something scary or painful happened that still affects you? You don’t have to tell me about it.', parent('Has something scary or painful happened that still affects your child? You don’t have to tell me about it.')),
      yn('mind_hard_past', 'Would you like support with that?', { showIf: yes('mind_hard_happened'), ...parent('Would you like support with that for your child?') }),
    ]),
    section('memory', 'Memory', [
      yn('mind_memory_change', 'Have you had any changes in thinking, remembering, or making decisions?', { ...STATE('7'), ...parent('Have you noticed changes in how your child thinks, remembers or makes decisions?') }),
      yn('mind_memory_worry', 'In the past month, have you felt worried, scared or confused that something may be wrong with your mind or memory?', parent('In the past month, has your child felt worried, scared or confused that something may be wrong with their mind or memory?')),
      one('memory_yearly_check', 'Has the yearly memory check been done?', [['yes', 'Yes'], ['no', 'No'], ['medicare', 'Has Medicare, not needed'], ['unknown', 'Don’t know yet']], { staffOnly: true, showIf: all(ADULT, age('gte', 65)), help: 'For members 65 and older without Medicare.' }),
    ]),
    section('learning', 'Learning or disability support', [
      many('understand_communicate', 'What helps you communicate?', ['Pictures or a picture board', 'Sign language', 'A device or app', 'Short, simple words', 'Extra time', 'Someone who knows me well', ['other', 'Other (say what)'], 'None'], { showIf: HARD_TO_TALK, ...parent('What helps your child communicate?') }),
      yn('learning_told', 'Has a doctor ever told you that you have a developmental delay, a learning disability or a brain injury?', { showIf: all(ADULT, { not: TOLD }), help: 'As a child or as an adult.' }), text('learning_told_what', 'What did they say it was?', { showIf: all(ADULT, { not: TOLD }, yes('learning_told')) }),
      yn('learning_school_plan', 'As a child, did you have special education or a school support plan?', { showIf: ADULT, help: 'Such as an IEP or a 504 plan.' }),
      many('learning_services', 'Do you get help with work, or with living on your own?', [['job_coach', 'A job coach, or the Department of Rehabilitation'], ['living', 'Help to live on your own (ILS or SLS)'], ['other', 'Other (say what)'], NONE], { showIf: ADULT, help: 'ILS and SLS are Independent and Supported Living Services.' }), ...named('learning_services', 'learning_who', [['job_coach', 'Who helps you with work?', 'Other'], ['living', 'Who helps you live on your own?', 'Other'], ['other', 'Who gives you that help?', 'Other']]),
      yn('learning_letters', 'Do you need help reading letters, like from the county or a landlord?', { showIf: ADULT }),
    ], any(ADULT, HARD_TO_TALK)),
  ],
};

// ---------- 8. Alcohol, tobacco and drugs ----------
const ALONE: Extra = { wordings: [] }; const youth = (label: string): Extra => ({ ...ALONE, ...parent(label, 'Ask the youth in private.') });
const useAsk = (key: string, label: string, x: Extra = {}) => yn(key, label, { ...youth(label), ...x });
const TREATED = oneOf('use_treatment', 'now', 'before');
const use: FormPage = {
  key: 'use', title: 'Alcohol, tobacco and drugs', picture: 'use', opening: [{ text: 'I ask everyone this next part. There’s no judgment, and it helps me help you.' }],
  sections: [section('substance_use', 'Substance use', quiet([
    useAsk('use_any', 'Do you use alcohol, street drugs, or prescriptions in a way they weren’t prescribed?'), useAsk('use_tobacco', 'Do you smoke, vape or chew tobacco?'),
    yn('use_stopped_before', 'Have you used before and stopped?', { showIf: ADULT }), text('use_which', 'Which ones have been a problem for you?', { showIf: any(yes('use_any'), yes('use_stopped_before')) }), yn('use_harm', 'Has your use caused any problems for you?', { showIf: all(ADULT, yes('use_any')) }),
    useAsk('use_injected', 'Have you ever injected drugs?', { showIf: any(yes('use_any'), yes('use_stopped_before')) }),
    useAsk('use_cut_down', 'Have you ever felt you should cut down on drinking or drug use?', { showIf: any(yes('use_any'), yes('use_stopped_before')) }),
    each('use_overdose_safety', 'Any overdose in the last 12 months, or opioid use? Do you have Narcan at home?', ['Overdose or opioid use', 'Has Narcan'], { showIf: yes('use_any') }),
    useAsk('use_wants_to_talk', 'Would you like to talk with someone about it, or about cutting back or quitting?', { showIf: any(yes('use_any'), yes('use_tobacco'), yes('use_cut_down')) }),
    one('use_treatment', 'Have you had treatment for alcohol or drugs?', [['now', 'Yes, now'], ['before', 'Yes, in the past'], ['no', 'No']], { ...youth('Have you had treatment for alcohol or drugs?'), showIf: any(yes('use_any'), yes('use_stopped_before'), GROUP('smi_sud_adult', 'smi_sud_child')) }),
    many('use_treatment_kind', 'What kind of help was it?', [['residential', 'A program where you stay'], ['outpatient', 'Visits, without staying'], { value: 'medicine', label: 'Medicine that helps you stop', hint: 'MAT: Suboxone, methadone, Vivitrol or naltrexone' }, ['group', 'A recovery group or sponsor'], ['other', 'Other (say what)']].map((o) => (Array.isArray(o) ? opts([o as [string, string]])[0]! : o as FormOption)), { showIf: TREATED }), office('use_treatment_where', 'Who helps you there, or what is the place called?', ['name', 'phone'], { showIf: TREATED }),
    useAsk('use_detox_12_months', 'In the last 12 months, did you stay somewhere for detox?', { showIf: any(yes('use_any'), TREATED, GROUP('smi_sud_adult', 'smi_sud_child')) }),
    yn('use_at_home', 'Does anyone at home use alcohol or drugs in a way that worries you?', { wordings: [{ when: TEEN, label: 'Does anyone at home use alcohol or drugs in a way that worries you?', help: 'Ask the youth in private.' }] }),
    tool('use_youth_screen', 'Alcohol and drug screen for youth', ['cage_aid', 'audit_c'], { showIf: TEEN }), yn('use_pressured', 'Has anyone given you, sold you or pushed you to use alcohol, vapes or drugs?', { showIf: TEEN }), text('use_pressured_who', 'Who was it?', { showIf: all(TEEN, yes('use_pressured')) }),
  ]))],
};

// ---------- 9. Safety and legal ----------
const closed = (fields: FormField[]): FormField[] => fields.map((f) => ({ ...f, sensitive: true }));
const SUPERVISED = any(has('legal_involved', 'probation'), has('legal_involved', 'parole'));
const safety: FormPage = {
  key: 'safety', title: 'Safety and legal', picture: 'safety',
  before: 'Ask alone. Say this first: “If you tell me that you or someone else is being hurt, or is in danger, I may have to report it to keep people safe.”',
  opening: [{ text: 'These next ones are just between you, me and your care team, unless someone is in danger.' }],
  sections: [
    section('safety', 'Safety', [...quiet([
      yn('safety_home', 'Do you feel physically and emotionally safe where you live?', parent('Does your child feel physically and emotionally safe where they live?', 'Also ask the youth in private.')), words('safety_home_detail', 'Only what you want to share: what makes it feel unsafe?', { showIf: no('safety_home') }),
      yn('safety_uninvited', 'Is anyone staying in your home without your permission?', { showIf: { not: HOMELESS } }), words('safety_uninvited_detail', 'What has been happening?', { showIf: all({ not: HOMELESS }, yes('safety_uninvited')) }),
      yn('safety_afraid', 'Are you afraid of anyone, or is anyone hurting you?', { required: true, ...STATE('6a'), ...parent('Is your child afraid of anyone, or is anyone hurting them?', 'Also ask the youth in private.') }), words('safety_afraid_detail', 'Only what you want to share: what should I know to help keep you safe?', { showIf: yes('safety_afraid'), ...parent('What should I know to help keep your child safe?') }),
      yn('safety_money', 'Is anyone using your money without your okay?', { required: true, ...STATE('6b'), ...parent('Is anyone using your child’s money or benefits without permission?') }), words('safety_money_detail', 'What has been happening?', { showIf: yes('safety_money') }),
    ]), yn('safety_car_seat', 'Does your child ride in the right car seat or booster for their age and size?', { showIf: all(YOUNG, age('lt', 16)), help: 'California: rear-facing under age 2 (unless 40 pounds or 40 inches), a car seat or booster in the back seat under age 8 (unless 4 feet 9 inches), a seat belt from then on.' }), yn('safety_seat_belt', 'Do you know the seat belt law?', { showIf: all(YOUNG, age('gte', 16)) })]),
    section('legal', 'Legal', [many('legal_involved', 'In the last 12 months, have you been involved with any of these?', ['Court-ordered services', 'Probation', 'Parole', 'Re-entry program', 'DACA (optional)', 'Immigration (optional)', 'DUI or restricted license', 'Child welfare', 'Adult Protective Services', OTHER, NONE], { sensitive: true, ...parent('In the last 12 months, has your child been involved with any of these?') }), ...closed([
      yn('legal_jail', 'In the last 12 months, did you spend more than 2 nights in a row in a jail, prison, detention center or juvenile hall?', { showIf: { not: age('lt', 10) }, ...parent('In the last 12 months, did your child spend more than 2 nights in a row in a jail, detention center or juvenile hall?') }),
      yn('legal_officer_has', 'Do you have a probation or parole officer?', { showIf: all(JUSTICE, { not: SUPERVISED }), ...parent('Does your child have a probation or parole officer?') }), contact('legal_officer', 'Who is the officer?', ['name', 'phone'], { showIf: any(SUPERVISED, yes('legal_officer_has')) }),
      yn('legal_lawyer_has', 'Do you have a lawyer or public defender?', { showIf: any(some('legal_involved'), JUSTICE), ...parent('Does your child have a lawyer or public defender?') }), contact('legal_lawyer', 'Who is the lawyer?', ['name', 'phone'], { showIf: yes('legal_lawyer_has') }),
      yn('legal_gang', 'Have you ever been involved with a gang? You don’t have to answer.', { optional: true, showIf: any(ADULT, TEEN), ...parent('Have you ever been involved with a gang? You don’t have to answer.', 'Ask the youth in private.'), private: true }), text('legal_gang_now', 'How are things with that now?', { showIf: yes('legal_gang'), private: true }),
    ])]),
    section('reentry', 'Coming home from jail or prison', closed([
      { key: 'reentry_date', label: 'When did you get out, or when will you?', type: 'date', about: true, ...parent('When did your child get out, or when will they?') }, text('reentry_place', 'Which jail or prison was it?', parent('Where was your child?')),
      yn('reentry_plan', 'Did you leave with a plan for your care?', { help: 'A reentry care plan, made before release.', ...parent('Did your child leave with a plan for their care?', 'A reentry care plan, made before release.') }), contact('reentry_manager', 'Who was the care manager before release?', ['name', 'phone'], { optional: true }),
      yn('reentry_medicines', 'Did you leave with enough of your medicines?', { ...parent('Did your child leave with enough of their medicines?') }), yn('reentry_mat', 'Were you taking medicine for alcohol or opioid use there?', { private: true, ...parent('Were you taking medicine for alcohol or opioid use there?', 'Ask the youth in private.') }), yn('reentry_mat_now', 'Do you still get it?', { private: true, showIf: yes('reentry_mat') }),
      many('reentry_restored', 'Which of these do you still need to get back?', [['medi_cal', 'Medi-Cal'], ['id', 'ID or other papers'], ['benefits', 'Benefits, like CalFresh or SSI'], ['none', 'None']], parent('Which of these does your child still need to get back?')),
    ]), JUSTICE),
  ],
};

// ---------- What an answer shows ----------
const needsIt = (key: string, rows: string[]) => any(...rows.map((r) => oneOf(`${key}.${id(r)}`, 'need', 'both')));
/** Both: a yes to support no longer counts once the first answer is changed to no. */
const HARD_HELP = all(yes('mind_hard_happened'), yes('mind_hard_past'));
const F = (key: string, area: string, goal: string, words: string, when: Condition, x: Partial<FindingRule> = {}): FindingRule => ({ key, area, goal, words, when, ...(FIRST[key] ? { step: FIRST[key].do } : {}), ...(MORE[key] ? { more: MORE[key].map((m) => m.do) } : {}), ...x });
const findings: FindingRule[] = [
  F('homeless', 'housing', 'find_housing', 'Has no home of their own', HOMELESS), F('may_be_homeless', 'housing', 'find_housing', 'May count as homeless, for staff to check', MAY_BE_HOMELESS), F('papers', 'housing', 'find_housing', 'Is missing ID or other papers', all({ field: 'homeless_papers', op: 'answered' }, { not: all(any(age('lt', 16), has('homeless_papers', 'id')), has('homeless_papers', 'social_security'), has('homeless_papers', 'birth_certificate')) })), F('county_system', 'housing', 'find_housing', 'Is not signed up with the county’s housing system', no('homeless_county_system')), F('eviction', 'housing', 'keep_housing', 'Worried about losing the home', yes('home_eviction_risk')), F('facility', 'housing', 'leave_facility', 'Lives in a care facility', oneOf('home_living', 'assisted_living_or_nursing_home', 'pediatric_nursing_facility')),
  F('home_unsafe', 'housing', 'home_changes', 'Can’t move safely and easily around the home', no('house_move_safely')), F('home_problems', 'housing', 'home_changes', 'The home has a problem, like mold, pests or no heat', some('house_problems')),
  F('foster', 'foster', 'one_team', 'In foster care, now or in the past 12 months', oneOf('foster_status', 'now', 'in_the_past_12_months')),
  F('school_plan', 'school', 'school_support', 'Asked for a school support plan', eq('school_support_plan', 'asked_for_one')), F('school_missed', 'school', 'school_support', 'Missed several school days last month', { field: 'school_missed_days', op: 'gte', value: 3 }), F('school_liaison', 'school', 'school_support', 'No help from the school’s homeless liaison', no('homeless_school_liaison')),
  F('growing', 'development', 'child_development', 'Worries about how the child talks, moves, learns or gets along', yes('growing_worries')), F('adult_life', 'adulthood', 'youth_adulthood', 'Wants help getting ready for adult life', some('teen_next_steps')),
  F('money', 'income', 'benefits', 'Runs out of money for food, rent, bills or medicine', yes('money_runs_out')), F('no_income', 'income', 'benefits', 'Has no income', has('money_source', 'none')), F('benefits_wanted', 'income', 'benefits', 'Wants help with benefits', some('money_benefits_help')), F('looking_for_work', 'income', 'education_work', 'Looking for work', has('work_situation', 'looking')), F('job', 'income', 'education_work', 'The job is hard right now', all(WORKING, yes('work_worries'))), F('no_phone', 'income', 'benefits', 'Has no working phone', no('member_phone_works')),
  F('food', 'food', 'food', 'Ate less or skipped meals for lack of money', any(yes('food_skipped'), yes('food_ate_less'))), F('hungry', 'food', 'food', 'Often hungry', eq('food_hungry', 'often')),
  F('rides', 'transportation', 'transport', 'Missed care for lack of a ride', yes('money_rides')),
  F('lonely', 'social', 'connections', 'Feels lonely more than half the days', oneOf('connect_lonely', 'more_half', 'most')), F('seldom', 'social', 'connections', 'Sees or talks to close people less than once a week', eq('connect_how_often', 'under_1')), F('support', 'social', 'connections', 'Little or no support', eq('connect_support_strength', 'little_or_none')), F('no_family_help', 'social', 'connections', 'Nobody able to help when it is needed', no('daily_family_can_help')),
  F('pain', 'physical', 'chronic_condition', 'Pain gets in the way of the day', yes('health_pain')), F('hospital_30', 'physical', 'after_discharge', 'Emergency room or hospital in the last 30 days', yes('hospital_last_30')), F('hospital_6', 'physical', 'avoid_ed', 'Emergency room or hospital in the last 6 months', any(HOSPITAL_BEFORE, HOSPITAL_AGAIN)),
  F('new_condition', 'physical', 'chronic_condition', 'New diagnosis or treatment in the last 30 days', yes('conditions_new')), F('conditions', 'physical', 'chronic_condition', 'Has long-term health conditions', any(...CONDITIONS.filter(([k]) => k !== 'conditions_more').map(([k]) => some(k)))), F('conditions_more', 'physical', 'chronic_condition', 'Has a long-term health condition', some('conditions_more')),
  F('asthma', 'physical', 'asthma', 'Asthma or another breathing condition', has('conditions_child', 'breathing_condition_like_asthma')), F('ccs_ends', 'physical', 'specialist', 'Has no plan for when CCS ends at 21', no('ccs_at_21')), F('child_conditions', 'physical', 'chronic_condition', 'Has long-term health conditions', some('conditions_child')),
  F('no_doctor', 'physical', 'primary_care', 'Has no regular doctor', eq('health_last_doctor_about', 'no_doctor')), F('checkup', 'physical', 'primary_care', 'No checkup with the doctor in the last 12 months', any(no('checkups_done.physical_with_your_pcp'), eq('health_last_doctor_about', 'over_a_year'), { field: 'health_doctor_months', op: 'gte', value: 12 })), F('vaccines', 'physical', 'primary_care', 'Vaccines are not up to date', no('checkups_immunizations')), F('senses', 'physical', 'primary_care', 'Trouble with vision or hearing', any(yes('body_senses.vision'), yes('body_senses.hearing'))), F('forms', 'physical', 'primary_care', 'Needs help with health forms, doctor’s visits or written information', any(yes('learning_letters'), yes('understand_forms'), yes('understand_visits'), oneOf('understand_reading', 'always', 'often'))),
  F('health_poor', 'physical', 'primary_care', 'Says their health is poor, or much worse than a year ago', any(eq('health_general', 'poor'), eq('health_year', 'much_worse'))), F('eating', 'physical', 'primary_care', 'Has trouble eating, chewing or swallowing', yes('body_eating')), F('vaccine_help', 'physical', 'primary_care', 'Wants help getting vaccines', yes('checkups_vaccine_help')), F('diabetic_eye', 'physical', 'chronic_condition', 'No diabetic eye exam in the last year', no('checkups_diabetic_eye')),
  F('teeth', 'oral', 'dental', 'Mouth pain, tooth decay or dentures that don’t fit', any(yes('body_senses.mouth_pain_or_tooth_decay'), yes('body_senses.dentures_that_dont_fit'))),
  F('missed_doses', 'medications', 'medicines', 'Misses doses or appointments', any(yes('medicine_missed'), eq('medicine_keeping_up', 'often_misses'))), F('medicine_access', 'medications', 'medicines', 'Has trouble getting or filling medicines', yes('medicine_trouble')), F('medicine_review', 'medications', 'medicines', 'The medicine list needs a review', yes('medicine_review')), F('medicine_help', 'medications', 'medicines', 'Needs help taking medicines', yes('understand_medicines')),
  F('activities', 'functional', 'ihss', 'Needs help with daily activities', anyActivity), F('more_help', 'functional', 'ihss', 'Does not get all the help they need', no('daily_enough_help')), F('falls', 'functional', 'stay_home', 'Fell in the last month, or is afraid of falling', any(yes('falls_last_month'), yes('falls_afraid'))), F('falls_often', 'functional', 'stay_home', 'Fell two or more times in the last 6 months', oneOf('falls_6_months', '2_times', '3_or_more_times')), F('others_worry', 'functional', 'stay_home', 'Family or friends worry about how they manage', yes('daily_others_worry')),
  F('equipment', 'functional', 'stay_home', 'Needs equipment at home', any(needsIt('equipment_everyday', ADULT_EQUIPMENT), needsIt('equipment_child', CHILD_EQUIPMENT))),
  F('caregiver', 'caregiver', 'caregiver', 'The caregiver has a hard time', any(yes('daily_caregiver_strain'), oneOf('caregiver_overwhelmed', 'wants_help', 'no_help_now'))), F('palliative', 'palliative', 'palliative_care', 'Meets the rules for palliative care and needs a referral', eq('care_palliative', 'needs_referral')),
  F('prenatal_screening', 'pregnancy', 'prenatal', 'Was not offered prenatal screening', no('pregnancy_screening')), F('family_leave', 'pregnancy', 'postpartum', 'Wants to know about Paid Family Leave', yes('after_family_leave')), F('baby_dentist', 'pregnancy', 'postpartum', 'The baby has no dentist', eq('baby_dentist', 'no')), F('pregnant', 'pregnancy', 'prenatal', 'Pregnant now', PREGNANT), F('after_pregnancy', 'pregnancy', 'postpartum', 'Pregnant in the last 12 months', RECENT), F('loss_support', 'pregnancy', 'coping', 'Wants support after a loss', yes('after_loss_support')),
  F('mood_support', 'pregnancy', 'coping', 'Wants support with how they feel', yes('pregnancy_mood_support')), F('mind_crisis', 'behavioral', 'mental_health_care', 'A stay at a crisis center in the last 12 months', yes('mind_crisis_12_months')), F('no_safety_plan', 'behavioral', 'coping', 'Has no safety plan for a crisis', all(SERIOUS_MIND, no('mind_safety_plan'))),
  F('mind_who', 'behavioral', 'mental_health_care', 'Doesn’t know who gives their mental health care', any(...['counseling', 'medicine', 'county', 'peer', 'group'].map((k): Condition => ({ field: `mind_care_${k}.unknown`, op: 'answered' })))), F('mind_hospital', 'behavioral', 'mental_health_care', 'Emergency room or hospital for mental health in the last 6 months', yes('mind_hospital_6_months')), F('mind_conditions', 'behavioral', 'mental_health_care', 'Has mental health conditions', any(some('mind_diagnoses'), some('mind_child_concerns'))), F('hard_past', 'behavioral', 'coping', 'Wants support with something painful that happened', HARD_HELP),
  F('memory', 'cognitive', 'memory_evaluation', 'Changes in thinking or memory', any(yes('mind_memory_change'), yes('mind_memory_worry'))), F('memory_yearly', 'cognitive', 'memory_evaluation', 'The yearly memory check is not done', no('memory_yearly_check')), F('dementia', 'cognitive', 'dementia_support', 'Alzheimer’s, dementia or memory loss', has('conditions_brain_nerves', 'alzheimers_dementia_or_memory_loss')),
  F('use_screen', 'substance', 'sud_treatment', 'A longer alcohol or drug screen may help', any(yes('use_any'), yes('use_cut_down'), has('pregnancy_smoke_or_use', 'me'))), F('substances', 'substance', 'sud_treatment', 'Uses alcohol or drugs', any(yes('use_any'), has('pregnancy_smoke_or_use', 'me'))), F('overdose', 'substance', 'harm_reduction', 'Overdose or opioid use', yes('use_overdose_safety.overdose_or_opioid_use')), F('detox', 'substance', 'sud_treatment', 'A detox stay in the last 12 months', yes('use_detox_12_months')), F('injected', 'substance', 'harm_reduction', 'Has injected drugs', all(yes('use_any'), yes('use_injected'))), F('use_at_home', 'substance', 'safety_home', 'Somebody at home uses alcohol or drugs in a way that worries them', yes('use_at_home')), F('tobacco', 'substance', 'tobacco', 'Uses tobacco', yes('use_tobacco')), F('pressured', 'substance', 'harm_reduction', 'Somebody offered or pushed alcohol or drugs', yes('use_pressured'), { always: true }),
  F('place_unsafe', 'safety', 'safety_home', 'Does not feel safe where they live', no('safety_home'), { always: true }), F('uninvited', 'safety', 'safety_home', 'Somebody stays in their home without permission', all({ not: HOMELESS }, yes('safety_uninvited')), { always: true }),
  F('afraid', 'safety', 'safety_home', 'Afraid of somebody, or being hurt', yes('safety_afraid'), { always: true }), F('money_taken', 'safety', 'safety_home', 'Somebody uses their money without permission', yes('safety_money'), { always: true }), F('locked_up', 'safety', 'safety_home', 'Medicines, chemicals or guns are not locked away', no('house_locked_up')), F('sleep', 'safety', 'safety_home', 'The baby does not sleep alone on the back in a crib', eq('house_safe_sleep', 'other')), F('car_seat', 'safety', 'safety_home', 'No right car seat for the child’s age', no('safety_car_seat')),
  F('legal', 'legal', 'legal', 'Involved with a court or another authority', some('legal_involved')), F('reentry', 'legal', 'reentry', 'Coming home from jail or prison', JUSTICE), F('reentry_medicines', 'legal', 'reentry', 'May run out of medicines after jail or prison', all(JUSTICE, any(no('reentry_medicines'), no('reentry_mat_now')))), F('reentry_restored', 'legal', 'reentry', 'Still needs Medi-Cal, papers or benefits back', all(JUSTICE, some('reentry_restored'))),
];
/** Asked and answered on the way: the page at the end of the topic fills these in instead of asking twice. */
const saidHelp: FormDefinition['saidHelp'] = [
  { area: 'behavioral', help: 'now', when: HARD_HELP }, { area: 'pregnancy', help: 'now', when: any(yes('after_loss_support'), yes('pregnancy_mood_support')) }, { area: 'income', help: 'now', when: some('money_benefits_help') }, { area: 'adulthood', help: 'now', when: some('teen_next_steps') },
  { area: 'caregiver', help: 'now', when: eq('caregiver_overwhelmed', 'wants_help') }, { area: 'caregiver', help: 'no', when: eq('caregiver_overwhelmed', 'no_help_now') },
  { area: 'substance', help: 'now', when: yes('use_wants_to_talk') }, { area: 'substance', help: 'no', when: no('use_wants_to_talk') },
];
/** The names of the areas, for the question whether the member wants help. */
export const AREA_NAMES: Record<string, string> = {
  housing: 'Housing', foster: 'Foster care', school: 'School', development: 'Growing and learning', adulthood: 'Getting ready for adult life', income: 'Money and benefits', food: 'Food', transportation: 'Rides', social: 'Support and connection', physical: 'Physical health', oral: 'Teeth and mouth',
  medications: 'Medicines', functional: 'Daily living', caregiver: 'Caregiver support', palliative: 'Serious illness', pregnancy: 'Pregnancy', behavioral: 'Mental health', cognitive: 'Memory', substance: 'Alcohol, tobacco and drugs', safety: 'Safety', legal: 'Legal',
};

// ---------- 10. Goals and next steps ----------
const tiers: ContactTiers[] = [{
  plans: [], source: 'Form C (July 2026), page 18',
  tiers: [
    { key: 'high', label: 'Tier 1: High Acuity', contact: 'Recommended minimum one contact per week', acuity: 'high', reasons: [
      { key: 'hospital_30', label: 'Emergency Department (ED) visit or hospitalization (in the last 30 days)', when: yes('hospital_last_30') }, { key: 'new_diagnosis', label: 'New diagnosis or new initiation of treatment (in last 30 days)', when: yes('conditions_new') },
      { key: 'non_adherence', label: 'Documented or known non-adherence (medication, treatment, or appointments)', when: any(eq('medicine_keeping_up', 'often_misses'), yes('medicine_missed')) }, { key: 'no_support', label: 'Little or no identified social support', when: eq('connect_support_strength', 'little_or_none') },
      { key: 'homeless', label: 'Homeless or recently secured permanent housing (within the last 90 days)', when: any(HOMELESS, all({ field: 'home_housed_days', op: 'gte', value: 0 }, { field: 'home_housed_days', op: 'lte', value: 90 })) },
    ] },
    { key: 'moderate', label: 'Tier 2: Moderate Acuity', contact: 'Recommended minimum (3x/month) contact', acuity: 'normal', reasons: [
      { key: 'hospital_6', label: 'ED visit or hospitalization within the last 2-6 months', when: HOSPITAL_BEFORE }, { key: 'new_adherence', label: 'Newly sustained treatment adherence (medications, appointments)', when: eq('medicine_keeping_up', 'new') },
      { key: 'new_support', label: 'Newly integrated social support', when: eq('connect_support_strength', 'new') }, { key: 'housed_6', label: 'Secured permanent housing within last 3-6 months', when: all({ field: 'home_housed_days', op: 'gt', value: 90 }, { field: 'home_housed_days', op: 'lte', value: 184 }) }, { key: 'housing_risk', label: 'At risk of homelessness', when: any(yes('home_eviction_risk'), MAY_BE_HOMELESS) },
    ] },
    { key: 'low', label: 'Tier 3: Low Acuity', contact: 'Recommended minimum one contact per month', acuity: 'low', reasons: [
      { key: 'no_hospital', label: 'No ED visit or hospitalization (in the last 6 months)', when: all(no('hospital_last_30'), eq('hospital_er_6_months', 'none'), eq('hospital_stays_6_months', 'none')) }, { key: 'adherence', label: 'Ongoing treatment adherence (medications, appointments)', when: eq('medicine_keeping_up', 'doing_well') },
      { key: 'strong_support', label: 'Strong family/social support', when: eq('connect_support_strength', 'strong') }, { key: 'stable_housing', label: 'Stable housing', when: all(no('home_eviction_risk'), any(eq('home_living', 'alone'), all(WITH_OTHERS, eq('home_settled', 'regular')))) },
    ] },
  ],
  needs: [{ label: 'Hospital and emergency room', fields: ['hospital_last_30', 'hospital_er_6_months', 'hospital_stays_6_months'] }, { label: 'New diagnosis or treatment', fields: ['conditions_new'] }, { label: 'Keeping up with treatment', fields: ['medicine_keeping_up'] }, { label: 'Support', fields: ['connect_support_strength'] }, { label: 'Housing', fields: ['home_living', 'home_settled', 'home_here_why', 'home_eviction_risk'] }],
}];
/** Ideas for the first goal. What this person said comes first, and only that; a few that fit anybody follow. Each one is a step that can be done and checked, with what staff do for it and the goal of the care plan it belongs to,
 *  so that the need, the goal and the first step stay together. Nothing here comes from a restricted answer: a choice that shows up would give it away. */
const heard = (...keys: string[]) => findings.filter((f) => keys.includes(f.key)).map((f) => f.when); const wished = (label: string) => has('strengths_improve_ideas', id(label));
const goalIdea = (label: string, step: string, staffDo: string, goal: string[], showIf?: Condition): FormOption => idea(label, { step, staff: staffDo }, { goal, ...(showIf ? { showIf } : {}) });
const GOAL_IDEAS: FormOption[] = [
  goalIdea('Find a stable place to live', 'Finish one housing application this month', 'Fill in the application together', ['find_housing'], any(...heard('homeless', 'may_be_homeless'))),
  goalIdea('Keep my home', 'Go over the rent and any notice this week', 'Refer for help with rent', ['keep_housing', 'find_housing'], any(...heard('eviction'))),
  goalIdea('Have enough food', 'Apply for CalFresh and visit one food pantry this month', 'Apply together, and share the nearest pantry', ['food'], any(...heard('food', 'hungry'))),
  goalIdea('Get help with bills', 'Apply for one benefit this month', 'Check which benefits fit, and apply together', ['benefits'], any(...heard('money', 'no_income', 'benefits_wanted'))),
  goalIdea('Find a job', 'Apply for one job or training this month', 'Refer to a job program, and practice together', ['education_work'], any(...heard('looking_for_work'))),
  goalIdea('Get a regular doctor', 'Choose a doctor and go to the first visit in the next 30 days', 'Help choose a doctor, and book the visit', ['primary_care'], any(...heard('no_doctor'))),
  goalIdea('Get a checkup', 'Have a checkup in the next 60 days', 'Book the checkup, and a ride if needed', ['primary_care'], any(...heard('checkup'))),
  goalIdea('See a dentist', 'See a dentist in the next 60 days', 'Find a dentist, and book the visit', ['dental'], any(...heard('teeth'), oneOf('health_dentist_about', 'over_a_year', 'no_dentist'))),
  goalIdea('Get to my appointments', 'Go to the next two visits', 'Book each visit and its ride together', ['transport'], any(...heard('rides'), wished('Get to my appointments'))),
  goalIdea('Have less pain', 'See the doctor about pain this month', 'Book the visit about pain', ['own_pain'], any(...heard('pain'), wished('Have less pain'))),
  goalIdea('Take medicines on time', 'Use a pill box or phone reminder every day', 'Get the pill box or set the reminder together', ['medicines'], any(...heard('missed_doses', 'medicine_help'), wished('Take medicines on time'))),
  goalIdea('Stay out of the hospital', 'Know the warning signs and who to call first', 'Write down the signs and phone numbers together', ['after_discharge', 'avoid_ed'], any(...heard('hospital_30', 'hospital_6'))),
  goalIdea('Manage a health condition', 'Do the checks the doctor asked for', 'Ask the doctor which checks, and how often', ['chronic_condition', 'asthma'], any(...heard('conditions', 'child_conditions', 'asthma', 'new_condition', 'diabetic_eye'), wished('Manage a health condition'))),
  goalIdea('Feel steady on my feet', 'Have a fall check with the doctor this month', 'Book the visit, and look for trip hazards at home', ['own_falls'], any(...heard('falls', 'falls_often'))),
  goalIdea('Get help at home', 'Finish the application for home help this month', 'Fill in the application together', ['ihss'], any(...heard('activities', 'more_help'))),
  goalIdea('Understand my care better', 'Go over the care plan in plain words at the next visit', 'Bring large print, plain words or an interpreter', ['own_health_words', 'primary_care'], any(...heard('forms'))),
  goalIdea('Spend more time with people', 'Do one thing with other people each week', 'Find a group or activity nearby', ['connections'], any(...heard('lonely', 'support', 'seldom'))),
  goalIdea('Talk to someone about how I feel', 'Have a first visit with a counselor this month', 'Find a counselor, and book the visit', ['coping', 'mental_health_care'], any(...heard('hard_past', 'mind_hospital', 'mind_conditions'))),
  goalIdea('Get my memory checked', 'Have a memory check in the next 60 days', 'Book the visit, and offer to come along', ['memory_evaluation', 'dementia_support'], any(...heard('memory'))),
  goalIdea('Sleep better', 'Go to bed at the same time 5 nights a week', 'Go over what keeps them up', []), goalIdea('Move more', 'Walk for 10 minutes, 3 days a week', 'Find a safe place to walk or a free class', []),
  goalIdea('Eat healthier', 'Add one fruit or vegetable a day', 'Share low-cost food choices nearby', []), goalIdea('Have less stress', 'Do one thing that helps every day', 'Pick the one thing together', []),
  goalIdea('Smoke or vape less', 'Call a free quit line this month', 'Make the first call to the quit line together', ['tobacco']),
];
const goals: FormPage = {
  key: 'goals', title: 'Goals and next steps', picture: 'goals', opening: [{ text: 'If one thing could be better a month from now, what would it be?' }],
  sections: [
    section('goals', 'Goals', [
      ...open('goals_one_thing', 'What is one thing you’d like to do right now for your health?', GOAL_IDEAS, 'step', parent('What is one thing we could do right now for your child’s health?')), words('goals_work_together', 'What would you like us to get done together?'),
      { key: 'goals_top', label: 'After today, what are your top 2 or 3 goals for the next 3 to 6 months?', type: 'table', columns: [{ key: 'goal', label: 'Goal', type: 'short_text', required: true }], validation: { maxRows: 3 }, ideasFrom: 'goals_one_thing_ideas', ...parent('After today, what are your and your child’s top 2 or 3 goals for the next 3 to 6 months?') },
    ]),
    section('finish', 'How often to contact them, and a summary', [
      one('acuity_tier', 'How often should we contact them?', [['high', 'High'], ['moderate', 'Moderate'], ['low', 'Low']], { required: true, staffOnly: true }), many('acuity_reasons', 'Reasons', tiers[0]!.tiers.flatMap((t) => t.reasons.map((r) => ({ value: r.key, label: r.label }))), { staffOnly: true, optional: true, readOnly: true }), words('acuity_why', 'Why a different tier than the answers suggest', { staffOnly: true, showIf: { field: 'acuity_why', op: 'answered' } }),
      words('summary_narrative', 'Short summary of the main needs', { required: true, staffOnly: true }),
    ]),
  ],
};

// ---------- Does the member want help? Asked at the end of the last topic in which an answer can show the need. ----------
const pages = [known, home, school, money, health, pregnancy, mind, use, safety, goals];
const pageOf = new Map(pages.flatMap((p, i) => p.sections.flatMap((s) => s.fields.map((f) => [f.key, i] as const))));
const fieldsIn = (c: Condition): string[] => ('all' in c ? c.all.flatMap(fieldsIn) : 'any' in c ? c.any.flatMap(fieldsIn) : 'not' in c ? fieldsIn(c.not) : [c.field.split('.')[0]!]);
for (const [i, page] of pages.entries()) {
  const areas = Object.keys(AREA_NAMES).filter((a) => Math.max(...findings.filter((f) => f.area === a).flatMap((f) => fieldsIn(f.when)).map((k) => pageOf.get(k) ?? -1)) === i); if (!areas.length) continue;
  // An answer that is restricted gives itself away by the question about help, so that question is restricted with it.
  const shut = (a: string) => ['pregnancy', 'substance', 'safety', 'legal'].includes(a);
  page.sections.push(section(`help_${page.key}`, 'Next steps', areas.flatMap((a): FormField[] => {
    const found = findings.filter((f) => f.area === a); const hide = shut(a) ? { sensitive: true, ...(a === 'legal' ? {} : { private: true }) } : {};
    return [one(`${a}_help`, `${AREA_NAMES[a]!}: do you want help with this?`, [['now', 'Wants help now'], ['later', 'Later'], ['no', 'No thanks']], { ...hide, showIf: any(...found.map((f) => f.when)) }), text(`${a}_next`, `${AREA_NAMES[a]!}: what should happen next?`, { ...hide, showIf: oneOf(`${a}_help`, 'now', 'later') })];
  })));
}

const REPORT = 'If somebody hurts, neglects or uses the member, follow the agency’s mandated reporting steps today.';
/** The state asks for a follow-up when one of its first questions points to a need. */
const TIER_1 = any(anyActivity, no('house_move_safely'), yes('understand_medicines'), yes('understand_forms'), yes('understand_visits'), no('daily_family_can_help'), yes('daily_caregiver_strain'), yes('safety_afraid'), yes('safety_money'), yes('mind_memory_change'));
export const ownAssessment: FormDefinition = {
  schema: 1, key: 'ecm_comprehensive_assessment', title: 'Comprehensive assessment', languages: ['en'],
  description: 'The agency’s whole-person assessment, asked as a conversation: home, health, daily life, mind, safety, strengths and goals.',
  pages, findings, saidHelp, areas: AREA_NAMES, contactTiers: tiers,
  alerts: [
    { key: 'hurt', always: true, when: yes('safety_afraid'), severity: 'critical', flag: 'safety_concern', notifySupervisor: true, message: `The member is afraid of somebody or is being hurt. ${REPORT} If it is a partner, offer a safety plan in private. National Domestic Violence Hotline: 1-800-799-7233.`,
      task: { subject: 'Assessment: follow up today on a member who is afraid or being hurt', priority: 'urgent', assignTo: 'author', type: 'follow_up' } },
    { key: 'money_taken', always: true, when: yes('safety_money'), severity: 'high', flag: 'safety_concern', notifySupervisor: true, message: `Somebody uses the member’s money without permission. ${REPORT}`, task: { subject: 'Assessment: follow up on money used without permission', priority: 'urgent', assignTo: 'author', type: 'follow_up' } },
    { key: 'place_unsafe', always: true, when: no('safety_home'), severity: 'high', flag: 'safety_concern', notifySupervisor: true, message: `The member does not feel safe where they live. ${REPORT}`, task: { subject: 'Assessment: follow up today on a member who does not feel safe at home', priority: 'urgent', assignTo: 'author', type: 'follow_up' } },
    { key: 'uninvited', always: true, when: all({ not: HOMELESS }, yes('safety_uninvited')), severity: 'high', flag: 'safety_concern', notifySupervisor: true, message: `Somebody stays in the member’s home without permission. ${REPORT}`, task: { subject: 'Assessment: follow up on somebody staying in the home without permission', priority: 'urgent', assignTo: 'author', type: 'follow_up' } },
    { key: 'other_ecm', when: has('services_other_programs', 'other_ecm'), severity: 'high', message: 'Another agency already gives this member ECM. Stop here, and ask the health plan about moving the member to this agency.', task: { subject: 'Assessment: ask the health plan about a member who has ECM with another agency', priority: 'high', assignTo: 'care_manager', type: 'follow_up' } },
    { key: 'icf_home', when: has('services_other_programs', 'icf_dd'), severity: 'high', message: 'Where the member lives may rule out ECM. Ask the health plan before going on.', task: { subject: 'Assessment: ask the health plan whether ECM is possible where the member lives', priority: 'high', assignTo: 'care_manager', type: 'follow_up' } },
    { key: 'other_program', when: any(has('services_other_programs', 'complex_case'), has('services_other_programs', 'county_tcm')), severity: 'moderate', message: 'The member is in another program that may overlap with ECM. Ask the health plan which one fits.', task: { subject: 'Assessment: ask the health plan about a program that may overlap with ECM', priority: 'high', assignTo: 'care_manager', type: 'follow_up' } },
    { key: 'pressured', always: true, when: yes('use_pressured'), severity: 'high', flag: 'safety_concern', notifySupervisor: true, message: 'Somebody gave, sold or pushed alcohol, vapes or drugs to a young person. The supervisor reviews this today.', task: { subject: 'Assessment: review with the supervisor who gave alcohol or drugs to a young person', priority: 'urgent', assignTo: 'supervisor', type: 'follow_up' } },
    { key: 'no_narcan', when: all(yes('use_overdose_safety.overdose_or_opioid_use'), no('use_overdose_safety.has_narcan')), severity: 'moderate', message: 'Overdose or opioid use, and no Narcan at home.', task: { subject: 'Assessment: get Narcan to the member', priority: 'high', assignTo: 'care_manager', type: 'follow_up' } },
    { key: 'baby_sleep', when: eq('house_safe_sleep', 'other'), severity: 'moderate', message: 'The baby does not sleep alone, on the back, in a crib or bassinet.', task: { subject: 'Assessment: go over safe sleep for the baby', priority: 'high', assignTo: 'care_manager', type: 'follow_up' } },
    { key: 'ltss', when: TIER_1, severity: 'moderate', flag: 'ltss_follow_up', message: 'An answer to the state’s first questions points to a need for long-term services. A follow-up assessment is needed to see if the member is eligible.', task: { subject: 'Assessment: arrange the follow-up assessment for long-term services', priority: 'high', assignTo: 'care_manager', type: 'follow_up' } },
    { key: 'falls', when: yes('falls_last_month'), severity: 'low', flag: 'fall_risk', message: 'A fall in the last month.' },
  ],
  // A question can disappear when the version is switched. What was answered stays on file, and warnings go on counting it.
  settings: { whoMayFill: ['staff'], requireSignature: true, layout: 'interview', keepHidden: true, clinicianSigns: true },
  source: { name: 'State questions on long-term services: DHCS PHM Policy Guide, Appendix 3', edition: 'July 2026' },
  license: { status: 'agency_owned' },
};
