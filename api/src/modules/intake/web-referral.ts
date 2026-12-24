// The referral form an agency puts on its website (MEMB-078, EXCH-201). A person asks for help for themself, or somebody asks for
// them; what they send arrives as a referral in the inbox, marked as from the web form. It is published, approved and switched on like
// every public form (modules/crm/forms.ts). (Precedent: county "no wrong door" online referral forms: who is asking, who needs help, why.)
// The questions are fixed, because each one is a field of the referral. Spanish is written here and marked as not reviewed.
import { mailIn, small } from '../messaging/mail.js';
import type { Ctx } from '../../lib/context.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { agencyToday } from '../../lib/agency-date.js';
import { openTags } from '../../db/scope.js';
import { fieldError } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { createRecord } from '../../platform/engine.js';
import { queueOutbox } from '../scheduling/tables.js';

export type Lang = 'en' | 'es';
type Both = [string, string];

/** Who sends the form, and what the referral then says about where it came from. */
const SENDERS: Array<[string, Both, string]> = [
  ['self', ['I am asking for myself', 'Es para mí'], 'self_or_family'],
  ['family', ['Family member or friend', 'Familiar o amigo(a)'], 'self_or_family'],
  ['provider', ['Doctor or clinic', 'Médico o clínica'], 'provider'],
  ['hospital', ['Hospital', 'Hospital'], 'hospital'],
  ['community', ['Community organization or school', 'Organización comunitaria o escuela'], 'community_partner'],
  ['county', ['County agency', 'Agencia del condado'], 'county'],
  ['other', ['Someone else', 'Otra persona'], 'other'],
];
const OTHERS = SENDERS.map(([value]) => value).filter((v) => v !== 'self');

interface Ask { key: string; label: Both; /** The same question put to a person asking for themself, and to somebody asking for another. */ self?: Both; other?: Both; help?: Both; type: string; required?: boolean; for?: 'self' | 'other'; options?: Array<[string, Both]> }
const QUESTIONS: Ask[] = [
  { key: 'person_last_name', label: ['Last name', 'Apellido'], self: ['Your last name', 'Su apellido'], other: ['Their last name', 'Apellido de la persona'], type: 'text', required: true },
  { key: 'person_dob', label: ['Date of birth', 'Fecha de nacimiento'], self: ['Your date of birth', 'Su fecha de nacimiento'], other: ['Their date of birth', 'Fecha de nacimiento de la persona'], type: 'date', required: true },
  { key: 'person_cin', label: ['Medi-Cal ID number', 'Número de Medi-Cal'], help: ['It is on the Medi-Cal card (CIN).', 'Está en la tarjeta de Medi-Cal (CIN).'], type: 'text' },
  { key: 'person_language', label: ['Preferred language', 'Idioma preferido'], self: ['What language should we use?', '¿En qué idioma le hablamos?'], other: ['What language does the person speak best?', '¿Qué idioma habla mejor la persona?'], type: 'picklist', options: [['english', ['English', 'Inglés']], ['spanish', ['Spanish', 'Español']], ['other', ['Another language', 'Otro idioma']]] },
  { key: 'phone', label: ['Phone', 'Teléfono'], type: 'phone', required: true, for: 'self' },
  { key: 'email', label: ['Email', 'Correo electrónico'], type: 'email', for: 'self' },
  { key: 'person_phone', label: ['Their phone, if known', 'Teléfono de la persona, si lo sabe'], type: 'phone', for: 'other' },
  { key: 'referrer_name', label: ['Your name', 'Su nombre'], type: 'text', required: true, for: 'other' },
  { key: 'referrer_relationship', label: ['Your organization or relationship to the person', 'Su organización o relación con la persona'], type: 'text', for: 'other' },
  { key: 'referrer_phone', label: ['Your phone', 'Su teléfono'], type: 'phone', required: true, for: 'other' },
  { key: 'referrer_email', label: ['Your email', 'Su correo electrónico'], type: 'email', for: 'other' },
  { key: 'member_aware', label: ['Does the person know you are asking for help for them?', '¿La persona sabe que usted está pidiendo ayuda para ella?'], type: 'picklist', required: true, for: 'other', options: [['yes', ['Yes', 'Sí']], ['no', ['No', 'No']], ['unsure', ['Not sure', 'No sé']]] },
];
const REASON: Ask = { key: 'reason', label: ['What kind of help is needed?', '¿Qué tipo de ayuda se necesita?'], self: ['What do you need help with?', '¿Con qué necesita ayuda?'], other: ['What does the person need help with?', '¿Con qué necesita ayuda la persona?'],
  help: ['For example: a place to live, food, rides to the doctor.', 'Por ejemplo: vivienda, comida, transporte al médico.'], type: 'textarea', required: true };
