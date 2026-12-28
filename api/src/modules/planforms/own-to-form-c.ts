// Which box of CenCal's adult assessment (Form C, English edition) takes which answer of our own assessment. Read by hand, box by box, against the printed words.
// Only a box whose question means the same is here. A box that means something else stands in OPEN: staff answer it, with our answer beside it.
// What the app works out or drafts stands in CONFIRM, NOTHING and the drafts: it is offered, and is on no form until a person takes it.
// It belongs to one edition of the file (`sha256`). A new edition is read again before anything is filled in.

/** A box: its name, and for a tick box the choice on it (`Group599|Choice1`). */
type Box = string;
export type Fills = { q: string; /** The boxes for each answer. An answer that is not here has no box on the form. */ boxes?: Record<string, Box[]>; /** The line for the words of an answer. */ text?: string; /** The box “this was asked”: ticked only with a real answer. */ asked?: Box; /** Choices without a box whose words go on the line. */ words?: string[]; /** A second question of ours that the same box asks. */ also?: string };

const yn = (q: string, name: string, yes: string, no: string, asked?: Box): Fills => ({ q, boxes: { yes: [`${name}|${yes}`], no: [`${name}|${no}`] }, ...(asked ? { asked } : {}) });
const pick = (q: string, boxes: Record<string, Box | null>, text?: string, asked?: Box): Fills => ({ q, boxes: Object.fromEntries(Object.entries(boxes).map(([k, b]) => [k, b ? [b] : []])), ...(text ? { text } : {}), ...(asked ? { asked } : {}) });
const said = (q: string, text: string, asked?: Box): Fills => ({ q, text, ...(asked ? { asked } : {}) });
const useOrNeed = (q: string, use: Box, need: Box): Fills => ({ q, boxes: { use: [use], need: [need], both: [use, need], neither: [] } });

export const sha256 = '62098d88bedf6b94e368d6ba127ef0a8ed137cb1fa34d79116b32f08fa2fdb15';

