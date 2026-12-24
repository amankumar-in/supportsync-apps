// The wording the consent forms start from. The state's own forms (ASCMI and its revocation) are fixed: only the state changes
// them, and a Spanish edition is entered from the state's own publication. The agency forms are drafts for the agency's lawyer.
// The telehealth text is DHCS model language, copied word for word from "Telehealth Policy Implementation Patient Consent:
// Model Language"; the agency only fills its blank ("For example").
import { badRequest } from '../../lib/errors.js';
import { ascmiAnswers, ascmiContactChoices, ascmiForms, ascmiPermissionText, ascmiRevocationForm, type AscmiType } from '../clinical/rules.js';

export type Texts = Record<string, string>;
export interface SignerQuestion { key: string; text: string; answers: string[]; /** Which answer means yes. */ yes: number; /** The consent a yes records and a no declines. */ consent_type?: string | null }
export interface Entry { key: string; label: string; text: string; long?: boolean }

export const CONTACT_KEY = 'CONTACT';
export const PERMISSION_NAMES: Record<string, string> = { SUD_PART2: 'Substance use treatment records', HOUSING: 'Housing information', MENTAL_HEALTH: 'Mental health information', IDD: 'Intellectual and developmental disability information', HIV: 'HIV test results', GENETIC: 'Genetic test results' };

const ASCMI_TITLE = 'Authorization to Share Confidential Member Information';
export const STATE_FORMS = ['ascmi_ab133', 'ascmi_non_ab133', 'ascmi_revocation'] as const;
export type StateForm = (typeof STATE_FORMS)[number];
export const isStateForm = (key: string): key is StateForm => (STATE_FORMS as readonly string[]).includes(key);
/** The editions the product started with. A later one is new to every agency, which approves it before anybody signs it; consents keep the edition they were signed on (CLIN-185). */
export const FIRST_EDITIONS: Record<StateForm, string> = { ascmi_ab133: 'Revised 08/2025, Version 2.0', ascmi_non_ab133: 'New 08/2025, Version 2.0', ascmi_revocation: 'New 08/2025' };
export const stateFormNumber = (key: StateForm) => (key === 'ascmi_revocation' ? ascmiRevocationForm : ascmiForms[key]);

export function stateEntries(key: StateForm): Entry[] {
  if (key === 'ascmi_revocation') return [
    { key: 'title', label: 'Title', text: `${ASCMI_TITLE}: revocation` },
    { key: 'intro', label: 'Purpose', long: true, text: 'Use this Form if you want to take back your consent for Care Partners to share certain types of your information.' },
    { key: 'effect', label: 'What it changes', long: true, text: 'By completing the ASCMI Revocation Form, any data that you selected “Yes” to sharing in the ASCMI Form will be changed to “No / Does not apply to me.” If you are interested in changing only some of your consent preferences, complete a new ASCMI Form.' },
  ];
  const type: AscmiType = key;
  return [
    { key: 'title', label: 'Title', text: ASCMI_TITLE },
    ...ascmiForms[type].permissions.map((p) => ({ key: `question_${p}`, label: PERMISSION_NAMES[p] ?? p, long: true, text: ascmiPermissionText[p] ?? p })),
    { key: 'answer_yes', label: 'Answer: yes', text: ascmiAnswers[0] }, { key: 'answer_no', label: 'Answer: no', text: ascmiAnswers[1] },
    { key: `question_${CONTACT_KEY}`, label: 'Contact question', text: 'Do you give permission for your Care Partners to contact you via text or phone call?' },
    ...ascmiContactChoices.map((c, i) => ({ key: `contact_${i}`, label: `Contact answer ${i + 1}`, text: c })),
  ];
}

