// Standard screening instruments as form definitions. Pure data: no server imports.
//
// Wording rules followed here:
//  - Public-domain and free-to-reproduce instruments carry their published English wording.
//  - Instruments whose owner requires written permission for redistribution in software (DAST-10,
//    Edinburgh Postnatal Depression Scale) ship with structure and scoring only. Each item is marked
//    wordingPending, so the form cannot be published for use until the licence is recorded and the
//    wording is loaded from the owner's text.
//  - DHCS 8765 A and C wording, order and points are copied from the research digest
//    (docs/research/07-state-member-cores-forms.md, part B3), which was generated from the official forms.
//  - Spanish stands here only where the owner publishes it, copied word for word (PHQ and GAD-7: the publisher's edition "Spanish for the USA"; social needs: CMS). Never a translation of our own.
//    AUDIT-C, DHCS 8765 A and C, and the C-SSRS screener have an official Spanish edition too; it is not loaded yet.
import type { AlertRule, FormDefinition, FormField, FormOption, LText, ScoreBand } from './forms-eval.js';

const yes = (field: string) => ({ field, op: 'eq' as const, value: 'yes' });
const yn = (key: string, number: string, label: LText, points?: number, extra: Partial<FormField> = {}): FormField => ({
  key, number, label, type: 'yes_no', ...(points !== undefined ? { scoreMap: { yes: points, no: 0 } } : {}), ...extra,
});
const choice = (key: string, number: string, label: LText, options: FormOption[], extra: Partial<FormField> = {}): FormField => ({
  key, number, label, type: 'single_choice', options, layout: { group: 'matrix' }, ...extra,
});
const one = (def: FormDefinition) => def;

const notAtAll: FormOption[] = [
  { value: 0, label: { en: 'Not at all', es: 'Ningún día' }, score: 0 }, { value: 1, label: { en: 'Several days', es: 'Varios días' }, score: 1 },
  { value: 2, label: { en: 'More than half the days', es: 'Más de la mitad de los días' }, score: 2 }, { value: 3, label: { en: 'Nearly every day', es: 'Casi todos los días' }, score: 3 },
];
const difficulty: FormOption[] = [
  { value: 'not_difficult', label: { en: 'Not difficult at all', es: 'No ha sido difícil' } }, { value: 'somewhat', label: { en: 'Somewhat difficult', es: 'Un poco difícil' } },
  { value: 'very', label: { en: 'Very difficult', es: 'Muy difícil' } }, { value: 'extremely', label: { en: 'Extremely difficult', es: 'Extremadamente difícil' } },
];
const pfizer = {
  status: 'free_with_attribution' as const, holder: 'Pfizer Inc.',
  attribution: 'Developed by Drs. Robert L. Spitzer, Janet B.W. Williams, Kurt Kroenke and colleagues, with an educational grant from Pfizer Inc. No permission required to reproduce, translate, display or distribute.',
  terms: 'Free to reproduce, translate, display and distribute. Keep the wording and scoring as published.',
};
const whoMayFill: Array<'staff' | 'member'> = ['staff', 'member'];

const phqItems: LText[] = [
  { en: 'Little interest or pleasure in doing things', es: 'Poco interés o placer en hacer cosas' },
  { en: 'Feeling down, depressed, or hopeless', es: 'Se ha sentido decaído(a), deprimido(a) o sin esperanzas' },
  { en: 'Trouble falling or staying asleep, or sleeping too much', es: 'Ha tenido dificultad para quedarse o permanecer dormido(a), o ha dormido demasiado' },
  { en: 'Feeling tired or having little energy', es: 'Se ha sentido cansado(a) o con poca energía' },
  { en: 'Poor appetite or overeating', es: 'Sin apetito o ha comido en exceso' },
  { en: 'Feeling bad about yourself — or that you are a failure or have let yourself or your family down', es: 'Se ha sentido mal con usted mismo(a) – o que es un fracaso o que ha quedado mal con usted mismo(a) o con su familia' },
  { en: 'Trouble concentrating on things, such as reading the newspaper or watching television', es: 'Ha tenido dificultad para concentrarse en ciertas actividades, tales como leer el periódico o ver la televisión' },
  { en: 'Moving or speaking so slowly that other people could have noticed? Or the opposite — being so fidgety or restless that you have been moving around a lot more than usual', es: '¿Se ha movido o hablado tan lento que otras personas podrían haberlo notado? o lo contrario – muy inquieto(a) o agitado(a) que ha estado moviéndose mucho más de lo normal' },
  { en: 'Thoughts that you would be better off dead or of hurting yourself in some way', es: 'Pensamientos de que estaría mejor muerto(a) o de lastimarse de alguna manera' },
];

const suicideTask = { subject: 'Suicide risk follow-up: review the screening answer with the member today', priority: 'urgent' as const, assignTo: 'author' as const, type: 'follow_up' };

export const phq9 = one({
  schema: 1, key: 'phq9', title: { en: 'PHQ-9 (Patient Health Questionnaire-9)', es: 'Cuestionario sobre la salud del paciente-9 (PHQ-9)' }, languages: ['en', 'es'],
  description: 'Nine questions about depression symptoms over the last 2 weeks.',
  instructions: { en: 'Over the last 2 weeks, how often have you been bothered by any of the following problems?', es: 'Durante las últimas 2 semanas, ¿qué tan seguido ha tenido molestias debido a los siguientes problemas?' },
  pages: [{ key: 'p1', sections: [
    { key: 'items', fields: phqItems.map((label, i) => choice(`q${i + 1}`, String(i + 1), label, notAtAll, { required: true })) },
    { key: 'function', fields: [{ key: 'q10', number: '10', type: 'single_choice', options: difficulty, label: { en: 'If you checked off any problems, how difficult have these problems made it for you to do your work, take care of things at home, or get along with other people?', es: 'Si marcó cualquiera de los problemas, ¿qué tanta dificultad le han dado estos problemas para hacer su trabajo, encargarse de las tareas del hogar, o llevarse bien con otras personas?' } }] },
    { key: 'result', fields: [{ key: 'total_display', type: 'score', score: 'total', label: 'Total score' }] },
  ] }],
  scoring: [{ key: 'total', label: 'PHQ-9 total', method: 'sum', items: phqItems.map((_, i) => `q${i + 1}`), max: 27, bands: [
    { min: 0, max: 4, label: 'Minimal depression', severity: 'none' }, { min: 5, max: 9, label: 'Mild depression', severity: 'low' },
    { min: 10, max: 14, label: 'Moderate depression', severity: 'moderate' }, { min: 15, max: 19, label: 'Moderately severe depression', severity: 'high' },
    { min: 20, max: 27, label: 'Severe depression', severity: 'critical' },
  ] }],
  alerts: [
    { key: 'item9', when: { field: 'q9', op: 'gt', value: 0 }, severity: 'critical', flag: 'suicide_risk', notifySupervisor: true,
      message: 'The member reported thoughts of being better off dead or of self-harm (question 9). Follow the agency’s suicide risk procedure now.', task: suicideTask },
    { key: 'positive', when: { field: '$score.total', op: 'gte', value: 10 }, severity: 'moderate', flag: 'depression_screen_positive',
      message: 'Positive depression screen (10 or more). Arrange a clinical follow-up.', task: { subject: 'Follow up on a positive depression screen (PHQ-9)', priority: 'high', assignTo: 'care_manager', type: 'follow_up' } },
  ],
  settings: { whoMayFill, lockedContent: true },
  source: { name: 'Patient Health Questionnaire (PHQ-9)', url: 'https://www.phqscreeners.com' }, license: pfizer,
});