const SENDER: Both = ['Who is filling out this form?', '¿Quién llena este formulario?'];
const PROGRAM: Both = ['Which program?', '¿Qué programa?'];
/** The number and the language come last: neither is needed to ask for help. */
const LAST = ['person_cin', 'person_language'];
/** What is said under a question left unanswered. The question stands right above it. */
const unanswered = (choice: boolean, lang: Lang) => (choice ? (lang === 'es' ? 'Elija una respuesta.' : 'Choose an answer.') : lang === 'es' ? 'Escriba una respuesta.' : 'Answer this question.');

export const REFERRAL_CONSENT: Both = ['You may contact me about this request.', 'Pueden comunicarse conmigo sobre esta solicitud.'];

/** The programs the agency chose to offer on this form, in its order, that are still open. */
const offered = async (agencyId: string, ids: string[]) => (ids.length ? query<{ id: string; name: string }>(`select id, name from o_program where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null and coalesce(status, 'active') <> 'closed' order by array_position($2::uuid[], id)`, [agencyId, ids]) : []);

export async function referralQuestions(agencyId: string, programIds: string[], lang: Lang) {
  const i = lang === 'es' ? 1 : 0; const programs = await offered(agencyId, programIds);
  const one = (q: Ask) => ({ key: q.key, label: q.label[i], selfLabel: q.self?.[i], otherLabel: q.other?.[i], help: q.help?.[i], type: q.type, required: q.required === true, hidden: false, options: q.options?.map(([value, label]) => ({ value, label: label[i] })) });
  // A question for one kind of sender is asked once for each value it shows after.
  const ask = (q: Ask) => (q.for === 'other' ? { ...one(q), showIf: { key: 'sender', value: OTHERS } } : q.for === 'self' ? { ...one(q), showIf: { key: 'sender', value: ['self'] } } : one(q));
  return [
    { key: 'sender', label: SENDER[i], type: 'picklist', required: true, hidden: false, options: SENDERS.map(([value, label]) => ({ value, label: label[i] })) },
    ...QUESTIONS.filter((q) => !LAST.includes(q.key)).map(ask),
    ask(REASON),
    ...(programs.length > 1 ? [{ key: 'program_id', label: PROGRAM[i], type: 'picklist', required: true, hidden: false, options: programs.map((p) => ({ value: p.id, label: p.name })) }] : []),
    ...QUESTIONS.filter((q) => LAST.includes(q.key)).map(ask),
  ];
}

/** A referral that arrives from outside, whichever page or partner form sent it. */
export interface InboundReferral {
  person: { first_name: string; last_name: string; dob: string; cin?: string; phone?: string; language?: string; aware?: string };
  programId: string; reason: string;
  /** Values of the lists `referral_origin` and `referral_arrival`. */
  origin: string; arrivedBy: string;
  referrer: { name?: string; relationship?: string; phone?: string; email?: string; organizationId?: string; contactId?: string };
  /** The words the sender agreed to. Nothing is taken without them. */
  consent: string;
  ownerId: string | null;
}