/** Lines the software adds around the state's text. They are ours, so they are translated here. */
export const FRAME = {
  english: {
    member: 'Member', dob: 'Date of birth', mark: 'Mark one answer for each question. Nothing is marked for you.', ownMark: 'Your care team will ask you only about this: the question about substance use information. Nothing is marked for you.',
    answered: 'These are the answers you gave when the form was explained to you. If any is not what you chose, do not sign: decline, and tell your care team.', your_answer: 'Your answer',
    closing: 'Signing is your choice. If you do not sign, the information above is not shared, and it does not change your care or your benefits. You can cancel this permission at any time.',
    signature: 'Signature', date: 'Date', page: (n: number, of: number) => `Page ${n} of ${of}`, version: 'version', phone: 'Phone number on file',
    roles: { member: 'Member', helper: 'Helper signing for the member', staff: 'Staff', outside: 'Outside party' } as Record<string, string>,
  },
  spanish: {
    member: 'Miembro', dob: 'Fecha de nacimiento', mark: 'Marque una respuesta para cada pregunta. No hay nada marcado por usted.', ownMark: 'Su equipo de cuidado solo le preguntará sobre esto: la pregunta sobre información de uso de sustancias. No hay nada marcado por usted.',
    answered: 'Estas son las respuestas que usted dio cuando le explicaron el formulario. Si alguna no es lo que eligió, no firme: elija no firmar y avise a su equipo de cuidado.', your_answer: 'Su respuesta',
    closing: 'Firmar es su decisión. Si no firma, la información de arriba no se comparte, y eso no cambia su atención ni sus beneficios. Puede cancelar este permiso en cualquier momento.',
    signature: 'Firma', date: 'Fecha', page: (n: number, of: number) => `Página ${n} de ${of}`, version: 'versión', phone: 'Número de teléfono registrado',
    roles: { member: 'Miembro', helper: 'Persona que firma por el miembro', staff: 'Personal', outside: 'Otra persona' } as Record<string, string>,
  },
};

/** The kinds of consent, for the member app in Spanish. A form's own approved Spanish title comes first. */
export const CONSENT_NAMES_ES: Record<string, string> = {
  privacy_notice: 'Aviso de prácticas de privacidad', services: 'Consentimiento para servicios', telehealth_video: 'Visitas por video', telehealth_audio: 'Visitas por teléfono', recording: 'Grabación', ai_assistance: 'Ayuda de inteligencia artificial',
  text_messaging: 'Mensajes de texto', photo: 'Fotografía', medication_history: 'Historial de medicamentos de farmacias', release_of_information: 'Autorización para compartir información', other: 'Otro',
};
const YES_NO = ['Yes', 'No'];
export interface StarterForm {
  name: string; consent_type: string; valid_months?: number; body: string; summary: string; what_it_means: string; check_question?: string; check_options?: string[]; check_answer?: string; verbal_script?: string;
  questions?: SignerQuestion[]; source: string;
  /** A Spanish draft for the agency's translator to check. Never given for text the state wrote. */
  spanish?: Texts;
}
export const OURS = 'Draft wording from SupportSync for the agency’s lawyer to review.';

