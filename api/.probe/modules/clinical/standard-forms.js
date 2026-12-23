const long = (key, label, extra = {}) => ({ key, label, type: 'long_text', ...extra });
const yn = (key, label, extra = {}) => ({ key, label, type: 'yes_no', ...extra });
const pick = (key, label, options, extra = {}) => ({ key, label, type: 'single_choice', options: options.map((o) => ({ value: o.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''), label: o })), ...extra });
const many = (key, label, options, extra = {}) => ({ ...pick(key, label, options, extra), type: 'multi_choice' });
const yesTo = (field) => ({ field, op: 'eq', value: 'yes' });
function template(key, title, description, fields) {
    return {
        schema: 1, key, title, description, languages: ['en'],
        pages: [{ key: 'p1', sections: [{ key: 'body', fields }] }],
        settings: { whoMayFill: ['staff'] }, license: { status: 'agency_owned' },
    };
}
const riskFields = [
    pick('risk_level', 'Risk today', ['None identified', 'Low', 'Moderate', 'High']),
    long('risk_detail', 'Risk details and what was done', { requiredIf: { field: 'risk_level', op: 'in', value: ['moderate', 'high'] } }),
];
const slug = (label) => label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
// The systems and body areas of the E/M documentation guidelines.
const systems = ['Constitutional', 'Eyes', 'Ears, nose, mouth, and throat', 'Cardiovascular', 'Respiratory', 'Gastrointestinal', 'Genitourinary', 'Musculoskeletal', 'Skin', 'Neurological', 'Psychiatric', 'Endocrine', 'Hematologic and lymphatic', 'Allergic and immunologic'];
const examAreas = ['General appearance', 'Eyes', 'Ears, nose, mouth, and throat', 'Neck', 'Cardiovascular', 'Respiratory', 'Abdomen', 'Genitourinary', 'Musculoskeletal', 'Skin', 'Neurological', 'Psychiatric', 'Lymph nodes'];
const mentalStatus = [
    many('mse_appearance', 'Appearance', ['Well groomed', 'Disheveled', 'Dressed for the weather', 'Other']), many('mse_behavior', 'Behavior', ['Cooperative', 'Guarded', 'Agitated', 'Withdrawn', 'Slowed', 'Other']), many('mse_speech', 'Speech', ['Normal rate and volume', 'Pressured', 'Slow', 'Soft', 'Loud', 'Other']),
    long('mse_mood', 'Mood', { help: 'In the member’s own words.' }), many('mse_affect', 'Affect', ['Full range', 'Constricted', 'Blunted', 'Flat', 'Labile', 'Other']), many('mse_thought_process', 'Thought process', ['Linear', 'Circumstantial', 'Tangential', 'Disorganized', 'Other']),
    many('mse_thought_content', 'Thought content', ['No delusions noted', 'Delusions', 'Obsessions', 'Paranoia', 'Suicidal thoughts', 'Homicidal thoughts', 'Other']), many('mse_perception', 'Perception', ['No hallucinations noted', 'Auditory hallucinations', 'Visual hallucinations', 'Other']),
    many('mse_orientation', 'Oriented to', ['Person', 'Place', 'Time', 'Situation']), pick('mse_memory', 'Memory and attention', ['Intact', 'Impaired', 'Not assessed']), pick('mse_insight', 'Insight', ['Good', 'Fair', 'Poor']), pick('mse_judgment', 'Judgment', ['Good', 'Fair', 'Poor']), long('mse_detail', 'Mental status details'),
];
export const noteTemplates = [
    { category: 'note_template', definition: template('note_soap', 'SOAP note', 'Subjective, Objective, Assessment, Plan.', [
            long('subjective', 'Subjective: what the member said', { required: true }), long('objective', 'Objective: what you saw and measured', { required: true }),
            long('assessment', 'Assessment: what it means', { required: true }), long('plan', 'Plan: what happens next', { required: true }),
        ]) },
    { category: 'note_template', definition: template('note_dap', 'DAP note', 'Data, Assessment, Plan.', [
            long('data', 'Data: what was said and seen', { required: true }), long('assessment', 'Assessment: what it means', { required: true }), long('plan', 'Plan: what happens next', { required: true }),
        ]) },
    { category: 'note_template', definition: template('note_birp', 'BIRP note', 'Behavior, Intervention, Response, Plan.', [
            long('behavior', 'Behavior: how the member presented', { required: true }), long('intervention', 'Intervention: what you did', { required: true }),
            long('response', 'Response: how the member responded', { required: true }), long('plan', 'Plan: what happens next', { required: true }),
        ]) },
    { category: 'note_template', definition: template('note_progress', 'Progress note', 'A narrative note on progress toward the care plan.', [
            long('purpose', 'Purpose of the contact', { required: true }), long('narrative', 'What happened', { required: true }),
            long('progress', 'Progress toward goals'), long('barriers', 'Barriers'), ...riskFields, long('plan', 'Next steps', { required: true }),
        ]) },
    { category: 'note_template', definition: template('note_medical_visit', 'Medical visit note', 'Chief complaint, history of present illness, review of systems, exam, assessment and plan.', [
            long('chief_complaint', 'Chief complaint', { required: true, help: 'In the member’s own words.' }), long('hpi', 'History of present illness', { required: true, help: 'Location, quality, severity, duration, timing, context, what makes it better or worse, and other symptoms.' }),
            { key: 'ros', label: 'Review of systems', type: 'matrix', options: [{ value: 'not_asked', label: 'Not asked' }, { value: 'denies', label: 'Denies symptoms' }, { value: 'symptoms', label: 'Has symptoms' }], rows: systems.map((label) => ({ key: slug(label), label })) },
            long('ros_detail', 'Symptoms reported'),
            { key: 'exam', label: 'Physical exam', type: 'matrix', options: [{ value: 'not_examined', label: 'Not examined' }, { value: 'normal', label: 'Normal' }, { value: 'abnormal', label: 'Abnormal' }], rows: examAreas.map((label) => ({ key: slug(label), label })) },
            long('exam_detail', 'Abnormal findings'), long('results_reviewed', 'Results and records reviewed'), long('assessment', 'Assessment', { required: true }), long('plan', 'Plan', { required: true }), long('follow_up', 'Follow-up'),
        ]) },
    { category: 'note_template', definition: template('note_psychiatric_visit', 'Psychiatric visit note', 'Interval history, mental status exam, risk, assessment and plan.', [
            long('chief_complaint', 'Chief complaint', { required: true }), long('interval_history', 'Interval history', { required: true }), long('medication_response', 'Response to medications and side effects'), ...mentalStatus, ...riskFields.map((f) => (f.key === 'risk_level' ? { ...f, required: true } : f)),
            long('assessment', 'Assessment', { required: true }), long('plan', 'Plan', { required: true }), long('follow_up', 'Follow-up'),
        ]) },
    { category: 'note_template', noteTypes: ['outreach'], definition: template('note_outreach', 'Outreach note', 'An attempt to reach or engage a member.', [
            pick('result', 'Result', ['Reached the member', 'Reached a family member or helper', 'Left a message', 'No answer', 'Wrong or disconnected number', 'Not at the address', 'Declined to talk'], { required: true }),
            long('what_happened', 'What happened', { required: true }), long('information_given', 'Information given about the program'),
            pick('interest', 'Member’s interest', ['Wants to enroll', 'Wants time to think', 'Not interested', 'Not discussed']), long('plan', 'Next attempt or next step', { required: true }),
        ]) },
    { category: 'note_template', noteTypes: ['care_coordination'], definition: template('note_care_coordination', 'Care coordination note', 'Work with providers and services on the member’s behalf.', [
            long('who', 'Who you worked with (name, organization, role)', { required: true }), long('purpose', 'Purpose', { required: true }),
            long('information_shared', 'Information shared and the basis for sharing', { help: 'Run the sharing check before sharing sensitive information.' }),
            long('outcome', 'Outcome', { required: true }), long('plan', 'Follow-up needed and by whom', { required: true }),
        ]) },
    { category: 'note_template', noteTypes: ['group_session'], definition: {
            ...template('note_group', 'Group note', 'One session: a shared part for the whole group and a part for each person.', []),
            pages: [{ key: 'p1', sections: [
                        { key: 'shared', title: 'The group (same on every note)', fields: [
                                long('group_topic', 'Topic and purpose', { required: true }), long('group_activities', 'What the group did', { required: true }), { key: 'group_size', label: 'People present', type: 'number', validation: { min: 1, max: 200, integer: true } },
                            ] },
                        { key: 'individual', title: 'This person', fields: [
                                pick('participation', 'Participation', ['Active', 'Moderate', 'Minimal', 'Disruptive', 'Left early']), long('individual_response', 'This person’s participation and response', { required: true }),
                                long('individual_progress', 'Progress toward this person’s goals'), ...riskFields, long('plan', 'Next steps for this person'),
                            ] },
                    ] }],
        } },
    { category: 'note_template', noteTypes: ['crisis'], definition: template('note_crisis', 'Crisis note', 'A crisis contact, the risk seen and what was done.', [
            long('presenting', 'What happened and how you learned of it', { required: true }),
            many('risks', 'Risks present', ['Thoughts of suicide', 'Self-harm', 'Thoughts of harming others', 'Unable to care for self', 'Substance intoxication or withdrawal', 'Abuse or neglect', 'Medical emergency', 'Loss of housing', 'None of these'], { required: true }),
            pick('risk_level', 'Risk level', ['Low', 'Moderate', 'High', 'Imminent'], { required: true }),
            long('actions', 'What you did', { required: true }), yn('emergency_services', 'Were emergency services or a crisis team called?', { required: true }),
            long('emergency_detail', 'Who was called and what happened', { showIf: yesTo('emergency_services'), requiredIf: yesTo('emergency_services') }),
            long('safety_plan', 'Safety plan agreed with the member'), yn('supervisor_told', 'Was a supervisor told?', { required: true }),
            long('supervisor_detail', 'Supervisor’s name and time told', { showIf: yesTo('supervisor_told') }), long('plan', 'Follow-up and when', { required: true }),
        ]) },
    { category: 'note_template', noteTypes: ['collateral_contact'], definition: template('note_collateral', 'Collateral contact note', 'A contact with someone other than the member, about the member.', [
            { key: 'contact_name', label: 'Who you spoke with', type: 'short_text', required: true }, pick('relationship', 'Their relationship to the member', ['Family', 'Caregiver', 'Provider', 'Housing provider', 'Probation or parole', 'School', 'Other'], { required: true }),
            yn('permission', 'Is there a basis for sharing with this person?', { required: true, help: 'Run the sharing check. Without a basis, listen but do not share.' }),
            long('information_received', 'Information received', { required: true }), long('information_shared', 'Information shared', { showIf: yesTo('permission') }), long('plan', 'Next steps', { required: true }),
        ]) },
];
// ---------------------------------------------------------------------------------------------
// Comprehensive assessment
// ---------------------------------------------------------------------------------------------
const need = (domain) => [
    yn(`${domain}_need`, 'Is there a need in this area?', { required: true }),
    long(`${domain}_summary`, 'Summary and what the member wants', { requiredIf: yesTo(`${domain}_need`), showIf: { field: `${domain}_need`, op: 'ne', value: 'no' } }),
];
const section = (key, title, fields) => ({ key, title, collapsible: true, fields: [...fields, ...need(key)] });
const adl = ['Bathing', 'Dressing', 'Eating', 'Using the toilet', 'Moving from bed to chair', 'Walking', 'Preparing meals', 'Managing money', 'Taking medications', 'Shopping', 'Housework', 'Using the phone', 'Getting to places'];
const helpLevels = [{ value: 0, label: 'Does it alone', score: 0 }, { value: 1, label: 'Needs some help', score: 1 }, { value: 2, label: 'Needs a lot of help', score: 2 }, { value: 3, label: 'Cannot do it', score: 3 }];
const domains = ['physical', 'behavioral', 'substance', 'housing', 'food', 'transportation', 'income', 'legal', 'social', 'functional', 'medications', 'cognitive', 'safety', 'caregiver', 'palliative', 'oral'];
// The state's standardized LTSS referral questions, word for word (DHCS PHM Policy Guide, July 2026, Appendix 3, pages 113 to 115). The ECM Policy Guide (September
// 2026, page 58) asks for them in every ECM assessment unless the member already answered them. "Declined" is ours: a member may leave any of them out.
const answer3 = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'declined', label: 'Declined' }];
const asked = { field: 'ltss_before', op: 'eq', value: 'no' };
const state = (key, label, more = {}) => ({ key, label, type: 'single_choice', options: answer3, required: true, showIf: asked, ...more });
const lines = (key, label, rows, more = {}) => ({ key, label, type: 'matrix', options: answer3, rows: rows.map((r) => ({ key: slug(r).slice(0, 40).replace(/_$/, ''), label: r })), required: true, showIf: asked, ...more });
const LTSS_ACTIONS = ['Taking a bath or shower', 'Going up stairs', 'Eating', 'Getting dressed', 'Brushing teeth, brushing hair, shaving', 'Making meals or cooking', 'Getting out of a bed or a chair', 'Shopping and getting food', 'Using the toilet', 'Walking', 'Washing dishes or clothes', 'Writing checks or keeping track of money', 'Getting a ride to the doctor or to see your friends', 'Doing house- or yardwork', 'Going out to visit family or friends', 'Using the phone', 'Keeping track of appointments'];
const LTSS_HOME = ['Good lighting', 'Good heating', 'Good cooling', 'Rails for any stairs or ramps', 'Hot water', 'Indoor toilet', 'A door to the outside that locks', 'Stairs to get into your home or stairs inside your home', 'Elevator', 'Space to use a wheelchair', 'Clear ways to exit your home'];
const LTSS_HEALTH = ['Do you need help taking your medicines?', 'Do you need help filling out health forms?', 'Do you need help answering questions during a doctor’s visit?'];
const anyYes = (key, rows) => (rows.rows ?? []).map((r) => ({ field: `${key}.${r.key}`, op: 'eq', value: 'yes' }));
const q1 = lines('ltss_1', '1. Do you need help with any of these actions?', LTSS_ACTIONS);
const q3 = lines('ltss_3', '3. I would like to ask you about how you think you are managing your health conditions', LTSS_HEALTH);
/** An answer to a Tier 1 question that points to a need: the state asks for a follow-up assessment. */
const TIER_1 = [...anyYes('ltss_1', q1), { field: 'ltss_2', op: 'eq', value: 'no' }, ...anyYes('ltss_3', q3), { field: 'ltss_4', op: 'eq', value: 'no' }, yesTo('ltss_5'), yesTo('ltss_6a'), yesTo('ltss_6b'), yesTo('ltss_7')];
const ltssPage = { key: 'ltss', title: 'State questions on long-term services', sections: [
        { key: 'ltss_start', title: 'Already answered', fields: [
                { key: 'ltss_before', label: 'Has the member already answered these questions in another assessment?', type: 'single_choice', options: [{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes' }], required: true },
                { key: 'ltss_before_on', label: 'Date of that assessment', type: 'date', required: true, showIf: yesTo('ltss_before'), validation: { notFuture: true } }, { key: 'ltss_before_where', label: 'Who did it, and where it is on file', type: 'short_text', required: true, showIf: yesTo('ltss_before') },
            ] },
        { key: 'ltss_tier_1', title: 'Tier 1', showIf: asked, fields: [
                q1, state('ltss_1_help', 'If yes, are you getting all the help you need with these actions?', { showIf: { all: [asked, { any: anyYes('ltss_1', q1) }] } }),
                state('ltss_2', '2. Can you live safely and move easily around in your home?'), lines('ltss_2_home', 'If no, does the place where you live have:', LTSS_HOME, { showIf: { all: [asked, { field: 'ltss_2', op: 'eq', value: 'no' }] } }), q3,
                state('ltss_4', '4. Do you have family members or others willing and able to help you when you need it?'), state('ltss_5', '5. Do you ever think your caregiver has a hard time giving you all the help you need?', { options: [...answer3, { value: 'none', label: 'No caregiver' }] }),
                state('ltss_6a', '6a. Are you afraid of anyone, or is anyone hurting you?', { sensitive: true }), state('ltss_6b', '6b. Is anyone using your money without your okay?', { sensitive: true }), state('ltss_7', '7. Have you had any changes in thinking, remembering, or making decisions?'),
            ] },
        { key: 'ltss_tier_2', title: 'Tier 2', showIf: asked, fields: [
                state('ltss_8a', '8a. Have you fallen in the last month?'), state('ltss_8b', '8b. Are you afraid of falling?'), state('ltss_9', '9. Do you sometimes run out of money to pay for food, rent, bills, and medicine?'),
                state('ltss_10', '10. Over the past month (30 days), how many days have you felt lonely?', { options: [{ value: 'none', label: 'None – I never feel lonely' }, { value: 'less_5', label: 'Less than five days' }, { value: 'more_half', label: 'More than half the days (more than 15)' }, { value: 'most', label: 'Most days – I always feel lonely' }, { value: 'declined', label: 'Declined' }] }),
            ] },
    ] };
export const ecmAssessment = {
    schema: 1, key: 'ecm_comprehensive_assessment', title: 'Comprehensive assessment', languages: ['en'],
    description: 'The agency’s whole-person assessment: health, behavioral health, daily life, safety, strengths and goals. It is the agency’s own record. The plan’s assessment form is completed separately.',
    pages: [
        { key: 'about', title: 'About this assessment', sections: [{ key: 'header', fields: [
                        { key: 'member_name', label: 'Member', type: 'short_text', readOnly: true }, { key: 'date_of_birth', label: 'Date of birth', type: 'date', readOnly: true },
                        { key: 'assessment_date', label: 'Assessment date', type: 'date', required: true, validation: { notFuture: true } },
                        pick('assessment_type', 'Type', ['Initial', 'Reassessment', 'After a transition', 'Change in needs'], { required: true }),
                        pick('method', 'How it was done', ['In person', 'Phone', 'Video'], { required: true }), { key: 'location', label: 'Where', type: 'short_text' },
                        { key: 'others_present', label: 'Who else took part', type: 'short_text' }, pick('language_used', 'Language used', ['English', 'Spanish', 'Other with an interpreter']),
                        long('member_priorities', 'What matters most to the member right now, in their words', { required: true }),
                    ] }] },
        { key: 'health', title: 'Health', sections: [
                section('physical', 'Physical health', [
                    long('physical_conditions', 'Health conditions and how they are managed'), { key: 'pcp_name', label: 'Primary care provider', type: 'short_text' },
                    { key: 'pcp_last_visit', label: 'Last primary care visit', type: 'date', validation: { notFuture: true } }, yn('er_past_6_months', 'Emergency department visit or hospital stay in the past 6 months?'),
                    long('er_detail', 'When and why', { showIf: yesTo('er_past_6_months') }), long('dental_vision_hearing', 'Vision and hearing needs'),
                    { key: 'pain_today', label: 'Pain today', type: 'scale', scale: { min: 0, max: 10, minLabel: 'No pain', maxLabel: 'Worst pain' } },
                ]),
                section('oral', 'Oral health', [
                    { key: 'dental_last_visit', label: 'Last dental visit', type: 'date', validation: { notFuture: true } }, yn('dental_trouble', 'Any trouble with teeth, gums, dentures, eating or chewing?'), long('dental_detail', 'What the trouble is', { showIf: yesTo('dental_trouble') }),
                ]),
                section('behavioral', 'Behavioral health', [
                    long('mh_conditions', 'Mental health conditions and current treatment'), { key: 'mh_provider', label: 'Mental health provider', type: 'short_text' },
                    yn('mh_hospital_past_year', 'Psychiatric hospital stay or crisis visit in the past year?'), yn('suicide_thoughts', 'Thoughts of suicide or self-harm in the past month?', { sensitive: true }),
                    long('mh_screening_note', 'Screening tools given and results', { help: 'Give the PHQ-9, GAD-7 or the suicide risk screen as separate forms; note the results here.' }),
                ]),
                section('substance', 'Substance use', [
                    many('substances', 'Substances used in the past 12 months', ['Alcohol', 'Tobacco or nicotine', 'Cannabis', 'Opioids', 'Stimulants', 'Sedatives', 'Other', 'None'], { sensitive: true }),
                    long('substance_detail', 'Use, treatment history and readiness for change', { sensitive: true }), yn('overdose_history', 'Any overdose?', { sensitive: true }),
                    yn('naloxone', 'Does the member have naloxone?', { showIf: { any: [yesTo('overdose_history'), { field: 'substances', op: 'contains', value: 'opioids' }] } }),
                ]),
                section('medications', 'Medications', [
                    yn('takes_medications', 'Does the member take any medications?'), yn('medication_trouble', 'Any trouble getting or taking them?', { showIf: yesTo('takes_medications') }),
                    long('medication_detail', 'What gets in the way', { showIf: yesTo('medication_trouble') }), { key: 'pharmacy', label: 'Pharmacy', type: 'short_text' },
                ]),
                section('cognitive', 'Memory and thinking', [
                    yn('memory_concerns', 'Concerns about memory, confusion or decision-making?'), long('cognitive_detail', 'What has been noticed and by whom', { showIf: yesTo('memory_concerns') }),
                    yn('dementia_diagnosis', 'A diagnosis of dementia?'),
                ]),
                section('palliative', 'Serious illness and palliative needs', [
                    yn('serious_illness', 'Does the member have a serious or life-limiting illness?'), yn('advance_directive', 'Is there an advance directive or POLST?'),
                    long('palliative_detail', 'Symptoms, wishes and supports', { showIf: yesTo('serious_illness') }),
                ]),
            ] },
        { key: 'daily_life', title: 'Daily life', sections: [
                section('housing', 'Housing', [
                    pick('housing_situation', 'Living situation', ['Own or rent, stable', 'Own or rent, at risk of losing it', 'Staying with others', 'Shelter', 'Outside, in a vehicle or a place not meant for living', 'Facility or institution', 'Other'], { required: true }),
                    long('housing_detail', 'Details, safety of the home and history'), yn('housing_program', 'Already working with a housing program?'),
                ]),
                section('food', 'Food', [
                    pick('food_worry', 'In the past 12 months, worried food would run out', ['Often', 'Sometimes', 'Never']), yn('calfresh', 'Receives CalFresh or other food help?'), long('diet_needs', 'Diet needs for a health condition'),
                ]),
                section('transportation', 'Transportation', [
                    many('transport_means', 'How the member gets around', ['Own vehicle', 'Rides from family or friends', 'Bus', 'Plan transportation benefit', 'Walks or bicycles', 'No reliable way']),
                    yn('missed_care', 'Missed care in the past 12 months for lack of a ride?'),
                ]),
                section('income', 'Income and benefits', [
                    many('income_sources', 'Income and benefits', ['Work', 'SSI', 'SSDI', 'CalWORKs', 'General Assistance', 'Unemployment', 'Pension or retirement', 'Family support', 'None']),
                    yn('benefits_help', 'Needs help applying for or keeping benefits?'), yn('utilities_trouble', 'Trouble paying utilities in the past 12 months?'),
                ]),
                section('legal', 'Legal', [
                    many('legal_matters', 'Open legal matters', ['Probation or parole', 'Pending court case', 'Immigration', 'Custody or family court', 'Eviction', 'Conservatorship', 'None'], { sensitive: true }),
                    long('legal_detail', 'Details and contacts', { sensitive: true }),
                ]),
                section('functional', 'Daily living', [
                    { key: 'adl', label: 'Help needed with daily activities', type: 'matrix', options: helpLevels, rows: adl.map((label) => ({ key: slug(label), label })) },
                    { key: 'adl_score', label: 'Daily living score', type: 'score', score: 'adl' }, yn('ihss', 'Receives In-Home Supportive Services?'), long('equipment', 'Equipment used or needed'),
                    yn('falls', 'Any falls in the past 12 months?'),
                ]),
                section('social', 'Social supports', [
                    { key: 'supports', label: 'People who support the member', type: 'table', columns: [
                            { key: 'name', label: 'Name', type: 'short_text', required: true }, { key: 'relationship', label: 'Relationship', type: 'short_text' }, { key: 'phone', label: 'Phone', type: 'phone' },
                            { key: 'may_contact', label: 'May we contact them?', type: 'yes_no' },
                        ], validation: { maxRows: 20 } },
                    pick('isolation', 'How often does the member feel lonely or isolated?', ['Never', 'Rarely', 'Sometimes', 'Often', 'Always']), long('community', 'Community, faith and cultural connections'),
                ]),
                section('caregiver', 'Caregiver', [
                    yn('has_caregiver', 'Does someone give regular unpaid care?'), long('caregiver_detail', 'Who, what they do and how they are coping', { showIf: yesTo('has_caregiver') }),
                    yn('is_caregiver', 'Does the member care for someone else?'),
                ]),
            ] },
        ltssPage,
        { key: 'safety_page', title: 'Safety', sections: [
                section('safety', 'Safety', [
                    yn('feels_safe', 'Does the member feel safe where they live?', { sensitive: true }), yn('abuse_concern', 'Any concern about abuse, neglect or exploitation?', { sensitive: true }),
                    long('safety_detail', 'Details and what was done', { sensitive: true, requiredIf: { any: [{ field: 'feels_safe', op: 'eq', value: 'no' }, yesTo('abuse_concern')] } }),
                    yn('weapons_access', 'Access to firearms or other weapons in the home?', { sensitive: true }),
                ]),
            ] },
        { key: 'summary', title: 'Strengths and goals', sections: [{ key: 'wrap', fields: [
                        long('strengths', 'Strengths, skills and interests', { required: true }), long('member_goals', 'The member’s goals, in their words', { required: true }),
                        long('barriers', 'What could get in the way'), long('assessor_summary', 'Assessor’s summary', { required: true }),
                        { key: 'needs_count', label: 'Areas with a need', type: 'calculated', formula: `count(${domains.map((d) => `if(${d}_need == "yes", 1, "")`).join(', ')})` },
                        long('follow_up', 'Referrals and follow-up agreed'),
                    ] }] },
    ],
    scoring: [{ key: 'adl', label: 'Daily living score', method: 'sum', items: adl.map((label) => `adl.${slug(label)}`), max: adl.length * 3, bands: [
                { min: 0, max: 0, label: 'Independent', severity: 'none' }, { min: 1, max: 9, label: 'Some help needed', severity: 'low' },
                { min: 10, max: 22, label: 'Substantial help needed', severity: 'moderate' }, { min: 23, max: 39, label: 'Extensive help needed', severity: 'high' },
            ] }],
    alerts: [
        { key: 'suicide', when: yesTo('suicide_thoughts'), severity: 'critical', flag: 'suicide_risk', notifySupervisor: true, message: 'The member reported thoughts of suicide or self-harm. Give the suicide risk screen and follow the agency’s procedure now.',
            task: { subject: 'Assessment: follow up on reported thoughts of suicide or self-harm today', priority: 'urgent', assignTo: 'author', type: 'follow_up' } },
        { key: 'ltss', when: { any: TIER_1 }, severity: 'moderate', flag: 'ltss_follow_up', message: 'An answer to the state’s Tier 1 questions points to a need for long-term services. A follow-up assessment is needed to see if the member is eligible.',
            task: { subject: 'Assessment: arrange the follow-up assessment for long-term services', priority: 'high', assignTo: 'care_manager', type: 'follow_up' } },
        { key: 'safety', when: { any: [{ field: 'feels_safe', op: 'eq', value: 'no' }, yesTo('abuse_concern'), yesTo('ltss_6a'), yesTo('ltss_6b')] }, severity: 'high', flag: 'safety_concern', notifySupervisor: true,
            message: 'A safety concern was recorded. Follow the agency’s safety and reporting procedure.', task: { subject: 'Assessment: follow up on a safety concern', priority: 'urgent', assignTo: 'author', type: 'follow_up' } },
        { key: 'unhoused', when: { field: 'housing_situation', op: 'in', value: ['shelter', 'outside_in_a_vehicle_or_a_place_not_meant_for_living'] }, severity: 'moderate', flag: 'need_housing', message: 'The member has no stable place to live.' },
        { key: 'falls', when: yesTo('falls'), severity: 'low', flag: 'fall_risk', message: 'Falls reported in the past 12 months.' },
    ],
    validations: [
        { key: 'pcp_overdue', when: { all: [{ field: 'pcp_last_visit', op: 'answered' }, { field: 'pcp_overdue_check', op: 'eq', value: 1 }] }, level: 'warning', message: 'The last primary care visit was more than 12 months ago.' },
    ],
    prefill: [{ field: 'member_name', source: 'member.full_name' }, { field: 'date_of_birth', source: 'member.date_of_birth' }, { field: 'assessment_date', source: 'today', editable: true }],
    settings: { whoMayFill: ['staff'], requireSignature: true },
    source: { name: 'State questions on long-term services: DHCS PHM Policy Guide, Appendix 3', edition: 'July 2026' },
    license: { status: 'agency_owned' },
};
// The "more than 12 months" warning uses a small calculated helper field.
ecmAssessment.pages[1].sections[0].fields.splice(3, 0, { key: 'pcp_overdue_check', label: 'Primary care visit overdue', type: 'calculated', formula: 'datediff(pcp_last_visit, today(), "months") > 12', showIf: { field: 'pcp_last_visit', op: 'answered' } });
/** Checksums of earlier editions as they were shipped. An agency that still has one of them unchanged gets the new edition as a new version (forms.ts). */
export const EARLIER_EDITIONS = { ecm_comprehensive_assessment: ['a1b7179804f5f2284518bd4ea55d1b397902ac76e432935b8971b9ac4dc6bcb2'] };
export const standardAssessments = [{ definition: ecmAssessment, category: 'assessment' }];