export const phq2 = one({
  schema: 1, key: 'phq2', title: { en: 'PHQ-2 (Patient Health Questionnaire-2)', es: 'PHQ-2' }, languages: ['en', 'es'],
  description: 'Two-question first step depression screen.',
  instructions: { en: 'Over the last 2 weeks, how often have you been bothered by the following problems?', es: 'Durante las últimas 2 semanas, ¿qué tan seguido ha tenido molestias debido a los siguientes problemas?' },
  pages: [{ key: 'p1', sections: [{ key: 'items', fields: phqItems.slice(0, 2).map((label, i) => choice(`q${i + 1}`, String(i + 1), label, notAtAll, { required: true })) }] }],
  scoring: [{ key: 'total', label: 'PHQ-2 total', method: 'sum', items: ['q1', 'q2'], max: 6, bands: [
    { min: 0, max: 2, label: 'Negative screen', severity: 'none', result: 'negative' },
    { min: 3, max: 6, label: 'Positive screen: give the PHQ-9', severity: 'moderate', result: 'positive' },
  ] }],
  alerts: [{ key: 'positive', when: { field: '$score.total', op: 'gte', value: 3 }, severity: 'moderate', flag: 'depression_screen_positive',
    message: 'Positive PHQ-2 (3 or more). Give the full PHQ-9.', task: { subject: 'Give the PHQ-9 after a positive PHQ-2', priority: 'high', assignTo: 'author', type: 'follow_up' } }],
  settings: { whoMayFill, lockedContent: true },
  source: { name: 'Patient Health Questionnaire-2 (PHQ-2)', url: 'https://www.phqscreeners.com' }, license: pfizer,
});

const gadItems: LText[] = [
  { en: 'Feeling nervous, anxious, or on edge', es: 'Se ha sentido nervioso(a), ansioso(a) o con los nervios de punta' },
  { en: 'Not being able to stop or control worrying', es: 'No ha sido capaz de parar o controlar su preocupación' },
  { en: 'Worrying too much about different things', es: 'Se ha preocupado demasiado por motivos diferentes' },
  { en: 'Trouble relaxing', es: 'Ha tenido dificultad para relajarse' },
  { en: 'Being so restless that it is hard to sit still', es: 'Se ha sentido tan inquieto(a) que no ha podido quedarse quieto(a)' },
  { en: 'Becoming easily annoyed or irritable', es: 'Se ha molestado o irritado fácilmente' },
  { en: 'Feeling afraid, as if something awful might happen', es: 'Ha tenido miedo de que algo terrible fuera a pasar' },
];
export const gad7 = one({
  schema: 1, key: 'gad7', title: { en: 'GAD-7 (Generalized Anxiety Disorder-7)', es: 'GAD-7' }, languages: ['en', 'es'],
  description: 'Seven questions about anxiety symptoms over the last 2 weeks.',
  instructions: { en: 'Over the last 2 weeks, how often have you been bothered by the following problems?', es: 'Durante las últimas 2 semanas, ¿qué tan seguido ha tenido molestias debido a los siguientes problemas?' },
  pages: [{ key: 'p1', sections: [
    { key: 'items', fields: gadItems.map((label, i) => choice(`q${i + 1}`, String(i + 1), label, notAtAll, { required: true })) },
    { key: 'function', fields: [{ key: 'q8', type: 'single_choice', options: difficulty, label: { en: 'If you checked any problems, how difficult have they made it for you to do your work, take care of things at home, or get along with other people?', es: 'Si marcó cualquiera de los problemas, ¿qué tanta dificultad le han dado estos problemas para hacer su trabajo, encargarse de las tareas del hogar, o llevarse bien con otras personas?' } }] },
  ] }],
  scoring: [{ key: 'total', label: 'GAD-7 total', method: 'sum', items: gadItems.map((_, i) => `q${i + 1}`), max: 21, bands: [
    { min: 0, max: 4, label: 'Minimal anxiety', severity: 'none' }, { min: 5, max: 9, label: 'Mild anxiety', severity: 'low' },
    { min: 10, max: 14, label: 'Moderate anxiety', severity: 'moderate' }, { min: 15, max: 21, label: 'Severe anxiety', severity: 'high' },
  ] }],
  alerts: [{ key: 'positive', when: { field: '$score.total', op: 'gte', value: 10 }, severity: 'moderate', flag: 'anxiety_screen_positive',
    message: 'Positive anxiety screen (10 or more). Arrange a clinical follow-up.', task: { subject: 'Follow up on a positive anxiety screen (GAD-7)', priority: 'high', assignTo: 'care_manager', type: 'follow_up' } }],
  settings: { whoMayFill, lockedContent: true },
  source: { name: 'Generalized Anxiety Disorder 7-item scale (GAD-7)', url: 'https://www.phqscreeners.com' }, license: pfizer,
});

const femaleAtBirth = { field: '$ctx.member.sex_at_birth', op: 'eq' as const, value: 'F' };
const maleAtBirth = { field: '$ctx.member.sex_at_birth', op: 'eq' as const, value: 'M' };
export const auditC = one({
  schema: 1, key: 'audit_c', title: 'AUDIT-C (alcohol use screen)', languages: ['en'],
  description: 'Three questions about alcohol use. A positive screen is 4 or more for men and 3 or more for women.',
  pages: [{ key: 'p1', sections: [{ key: 'items', fields: [
    { key: 'q1', number: '1', type: 'single_choice', required: true, label: 'How often do you have a drink containing alcohol?', options: [
      { value: 0, label: 'Never', score: 0 }, { value: 1, label: 'Monthly or less', score: 1 }, { value: 2, label: '2 to 4 times a month', score: 2 },
      { value: 3, label: '2 to 3 times a week', score: 3 }, { value: 4, label: '4 or more times a week', score: 4 }] },
    { key: 'q2', number: '2', type: 'single_choice', label: 'How many standard drinks containing alcohol do you have on a typical day?', requiredIf: { field: 'q1', op: 'gt', value: 0 }, options: [
      { value: 0, label: '1 or 2', score: 0 }, { value: 1, label: '3 or 4', score: 1 }, { value: 2, label: '5 or 6', score: 2 },
      { value: 3, label: '7 to 9', score: 3 }, { value: 4, label: '10 or more', score: 4 }] },
    { key: 'q3', number: '3', type: 'single_choice', label: 'How often do you have six or more drinks on one occasion?', requiredIf: { field: 'q1', op: 'gt', value: 0 }, options: [
      { value: 0, label: 'Never', score: 0 }, { value: 1, label: 'Less than monthly', score: 1 }, { value: 2, label: 'Monthly', score: 2 },
      { value: 3, label: 'Weekly', score: 3 }, { value: 4, label: 'Daily or almost daily', score: 4 }] },
  ] }] }],
  // Bands are tried in order. The thresholds differ by sex; when sex is not recorded the lower threshold (3) is used so a possible positive is not missed.
  scoring: [{ key: 'total', label: 'AUDIT-C total', method: 'sum', items: ['q1', 'q2', 'q3'], max: 12, bands: [
    { min: 4, max: 12, label: 'Positive screen', severity: 'moderate', result: 'positive', when: maleAtBirth },
    { min: 0, max: 3, label: 'Negative screen', severity: 'none', result: 'negative', when: maleAtBirth },
    { min: 3, max: 12, label: 'Positive screen', severity: 'moderate', result: 'positive', when: femaleAtBirth },
    { min: 0, max: 2, label: 'Negative screen', severity: 'none', result: 'negative', when: femaleAtBirth },
    { min: 3, max: 12, label: 'Positive screen (3 or more; sex not recorded, lower threshold used)', severity: 'moderate', result: 'positive' },
    { min: 0, max: 2, label: 'Negative screen', severity: 'none', result: 'negative' },
  ] }],
  alerts: [{ key: 'positive', when: { field: '$score.total.result', op: 'eq', value: 'positive' }, severity: 'moderate', flag: 'alcohol_screen_positive',
    message: 'Positive alcohol screen. Offer a brief conversation and a referral for assessment.', task: { subject: 'Follow up on a positive alcohol screen (AUDIT-C)', priority: 'high', assignTo: 'care_manager', type: 'follow_up' } }],
  settings: { whoMayFill, lockedContent: true },
  source: { name: 'AUDIT-C, the first three questions of the WHO Alcohol Use Disorders Identification Test', note: 'Thresholds: Bush et al. 1998; Bradley et al. 2007.' },
  license: { status: 'public_domain', holder: 'World Health Organization (AUDIT)', attribution: 'AUDIT-C is drawn from the Alcohol Use Disorders Identification Test (AUDIT), World Health Organization.', terms: 'In the public domain. May be used without permission; acknowledge the source.' },
});

