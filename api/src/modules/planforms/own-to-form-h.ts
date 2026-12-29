// Which box of CenCal's assessment for members under 21 (Form H, English edition) takes which answer of our own assessment. Read by hand, box by box, against the printed words and the words a parent hears.
// The same rules as for adults (own-to-form-c.ts): copied only where the question means the same, OPEN where it means something else, offered where the app worked something out.
// The form prints some questions twice, for the member and for the representative: our one answer goes on the line of who answered (SPLIT).
import { pick, said, useOrNeed, yn, type Box, type Draft, type Fills, type Nothing, type Open, type Population, type Split, type Table } from './own-table.js';

export const sha256 = 'fcfd3e4ed4af8bc02cf949e0a8268650c1754bc2c8bbb3adcf22bab086c1046d';
const tick = (n: number): Box => `Check Box${n}|Yes`;

export const COPY: Fills[] = [
  yn('member_interpreter', 'Group1', 'Choice1', 'Choice2'), yn('rep_has', 'Group3', 'Choice2', 'Choice1'),
  pick('visit_answered_with', { member: tick(1181), mother: tick(1182), father: tick(1183), other_authorized_representative: tick(1184), foster_parent: tick(1185), grandparent: tick(1186), other: tick(1187) }),
  pick('visit_method', { in_person: 'Group4|Choice3', phone: 'Group4|Choice1', both: 'Group4|Choice2' }), pick('visit_type', { initial: 'Group5|Choice4', reassessment: 'Group5|Choice1' }), said('visit_date', 'Text1188'),
  pick('culture_has', { yes: tick(1219), no: tick(1220) }), said('culture_detail', 'Text1221'),
  yn('understand_forms', 'Group9', 'Choice2', 'Choice1'), pick('understand_reading', { always: 'Group11|Choice2', often: 'Group11|Choice1', sometimes: 'Group11|Choice3', occasionally: 'Group11|Choice4', never: 'Group11|Choice5' }),
  yn('hospital_last_30', 'Group12', 'Choice6', 'Choice1', tick(1223)), pick('hospital_stays_6_months', { '1_time': 'Group13|Choice2', '2_times': 'Group13|Choice1', '3_or_more_times': 'Group13|Choice3' }), said('hospital_reason', 'Text1224'),
  // The form counts in six and twelve months, and so does this question of ours.
  pick('health_last_doctor_about', { under_3_months: 'Group14|Choice4', months_3_to_6: 'Group14|Choice4', months_6_to_12: 'Group14|Choice1', over_a_year: 'Group14|Choice2' }),
  yn('checkups_immunizations', 'Group15', 'Choice3', 'Choice1'), said('checkups_last_physical', 'Text1225'), said('checkups_last_dental', 'Text1226'), said('checkups_last_eye', 'Text1227'),
  { ...pick('conditions_child', { autism: tick(1230), cancer: tick(1231), cerebral_palsy: tick(1232), cleft_palate_or_cleft_lip: tick(1233), congenital_deformity: tick(1234), diabetes: tick(1235), developmental_delay: tick(1236), kidney_disease_or_failure: tick(1237), ear_infections: tick(1240), epilepsy_or_seizures: tick(1241), hearing_loss: tick(1242), heart_defect: tick(1243), leukemia: tick(1244), born_early: tick(1245), breathing_condition_like_asthma: tick(1246), injury_with_lasting_effects: tick(1247), vision_loss: tick(1248), other: tick(1249) }, 'Text1250') },
  { q: 'conditions_child', boxes: { on_dialysis: [tick(1238), 'Group16|Choice2'] } }, said('conditions_dialysis_center', 'Text1239'), pick('conditions_ear_infections', { frequent: 'Group17|Choice3', recurrent: 'Group17|Choice1' }),
  yn('medicine_missed', 'Group18', 'Choice2', 'Choice1'), { ...said('medicine_why', 'Text1253'), words: ['cost', 'rides', 'forgetting', 'side_effects', 'confusing_directions', 'lost_or_stolen', 'nowhere_to_keep_it', 'pharmacy', 'other'] },
  pick('care_palliative', { no_fit: tick(1254), enrolled: tick(1255), needs_referral: tick(1256), declined: tick(1257) }), pick('care_private_duty_nursing', { no_fit: tick(1258), enrolled: tick(1259), needs_referral: tick(1260), declined: tick(1261) }),
  pick('mind_child_concerns', { adhd_or_add: tick(1263), ocd: tick(1264), eating_disorder: tick(1265), stress_or_feeling_overwhelmed: tick(1266), anxiety: tick(1267), substance_or_alcohol_misuse: tick(1268), bipolar_disorder: tick(1269), smokes_vapes_or_chews_tobacco: tick(1270), depression: tick(1271), intellectual_disability: tick(1272), other: tick(1273) }, 'Text1274'),
  yn('mind_hospital_6_months', 'Group19', 'Choice3', 'Choice1'), yn('use_cut_down', 'Group20', 'Choice2', 'Choice1'), yn('use_wants_to_talk', 'Group21', 'Choice3', 'Choice1'),
  yn('mind_memory_change', 'Group22', 'Choice2', 'Choice1'), yn('mind_memory_worry', 'Group23', 'Choice3', 'Choice1'),
  yn('safety_afraid', 'Group24', 'Choice2', 'Choice1'), said('safety_afraid_detail', 'Text1279'), yn('safety_money', 'Group25', 'Choice3', 'Choice1'), said('safety_money_detail', 'Text1280'), yn('safety_seat_belt', 'Group29', 'Choice3', 'Choice1'),
  yn('daily_activities.getting_dressed', 'Group32', 'Choice2', 'Choice1'), yn('daily_activities.taking_a_bath_or_shower', 'Group33', 'Choice3', 'Choice1'), yn('daily_activities.using_a_toilet', 'Group34', 'Choice2', 'Choice1'), yn('daily_activities.brushing_teeth_brushing_hair_shaving', 'Group35', 'Choice3', 'Choice1'),
  yn('daily_activities.eating', 'Group36', 'Choice2', 'Choice1'), yn('daily_activities.walking', 'Group37', 'Choice3', 'Choice1'), yn('daily_activities.going_up_stairs', 'Group38', 'Choice2', 'Choice1'), yn('daily_activities.getting_out_of_bed_or_a_chair', 'Group39', 'Choice3', 'Choice1'),
  said('daily_other', 'Text1283'), yn('daily_enough_help', 'Group40', 'Choice2', 'Choice1'), yn('daily_family_can_help', 'Group41', 'Choice3', 'Choice1'), yn('daily_others_worry', 'Group43', 'Choice3', 'Choice1'),
  yn('house_move_safely', 'Group44', 'Choice2', 'Choice1'), yn('house_has.good_lighting', 'Group45', 'Choice3', 'Choice1'), yn('house_has.good_heating', 'Group46', 'Choice2', 'Choice1'), yn('house_has.good_cooling', 'Group47', 'Choice3', 'Choice1'), yn('house_has.rails_for_any_stairs_or_ramps', 'Group48', 'Choice2', 'Choice1'),
  yn('house_has.hot_water', 'Group49', 'Choice3', 'Choice1'), yn('house_has.indoor_toilet', 'Group50', 'Choice2', 'Choice1'), yn('house_has.a_door_to_the_outside_that_locks', 'Group51', 'Choice3', 'Choice1'), yn('house_has.elevator', 'Group52', 'Choice2', 'Choice1'),
  yn('house_has.space_to_use_a_wheelchair', 'Group53', 'Choice3', 'Choice1'), yn('house_has.clear_ways_to_exit_home', 'Group54', 'Choice2', 'Choice1'), yn('house_has.stairs_to_get_into_your_home_or_stairs_inside_yo', 'Group55', 'Choice3', 'Choice1'),
  yn('falls_afraid', 'Group56', 'Choice2', 'Choice1'),
  ...['diabetic_supplies', 'urinary_catheter_supplies', 'tracheostomy_supplies', 'suction_machine', 'walker'].map((row, i) => useOrNeed(`equipment_child.${row}`, tick(1290 + i * 2), tick(1291 + i * 2))),
  ...['wheelchair', 'oxygen', 'nebulizer', 'tube_feeding', 'orthotic_foot_leg_or_knee_brace', 'hoyer_lift', 'shower_chair_or_transfer_bench', 'hospital_bed'].map((row, i) => useOrNeed(`equipment_child.${row}`, tick(1302 + i * 2), tick(1303 + i * 2))),
  pick('equipment_wheelchair_type', { manual: tick(1300), electric_or_scooter: tick(1301) }),
  pick('home_living', { alone: tick(1321), with_others: tick(1322), residential_treatment: tick(1323), homeless: tick(1324), pediatric_nursing_facility: tick(1325), protective_housing: tick(1326), foster_care: tick(1327), other: tick(1328) }, 'Text1329'),
  pick('home_staying_at', { motel: tick(1330), vehicle: tick(1331), shelter_or_with_a_friend: tick(1332) }), said('home_comment', 'Text1334'), yn('home_has_helper', 'Group59', 'Choice3', 'Choice1'), yn('home_waitlist', 'Group60', 'Choice2', 'Choice1'), pick('home_waitlist_where', { county: 'Group61|Choice3', city: 'Group61|Choice1', other: 'Group61|Choice2' }),
  said('money_income', 'Text1337'), pick('money_source', { job: tick(1338), ssi: tick(1339), ssdi: tick(1340) }), yn('money_runs_out', 'Group62', 'Choice4', 'Choice1'), yn('food_skipped', 'Group63', 'Choice2', 'Choice1'), pick('food_hungry', { often: 'Group64|Choice3', not_often: 'Group64|Choice1' }),
  pick('connect_lonely', { none: 'Group65|Choice2', less_5: 'Group65|Choice1', more_half: 'Group65|Choice3', most: 'Group65|Choice4' }),
  pick('connect_child_supports', { family_guardian_or_foster_parent: tick(1344), child_care_or_preschool: tick(1345), youth_education_or_leadership_program: tick(1346), peer_club: tick(1348), friends: tick(1349), church: tick(1350), team_sports: tick(1351), school_counseling: tick(1352), none: tick(1353), other: tick(1354) }, 'Text1355'),
  pick('legal_involved', { court_ordered_services: tick(1358), probation: tick(1359), daca_optional: tick(1360), parole: tick(1361), re_entry_program: tick(1362), immigration_optional: tick(1363), dui_or_restricted_license: tick(1364), adult_protective_services: tick(1365), child_welfare: tick(1366), other: tick(1367) }, 'Text1368'),
  pick('services_connected', { d_snp: tick(1374), hospice: tick(1375), fide_snp: tick(1376), pace: tick(1377), mssp: tick(1378), self_determination_program: tick(1379), assisted_living_waiver: tick(1380), california_community_transitions: tick(1381), hcba_waiver: tick(1382), medi_cal_waiver_program: tick(1383), respite: tick(1384), ihss: tick(1385), ccs: tick(1386), va: tick(1387), calfresh: tick(1388), wic: tick(1389), food_bank: tick(1390), non_medical_rides: tick(1391), independent_living_resource_center: tick(1392), treatment_or_counseling: tick(1393), subsidized_housing: tick(1394), county_specialty_mental_health: tick(1395), energy_help: tick(1396), free_government_phone: tick(1398), school_district_special_education: tick(1399), palliative_care: tick(1400), calaim_community_supports: tick(1401) }),
  said('goals_one_thing', 'Text1405'), said('goals_work_together', 'Text1406'),
];