/** Copied as it was answered. A question with rows is written `question.row`. */
export const COPY: Fills[] = [
  yn('member_interpreter', 'Group599', 'Choice1', 'Choice2'),
  pick('home_living', { alone: 'Check Box772|Yes', with_others: 'Check Box773|Yes', residential_treatment: 'Check Box774|Yes', board_and_care: 'Check Box775|Yes', assisted_living_or_nursing_home: 'Check Box776|Yes', protective_housing: 'Check Box777|Yes', homeless: 'Check Box778|Yes' }),
  pick('member_education', { less_than_high_school: 'Group601|Choice2', high_school_or_ged: 'Group601|Choice1', more_than_high_school: 'Group601|Choice3' }),
  yn('rep_has', 'Group602', 'Choice4', 'Choice1'),
  said('visit_date', 'Text613'),
  pick('visit_method', { in_person: 'Group603|Choice2', phone: 'Group603|Choice1', both: 'Group603|Choice3' }),
  pick('visit_type', { initial: 'Group604|Choice4', reassessment: 'Group604|Choice1' }),
  pick('strengths_purpose', { agree: 'Group605|Choice2', disagree: 'Group605|Choice1', dont_know: 'Group605|Choice3' }, undefined, 'Check Box621|Yes'),
  said('strengths_good_at', 'Text623', 'Check Box622|Yes'),
  // The form asks in one box what helps and what the member does for fun.
  { ...said('strengths_coping', 'Text628', 'Check Box626|Yes'), also: 'strengths_fun' },
  said('strengths_improve', 'Text630', 'Check Box629|Yes'),
  said('strengths_hard_times', 'Text632', 'Check Box631|Yes'),
  yn('culture_has', 'Group606', 'Choice4', 'Choice1'),
  said('culture_detail', 'Text633'),
  yn('understand_medicines', 'Group607', 'Choice2', 'Choice1'),
  yn('understand_forms', 'Group608', 'Choice3', 'Choice1'),
  yn('understand_visits', 'Group609', 'Choice2', 'Choice1'),
  pick('understand_reading', { always: 'Group610|Choice3', often: 'Group610|Choice1', sometimes: 'Group610|Choice2', occasionally: 'Group610|Choice4', never: 'Group610|Choice5' }),
  yn('hospital_last_30', 'Group611', 'Choice6', 'Choice1', 'Check Box635|Yes'),
  said('hospital_reason', 'Text636'),
  yn('checkups_done.physical_with_your_pcp', 'Group612', 'Choice2', 'Choice1'), // Physical with your PCP
  yn('checkups_done.blood_sugar_check', 'Group613', 'Choice3', 'Choice1'), // Blood sugar check
  yn('checkups_done.cholesterol_check', 'Group614', 'Choice2', 'Choice1'), // Cholesterol check
  yn('checkups_vaccines.covid', 'Group615', 'Choice3', 'Choice1'), // COVID
  yn('checkups_vaccines.flu', 'Group616', 'Choice2', 'Choice1'), // Flu
  yn('checkups_vaccines.shingles', 'Group617', 'Choice3', 'Choice1'), // Shingles
  yn('checkups_vaccines.pneumonia', 'Group618', 'Choice2', 'Choice1'), // Pneumonia
  yn('body_senses.vision', 'Group619', 'Choice3', 'Choice1'), // Vision
  yn('body_senses.hearing', 'Group620', 'Choice2', 'Choice1'), // Hearing
  yn('body_senses.dentures_that_dont_fit', 'Group621', 'Choice3', 'Choice1'), // Dentures that don't fit
  yn('body_senses.mouth_pain_or_tooth_decay', 'Group622', 'Choice2', 'Choice1'), // Mouth pain or tooth decay
  pick('conditions_brain_nerves', { alzheimers_dementia_or_memory_loss: 'Check Box647|Yes', stroke: 'Check Box648|Yes', seizures: 'Check Box649|Yes', parkinsons: 'Check Box650|Yes', chronic_pain: 'Check Box651|Yes', als: 'Check Box653|Yes', paralysis: 'Check Box654|Yes', traumatic_brain_injury: 'Check Box655|Yes', other: 'Check Box656|Yes' }, 'Text657'),
  pick('conditions_heart_lungs', { heart_failure: 'Check Box659|Yes', cystic_fibrosis: 'Check Box660|Yes', high_blood_pressure: 'Check Box661|Yes', asthma_copd_or_emphysema: 'Check Box662|Yes', other: 'Check Box663|Yes' }, 'Text664'),
  pick('equipment_breathing', { oxygen: 'Check Box666|Yes', nebulizer: 'Check Box667|Yes', tracheostomy: 'Check Box668|Yes', ventilator: 'Check Box669|Yes', cpap_or_bipap: 'Check Box670|Yes', other: 'Check Box671|Yes' }, 'Text672'),
  pick('conditions_hormones', { type_1_diabetes: 'Check Box674|Yes', type_2_diabetes: 'Check Box675|Yes', other: 'Check Box676|Yes' }, 'Text677'),
  pick('conditions_kidney_liver', { kidney_disease: 'Check Box680|Yes', dialysis: 'Check Box681|Yes', cirrhosis_or_hepatitis_b_or_c: 'Check Box682|Yes', other: 'Check Box683|Yes' }, 'Text684'),
  pick('equipment_tubes', { feeding_tube: 'Check Box686|Yes', ng_tube: 'Check Box687|Yes', peg_tube: 'Check Box688|Yes', foley_catheter: 'Check Box689|Yes', suprapubic_catheter: 'Check Box690|Yes', ostomy: 'Check Box691|Yes' }),
  pick('conditions_bones', { osteoarthritis: 'Check Box693|Yes', rheumatoid_arthritis: 'Check Box694|Yes', recent_fracture_or_amputation: 'Check Box695|Yes', other: 'Check Box697|Yes' }, 'Text698'),
  pick('conditions_wheelchair_bed', { no: 'Group623|Choice1' }),
  pick('conditions_more', { hiv_or_aids: 'Check Box700|Yes', organ_transplant_recent_or_waiting: 'Check Box701|Yes', high_risk_pregnancy: 'Check Box702|Yes', cancer: 'Check Box703|Yes', traumatic_brain_injury: 'Check Box704|Yes' }),
  yn('conditions_cancer_treatment', 'Group624', 'Choice2', 'Choice1'),
  yn('medicine_missed', 'Group625', 'Choice3', 'Choice1'),
  { ...said('medicine_why', 'Text707'), words: ['cost', 'rides', 'forgetting', 'side_effects', 'confusing_directions', 'lost_or_stolen', 'nowhere_to_keep_it', 'pharmacy', 'other'] },
  pick('care_palliative', { enrolled: 'Check Box708|Yes', no_fit: 'Check Box709|Yes', needs_referral: 'Check Box710|Yes', declined: 'Check Box711|Yes' }),
  pick('mind_diagnoses', { anxiety: 'Check Box714|Yes', ocd: 'Check Box715|Yes', bipolar_disorder: 'Check Box716|Yes', schizophrenia: 'Check Box717|Yes', depression: 'Check Box718|Yes', adhd: 'Check Box719|Yes', ptsd: 'Check Box720|Yes', intellectual_disability: 'Check Box721|Yes', autism: 'Check Box722|Yes', other: 'Check Box723|Yes' }, 'Text724'),
  yn('mind_hospital_6_months', 'Group626', 'Choice2', 'Choice1'),
  yn('use_any', 'Group627', 'Choice3', 'Choice1'),
  yn('use_harm', 'Group628', 'Choice2', 'Choice1'),
  yn('use_stopped_before', 'Group629', 'Choice3', 'Choice1'),
  said('use_which', 'Text727'),
  yn('use_tobacco', 'Group630', 'Choice2', 'Choice1'),
  yn('use_cut_down', 'Group631', 'Choice3', 'Choice1'),
  yn('use_wants_to_talk', 'Group632', 'Choice2', 'Choice1'),
  yn('mind_memory_change', 'Group633', 'Choice4', 'Choice1'),
  yn('mind_memory_worry', 'Group634', 'Choice2', 'Choice1'),
  yn('safety_afraid', 'Group635', 'Choice3', 'Choice1'),
  said('safety_afraid_detail', 'Text732'),
  yn('safety_money', 'Group636', 'Choice2', 'Choice1'),
  said('safety_money_detail', 'Text733'),
  yn('daily_activities.taking_a_bath_or_shower', 'Group637', 'Choice3', 'Choice1'), // Taking a Bath or Shower
  yn('daily_activities.using_a_toilet', 'Group638', 'Choice2', 'Choice1'), // Using a Toilet
  yn('daily_activities.getting_dressed', 'Group639', 'Choice3', 'Choice1'), // Getting Dressed
  yn('daily_activities.brushing_teeth_brushing_hair_shaving', 'Group640', 'Choice2', 'Choice1'), // Brushing Teeth, Brushing Hair, Shaving
  yn('daily_activities.walking', 'Group641', 'Choice3', 'Choice1'), // Walking
  yn('daily_activities.getting_out_of_bed_or_a_chair', 'Group642', 'Choice2', 'Choice1'), // Getting out of Bed or a Chair
  yn('daily_activities.going_up_stairs', 'Group643', 'Choice3', 'Choice1'), // Going Up Stairs
  yn('daily_activities.eating', 'Group644', 'Choice2', 'Choice1'), // Eating
  yn('daily_activities.making_meals_or_cooking', 'Group645', 'Choice3', 'Choice1'), // Making Meals or Cooking
  yn('daily_activities.shopping_and_getting_food', 'Group646', 'Choice2', 'Choice1'), // Shopping and Getting Food
  yn('daily_activities.writing_checks_or_keeping_track_of_money', 'Group647', 'Choice3', 'Choice1'), // Writing Checks or Keeping Track of Money
  yn('daily_activities.keeping_track_of_appointments', 'Group648', 'Choice2', 'Choice1'), // Keeping Track of Appointments
  yn('daily_activities.using_the_phone', 'Group649', 'Choice3', 'Choice1'), // Using the Phone
  yn('daily_activities.doing_housework_or_yard_work', 'Group650', 'Choice2', 'Choice1'), // Doing Housework or Yard Work
  yn('daily_activities.washing_dishes_or_laundry', 'Group651', 'Choice3', 'Choice1'), // Washing Dishes or Laundry
  yn('daily_activities.going_out_to_visit_family_or_friends', 'Group652', 'Choice2', 'Choice1'), // Going out to Visit Family or Friends
  yn('daily_activities.getting_a_ride_to_the_doctor_or_to_see_your_frie', 'Group653', 'Choice3', 'Choice1'), // Getting a Ride to the Doctor or to See your Friends
  said('daily_other', 'Text735'),
  yn('daily_enough_help', 'Group654', 'Choice2', 'Choice1'),
  yn('daily_family_can_help', 'Group655', 'Choice3', 'Choice1'),
  yn('daily_caregiver_strain', 'Group656', 'Choice2', 'Choice1'),
  yn('daily_others_worry', 'Group657', 'Choice3', 'Choice1'),
  yn('house_move_safely', 'Group658', 'Choice2', 'Choice1'),
  yn('house_has.good_lighting', 'Group659', 'Choice3', 'Choice1'), // Good Lighting
  yn('house_has.good_heating', 'Group660', 'Choice2', 'Choice1'), // Good Heating
  yn('house_has.good_cooling', 'Group661', 'Choice3', 'Choice1'), // Good Cooling
  yn('house_has.rails_for_any_stairs_or_ramps', 'Group662', 'Choice2', 'Choice1'), // Rails for any Stairs or Ramps
  yn('house_has.hot_water', 'Group663', 'Choice3', 'Choice1'), // Hot Water
  yn('house_has.indoor_toilet', 'Group664', 'Choice2', 'Choice1'), // Indoor Toilet
  yn('house_has.a_door_to_the_outside_that_locks', 'Group665', 'Choice3', 'Choice1'), // A door to the outside that locks
  yn('house_has.elevator', 'Group666', 'Choice2', 'Choice1'), // Elevator
  yn('house_has.space_to_use_a_wheelchair', 'Group667', 'Choice3', 'Choice1'), // Space to use a wheelchair
  yn('house_has.clear_ways_to_exit_home', 'Group668', 'Choice2', 'Choice1'), // Clear Ways to Exit Home
  yn('house_has.stairs_to_get_into_your_home_or_stairs_inside_yo', 'Group669', 'Choice3', 'Choice1'), // Stairs to get into your home or stairs inside your home
  yn('falls_afraid', 'Group670', 'Choice2', 'Choice1'),
  yn('falls_last_month', 'Group671', 'Choice3', 'Choice1'),
  useOrNeed('equipment_everyday.glasses', 'Check Box742|Yes', 'Check Box743|Yes'),
  useOrNeed('equipment_everyday.walker', 'Check Box744|Yes', 'Check Box745|Yes'),
  useOrNeed('equipment_everyday.grab_bars', 'Check Box746|Yes', 'Check Box747|Yes'),
  useOrNeed('equipment_everyday.raised_toilet_seat_or_chair', 'Check Box748|Yes', 'Check Box749|Yes'),
  useOrNeed('equipment_everyday.urinary_catheters', 'Check Box750|Yes', 'Check Box751|Yes'),
  useOrNeed('equipment_everyday.cane', 'Check Box752|Yes', 'Check Box753|Yes'),
  useOrNeed('equipment_everyday.lift_device', 'Check Box754|Yes', 'Check Box755|Yes'),
  useOrNeed('equipment_everyday.shower_chair', 'Check Box756|Yes', 'Check Box757|Yes'),
  useOrNeed('equipment_everyday.incontinence_supplies', 'Check Box758|Yes', 'Check Box759|Yes'),
  useOrNeed('equipment_everyday.hearing_aids', 'Check Box760|Yes', 'Check Box761|Yes'),
  useOrNeed('equipment_everyday.wheelchair', 'Check Box762|Yes', 'Check Box763|Yes'),
  useOrNeed('equipment_everyday.hospital_bed', 'Check Box764|Yes', 'Check Box765|Yes'),
  useOrNeed('equipment_everyday.power_chair', 'Check Box766|Yes', 'Check Box767|Yes'),
  pick('home_staying_at', { recuperative_care: 'Check Box779|Yes', motel: 'Check Box780|Yes', vehicle: 'Check Box781|Yes', shelter_or_with_a_friend: 'Check Box782|Yes', unsheltered: 'Check Box783|Yes' }),
  said('home_comment', 'Text784'),
  yn('home_has_helper', 'Group673', 'Choice3', 'Choice1'),
  yn('home_waitlist', 'Group674', 'Choice2', 'Choice1'),
  pick('home_waitlist_where', { county: 'Group675|Choice3', city: 'Group675|Choice1', other: 'Group675|Choice2' }, 'Text786'),
  said('money_income', 'Text790'),
  { ...pick('money_source', { job: 'Check Box792|Yes', ssi: 'Check Box793|Yes', ssdi: 'Check Box794|Yes', other: null }, 'Text791'), words: ['none'] },
  yn('money_runs_out', 'Group676', 'Choice4', 'Choice1'),
  yn('food_skipped', 'Group677', 'Choice2', 'Choice1'),
  pick('food_hungry', { often: 'Group678|Choice3', not_often: 'Group678|Choice1' }),
  yn('food_ate_less', 'Group679', 'Choice2', 'Choice1'),
  pick('connect_lonely', { none: 'Check Box798|Yes', less_5: 'Check Box799|Yes', more_half: 'Check Box800|Yes', most: 'Check Box801|Yes' }),
  pick('connect_supports', { family: 'Check Box803|Yes', adult_day_care: 'Check Box804|Yes', friendship_line: 'Check Box805|Yes', friendly_visitor: 'Check Box807|Yes', caregiver: 'Check Box808|Yes', faith_community: 'Check Box809|Yes', group_meals: 'Check Box810|Yes', support_group: 'Check Box811|Yes', none: 'Check Box812|Yes', other: 'Check Box813|Yes' }, 'Text814'),
  pick('legal_involved', { court_ordered_services: 'Check Box816|Yes', probation: 'Check Box817|Yes', parole: 'Check Box818|Yes', re_entry_program: 'Check Box819|Yes', daca_optional: 'Check Box820|Yes', immigration_optional: 'Check Box821|Yes', dui_or_restricted_license: 'Check Box822|Yes', child_welfare: 'Check Box823|Yes', adult_protective_services: 'Check Box824|Yes', other: 'Check Box825|Yes' }, 'Text826'),
  yn('care_advance_directive', 'Group680', 'Choice3', 'Choice1'),
  yn('care_advance_info', 'Group681', 'Choice2', 'Choice1'),
  pick('services_connected', { d_snp: 'Check Box827|Yes', hospice: 'Check Box828|Yes', fide_snp: 'Check Box829|Yes', pace: 'Check Box830|Yes', mssp: 'Check Box831|Yes', self_determination_program: 'Check Box832|Yes', assisted_living_waiver: 'Check Box833|Yes', california_community_transitions: 'Check Box834|Yes', hcba_waiver: 'Check Box835|Yes', medi_cal_waiver_program: 'Check Box836|Yes', respite: 'Check Box837|Yes', meals_on_wheels: 'Check Box838|Yes', ihss: 'Check Box839|Yes', va: 'Check Box840|Yes', ccs: 'Check Box841|Yes', cbas: 'Check Box842|Yes', calfresh: 'Check Box843|Yes', county_specialty_mental_health: 'Check Box844|Yes', calaim_community_supports: 'Check Box845|Yes', non_medical_rides: 'Check Box846|Yes', subsidized_housing: 'Check Box847|Yes', independent_living_resource_center: 'Check Box848|Yes', energy_help: 'Check Box849|Yes', free_government_phone: 'Check Box850|Yes' }),
  said('goals_one_thing', 'Text855'), said('goals_work_together', 'Text856'),
];
/** Asked for more reasons than the form has: copied only when one of these was the reason. We ask about talking to someone also because of tobacco, and what gets in the way also when medicines are hard to get. */
export const ONLY_IF: Record<string, Array<[question: string, answer: string]>> = { use_wants_to_talk: [['use_any', 'yes'], ['use_harm', 'yes'], ['use_stopped_before', 'yes'], ['use_cut_down', 'yes']], medicine_why: [['medicine_missed', 'yes']] };
/** Answers that need no box: nothing is missing when one of them was given. */
export const NO_BOX = ['none_of_these', 'neither', 'nothing_now', 'none'];