export const cssrsScreener = one({
  schema: 1, key: 'cssrs_screener', title: 'Columbia Suicide Severity Rating Scale (C-SSRS) Screener — Recent', languages: ['en'],
  description: 'Six-question suicide risk screen. Questions 1 to 5 ask about the past month.',
  pages: [{ key: 'p1', sections: [{ key: 'items', title: 'Past month', fields: [
    yn('q1', '1', 'Have you wished you were dead or wished you could go to sleep and not wake up?', undefined, { required: true }),
    yn('q2', '2', 'Have you actually had any thoughts about killing yourself?', undefined, { required: true }),
    yn('q3', '3', 'Have you been thinking about how you might do this?', undefined, { showIf: yes('q2'), requiredIf: yes('q2') }),
    yn('q4', '4', 'Have you had these thoughts and had some intention of acting on them?', undefined, { showIf: yes('q2'), requiredIf: yes('q2') }),
    yn('q5', '5', 'Have you started to work out or worked out the details of how to kill yourself? Did you intend to carry out this plan?', undefined, { showIf: yes('q2'), requiredIf: yes('q2') }),
    yn('q6', '6', 'Have you done anything, started to do anything, or prepared to do anything to end your life?', undefined, { required: true, help: 'Asked about the person’s lifetime.' }),
    yn('q6_recent', '6', 'Was this within the past 3 months?', undefined, { showIf: yes('q6'), requiredIf: yes('q6') }),
  ] }] }],
  scoring: [{ key: 'risk', label: 'Risk level', method: 'formula', max: 3,
    formula: '(q4 == "yes" || q5 == "yes" || q6_recent == "yes") ? 3 : ((q3 == "yes" || q6 == "yes") ? 2 : ((q1 == "yes" || q2 == "yes") ? 1 : 0))',
    bands: [
      { min: 0, max: 0, label: 'No risk identified on this screen', severity: 'none', result: 'none' },
      { min: 1, max: 1, label: 'Low risk', severity: 'low', result: 'low' },
      { min: 2, max: 2, label: 'Moderate risk', severity: 'high', result: 'moderate' },
      { min: 3, max: 3, label: 'High risk', severity: 'critical', result: 'high' },
    ] }],
  alerts: [
    { key: 'high', when: { field: '$score.risk', op: 'eq', value: 3 }, severity: 'critical', flag: 'suicide_risk', notifySupervisor: true,
      message: 'High suicide risk on the screen. Follow the agency’s crisis procedure now. Do not leave the member alone.', task: suicideTask },
    { key: 'moderate', when: { field: '$score.risk', op: 'eq', value: 2 }, severity: 'high', flag: 'suicide_risk', notifySupervisor: true,
      message: 'Moderate suicide risk on the screen. Arrange a same-day evaluation by a clinician.', task: suicideTask },
    { key: 'low', when: { field: '$score.risk', op: 'eq', value: 1 }, severity: 'moderate', flag: 'suicide_risk_low',
      message: 'Some suicidal thoughts reported. Arrange a clinical follow-up.', task: { subject: 'Follow up on a suicide risk screen (C-SSRS)', priority: 'high', assignTo: 'author', type: 'follow_up' } },
  ],
  settings: { whoMayFill: ['staff'], lockedContent: true },
  source: { name: 'C-SSRS Screener (Recent)', url: 'https://cssrs.columbia.edu', note: 'Risk levels follow the screener’s triage guide (questions 1–2 low, 3 moderate, 4–5 high; question 6 lifetime moderate, past 3 months high).' },
  license: { status: 'free_with_attribution', holder: 'The Research Foundation for Mental Hygiene, Inc.', confirmBeforeUse: true,
    attribution: '© The Research Foundation for Mental Hygiene, Inc. C-SSRS, The Columbia Lighthouse Project.',
    terms: 'Free to use in community and health care settings; wording must not be changed. Confirm the current terms and the exact screener edition with the Columbia Lighthouse Project before use with members.' },
});