export const STARTER_FORMS: StarterForm[] = [
  {
    name: 'Electronic records and signatures', consent_type: 'electronic_records', source: OURS,
    summary: 'You agree to read and sign documents from us on a screen instead of on paper.', what_it_means: 'You can take this back at any time and use paper. Documents you already signed stay signed.',
    body: [
      '## You can have paper instead', 'You do not have to read or sign on a screen. You can ask for paper copies to sign by hand.',
      '## You can change your mind', 'You can take back this agreement at any time. [FEES OR CONDITIONS, OR “THERE IS NO FEE”]. Documents you already signed stay signed.',
      '## What you are agreeing to', 'You agree to read and sign on a screen the documents {{agency.name}} sends you, until you take this back.',
      '## How to take it back or update your details', 'Turn it off in the member website under Consents, or tell {{agency.name}}. Also tell us if your email address or phone number changes.',
      '## How to get a paper copy', 'Ask {{agency.name}} for a paper copy of anything you sign. [FEE FOR PAPER COPIES, OR “THERE IS NO FEE”].',
      '## What you need', 'A phone, tablet or computer with a current web browser and an internet connection. To keep a copy you need to be able to open or print a PDF file.',
    ].join('\n'),
    spanish: {
      title: 'Documentos y firmas electrónicas', summary: 'Usted acepta leer y firmar documentos nuestros en una pantalla en lugar de en papel.', what_it_means: 'Puede retirar este acuerdo en cualquier momento y usar papel. Los documentos que ya firmó siguen firmados.',
      body: [
        '## Puede usar papel', 'No tiene que leer ni firmar en una pantalla. Puede pedir copias en papel para firmar a mano.',
        '## Puede cambiar de opinión', 'Puede retirar este acuerdo en cualquier momento. [CARGOS O CONDICIONES, O “NO HAY NINGÚN CARGO”]. Los documentos que ya firmó siguen firmados.',
        '## Lo que usted acepta', 'Usted acepta leer y firmar en pantalla los documentos que le envíe {{agency.name}}, hasta que retire este acuerdo.',
        '## Cómo retirarlo o actualizar sus datos', 'Desactívelo en el sitio web para miembros, en Consentimientos, o avise a {{agency.name}}. Avise también si cambia su correo electrónico o su número de teléfono.',
        '## Cómo obtener una copia en papel', 'Pida a {{agency.name}} una copia en papel de lo que firme. [CARGO POR COPIAS EN PAPEL, O “NO HAY NINGÚN CARGO”].',
        '## Lo que necesita', 'Un teléfono, tableta o computadora con un navegador actualizado y conexión a internet. Para guardar una copia debe poder abrir o imprimir un archivo PDF.',
      ].join('\n'),
    },
  },
  {
    name: 'Consent for services', consent_type: 'services', source: OURS,
    summary: 'You agree to receive care management from us.', what_it_means: 'Taking part is your choice. You can say no or stop at any time by telling your care team.',
    check_question: 'Can you stop taking part later?', check_options: ['Yes, at any time', 'No, never', 'Only after one year'], check_answer: 'Yes, at any time',
    body: [
      'I agree to receive [ENHANCED CARE MANAGEMENT OR COMMUNITY SUPPORTS SERVICE] from {{agency.name}}.', '', 'I understand that:',
      '- These services are voluntary. I can say no or stop at any time by telling my care team.', '- [WHAT HAPPENS TO OTHER MEDI-CAL SERVICES IF THE MEMBER SAYS NO]',
      '- My care team may share information with my health plan and providers as described in the Notice of Privacy Practices. Sharing that needs my separate permission is asked for separately.',
      '- I can ask questions at any time: {{agency.phone | phone}}.',
    ].join('\n'),
    spanish: {
      title: 'Consentimiento para recibir servicios', summary: 'Usted acepta recibir administración de cuidados de nuestra agencia.', what_it_means: 'Participar es su decisión. Puede decir que no o dejar de participar en cualquier momento avisando a su equipo de cuidado.',
      check_question: '¿Puede dejar de participar más adelante?', check_option_0: 'Sí, en cualquier momento', check_option_1: 'No, nunca', check_option_2: 'Solo después de un año',
      body: [
        'Acepto recibir [SERVICIO DE ADMINISTRACIÓN DE LA ATENCIÓN MEJORADA O APOYOS COMUNITARIOS] de {{agency.name}}.', '', 'Entiendo que:',
        '- Estos servicios son voluntarios. Puedo decir que no o dejar de participar en cualquier momento avisando a mi equipo de cuidado.', '- [QUÉ PASA CON OTROS SERVICIOS DE MEDI-CAL SI EL MIEMBRO DICE QUE NO]',
        '- Mi equipo de cuidado puede compartir información con mi plan de salud y mis proveedores como se describe en el Aviso de prácticas de privacidad. Lo que necesita mi permiso por separado se pide por separado.',
        '- Puedo hacer preguntas en cualquier momento: {{agency.phone | phone}}.',
      ].join('\n'),
    },
  },
  {
    name: 'Telehealth consent', consent_type: 'telehealth_video', source: 'DHCS Telehealth Policy Implementation, Patient Consent: Model Language. Fill the example; do not change other words.',
    summary: 'You choose if you want visits by video or by phone.', what_it_means: 'You can still have visits in person. You can change your mind at any time.',
    check_question: 'Can you still have visits in person?', check_options: ['Yes', 'No', 'Only if the agency agrees'], check_answer: 'Yes',
    body: [
      '1. I agree to receive health care services via telehealth. I understand that:',
      'a. I have the right to access Medi-Cal covered services through an in-person, face-to-face visit or through telehealth.',
      'b. The use of telehealth is voluntary, and I may withdraw my consent to, or stop receiving services through telehealth at any time without affecting my ability to access covered services in the future.',
      'c. Medi-Cal provides coverage for transportation services to in-person services when other resources have been reasonably exhausted.',
      'd. There may be limitations or risks related to receiving services through telehealth as compared to an in-person visit. For example [EXAMPLES].',
      '2. I have read this document carefully, understand the potential limitations and risks of receiving services via telehealth, and have had my questions answered to my satisfaction.',
    ].join('\n'),
    verbal_script: 'Under Medi-Cal you have the option to receive services in person in a face-to-face visit or via telehealth. If you have trouble accessing in person services due to transportation, Medi-Cal provides coverage for transportation services when other resources have been reasonably exhausted. There may be limitations or risks related to receiving services through telehealth rather than in person. For example [EXAMPLES]. If you choose to receive services by telehealth, you may change your mind at any time by letting us know. If you change your mind about using telehealth, you will still have access to Medi-Cal covered services. Knowing all of this, do you want to have the option of receiving services from us now or in the future via telehealth? (Yes/No).',
    questions: [
      { key: 'video', text: 'Do you agree to visits by video?', answers: YES_NO, yes: 0, consent_type: 'telehealth_video' },
      { key: 'audio', text: 'Do you agree to visits by phone (audio only)?', answers: YES_NO, yes: 0, consent_type: 'telehealth_audio' },
    ],
  },
  {
    name: 'Notice of privacy practices: receipt', consent_type: 'privacy_notice', source: OURS,
    summary: 'You confirm that you received our privacy notice.', what_it_means: 'Signing means you received the notice. It does not give any new permission.',
    check_question: 'Does signing give any new permission to share your information?', check_options: ['No', 'Yes'], check_answer: 'No',
    body: ['I received the Notice of Privacy Practices of {{agency.name}}, dated [DATE OF THE NOTICE].', '', 'The notice explains how my information may be used and shared, and my rights. I can ask for another copy at any time.'].join('\n'),
    spanish: {
      title: 'Aviso de prácticas de privacidad: recibo', summary: 'Usted confirma que recibió nuestro aviso de privacidad.', what_it_means: 'Firmar significa que recibió el aviso. No da ningún permiso nuevo.',
      check_question: '¿Firmar da algún permiso nuevo para compartir su información?', check_option_0: 'No', check_option_1: 'Sí',
      body: ['Recibí el Aviso de prácticas de privacidad de {{agency.name}}, con fecha [FECHA DEL AVISO].', '', 'El aviso explica cómo se puede usar y compartir mi información, y mis derechos. Puedo pedir otra copia en cualquier momento.'].join('\n'),
    },
  },
  {
    // Everything that 45 CFR 164.508(c), 42 CFR 2.31(a) and Civil Code 56.11(b) ask for. Who shares what with whom, why and until when is
    // written after the first paragraph for each release (releaseLines in send.ts); who signs for the member, and by what right, stands there too.
    name: 'Release of information', consent_type: 'release_of_information', source: `${OURS} Written from 45 CFR 164.508, 42 CFR 2.31 and California Civil Code 56.11, as read in December 2026.`,
    summary: 'You allow us to share the information listed on this form with the person or organization named on it.', what_it_means: 'Only what is listed is shared, only with who is named, and only until the end date. You can take it back in writing at any time.',
    check_question: 'Can you take back this permission later?', check_options: ['Yes, in writing at any time', 'No, never', 'Only after one year'], check_answer: 'Yes, in writing at any time',
    body: [
      'I, {{member.full_name}}, born {{member.date_of_birth | date}}, allow {{agency.name}} to share the information listed on this form with the person or organization named on it.',
      '## What is shared', 'Only the kinds of information listed on this form. It does not cover psychotherapy notes or substance use counseling notes. Those need a form of their own.',
      '## What it is used for', 'Only the purpose written on this form. Whoever receives it may not use it for anything else, unless I agree or the law allows it.',
      '## This is my choice', 'I do not have to sign. If I do not sign, {{agency.name}} does not share this information. My care, my health plan and my benefits do not depend on it.',
      '## I can take it back', 'I can take back this permission at any time, in writing: on paper to {{agency.name}}, or in the member website under Consents.{{#if agency.phone}} Questions: {{agency.phone | phone}}.{{/if}} Taking it back does not undo what was shared before {{agency.name}} received my request.',
      '## After it is shared', 'Whoever receives my information might share it again, and federal privacy law might then no longer protect it.',
      'Records of substance use treatment have extra federal protection (42 CFR Part 2). This form does not allow anyone to use them in a civil, criminal, administrative or legislative case against me.',
      '## My copy', 'I have the right to a copy of this form. {{agency.name}} gives me one when I sign, and I can ask for more copies, on paper or as a file.',
    ].join('\n'),
    spanish: {
      title: 'Autorización para compartir información', summary: 'Usted nos permite compartir la información que aparece en este formulario con la persona u organización que se nombra en él.', what_it_means: 'Solo se comparte lo que aparece en la lista, solo con quien se nombra y solo hasta la fecha final. Puede retirar el permiso por escrito en cualquier momento.',
      check_question: '¿Puede retirar este permiso más adelante?', check_option_0: 'Sí, por escrito en cualquier momento', check_option_1: 'No, nunca', check_option_2: 'Solo después de un año',
      body: [
        'Yo, {{member.full_name}}, con fecha de nacimiento {{member.date_of_birth | date}}, permito que {{agency.name}} comparta la información que aparece en este formulario con la persona u organización que se nombra en él.',
        '## Qué se comparte', 'Solo los tipos de información que aparecen en este formulario. No incluye notas de psicoterapia ni notas de consejería por consumo de sustancias. Para esas notas se necesita otro formulario.',
        '## Para qué se usa', 'Solo para el propósito escrito en este formulario. Quien la reciba no puede usarla para otra cosa, a menos que yo lo acepte o la ley lo permita.',
        '## Es mi decisión', 'No tengo que firmar. Si no firmo, {{agency.name}} no comparte esta información. Mi atención, mi plan de salud y mis beneficios no dependen de esto.',
        '## Puedo retirarlo', 'Puedo retirar este permiso en cualquier momento, por escrito: en papel a {{agency.name}}, o en el sitio web para miembros, en Consentimientos.{{#if agency.phone}} Preguntas: {{agency.phone | phone}}.{{/if}} Retirarlo no cambia lo que se compartió antes de que {{agency.name}} recibiera mi solicitud.',
        '## Después de compartirla', 'Quien reciba mi información podría compartirla otra vez, y es posible que la ley federal de privacidad ya no la proteja.',
        'Los registros de tratamiento por consumo de sustancias tienen protección federal adicional (42 CFR Parte 2). Este formulario no permite que nadie los use en un caso civil, penal, administrativo o legislativo en mi contra.',
        '## Mi copia', 'Tengo derecho a una copia de este formulario. {{agency.name}} me da una cuando firmo, y puedo pedir más copias, en papel o como archivo.',
      ].join('\n'),
    },
  },
  {
    // The key of each question is the topic it allows (messaging/rules.ts), without its underscore: an answer of yes is what lets that kind of text go out.
    name: 'Text messages', consent_type: 'text_messaging', source: OURS,
    summary: 'You choose what we may text you about.', what_it_means: 'You can say no and still get all services. Reply STOP to any text to stop them all.',
    check_question: 'How can you stop the texts?', check_options: ['Reply STOP to any of them', 'You cannot stop them', 'Only by writing a letter'], check_answer: 'Reply STOP to any of them',
    body: [
      'I agree to get text messages from {{agency.name}} at the phone number I gave, about what I choose below. Some texts are sent automatically.', '',
      '- Agreeing is not a condition of getting services.', '- How many texts I get depends on my care.', '- My phone company may charge for messages and data.',
      '- Texts are not private. Other people who use the phone may see them. We do not write health details in a text.', '- I can stop at any time: reply STOP, change it on the member website, or tell {{agency.name}}. For help, reply HELP{{#if agency.phone}} or call {{agency.phone | phone}}{{/if}}.',
      '- I will tell {{agency.name}} if my phone number changes.',
    ].join('\n'),
    questions: [
      { key: 'appointments', text: 'May we text you about your appointments?', answers: YES_NO, yes: 0 },
      { key: 'todos', text: 'May we text you when there is something for you to do or a document to sign?', answers: YES_NO, yes: 0 },
      { key: 'secureNotice', text: 'May we text you when you have a new secure message?', answers: YES_NO, yes: 0 },
      { key: 'notices', text: 'May we text you news and notices from the agency, such as a change of office hours?', answers: YES_NO, yes: 0 },
      { key: 'safetyCall', text: 'May we text you to ask you to call us?', answers: YES_NO, yes: 0 },
    ],
    spanish: {
      title: 'Mensajes de texto', summary: 'Usted elige sobre qué podemos enviarle mensajes de texto.', what_it_means: 'Puede decir que no y seguir recibiendo todos los servicios. Responda STOP a cualquier mensaje para no recibir más.',
      check_question: '¿Cómo puede dejar de recibir los mensajes?', check_option_0: 'Responder STOP a cualquiera de ellos', check_option_1: 'No se puede', check_option_2: 'Solo por carta',
      body: [
        'Acepto recibir mensajes de texto de {{agency.name}} en el número de teléfono que di, sobre lo que elijo abajo. Algunos mensajes se envían de forma automática.', '',
        '- Aceptar no es una condición para recibir servicios.', '- La cantidad de mensajes que recibo depende de mi atención.', '- Mi compañía telefónica puede cobrarme por mensajes y datos.',
        '- Los mensajes de texto no son privados. Otras personas que usan el teléfono pueden verlos. No escribimos detalles de salud en un mensaje de texto.', '- Puedo dejar de recibirlos en cualquier momento: responder STOP, cambiarlo en el sitio web para miembros o avisar a {{agency.name}}. Para obtener ayuda, responder HELP{{#if agency.phone}} o llamar al {{agency.phone | phone}}{{/if}}.',
        '- Avisaré a {{agency.name}} si cambia mi número de teléfono.',
      ].join('\n'),
      question_appointments: '¿Podemos enviarle mensajes de texto sobre sus citas?', answer_appointments_0: 'Sí', answer_appointments_1: 'No',
      question_todos: '¿Podemos enviarle un mensaje de texto cuando tenga algo por hacer o un documento por firmar?', answer_todos_0: 'Sí', answer_todos_1: 'No',
      question_secureNotice: '¿Podemos enviarle un mensaje de texto cuando tenga un nuevo mensaje seguro?', answer_secureNotice_0: 'Sí', answer_secureNotice_1: 'No',
      question_notices: '¿Podemos enviarle por mensaje de texto avisos de la agencia, como un cambio de horario?', answer_notices_0: 'Sí', answer_notices_1: 'No',
      question_safetyCall: '¿Podemos enviarle un mensaje de texto para pedirle que nos llame?', answer_safetyCall_0: 'Sí', answer_safetyCall_1: 'No',
    },
  },
  {
    name: 'Recording and AI note-taking', consent_type: 'recording', source: OURS,
    summary: 'You choose if we may record visits and use an AI tool to help write notes.', what_it_means: 'Saying no does not change your services. You can change your mind at any time.',
    check_question: 'If you say no, do your services change?', check_options: ['No', 'Yes'], check_answer: 'No',
    body: [
      '{{agency.name}} asks for your permission to record some calls and visits, and to use an AI tool that helps staff write notes.', '',
      '- Why: [PURPOSE]', '- Who can see or hear it: [ROLES]', '- How long we keep it: [RETENTION PERIOD]', '- Saying no will not change your services. You can change your mind at any time, and we will stop from then on.', '- Staff will ask everyone at the start of each recorded call or visit.',
    ].join('\n'),
    questions: [
      { key: 'record', text: 'May we record calls and visits with you?', answers: YES_NO, yes: 0, consent_type: 'recording' },
      { key: 'ai', text: 'May we use an AI tool to help write notes about your calls and visits?', answers: YES_NO, yes: 0, consent_type: 'ai_assistance' },
    ],
    spanish: {
      title: 'Grabación y notas con inteligencia artificial', summary: 'Usted elige si podemos grabar visitas y usar una herramienta de inteligencia artificial que ayuda a escribir notas.', what_it_means: 'Decir que no no cambia sus servicios. Puede cambiar de opinión en cualquier momento.',
      check_question: '¿Cambian sus servicios si dice que no?', check_option_0: 'No', check_option_1: 'Sí',
      body: [
        '{{agency.name}} le pide permiso para grabar algunas llamadas y visitas, y para usar una herramienta de inteligencia artificial que ayuda al personal a escribir notas.', '',
        '- Para qué: [PROPÓSITO]', '- Quién puede verlo u oírlo: [PUESTOS]', '- Cuánto tiempo lo guardamos: [PLAZO]', '- Decir que no no cambiará sus servicios. Puede cambiar de opinión en cualquier momento y dejaremos de hacerlo desde entonces.', '- El personal preguntará a todos al inicio de cada llamada o visita grabada.',
      ].join('\n'),
      question_record: '¿Podemos grabar las llamadas y visitas con usted?', answer_record_0: 'Sí', answer_record_1: 'No',
      question_ai: '¿Podemos usar una herramienta de inteligencia artificial para ayudar a escribir notas sobre sus llamadas y visitas?', answer_ai_0: 'Sí', answer_ai_1: 'No',
    },
  },
];