const words = (q: string, part: number, member: [box: number, text: string], rep: [box: number, text: string], also?: string): Split => ({ q, asked: [tick(part)], member: { text: member[1], asked: [tick(member[0])], ...(also ? { also } : {}) }, rep: { text: rep[1], asked: [tick(rep[0])], ...(also ? { also } : {}) } });
const twice = (q: string, member: [box: number, group: string, yes: string], rep: [box: number, group: string, yes: string]): Split => ({ q, member: { boxes: { yes: [`${member[1]}|${member[2]}`], no: [`${member[1]}|Choice1`] }, asked: [tick(member[0])] }, rep: { boxes: { yes: [`${rep[1]}|${rep[2]}`], no: [`${rep[1]}|Choice1`] }, asked: [tick(rep[0])] } });
export const SPLIT: NonNullable<Table['SPLIT']> = {
  who: 'visit_answered_with', member: 'member', why: 'The form has a line for the member and one for the representative, and our assessment keeps one answer. Fill in the line of who said it.',
  list: [
    { q: 'strengths_purpose', asked: [tick(1196)], member: { boxes: { agree: ['Group6|Choice2'], disagree: ['Group6|Choice1'], dont_know: ['Group6|Choice3'] }, asked: [tick(1197)] }, rep: { boxes: { agree: ['Group7|Choice4'], disagree: ['Group7|Choice1'], dont_know: ['Group7|Choice2'] }, asked: [tick(1198)] } },
    words('strengths_good_at', 1199, [1200, 'Text1201'], [1202, 'Text1203']), words('strengths_coping', 1204, [1205, 'Text1206'], [1207, 'Text1208']), words('strengths_hard_times', 1209, [1210, 'Text1211'], [1212, 'Text1213']), words('strengths_improve', 1214, [1215, 'Text1216'], [1217, 'Text1218']),
    twice('care_advance_directive', [1370, 'Group66', 'Choice5'], [1371, 'Group67', 'Choice2']), twice('care_advance_info', [1372, 'Group68', 'Choice3'], [1373, 'Group69', 'Choice2']),
  ],
};
export const ONLY_IF: Table['ONLY_IF'] = { use_wants_to_talk: [['use_any', 'yes'], ['use_stopped_before', 'yes'], ['use_cut_down', 'yes']], medicine_why: [['medicine_missed', 'yes']] };
export const NO_BOX = ['none_of_these', 'neither', 'nothing_now', 'none'];