const hrsnFrequency: FormOption[] = [
  { value: 1, label: { en: 'Never', es: 'Nunca' }, score: 1 }, { value: 2, label: { en: 'Rarely', es: 'Rara vez' }, score: 2 }, { value: 3, label: { en: 'Sometimes', es: 'A veces' }, score: 3 },
  { value: 4, label: { en: 'Fairly often', es: 'Bastante a menudo' }, score: 4 }, { value: 5, label: { en: 'Frequently', es: 'Frecuentemente' }, score: 5 },
];
const foodOptions: FormOption[] = [{ value: 'often', label: { en: 'Often true', es: 'Frecuentemente' } }, { value: 'sometimes', label: { en: 'Sometimes true', es: 'A veces' } }, { value: 'never', label: { en: 'Never true', es: 'Nunca' } }];
const needTask = (what: string) => ({ subject: `Social needs screening: offer help with ${what}`, priority: 'normal' as const, assignTo: 'care_manager' as const, type: 'follow_up' });
const hrsnAlert = (key: string, when: AlertRule['when'], what: string, flag: string): AlertRule => ({ key, when, severity: 'moderate', flag, message: `Need identified: ${what}.`, task: needTask(what) });
export const ahcHrsn = one({
  schema: 1, key: 'ahc_hrsn', title: { en: 'Health-Related Social Needs Screening (AHC HRSN core questions)', es: 'Herramienta de análisis de Necesidades Sociales Relacionadas con la Salud (HRSN)' }, languages: ['en', 'es'],
  description: 'Ten core questions on living situation, food, transportation, utilities and safety.',
  pages: [{ key: 'p1', sections: [
    { key: 'living', title: { en: 'Living situation', es: 'Situación de vivienda' }, fields: [
      { key: 'q1', number: '1', type: 'single_choice', label: { en: 'What is your living situation today?', es: '¿Cuál es su situación de vivienda en la actualidad?' }, options: [
        { value: 'steady', label: { en: 'I have a steady place to live', es: 'Tengo un lugar estable para vivir.' } },
        { value: 'worried', label: { en: 'I have a place to live today, but I am worried about losing it in the future', es: 'Actualmente tengo un lugar para vivir pero me preocupa perderlo en el futuro.' } },
        { value: 'none', label: { en: 'I do not have a steady place to live (I am temporarily staying with others, in a hotel, in a shelter, living outside on the street, on a beach, in a car, abandoned building, bus or train station, or in a park)', es: 'No tengo un lugar estable para vivir (me estoy quedando temporalmente con otras personas, en un hotel, en un refugio, vivo en la calle, en la playa, en un automóvil, un edificio abandonado, en una estación de autobuses o tren, o en un parque).' } }] },
      { key: 'q2', number: '2', type: 'multi_choice', label: { en: 'Think about the place you live. Do you have problems with any of the following? CHOOSE ALL THAT APPLY', es: 'Piense en el lugar donde vive. ¿Tiene alguno de los siguientes problemas? MARQUE TODAS LAS OPCIONES QUE CORRESPONDAN' }, options: [
        { value: 'pests', label: { en: 'Pests such as bugs, ants, or mice', es: 'Pestes como insectos, hormigas o ratas' } }, { value: 'mold', label: { en: 'Mold', es: 'Moho' } }, { value: 'lead', label: { en: 'Lead paint or pipes', es: 'Pintura o cañerías con plomo' } },
        { value: 'heat', label: { en: 'Lack of heat', es: 'Falta de calefacción' } }, { value: 'oven', label: { en: 'Oven or stove not working', es: 'Horno o cocina que no funciona' } }, { value: 'smoke', label: { en: 'Smoke detectors missing or not working', es: 'Falta de detectores de humo o estos no funcionan' } },
        { value: 'leaks', label: { en: 'Water leaks', es: 'Pérdidas de agua' } }, { value: 'none', label: { en: 'None of the above', es: 'Ninguna de las anteriores' }, exclusive: true }] },
    ] },
    { key: 'food', title: { en: 'Food', es: 'Alimentos' }, description: { en: 'Some people have made the following statements about their food situation. Please answer whether the statements were OFTEN, SOMETIMES, or NEVER true for you and your household in the last 12 months.', es: 'Algunas personas han declarado lo siguiente con respecto a su situación alimentaria. Responda si las declaraciones fueron verdaderas FRECUENTEMENTE, A VECES o NUNCA para usted y su familia en los últimos 12 meses.' }, fields: [
      { key: 'q3', number: '3', type: 'single_choice', options: foodOptions, label: { en: 'Within the past 12 months, you worried that your food would run out before you got money to buy more.', es: 'En los últimos 12 meses, se preocupó porque su alimentación se acabaría antes de que tuviera dinero para comprar más.' } },
      { key: 'q4', number: '4', type: 'single_choice', options: foodOptions, label: { en: 'Within the past 12 months, the food you bought just didn’t last and you didn’t have money to get more.', es: 'En los últimos 12 meses, los alimentos que compró no alcanzaron o no tuvo dinero para comprar más.' } },
    ] },
    { key: 'transport', title: { en: 'Transportation', es: 'Transporte' }, fields: [
      yn('q5', '5', { en: 'In the past 12 months, has lack of reliable transportation kept you from medical appointments, meetings, work or from getting things needed for daily living?', es: '¿En los últimos 12 meses, la falta de un medio de transporte confiable le ha impedido acudir a citas médicas, reuniones, trabajo u obtener cosas necesarias para la vida diaria?' }),
    ] },
    { key: 'utilities', title: { en: 'Utilities', es: 'Servicios' }, fields: [
      { key: 'q6', number: '6', type: 'single_choice', label: { en: 'In the past 12 months has the electric, gas, oil, or water company threatened to shut off services in your home?', es: '¿En los últimos 12 meses la compañía de electricidad, gas, combustible o agua amenazó con cancelar los servicios en su hogar?' }, options: [
        { value: 'yes', label: { en: 'Yes', es: 'Sí' } }, { value: 'no', label: { en: 'No', es: 'No' } }, { value: 'shut_off', label: { en: 'Already shut off', es: 'Ya lo han cancelado' } }] },
    ] },
    { key: 'safety', title: { en: 'Safety', es: 'Seguridad' }, description: { en: 'Because violence and abuse happens to a lot of people and affects their health we are asking the following questions.', es: 'Estamos haciendo las siguientes preguntas dado que muchas personas sufren violencia o abuso y esto afecta su salud.' }, fields: [
      choice('q7', '7', { en: 'How often does anyone, including family and friends, physically hurt you?', es: '¿Cuán frecuente alguien, incluyendo su familia y amigos, la/lo lastiman físicamente?' }, hrsnFrequency, { sensitive: true }),
      choice('q8', '8', { en: 'How often does anyone, including family and friends, insult or talk down to you?', es: '¿Cuán frecuente alguien, incluida su familia y amigos, la/lo insulta o le habla con menosprecio?' }, hrsnFrequency, { sensitive: true }),
      choice('q9', '9', { en: 'How often does anyone, including family and friends, threaten you with harm?', es: '¿Cuán frecuente alguien, incluida su familia y amigos, la/lo amenaza con lastimarla/o?' }, hrsnFrequency, { sensitive: true }),
      choice('q10', '10', { en: 'How often does anyone, including family and friends, scream or curse at you?', es: '¿Cuán frecuente alguien, incluida su familia y amigos, le grita o la/lo maldice?' }, hrsnFrequency, { sensitive: true }),
    ] },
  ] }],
  scoring: [
    { key: 'safety', label: 'Safety score', method: 'sum', items: ['q7', 'q8', 'q9', 'q10'], max: 20, bands: [
      { min: 0, max: 10, label: 'No safety need identified', severity: 'none', result: 'negative' },
      { min: 11, max: 20, label: 'Safety need identified', severity: 'high', result: 'positive' }] },
    { key: 'needs', label: 'Needs identified', method: 'formula', max: 5,
      formula: '((q1 == "worried" || q1 == "none" || (len(q2) > 0 && !has(q2, "none"))) ? 1 : 0) + ((q3 == "often" || q3 == "sometimes" || q4 == "often" || q4 == "sometimes") ? 1 : 0) + (q5 == "yes" ? 1 : 0) + ((q6 == "yes" || q6 == "shut_off") ? 1 : 0) + (sum(q7, q8, q9, q10) >= 11 ? 1 : 0)' },
  ],
  alerts: [
    hrsnAlert('housing', { any: [{ field: 'q1', op: 'in', value: ['worried', 'none'] }, { all: [{ field: 'q2', op: 'answered' }, { field: 'q2', op: 'not_in', value: ['none'] }] }] }, 'housing', 'need_housing'),
    hrsnAlert('food', { any: [{ field: 'q3', op: 'in', value: ['often', 'sometimes'] }, { field: 'q4', op: 'in', value: ['often', 'sometimes'] }] }, 'food', 'need_food'),
    hrsnAlert('transportation', yes('q5'), 'transportation', 'need_transportation'),
    hrsnAlert('utilities', { field: 'q6', op: 'in', value: ['yes', 'shut_off'] }, 'utilities', 'need_utilities'),
    { key: 'safety', when: { field: '$score.safety', op: 'gte', value: 11 }, severity: 'high', flag: 'need_safety', notifySupervisor: true,
      message: 'Safety need identified (score 11 or more). Talk with the member privately and follow the agency’s safety procedure.',
      task: { subject: 'Social needs screening: follow up on a safety concern', priority: 'urgent', assignTo: 'author', type: 'follow_up' } },
  ],
  settings: { whoMayFill, lockedContent: true },
  source: { name: 'Accountable Health Communities Health-Related Social Needs Screening Tool, core questions', url: 'https://www.cms.gov/priorities/innovation/files/worksheets/ahcm-screeningtool.pdf', note: 'Spanish: https://cms.gov/priorities/innovation/media/document/ahcm-screeningtool-spanish' },
  license: { status: 'public_domain', holder: 'Centers for Medicare & Medicaid Services', attribution: 'AHC HRSN Screening Tool, Centers for Medicare & Medicaid Services.', terms: 'A United States government work. Free to use. (PRAPARE was not used: it needs a license agreement with NACHC for use inside software.)' },
});

export const cageAid = one({
  schema: 1, key: 'cage_aid', title: 'CAGE-AID (alcohol and drug use screen)', languages: ['en'],
  description: 'Four yes or no questions about alcohol and drug use.',
  pages: [{ key: 'p1', sections: [{ key: 'items', fields: [
    yn('q1', '1', 'Have you ever felt that you ought to cut down on your drinking or drug use?', 1, { required: true }),
    yn('q2', '2', 'Have people annoyed you by criticizing your drinking or drug use?', 1, { required: true }),
    yn('q3', '3', 'Have you ever felt bad or guilty about your drinking or drug use?', 1, { required: true }),
    yn('q4', '4', 'Have you ever had a drink or used drugs first thing in the morning to steady your nerves or to get rid of a hangover?', 1, { required: true }),
  ] }] }],
  scoring: [{ key: 'total', label: 'CAGE-AID total', method: 'sum', items: ['q1', 'q2', 'q3', 'q4'], max: 4, bands: [
    { min: 0, max: 0, label: 'Negative screen', severity: 'none', result: 'negative' },
    { min: 1, max: 1, label: 'Positive screen', severity: 'moderate', result: 'positive' },
    { min: 2, max: 4, label: 'Positive screen, clinically significant', severity: 'high', result: 'positive' },
  ] }],
  alerts: [{ key: 'positive', when: { field: '$score.total', op: 'gte', value: 1 }, severity: 'moderate', flag: 'substance_screen_positive',
    message: 'Positive screen for alcohol or drug use. Offer a referral for assessment.', task: { subject: 'Follow up on a positive substance use screen (CAGE-AID)', priority: 'high', assignTo: 'care_manager', type: 'follow_up' } }],
  settings: { whoMayFill, lockedContent: true },
  source: { name: 'CAGE Adapted to Include Drugs (CAGE-AID)', note: 'Brown RL, Rounds LA. Wisconsin Medical Journal 1995;94:135-140.' },
  license: { status: 'free_with_attribution', holder: 'Brown RL, Rounds LA', confirmBeforeUse: true, attribution: 'CAGE-AID: Brown RL, Rounds LA. Conjoint screening questionnaires for alcohol and other drug abuse. Wisconsin Medical Journal 1995.', terms: 'Widely reproduced without a fee and described as free to use. Confirm before use with members.' },
});