/** “No Concerns Noted”: only when every question of the part that applies was answered, with one of these answers, and nothing in `found` (an area or a finding) speaks against it. */
export interface Nothing { box: Box; asked: Array<[question: string, fine: string[]]>; found?: string[]; /** Must be empty. */ blank?: string[]; /** Or this alone is enough. */ or?: Array<[question: string, answer: string]>; /** Part of it means something else on the form: a person confirms. */ confirm?: true }
const NONE = ['none_of_these'];
export const NOTHING: Nothing[] = [
  { box: 'Check Box646|Yes', asked: [['conditions_brain_nerves', NONE]] }, { box: 'Check Box658|Yes', asked: [['conditions_heart_lungs', NONE]] }, { box: 'Check Box665|Yes', asked: [['equipment_breathing', NONE]] }, { box: 'Check Box673|Yes', asked: [['conditions_hormones', NONE]] },
  { box: 'Check Box679|Yes', asked: [['conditions_kidney_liver', NONE]] }, { box: 'Check Box685|Yes', asked: [['equipment_tubes', NONE]] }, { box: 'Check Box692|Yes', asked: [['conditions_bones', NONE], ['conditions_wheelchair_bed', ['no']]] }, { box: 'Check Box699|Yes', asked: [['conditions_more', NONE]] },
  { box: 'Check Box706|Yes', asked: [['medicine_missed', ['no']]], found: ['medications'] },
  { box: 'Check Box713|Yes', asked: [['mind_diagnoses', NONE], ['mind_hospital_6_months', ['no']]], found: ['behavioral'] },
  { box: 'Check Box726|Yes', asked: [['use_any', ['no']], ['use_harm', ['no']], ['use_stopped_before', ['no']], ['use_tobacco', ['no']], ['use_cut_down', ['no']]], found: ['substance'] },
  { box: 'Group632|Choice3', asked: [['use_any', ['no']], ['use_harm', ['no']], ['use_stopped_before', ['no']], ['use_tobacco', ['no']], ['use_cut_down', ['no']]], found: ['substance'], blank: ['use_wants_to_talk'] },
  { box: 'Check Box729|Yes', asked: [['mind_memory_change', ['no']], ['mind_memory_worry', ['no']]], found: ['cognitive'] },
  { box: 'Check Box731|Yes', asked: [['safety_afraid', ['no']], ['safety_money', ['no']]], found: ['safety'] },
  { box: 'Check Box734|Yes', asked: [['daily_activities', ['no']], ['daily_enough_help', ['yes']], ['daily_family_can_help', ['yes']], ['daily_caregiver_strain', ['no', 'none']], ['daily_others_worry', ['no']]], blank: ['daily_other'] },
  // The form itself says to tick this one for a member who is unsheltered.
  { box: 'Check Box737|Yes', asked: [['house_move_safely', ['yes']]], found: ['home_unsafe', 'home_problems'], or: [['home_living', 'homeless'], ['home_staying_at', 'unsheltered']] },
  { box: 'Check Box739|Yes', asked: [['falls_afraid', ['no']], ['falls_last_month', ['no']]], found: ['falls', 'falls_often'] },
  { box: 'Check Box741|Yes', asked: [['equipment_everyday', ['neither']]], blank: ['equipment_other'] },
  { box: 'Check Box771|Yes', asked: [['home_living', ['alone', 'with_others']], ['home_eviction_risk', ['no']], ['home_waitlist', ['no']]], found: ['housing'], confirm: true },
  { box: 'Check Box787|Yes', asked: [['money_runs_out', ['no']]], found: ['income'] },
  { box: 'Check Box795|Yes', asked: [['food_skipped', ['no']], ['food_hungry', ['never']], ['food_ate_less', ['no']]], found: ['food'] },
  { box: 'Check Box797|Yes', asked: [['connect_lonely', ['none']]], found: ['social'] },
  { box: 'Check Box815|Yes', asked: [['legal_involved', NONE]], found: ['legal'] },
];