/** The questions of a consent form, checked before they are saved: each has words, at least two answers and one that means yes. */
export function checkQuestions(value: unknown): SignerQuestion[] {
  if (!Array.isArray(value)) throw badRequest('Questions must be a list.');
  if (value.length > 12) throw badRequest('A form can ask up to 12 questions.');
  const keys = new Set<string>(); const texts = new Set<string>();
  return value.map((raw, index) => {
    const q = raw as Partial<SignerQuestion>;
    const text = String(q.text ?? '').trim();
    const answers = (Array.isArray(q.answers) ? q.answers : []).map((a) => String(a).trim()).filter(Boolean);
    const key = String(q.key ?? '').trim() || `q${index + 1}`;
    if (!text) throw badRequest(`Question ${index + 1} is required.`);
    if (answers.length < 2 || new Set(answers).size !== answers.length) throw badRequest(`Question ${index + 1} needs at least two different answers.`);
    if (!/^[A-Za-z0-9]+$/.test(key) || keys.has(key)) throw badRequest(`Question ${index + 1} needs its own key.`);
    if (texts.has(text)) throw badRequest(`Question ${index + 1} is the same as another question.`);
    const yes = Number(q.yes ?? 0);
    if (!Number.isInteger(yes) || yes < 0 || yes >= answers.length) throw badRequest(`Question ${index + 1}: choose the answer that means yes.`);
    keys.add(key); texts.add(text);
    return { key, text, answers, yes, consent_type: q.consent_type || null };
  });
}