const pendingLabel = (n: number) => `Item ${n}: wording loads when the license is recorded`;
export const dast10 = one({
  schema: 1, key: 'dast10', title: 'DAST-10 (Drug Abuse Screening Test)', languages: ['en'],
  description: 'Ten yes or no questions about drug use in the past 12 months. Item 3 is scored in reverse (No = 1).',
  pages: [{ key: 'p1', sections: [{ key: 'items', fields: Array.from({ length: 10 }, (_, i) => yn(`q${i + 1}`, String(i + 1), pendingLabel(i + 1), 1, { required: true, wordingPending: true })) }] }],
  scoring: [{ key: 'total', label: 'DAST-10 total', method: 'sum', items: Array.from({ length: 10 }, (_, i) => `q${i + 1}`), reverse: ['q3'], max: 10, bands: [
    { min: 0, max: 0, label: 'No problems reported', severity: 'none' }, { min: 1, max: 2, label: 'Low level', severity: 'low' },
    { min: 3, max: 5, label: 'Moderate level', severity: 'moderate' }, { min: 6, max: 8, label: 'Substantial level', severity: 'high' },
    { min: 9, max: 10, label: 'Severe level', severity: 'critical' },
  ] }],
  alerts: [{ key: 'positive', when: { field: '$score.total', op: 'gte', value: 3 }, severity: 'moderate', flag: 'drug_screen_positive',
    message: 'Moderate or higher level of drug-related problems. Offer a referral for assessment.', task: { subject: 'Follow up on a positive drug use screen (DAST-10)', priority: 'high', assignTo: 'care_manager', type: 'follow_up' } }],
  settings: { whoMayFill, lockedContent: true },
  source: { name: 'Drug Abuse Screening Test, 10-item version (DAST-10)', note: 'Skinner HA. Addictive Behaviors 1982;7(4):363-371.' },
  license: { status: 'permission_needed', holder: 'Harvey A. Skinner, PhD, and the Centre for Addiction and Mental Health, Toronto', confirmBeforeUse: true,
    attribution: '© 1982 Harvey A. Skinner, PhD, and the Centre for Addiction and Mental Health, Toronto, Canada.',
    terms: 'Copyrighted. May be reproduced for non-commercial use; use inside a commercial product needs the author’s permission. The item wording is not shipped. Record the permission, then load the wording as a new version.' },
});

const epdsOptions: FormOption[] = [0, 1, 2, 3].map((n) => ({ value: n, label: `Answer ${n + 1}: wording loads when the license is recorded`, score: n }));
export const epds = one({
  schema: 1, key: 'epds', title: 'Edinburgh Postnatal Depression Scale (EPDS)', languages: ['en'],
  description: 'Ten questions about the past 7 days. Each answer is worth 0 to 3 in the order printed; items 3 and 5 to 10 are scored in reverse.',
  pages: [{ key: 'p1', sections: [{ key: 'items', fields: Array.from({ length: 10 }, (_, i) => choice(`q${i + 1}`, String(i + 1), pendingLabel(i + 1), epdsOptions, { required: true, wordingPending: true })) }] }],
  scoring: [{ key: 'total', label: 'EPDS total', method: 'sum', items: Array.from({ length: 10 }, (_, i) => `q${i + 1}`), reverse: ['q3', 'q5', 'q6', 'q7', 'q8', 'q9', 'q10'], max: 30, bands: [
    { min: 0, max: 9, label: 'Depression not likely', severity: 'none' }, { min: 10, max: 12, label: 'Possible depression', severity: 'moderate' },
    { min: 13, max: 30, label: 'Probable depression', severity: 'high' },
  ] }],
  alerts: [
    // Item 10 (thoughts of self-harm) is one of the reverse-scored items: the first printed answer is the most frequent.
    { key: 'item10', when: { field: 'q10', op: 'lt', value: 3 }, severity: 'critical', flag: 'suicide_risk', notifySupervisor: true,
      message: 'The member reported thoughts of self-harm (question 10). Follow the agency’s suicide risk procedure now.', task: suicideTask },
    { key: 'positive', when: { field: '$score.total', op: 'gte', value: 10 }, severity: 'moderate', flag: 'perinatal_depression_screen_positive',
      message: 'Possible or probable depression (10 or more). Arrange a clinical follow-up.', task: { subject: 'Follow up on a positive perinatal depression screen (EPDS)', priority: 'high', assignTo: 'care_manager', type: 'follow_up' } },
  ],
  settings: { whoMayFill, lockedContent: true },
  source: { name: 'Edinburgh Postnatal Depression Scale', note: 'Cox JL, Holden JM, Sagovsky R. British Journal of Psychiatry 1987;150:782-786. Cut-offs (10 possible, 13 probable) are the commonly used ones; the agency’s clinical lead confirms them.' },
  license: { status: 'permission_needed', holder: 'The Royal College of Psychiatrists', confirmBeforeUse: true,
    attribution: '© 1987 The Royal College of Psychiatrists. Cox JL, Holden JM, Sagovsky R (1987). Detection of postnatal depression: development of the 10-item Edinburgh Postnatal Depression Scale. British Journal of Psychiatry, 150, 782-786.',
    terms: 'Clinicians may copy the scale for their own use with the source quoted. Distribution to others or republication in any medium, including software, needs written permission from the Royal College of Psychiatrists. The item wording is not shipped. Record the permission, then load the wording as a new version.' },
});

// ---------------------------------------------------------------------------------------------
// DHCS 8765 A and C: Screening Tools for Medi-Cal Mental Health Services (01/2023), APL 25-010
// ---------------------------------------------------------------------------------------------

const dhcsLicense = { status: 'government_form' as const, holder: 'California Department of Health Care Services', attribution: 'DHCS 8765 (01/2023). Wording, order and scoring as published by DHCS (APL 25-010).', terms: 'May be built into software if wording, order and scoring stay intact. No questions may be added. Translations only as published by DHCS.' };
const dhcsBands: ScoreBand[] = [
  { min: 0, max: 5, label: 'Refer to the managed care plan for a clinical assessment', severity: 'low', result: 'refer_mcp' },
  { min: 6, max: 99, label: 'Refer to the county mental health plan for a clinical assessment', severity: 'moderate', result: 'refer_mhp' },
];
const crisisNote = 'NOTE: If yes, do not finish the screening and handle according to existing emergency or crisis protocols.';
const sudNote = 'NOTE: If yes, continue the screening and coordinate referral to the county behavioral health plan for substance use disorder assessment after the screening is completed.';
const suicidalityNote = 'NOTE: If yes, continue the screening and immediately coordinate referral to a clinician for further evaluation of suicidality after the screening is completed.';
const homicidalityNote = 'NOTE: If yes, continue the screening and immediately coordinate referral to a clinician for further evaluation of homicidality after the screening is completed.';
const mhpStopNote = 'NOTE: If yes, stop the screening and refer to the MHP for clinical assessment.';
const whereOptions: FormOption[] = [
  { value: 'mcp', label: 'Their Medi-Cal managed care plan' }, { value: 'mhp', label: 'The county mental health plan' }, { value: 'other', label: 'Somewhere else (for example a private therapist)' },
];
const clinicianTask = { subject: 'Screening: coordinate a referral to a clinician today (flagged answer)', priority: 'urgent' as const, assignTo: 'author' as const, type: 'follow_up' };
const sudTask = { subject: 'Screening: offer a referral to the county behavioral health plan for a substance use assessment', priority: 'high' as const, assignTo: 'author' as const, type: 'follow_up' };
const dhcsSettings = {
  whoMayFill: ['staff'] as Array<'staff' | 'member'>, lockedContent: true, practiceModeSetting: 'screeningDesignated',
  resultNote: 'Completing this screening tool is not an assessment.',
};
const crisisStop = { key: 'crisis', when: yes('q1'), outcome: 'crisis', severity: 'critical' as const, message: 'Emergency or crisis: do not finish the screening. Follow the agency’s emergency or crisis procedure now. No score is given.' };