/** What an offer is about, where our own question is not the best name for it. */
export const ABOUT: Record<string, string> = { checkups_screenings_due: 'Screenings to ask the doctor about', body_other: 'Eyes, ears and mouth: other', connect_supports: 'Supports', services_connected: 'Services', acuity_reasons: 'Reasons for how often to contact the member', summary_narrative: 'Summary' };
/** Answers that a person confirms before they count: what staff or the app judged, and what comes close to the printed words. */
export const CONFIRM: Fills[] = [
  pick('checkups_screenings_due', { colorectal_50: 'Check Box637|Yes', breast_40: 'Check Box638|Yes', bone_density_65: 'Check Box639|Yes', cervical_25: 'Check Box640|Yes', prostate_50: 'Check Box641|Yes', tuberculosis: 'Check Box642|Yes', none: null }),
  said('body_other', 'Text644'),
  // The form prints the name of one regional center; we ask only for “regional center”.
  pick('connect_supports', { regional_center: 'Check Box806|Yes' }), pick('services_connected', { regional_center: 'Check Box851|Yes' }),
  pick('acuity_reasons', { hospital_30: 'Check Box860|Yes', new_diagnosis: 'Check Box861|Yes', non_adherence: 'Check Box862|Yes', no_support: 'Check Box863|Yes', homeless: 'Check Box864|Yes', hospital_6: 'Check Box865|Yes', new_adherence: 'Check Box866|Yes', new_support: 'Check Box867|Yes', housed_6: 'Check Box868|Yes', housing_risk: 'Check Box869|Yes', no_hospital: 'Check Box870|Yes', adherence: 'Check Box871|Yes', strong_support: 'Check Box872|Yes', stable_housing: 'Check Box873|Yes' }),
  said('summary_narrative', 'Text874'),
];
/** Homeless, yes or no: from where the member lives. Where it is not clear, a person decides. */
export const HOMELESS = { yes: 'Group600|Choice3', no: 'Group600|Choice1' };
/** Services the form does not print go on its line “Other”. */
export const OTHER_SERVICES = { box: 'Check Box852|Yes', text: 'Text853' };
export const OTHER_EQUIPMENT = { q: 'equipment_other', box: 'Check Box768|Yes', text: 'Text769' };
export const EMERGENCY = { q: 'member_emergency_contact', who: 'Text601', relationship: 'Text602' };
export const GOALS = { q: 'goals_top', rows: ['Text857', 'Text858', 'Text859'] };
export const ASSESSOR = 'Text875';