/** What a robot advertising something writes. A person describing a need does not paste three web addresses. */
const junk = (words: string) => (words.match(/https?:\/\/|www\./gi)?.length ?? 0) >= 3 || /\[url=|<a\s+href/i.test(words);

/**
 * Creates the incoming referral in the inbox. The same sender sending the same request again (a double tap, a reload) gets the number
 * already given and no second referral; anything else is created, and the inbox shows who it may be a duplicate of.
 * Junk is dropped and answered like any other, so that the robot learns nothing.
 */
export async function takeInboundReferral(ctx: Ctx, input: InboundReferral): Promise<{ reference: string | null; repeat?: boolean }> {
  if (!input.consent) throw fieldError('consent', 'Consent is required.');
  const { person, referrer } = input;
  if (junk(`${input.reason} ${person.first_name} ${person.last_name} ${referrer.name ?? ''} ${referrer.relationship ?? ''}`)) return { reference: null };
  const [again] = await openTags('arrival', () => query<{ number: string }>(
    `select number from o_referral where agency_id = $1 and deleted_at is null and program_id = $2 and lower(person_first_name) = lower($3) and lower(person_last_name) = lower($4) and person_dob = $5::date
       and arrived_by = $6 and lower(coalesce(referrer_email, '')) = lower($7) and right(regexp_replace(coalesce(referrer_phone, ''), '[^0-9]', '', 'g'), 10) = $8 and coalesce(reason, '') = $9 and created_at > $10 order by created_at desc limit 1`,
    [ctx.agency.id, input.programId, person.first_name, person.last_name, person.dob, input.arrivedBy, referrer.email ?? '', (referrer.phone ?? '').replace(/\D/g, '').slice(-10), input.reason, new Date(now().getTime() - 86_400_000)]));
  if (again) return { reference: again.number, repeat: true };
  const record = await createRecord(ctx, 'referral', {
    direction: 'in', status: 'new', program_id: input.programId, origin: input.origin, arrived_by: input.arrivedBy, received_at: now().toISOString(), referral_date: agencyToday(ctx), owner_id: input.ownerId, reason: input.reason,
    person_first_name: person.first_name, person_last_name: person.last_name, person_dob: person.dob, person_cin: person.cin, person_phone: person.phone, person_language: person.language, member_aware: person.aware,
    referrer_name: referrer.name, referrer_relationship: referrer.relationship, referrer_phone: referrer.phone, referrer_email: referrer.email, source_organization_id: referrer.organizationId, source_contact_id: referrer.contactId,
  }, { system: true, incomplete: true });
  const reference = String(record.number);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'create', object: 'referral', recordId: String(record.id), recordLabel: reference, summary: `Received from outside. The sender agreed to: ${input.consent}`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { reference };
}

/** The web page's part: read the answers by its own questions, then hand them to the intake. */
export async function takeWebReferral(ctx: Ctx, form: { config: { programs?: string[]; ownerId?: string | null }; created_by: string | null }, raw: Record<string, unknown>, lang: Lang, consent: string): Promise<{ reference: string | null }> {
  const i = lang === 'es' ? 1 : 0; const word = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const missing = (key: string, choice = false) => fieldError(key, unanswered(choice, lang));
  const sender = SENDERS.find(([value]) => value === raw.sender); if (!sender) throw missing('sender', true);
  const self = sender[0] === 'self';
  const first = word(raw.first_name, 100); if (!first) throw missing('first_name');
  const said: Record<string, string> = {};
  for (const q of [...QUESTIONS, REASON]) {
    if (q.for && (q.for === 'self') !== self) continue;
    const value = word(raw[q.key], q.type === 'textarea' ? 4000 : 200);
    if (!value) { if (q.required) throw missing(q.key, Boolean(q.options)); continue; }
    if (q.options && !q.options.some(([v]) => v === value)) throw missing(q.key, true);
    said[q.key] = value;
  }
  const programs = await offered(ctx.agency.id, form.config.programs ?? []);
  const program = programs.length === 1 ? programs[0] : programs.find((p) => p.id === raw.program_id); if (!program) throw missing('program_id', true);
  const to = self ? said.email : said.referrer_email;
  const { phone, email, person_cin, person_language, person_phone, referrer_name, referrer_relationship, referrer_phone, referrer_email, member_aware } = said;
  const taken = await takeInboundReferral(ctx, {
    person: { first_name: first, last_name: said.person_last_name!, dob: said.person_dob!, cin: person_cin, language: person_language, phone: self ? phone : person_phone, aware: self ? 'yes' : member_aware },
    programId: program.id, reason: said.reason!, origin: sender[2], arrivedBy: 'web_form',
    referrer: self ? { name: `${first} ${said.person_last_name}`, relationship: 'Self', email } : { name: referrer_name, relationship: referrer_relationship, phone: referrer_phone, email: referrer_email },
    consent, ownerId: form.config.ownerId ?? form.created_by,
  });
  // Nothing about health, the program or the person referred: only that it arrived, and the number to quote.
  if (to && taken.reference && !taken.repeat) await queueOutbox({ agencyId: ctx.agency.id, channel: 'email', to, kind: 'referral_received', at: now(), language: lang,
    subject: lang === 'es' ? `Recibimos su formulario: ${ctx.agency.name}` : `We received your form: ${ctx.agency.name}`,
    body: lang === 'es' ? mailIn('es', 'Recibimos su formulario', 'Gracias. Recibimos su solicitud y nos comunicaremos con usted.', { kind: 'facts', facts: [{ label: 'Número de referencia', value: taken.reference }] }, 'Tenga este número a la mano si nos llama.', small('En una emergencia, llame al 911.'))
      : mailIn('en', 'We received your form', 'Thank you. We received your request and will contact you.', { kind: 'facts', facts: [{ label: 'Reference number', value: taken.reference }] }, 'Please have this number at hand if you call us.', small('In an emergency, call 911.')) });
  return { reference: taken.reference };
}