const NONE = ['none_of_these'];
export const NOTHING: Nothing[] = [
  { box: tick(1229), asked: [['conditions_child', NONE]], found: ['child_conditions'] }, { box: tick(1252), asked: [['medicine_missed', ['no']]], found: ['medications'] },
  { box: tick(1262), asked: [['mind_child_concerns', NONE], ['mind_hospital_6_months', ['no']], ['use_any', ['no']], ['use_tobacco', ['no']]], found: ['behavioral', 'substance'] },
  { box: tick(1276), asked: [['mind_memory_change', ['no']], ['mind_memory_worry', ['no']]], found: ['cognitive'] }, { box: tick(1278), asked: [['safety_afraid', ['no']], ['safety_money', ['no']], ['safety_car_seat', ['yes']], ['safety_seat_belt', ['yes']]], found: ['safety'] },
  { box: tick(1282), asked: [['daily_activities', ['no']], ['daily_enough_help', ['yes']], ['daily_family_can_help', ['yes']], ['daily_caregiver_strain', ['no', 'none']], ['daily_others_worry', ['no']]], blank: ['daily_other'] },
  // The form itself says to tick this one for a member who is unsheltered.
  { box: tick(1285), asked: [['house_move_safely', ['yes']]], found: ['home_unsafe', 'home_problems'], or: [['home_living', 'homeless'], ['home_staying_at', 'unsheltered']] },
  { box: tick(1287), asked: [['falls_afraid', ['no']], ['falls_last_month', ['no']]], found: ['falls', 'falls_often'], confirm: { about: 'Falls', why: 'The assessment asked about falling more than is usual for the age, the form about any fall.' } },
  { box: tick(1289), asked: [['equipment_child', ['neither']]], blank: ['equipment_other'] },
  { box: tick(1320), asked: [['home_living', ['alone', 'with_others']], ['home_eviction_risk', ['no']], ['home_waitlist', ['no']]], found: ['housing'], confirm: { about: 'Housing', why: 'No housing need was found.' } },
  { box: tick(1336), asked: [['money_runs_out', ['no']]], found: ['income'] }, { box: tick(1341), asked: [['food_skipped', ['no']], ['food_hungry', ['never']]], found: ['food'] }, { box: tick(1343), asked: [['connect_lonely', ['none']]], found: ['social'] }, { box: tick(1357), asked: [['legal_involved', NONE]], found: ['legal'] },
];