/** Printed questions that mean something else than ours: staff answer them, with our answer beside them. `unless`: our answer that does mean the same, and is copied. */
export const OPEN: Array<{ q: string; boxes: Box[]; why: string; only?: string[]; unless?: string[] }> = [
  { q: 'home_eviction_risk', boxes: ['Group672|Choice2', 'Group672|Choice1'], why: 'The form asks whether the member is at risk for eviction. We ask whether they are worried about it.' },
  { q: 'home_eviction_why', boxes: ['Text785'], why: 'The form asks why the member is at risk for eviction.' },
  { q: 'conditions_wheelchair_bed', boxes: ['Group623|Choice3', 'Check Box696|Yes'], unless: ['no'], why: 'The form asks whether the member is wheelchair or bedbound. We ask whether they use a wheelchair or spend most of the time in bed.' },
  { q: 'conditions_brain_nerves', boxes: ['Check Box652|Yes'], only: ['muscular_dystrophy_or_ms'], why: 'The form prints “Muscular Dystrophy (MS)”, which are two illnesses. Check which one is meant.' },
];
/** The populations of focus: only a person ticks these. The answers that speak for one stand beside it (findings of the assessment). */
export const POPULATIONS: Array<{ box: Box; found: string[]; picked: string[] }> = [
  { box: 'Check Box614|Yes', found: ['homeless', 'may_be_homeless'], picked: ['homeless_adult'] }, { box: 'Check Box615|Yes', found: ['hospital_30', 'hospital_6'], picked: ['avoidable_utilization'] }, { box: 'Check Box616|Yes', found: ['mind_conditions', 'mind_hospital', 'mind_crisis', 'substances', 'overdose', 'detox'], picked: ['smi_sud_adult'] },
  { box: 'Check Box617|Yes', found: ['reentry'], picked: ['justice_adult'] }, { box: 'Check Box618|Yes', found: ['activities', 'more_help'], picked: ['ltc_risk'] }, { box: 'Check Box619|Yes', found: ['facility'], picked: ['nf_transition'] }, { box: 'Check Box620|Yes', found: ['pregnant', 'after_pregnancy'], picked: ['birth_equity'] },
];