export const dhcs8765Adult = one({
  schema: 1, key: 'dhcs_8765_a', title: 'Adult Screening Tool for Medi-Cal Mental Health Services (DHCS 8765 A)', languages: ['en'],
  description: 'For members age 21 and older who are not already receiving mental health services. Ask every question in full, in order, as far as the member can respond.',
  pages: [{ key: 'p1', sections: [{ key: 'items', fields: [
    yn('q1', '1', 'Is this an emergency or crisis situation?', undefined, { note: crisisNote }),
    { key: 'q2', number: '2', type: 'long_text', label: 'Can you tell me the reason you are seeking mental health services today?' },
    yn('q3', '3', 'Are you currently receiving mental health treatment?', undefined, { note: 'NOTE: If the individual is currently receiving mental health services from their MCP or MHP, do not finish the screening. Instead, connect them with their current provider for further assessment.' }),
    { key: 'q3_where', number: '3', type: 'single_choice', label: 'If yes, where are you receiving those services?', options: whereOptions, showIf: yes('q3'), help: 'Staff record which kind of provider the member named.' },
    { key: 'q3_detail', number: '3', type: 'short_text', label: 'Provider or place named by the member', showIf: yes('q3') },
    yn('q4', '4', 'Have you ever sought help before today for your mental health needs?', 1),
    yn('q5', '5', 'Are you currently taking, or have you ever taken, any prescription mental health medication?', 1),
    yn('q6', '6', 'Are you without housing or a safe place to sleep?', 1),
    yn('q7', '7', 'Are you having difficulties in important areas of your life like school, work, relationships, or housing, because of how you are feeling or due to your mental health?', 1),
    yn('q8', '8', 'Have you recently had any changes or challenges with areas of your life, such as personal hygiene, sleep, energy level, appetite, weight, sexual activity, concentration, or motivation?', 1),
    yn('q9', '9', 'Have you completely withdrawn from all or almost all of your relationships, such as family, friends, or other important people?', 1),
    yn('q10', '10', 'Have you sought emergency treatment for emotional distress or been admitted to a psychiatric hospital in the past year?', 1),
    yn('q10a', '10a', 'If yes, have you had more than one hospitalization?', 1, { showIf: yes('q10') }),
    yn('q10b', '10b', 'If yes, was your last hospitalization within the last six months?', 1, { showIf: yes('q10') }),
    yn('q11', '11', 'In the past month, have you had thoughts about ending your life, wished you were dead, or wished you could go to sleep and not wake up?', 2, { note: suicidalityNote }),
    yn('q12', '12', 'Have you recently engaged in any self-harming behavior like cutting or hurting yourself?', 2),
    yn('q13', '13', 'Are you concerned about your current level of alcohol or drug use?', undefined, { note: sudNote }),
    yn('q14', '14', 'Has alcohol or any other drug or medication caused you to behave in a way that was dangerous to yourself or others (e.g., impaired driving, overdose, aggression, loss of memory, being arrested, etc.)?', undefined, { note: sudNote }),
  ] }] }],
  // Unanswered or refused questions score 0. Points cannot be changed. Maximum 13.
  scoring: [{ key: 'total', label: 'Total score', method: 'sum', items: ['q4', 'q5', 'q6', 'q7', 'q8', 'q9', 'q10', 'q10a', 'q10b', 'q11', 'q12'], max: 13, openIsZero: true, bands: dhcsBands }],
  stops: [
    crisisStop,
    { key: 'already_receiving', when: { all: [yes('q3'), { field: 'q3_where', op: 'in', value: ['mcp', 'mhp'] }] }, outcome: 'already_receiving', severity: 'moderate',
      message: 'The member is already receiving mental health services from their plan. Do not finish the screening. Connect them with their current provider. No score is given.',
      task: { subject: 'Screening stopped: connect the member with their current mental health provider', priority: 'high', assignTo: 'author', type: 'follow_up' } },
  ],
  alerts: [
    { key: 'suicidality', when: yes('q11'), severity: 'critical', flag: 'suicide_risk', notifySupervisor: true, message: 'Question 11 was answered Yes. After the screening, immediately coordinate a referral to a clinician for further evaluation of suicidality.', task: clinicianTask },
    { key: 'substance_use', when: { any: [yes('q13'), yes('q14')] }, severity: 'moderate', flag: 'substance_use_referral_offer', message: 'A substance use question was answered Yes. Offer a referral to the county behavioral health plan for a substance use disorder assessment. The member may decline.', task: sudTask },
    { key: 'treatment_elsewhere', when: { all: [yes('q3'), { field: 'q3_where', op: 'eq', value: 'other' }] }, severity: 'low', flag: 'mh_treatment_outside_plan', message: 'The member is receiving mental health treatment outside their plan. The screening continues.' },
  ],
  validations: [
    { key: 'age_unknown', when: { field: '$ctx.member.age', op: 'not_answered' }, level: 'error', message: 'The member’s age is not known. Record the date of birth before using a screening tool.' },
    { key: 'age_under_21', when: { field: '$ctx.member.age', op: 'lt', value: 21 }, level: 'error', message: 'This member is age 20 or younger. Switch to the Youth Screening Tool.' },
  ],
  prefill: [],
  settings: dhcsSettings,
  source: { name: 'DHCS 8765 A, Adult Screening Tool for Medi-Cal Mental Health Services', edition: '01/2023', url: 'https://www.dhcs.ca.gov/wp-content/uploads/2025/10/DHCS-8765-A.pdf', note: 'APL 25-010 (3 June 2025).' },
  license: dhcsLicense,
});

interface YouthWording { q3: string; q4: string; q4where: string; q4note: string; q5: string; q6: string; q7: string; q8: string; q9: string; q10: string; q11: string; q12: string; q13: string; q14: string; q15: string; q16: string; q17: string; q18: string; q19: string; q20: string; q21: string; q22: string; q23: string; q2note: string }
const pcpNote = 'NOTE: If the child/youth is age 3 or younger and has not seen a pediatrician in over 6 months or age 4 and older and has not seen a pediatrician or primary care physician (PCP) in over a year, continue the screening and connect them to their MCP for a pediatrician/PCP visit.';