/** The lines a release of information adds under the agency's own text. */
export const RELEASE_FRAME = {
  english: { from: 'Who shares it', what: 'Information that may be shared', who: 'Who may receive it', why: 'Purpose', asked: 'At the member’s request', ends: 'This permission ends', atLatest: 'and at the latest one year after it is signed', signsFor: 'Signs for the member', authority: 'Authority to sign' },
  spanish: { from: 'Quién la comparte', what: 'Información que se puede compartir', who: 'Quién puede recibirla', why: 'Propósito', asked: 'A petición del miembro', ends: 'Este permiso termina', atLatest: 'y a más tardar un año después de la firma', signsFor: 'Firma por el miembro', authority: 'Autoridad para firmar' },
};
export const CATEGORY_NAMES_ES: Record<string, string> = {
  general_medical: 'Información médica', health_insurance: 'Información del seguro médico', mental_health: 'Información de salud mental', sud_part2: 'Registros de tratamiento por consumo de sustancias (Parte 2)', sud_other: 'Información sobre consumo de sustancias no cubierta por la Parte 2',
  housing: 'Información de vivienda', idd: 'Información sobre discapacidad intelectual y del desarrollo', hiv: 'Resultados de pruebas de VIH', genetic: 'Resultados de pruebas genéticas', criminal_legal: 'Información legal penal', minor_consent_service: 'Un servicio que un menor autorizó por sí mismo', reproductive_health: 'Salud reproductiva', gender_affirming_care: 'Atención de afirmación de género',
};