/** “Coordination of Care Needs and Referrals”: the next steps that were agreed. `areas` take all of an area; `found` only the steps that belong to these findings; `rest`, what is left of an area that several boxes share. */
export interface Draft { box: string; about: string; areas?: string[]; found?: string[]; rest?: string }
export const DRAFTS: Draft[] = [
  { box: 'Text634', about: 'Health literacy', found: ['forms'] }, { box: 'Text643', about: 'Preventive care', found: ['checkup', 'no_doctor', 'vaccines', 'vaccine_help', 'health_poor', 'hospital_30', 'hospital_6', 'new_condition'] }, { box: 'Text645', about: 'Eyes, ears and mouth', found: ['senses'], areas: ['oral'] },
  { box: 'Text678', about: 'Physical health', rest: 'physical' }, { box: 'Text705', about: 'Other conditions', found: ['conditions_more'], areas: ['pregnancy'] }, { box: 'Text712', about: 'Medicines and palliative care', areas: ['medications', 'palliative'] }, { box: 'Text725', about: 'Behavioral health', areas: ['behavioral'] }, { box: 'Text728', about: 'Substance use', areas: ['substance'] }, { box: 'Text730', about: 'Memory', areas: ['cognitive'] },
  { box: 'Text736', about: 'Daily living', rest: 'functional', areas: ['caregiver'] }, { box: 'Text738', about: 'Home safety', found: ['home_unsafe', 'home_problems'] }, { box: 'Text740', about: 'Falls', found: ['falls', 'falls_often'] }, { box: 'Text770', about: 'Medical equipment', found: ['equipment'] },
  { box: 'Text796', about: 'Housing, money and food', rest: 'housing', areas: ['income', 'food', 'transportation'] }, { box: 'Text802', about: 'Loneliness', areas: ['social'] }, { box: 'Text854', about: 'Legal and other services', areas: ['legal'] },
];