function youthTool(key: string, version: 'self' | 'behalf', title: string, w: YouthWording): FormDefinition {
  const other = version === 'self' ? 'someone_else' : 'self';
  return {
    schema: 1, key, title, languages: ['en'],
    description: 'For members under age 21 who are not already receiving mental health services. Question 2 decides which version is used. Ask every question in full, in order.',
    pages: [{ key: 'p1', sections: [{ key: 'items', fields: [
      yn('q1', '1', 'Is this an emergency or crisis situation?', undefined, { note: crisisNote }),
      { key: 'q2', number: '2', type: 'single_choice', label: 'Are you calling about yourself or about someone else?', options: [{ value: 'self', label: 'Myself' }, { value: 'someone_else', label: 'Someone else' }], note: w.q2note },
      { key: 'q2_who', number: '2', type: 'short_text', label: 'If calling about someone else, who are you calling about and what is your relationship to them?', showIf: { field: 'q2', op: 'eq', value: 'someone_else' } },
      { key: 'q3', number: '3', type: 'long_text', label: w.q3 },
      yn('q4', '4', w.q4, undefined, { note: w.q4note }),
      { key: 'q4_where', number: '4', type: 'single_choice', label: w.q4where, options: whereOptions, showIf: yes('q4'), help: 'Staff record which kind of provider was named.' },
      { key: 'q4_detail', number: '4', type: 'short_text', label: 'Provider or place named', showIf: yes('q4') },
      { key: 'q5', number: '5', type: 'short_text', label: w.q5, note: pcpNote },
      { key: 'q5_months', number: '5', type: 'number', label: 'Months since that visit', help: 'Staff entry, worked out from the answer. Leave empty if not known.', validation: { min: 0, max: 252, integer: true } },
      yn('q6', '6', w.q6, undefined, { note: mhpStopNote }),
      yn('q7', '7', w.q7, undefined, { note: mhpStopNote }),
      yn('q8', '8', w.q8, 1),
      yn('q9', '9', w.q9, undefined, { note: mhpStopNote }),
      yn('q10', '10', w.q10, 1), yn('q11', '11', w.q11, 1), yn('q12', '12', w.q12, 1), yn('q13', '13', w.q13, 1),
      yn('q14', '14', w.q14, 1), yn('q15', '15', w.q15, 1), yn('q16', '16', w.q16, 1),
      yn('q17', '17', w.q17, undefined, { note: sudNote }),
      yn('q18', '18', w.q18, 1),
      yn('q19', '19', w.q19, 2, { note: suicidalityNote }),
      yn('q20', '20', w.q20, 2, { note: suicidalityNote }),
      yn('q21', '21', w.q21, 2, { note: homicidalityNote }),
      yn('q22', '22', w.q22, 2), yn('q23', '23', w.q23, 2),
    ] }] }],
    // Maximum 19. Questions 6, 7 and 9 are not scored: a Yes stops the screening.
    scoring: [{ key: 'total', label: 'Total score', method: 'sum', items: ['q8', 'q10', 'q11', 'q12', 'q13', 'q14', 'q15', 'q16', 'q18', 'q19', 'q20', 'q21', 'q22', 'q23'], max: 19, openIsZero: true, bands: dhcsBands }],
    stops: [
      crisisStop,
      { key: 'already_receiving', when: { all: [yes('q4'), { field: 'q4_where', op: 'in', value: ['mcp', 'mhp'] }] }, outcome: 'already_receiving', severity: 'moderate',
        message: 'The child or youth is already receiving mental health services from their plan. Do not finish the screening. Connect them with their current provider. No score is given.',
        task: { subject: 'Screening stopped: connect the member with their current mental health provider', priority: 'high', assignTo: 'author', type: 'follow_up' } },
      { key: 'mhp_criteria', when: { any: [yes('q6'), yes('q7'), yes('q9')] }, outcome: 'refer_mhp', severity: 'moderate',
        message: 'Question 6, 7 or 9 was answered Yes. Stop the screening and refer to the county mental health plan for a clinical assessment. No score is given.',
        task: { subject: 'Screening stopped: refer to the county mental health plan for a clinical assessment', priority: 'high', assignTo: 'author', type: 'follow_up' } },
    ],
    alerts: [
      { key: 'suicidality', when: { any: [yes('q19'), yes('q20')] }, severity: 'critical', flag: 'suicide_risk', notifySupervisor: true, message: 'Question 19 or 20 was answered Yes. After the screening, immediately coordinate a referral to a clinician for further evaluation of suicidality.', task: clinicianTask },
      { key: 'homicidality', when: yes('q21'), severity: 'critical', flag: 'harm_to_others_risk', notifySupervisor: true, message: 'Question 21 was answered Yes. After the screening, immediately coordinate a referral to a clinician for further evaluation of homicidality.', task: clinicianTask },
      { key: 'substance_use', when: yes('q17'), severity: 'moderate', flag: 'substance_use_referral_offer', message: 'Question 17 was answered Yes. Offer a referral to the county behavioral health plan for a substance use disorder assessment. It may be declined.', task: sudTask },
      { key: 'pcp_gap', severity: 'low', flag: 'primary_care_gap',
        when: { any: [
          { all: [{ field: '$ctx.member.age', op: 'lte', value: 3 }, { field: 'q5_months', op: 'gt', value: 6 }] },
          { all: [{ field: '$ctx.member.age', op: 'gte', value: 4 }, { field: 'q5_months', op: 'gt', value: 12 }] },
        ] },
        message: 'The last pediatrician or primary care visit was too long ago. Continue the screening and connect the member to their plan for a visit.',
        task: { subject: 'Screening: offer help to arrange a pediatrician or primary care visit through the plan', priority: 'normal', assignTo: 'author', type: 'follow_up' } },
      { key: 'pcp_unknown', severity: 'low', flag: 'primary_care_visit_unknown', when: { all: [{ field: 'q5', op: 'answered' }, { field: 'q5_months', op: 'not_answered' }] }, message: 'The time since the last pediatrician or primary care visit is not recorded. Check whether a visit is overdue.' },
      { key: 'minor_consent', severity: 'low', when: { all: [{ field: '$ctx.member.age', op: 'gte', value: 12 }, { field: '$ctx.member.age', op: 'lte', value: 17 }] }, message: 'This member is 12 to 17. Follow the minor consent standards (APL 24-019) before sharing information with a parent or guardian.' },
      { key: 'treatment_elsewhere', when: { all: [yes('q4'), { field: 'q4_where', op: 'eq', value: 'other' }] }, severity: 'low', flag: 'mh_treatment_outside_plan', message: 'Mental health treatment is being received outside the plan. The screening continues.' },
    ],
    validations: [
      { key: 'age_unknown', when: { field: '$ctx.member.age', op: 'not_answered' }, level: 'error', message: 'The member’s age is not known. Record the date of birth before using a screening tool.' },
      { key: 'age_21_plus', when: { field: '$ctx.member.age', op: 'gte', value: 21 }, level: 'error', message: 'This member is age 21 or older. Switch to the Adult Screening Tool.' },
      { key: 'wrong_version', when: { field: 'q2', op: 'eq', value: other }, level: 'error', fields: ['q2'],
        message: version === 'self' ? 'The caller is asking about someone else. Switch to the “Respondent on Behalf of Youth” version of the tool.' : 'The caller is asking about themself. Switch to the “Youth Respondent” version of the tool.' },
    ],
    settings: dhcsSettings,
    source: { name: `DHCS 8765 C, Youth Screening Tool for Medi-Cal Mental Health Services (${version === 'self' ? 'Youth Respondent' : 'Respondent on Behalf of Youth'})`, edition: '01/2023', url: 'https://www.dhcs.ca.gov/wp-content/uploads/2025/10/DHCS-8765-C.pdf', note: 'APL 25-010 (3 June 2025).' },
    license: dhcsLicense,
  };
}

export const dhcs8765YouthSelf = youthTool('dhcs_8765_c_youth', 'self', 'Youth Screening Tool for Medi-Cal Mental Health Services (DHCS 8765 C), Youth Respondent', {
  q2note: 'NOTE: If someone else, please switch to the “Respondent on Behalf of Youth” version of the tool.',
  q3: 'Can you tell me the reason you are seeking mental health services today?',
  q4: 'Are you currently receiving mental health treatment?', q4where: 'If yes, where are you receiving those services?',
  q4note: 'NOTE: If the individual is currently receiving mental health services from their MCP or MHP, do not finish the screening. Instead, connect them with their current provider for further assessment.',
  q5: 'When was the last time you saw your pediatrician or primary care doctor?',
  q6: 'Are you currently or have you ever been in juvenile hall, on probation, or under court supervision?',
  q7: 'Are you currently in foster care or involved in the child welfare system?',
  q8: 'Have you ever been in foster care or involved in the child welfare system?',
  q9: 'Are you currently without housing or a safe place to sleep?',
  q10: 'Have you ever been without housing or a safe place to sleep?',
  q11: 'Are you having thoughts, feelings or behaviors that make it hard for you at home, school, or work?',
  q12: 'Are you having thoughts, feelings, or behaviors that make it hard to be with your friends or have fun?',
  q13: 'Are you often absent from school, work, or activities due to not feeling well?',
  q14: 'Is the person who takes care of you often not around or unable to take care of you?',
  q15: 'Do you feel unsupported or unsafe?', q16: 'Is anyone hurting you?',
  q17: 'Are you having trouble with drugs or alcohol?',
  q18: 'Is anyone in your family or who lives with you having trouble with drugs or alcohol?',
  q19: 'Do you hurt yourself on purpose?',
  q20: 'In the past month, have you had thoughts about ending your life, wished you were dead, or wished you could go to sleep and never wake up?',
  q21: 'Do you have plans to hurt others?',
  q22: 'Has someone outside of your family told you that you need help with anxiety, depression, or your behaviors?',
  q23: 'Have you been seen in the hospital to get help for a mental health condition within the last six months?',
});