export const ABOUT: Record<string, string> = { daily_caregiver_strain: 'The caregiver has a hard time giving the help', home_staying_at: 'Homeless: streets', connect_child_supports: 'Supports', services_connected: 'Services', acuity_reasons: 'Reasons for how often to contact the member', summary_narrative: 'Summary' };
export const CONFIRM: Fills[] = [
  { ...yn('daily_caregiver_strain', 'Group42', 'Choice2', 'Choice1'), why: 'This is the parent’s own answer. The form asks what the member thinks.' }, { ...pick('home_staying_at', { unsheltered: tick(1333) }), why: 'The assessment says outside or unsheltered. The form says streets.' },
  // The form prints the name of one regional center; we ask only for “regional center”.
  pick('connect_child_supports', { regional_center: tick(1347) }), pick('services_connected', { regional_center: tick(1397) }),
  pick('acuity_reasons', { hospital_30: tick(1410), new_diagnosis: tick(1411), non_adherence: tick(1412), no_support: tick(1413), homeless: tick(1414), hospital_6: tick(1415), new_adherence: tick(1416), new_support: tick(1417), housed_6: tick(1418), housing_risk: tick(1419), no_hospital: tick(1420), adherence: tick(1421), strong_support: tick(1422), stable_housing: tick(1423) }),
  said('summary_narrative', 'Text1424'),
];
export const HOMELESS = { yes: 'Group2|Choice3', no: 'Group2|Choice1' };
export const OTHER_SERVICES = { box: tick(1402), text: 'Text1403' };
export const OTHER_EQUIPMENT = { q: 'equipment_other', text: 'Text1318' };
export const EMERGENCY = { q: 'member_emergency_contact', who: 'Text1171', relationship: 'Text1172' };
export const GOALS = { q: 'goals_top', rows: ['Text1407', 'Text1408', 'Text1409'] };
export const ASSESSOR = 'Text1425';
export const BY_AGE: NonNullable<Table['BY_AGE']> = [{ q: 'safety_car_seat', about: 'Car seat or seat belt', why: 'The assessment asked whether the child rides in the right seat or belt for their age.', rows: [{ below: 2, yes: 'Group26|Choice2', no: 'Group26|Choice1' }, { below: 8, yes: 'Group27|Choice3', no: 'Group27|Choice1' }, { yes: 'Group28|Choice2', no: 'Group28|Choice1' }] }];
export const ANY: NonNullable<Table['ANY']> = [{ q: 'daily_activities', about: 'Any help needed with daily activities', why: 'Worked out from the daily activities in the assessment.', yes: ['Group30|Choice2', 'Group31|Choice3'], no: ['Group30|Choice1', 'Group31|Choice1'] }];
export const UNPICKED: NonNullable<Table['UNPICKED']> = [{ q: 'conditions_child', has: 'kidney_disease_or_failure', without: 'on_dialysis', box: 'Group16|Choice1', about: 'Dialysis', why: 'Kidney disease was picked, dialysis was not.' }];