export const dhcs8765YouthBehalf = youthTool('dhcs_8765_c_behalf', 'behalf', 'Youth Screening Tool for Medi-Cal Mental Health Services (DHCS 8765 C), Respondent on Behalf of Youth', {
  q2note: 'NOTE: If calling about themself, switch to the “Youth Respondent” version of the tool.',
  q3: 'Can you tell me the reason you are seeking mental health services for the child/youth today?',
  q4: 'Is the child/youth currently receiving mental health treatment?', q4where: 'If yes, where are they receiving those services?',
  q4note: 'NOTE: If the individual is currently receiving mental health services from their MCP or MHP or MCP do not finish the screening. Instead, connect them with their current provider for further assessment.',
  q5: 'When was the last time the child/youth saw their pediatrician or primary care provider?',
  q6: 'Is the child/youth currently or have they ever been in juvenile hall, on probation, or under court supervision?',
  q7: 'Is the child/youth currently in foster care or involved in the child welfare system?',
  q8: 'Has the child/youth ever been in foster care or involved in the child welfare system?',
  q9: 'Is the child/youth currently without housing or a safe place to sleep?',
  q10: 'Has the child/youth ever been without housing or a safe place to sleep?',
  q11: 'Is the child/youth having thoughts, feelings or behaviors that make it hard for them at home, school, or work?',
  q12: 'Is the child/youth having thoughts, feelings, or behaviors that make it hard to be with their friends or have fun?',
  q13: 'Is the child/youth often absent from school, work, or activities due to not feeling well?',
  q14: 'Is the primary caretaker for the child/youth often not around or unable to take care of the child/youth?',
  q15: 'Does the child/youth feel unsupported or unsafe?', q16: 'Is anyone hurting the child/youth?',
  q17: 'Is the child/youth having trouble with drugs or alcohol?',
  q18: 'Is anyone in the child/youth’s family or who lives with them having trouble with drugs or alcohol?',
  q19: 'Does the child/youth self-harm or behave in a manner that may cause harm to themselves?',
  q20: 'In the past month, has the child/youth had thoughts about ending their life, wished they were dead, or wished they could go to sleep and never wake up?',
  q21: 'Does the child/youth have plans to hurt others?',
  q22: 'Has someone outside of the child/youth’s family said that the child/youth needs help with anxiety, depression, or their behaviors?',
  q23: 'Has the child/youth been seen in a hospital for a mental health condition within the last six months?',
});

/** Score override on DHCS 8765 A/C (APL 25-010 p.9). The recorded score never changes. */
export const dhcsOverride = {
  practitionerTypes: [
    'Licensed Clinical Social Worker', 'Licensed Professional Clinical Counselor', 'Licensed Marriage and Family Therapist', 'Licensed Psychologist',
    'Psychiatric Physician Assistant', 'Psychiatric Nurse Practitioner', 'Licensed Physician',
  ],
  counterparts: 'or their waivered, Registered or Clinical Trainee counterparts',
  reasons: {
    HIGHER: { text: 'Additional information was provided during the screening indicating a higher level of services than NSMHS is needed.', result: 'refer_mhp' },
    LOWER: { text: 'Additional information was provided during the screening indicating a lower level of services than SMHS is needed.', result: 'refer_mcp' },
  },
} as const;

export interface StandardForm { definition: FormDefinition; category: 'instrument' | 'note_template' | 'assessment' | 'consent' | 'intake' | 'other'; noteTypes?: string[]; minAge?: number; maxAge?: number }

/** Instruments the library lists and nobody may switch on: no license or permission is recorded for them, and their wording is not shipped or written from memory. */
const unlicensed = (key: string, title: string): FormDefinition => ({
  schema: 1, key, title, languages: ['en'], description: 'Listed for the record. The license is not recorded and the wording is not loaded.',
  pages: [{ key: 'p1', sections: [{ key: 'items', fields: [{ key: 'wording', type: 'instructions', label: 'Wording not loaded', wordingPending: true }] }] }],
  settings: { whoMayFill: ['staff'] }, source: { name: title, note: 'No source document or edition is on file.' },
  license: { status: 'not_recorded', confirmBeforeUse: true, terms: 'No license or permission is recorded. Record one before loading the wording.' },
});
export const unlicensedInstruments: StandardForm[] = ([
  ['phq_a', 'PHQ-A (PHQ-9 modified for adolescents)'], ['pcl5', 'PCL-5 (PTSD Checklist for DSM-5)'], ['ace', 'ACE (Adverse Childhood Experiences questionnaire)'], ['mdq', 'MDQ (Mood Disorder Questionnaire)'],
  ['vanderbilt', 'Vanderbilt ADHD rating scales'], ['psc17', 'PSC-17 (Pediatric Symptom Checklist)'], ['whodas2', 'WHODAS 2.0 (WHO Disability Assessment Schedule)'], ['cans', 'CANS (Child and Adolescent Needs and Strengths)'],
  ['ansa', 'ANSA (Adult Needs and Strengths Assessment)'], ['locus', 'LOCUS / CALOCUS (level of care utilization system)'], ['prapare', 'PRAPARE'], ['hunger_vital_sign', 'Hunger Vital Sign'],
] as const).map(([key, title]) => ({ definition: unlicensed(key, title), category: 'instrument' as const }));

export const standardInstruments: StandardForm[] = [
  { definition: phq9, category: 'instrument' }, { definition: phq2, category: 'instrument' }, { definition: gad7, category: 'instrument' },
  { definition: auditC, category: 'instrument' }, { definition: cssrsScreener, category: 'instrument' }, { definition: ahcHrsn, category: 'instrument' },
  { definition: cageAid, category: 'instrument' }, { definition: dast10, category: 'instrument' }, { definition: epds, category: 'instrument' },
  { definition: dhcs8765Adult, category: 'instrument', minAge: 21 },
  { definition: dhcs8765YouthSelf, category: 'instrument', maxAge: 20 }, { definition: dhcs8765YouthBehalf, category: 'instrument', maxAge: 20 },
  ...unlicensedInstruments,
];

/** The few words for a row, by the sentence of the follow-up, so that forms published before have them too. A sign of danger has none: it is always told in full. */
export const FOLLOW_UP_SHORT: Record<string, string> = {
  'Follow up on a positive depression screen (PHQ-9)': 'Follow up on the PHQ-9', 'Give the PHQ-9 after a positive PHQ-2': 'Give the PHQ-9', 'Follow up on a positive anxiety screen (GAD-7)': 'Follow up on the GAD-7',
  'Follow up on a positive alcohol screen (AUDIT-C)': 'Follow up on the AUDIT-C', 'Follow up on a positive substance use screen (CAGE-AID)': 'Follow up on the CAGE-AID', 'Follow up on a positive drug use screen (DAST-10)': 'Follow up on the DAST-10',
  'Follow up on a positive perinatal depression screen (EPDS)': 'Follow up on the EPDS', 'Screening: offer a referral to the county behavioral health plan for a substance use assessment': 'Offer a county referral',
  'Screening stopped: connect the member with their current mental health provider': 'Contact the current provider', 'Screening stopped: refer to the county mental health plan for a clinical assessment': 'Refer to the county plan',
  'Screening: offer help to arrange a pediatrician or primary care visit through the plan': 'Offer help to book a visit', 'Assessment: arrange the follow-up assessment for long-term services': 'Arrange the next assessment',
};