export const OPEN: Open[] = [
  { q: 'understand_medicines', boxes: ['Group8|Choice3', 'Group8|Choice1'], why: 'This was the answer to “wants help with medicines”, not “needs help”.' }, { q: 'understand_visits', boxes: ['Group10|Choice3', 'Group10|Choice1'], why: 'This was the answer to “wants help at visits”, not “needs help”.' },
  { q: 'falls_last_month', boxes: ['Group57|Choice3', 'Group57|Choice1'], why: 'Count any fall, also one that is usual for the age.' },
  { q: 'home_eviction_risk', boxes: ['Group58|Choice2', 'Group58|Choice1'], why: 'This was the answer to “worried about eviction”. The form asks about the risk.' }, { q: 'home_eviction_why', boxes: ['Text1335'], why: 'The form asks why the member is at risk for eviction.' },
];
export const POPULATIONS: Population[] = [
  { box: tick(1189), found: ['homeless', 'may_be_homeless'], picked: ['homeless_child'] }, { box: tick(1190), found: ['hospital_30', 'hospital_6'], picked: ['avoidable_utilization'] }, { box: tick(1191), found: ['mind_conditions', 'mind_hospital', 'mind_crisis', 'substances', 'overdose', 'detox'], picked: ['smi_sud_child'] },
  { box: tick(1192), found: ['reentry'], picked: ['justice_child'] }, { box: tick(1193), found: ['ccs_ends'], picked: ['ccs'] }, { box: tick(1194), found: ['foster'], picked: ['child_welfare'] }, { box: tick(1195), found: ['pregnant', 'after_pregnancy'], picked: ['birth_equity'] },
];
export const DRAFTS: Draft[] = [
  { box: 'Text1222', about: 'Health literacy', found: ['forms'] }, { box: 'Text1228', about: 'Checkups', found: ['checkup', 'no_doctor', 'vaccines', 'vaccine_help', 'health_poor', 'hospital_30', 'hospital_6', 'new_condition'] }, { box: 'Text1251', about: 'Physical health', rest: 'physical', areas: ['oral', 'medications', 'palliative', 'pregnancy'] },
  { box: 'Text1275', about: 'Behavioral health', areas: ['behavioral', 'substance'] }, { box: 'Text1277', about: 'Memory', areas: ['cognitive'] }, { box: 'Text1281', about: 'Safety', areas: ['safety'] }, { box: 'Text1284', about: 'Daily living', rest: 'functional', areas: ['caregiver'] }, { box: 'Text1286', about: 'Home safety', found: ['home_unsafe', 'home_problems'] },
  { box: 'Text1288', about: 'Falls', found: ['falls', 'falls_often'] }, { box: 'Text1319', about: 'Medical equipment', found: ['equipment'] }, { box: 'Text1342', about: 'Food, money and housing', rest: 'housing', areas: ['income', 'food', 'transportation'] }, { box: 'Text1356', about: 'Loneliness', areas: ['social'] },
  { box: 'Text1369', about: 'Legal', areas: ['legal'] }, { box: 'Text1404', about: 'Other services', areas: ['foster', 'school', 'development', 'adulthood'] },
];
/** Substance use, tobacco, safety and pregnancy: asked of the young person in private. A form that holds one of them stays closed to parents and helpers (given-alone.ts). */
export const ALONE = [tick(1195), tick(1268), tick(1270), 'Group20', 'Group21', 'Text1275', 'Group24', 'Text1279', 'Group25', 'Text1280', 'Text1281'].map((b) => b.split('|')[0]!);
