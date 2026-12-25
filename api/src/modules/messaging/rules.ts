import { spanishIn } from '../languages/review.js';
import { stateNumber } from '../../lib/state-values.js';
import { count } from '../../lib/words.js';
// The sending rules. Everything here is pure (no database, no clock of its own) so it can be tested
// with fictional data. The rules run when a message is about to leave, not when it is drafted.
//
// Sources: product scope Appendix D (MB-050 to MB-061, MB-R rules) and the reference messaging module
// (docs/research/07, Part C.4). Limits the research marks as unconfirmed (texts per day and per week,
// the default allowed hours) are agency settings, flagged "not confirmed", never hard-coded facts.

export type Channel = 'secure' | 'sms' | 'email' | 'note';
/** What a notice is about: the kinds a member can turn off, each for texts and for email. */
export type NoticeEvent = 'todo' | 'appointment' | 'message' | 'document' | 'bill';
export type Purpose = 'operational' | 'action_prompt' | 'secure_prompt' | 'sensitive';
export type RecipientKind = 'member' | 'helper' | 'contact' | 'lead' | 'staff' | 'unknown';

// ---------- Time zones and quiet hours ----------

/** Wall-clock parts of an instant in a time zone. */
export function localParts(at: Date, timeZone: string): { year: number; month: number; day: number; hour: number; minute: number; weekday: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '0';
  return { year: Number(get('year')), month: Number(get('month')), day: Number(get('day')), hour: Number(get('hour')) % 24, minute: Number(get('minute')), weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')) };
}

/** The instant at which a zone's wall clock shows the given date and time (handles daylight saving). */
export function zonedTime(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wanted;
  for (let i = 0; i < 3; i += 1) {
    const p = localParts(new Date(guess), timeZone);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    if (shown === wanted) break;
    guess += wanted - shown;
  }
  return new Date(guess);
}

export const validTimeZone = (timeZone: string | null | undefined): timeZone is string => {
  if (!timeZone) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone }); return true; } catch { return false; }
};

/** "21:00", "21:00:00" or "9:5" as minutes after midnight; null when it is not a time. */
export function parseClock(value: string | null | undefined): number | null {
  const match = /^(\d{1,2}):(\d{1,2})(?::\d{1,2})?$/.exec(String(value ?? '').trim());
  if (!match) return null;
  const h = Number(match[1]); const m = Number(match[2]);
  return h > 23 || m > 59 ? null : h * 60 + m;
}

/** A time zone as people say it: "Pacific Time". */
const zoneWords = (zone: string, at: Date): string => { const name = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longGeneric' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value; return !name || name.startsWith('GMT') ? zone.split('/').pop()!.replace(/_/g, ' ') : name; };
export const formatClock = (minutes: number): string => {
  const h = Math.floor(minutes / 60); const m = minutes % 60;
  return `${h % 12 === 0 ? 12 : h % 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
};

export interface QuietResult { quiet: boolean; allowedAt: Date; startMinutes: number | null; endMinutes: number | null }

/**
 * Quiet hours run from `start` to `end` on the person's own clock. They may cross midnight
 * (21:00 to 08:00) or sit inside one day (12:00 to 14:00). The end minute itself is allowed.
 * Equal start and end, or a missing value, means no quiet hours.
 */
export function quietHours(at: Date, timeZone: string, start: string | null | undefined, end: string | null | undefined): QuietResult {
  const s = parseClock(start); const e = parseClock(end);
  if (s === null || e === null || s === e) return { quiet: false, allowedAt: at, startMinutes: s, endMinutes: e };
  const p = localParts(at, timeZone);
  const nowMinutes = p.hour * 60 + p.minute;
  const crosses = s > e;
  const quiet = crosses ? nowMinutes >= s || nowMinutes < e : nowMinutes >= s && nowMinutes < e;
  if (!quiet) return { quiet: false, allowedAt: at, startMinutes: s, endMinutes: e };
  // The window ends today unless we are in the evening part of a window that crosses midnight.
  const endsTomorrow = crosses && nowMinutes >= s;
  const day = new Date(Date.UTC(p.year, p.month - 1, p.day + (endsTomorrow ? 1 : 0)));
  const allowedAt = zonedTime(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), Math.floor(e / 60), e % 60, timeZone);
  return { quiet: true, allowedAt, startMinutes: s, endMinutes: e };
}

// ---------- Replies to a text: STOP, START, HELP ----------

export const STOP_WORDS = ['STOP', 'QUIT', 'END', 'REVOKE', 'OPT OUT', 'CANCEL', 'UNSUBSCRIBE', 'STOPALL'];
export const START_WORDS = ['START', 'UNSTOP', 'YES'];
export const HELP_WORDS = ['HELP', 'INFO'];
export type InboundKind = 'stop' | 'start' | 'help' | 'confirm' | 'change' | 'message';

const startsWithWord = (text: string, words: string[]) => words.find((w) => text === w || text.startsWith(`${w} `));

/**
 * What an incoming text means. A stop word alone, or a message of at most three words that starts
 * with one, is an opt-out. A sentence that merely contains "stop" goes to staff.
 */
export function classifyInbound(body: string): { kind: InboundKind; keyword: string | null } {
  const text = body.trim().toUpperCase().replace(/[.!]+$/g, '').replace(/\s+/g, ' ');
  if (!text) return { kind: 'message', keyword: null };
  const words = text.split(' ').length;
  const stop = startsWithWord(text, STOP_WORDS);
  if (stop && (text === stop || words <= 3)) return { kind: 'stop', keyword: stop };
  if (START_WORDS.includes(text)) return { kind: 'start', keyword: text };
  if (HELP_WORDS.includes(text)) return { kind: 'help', keyword: text };
  if (text === '1') return { kind: 'confirm', keyword: '1' };
  if (text === '2') return { kind: 'change', keyword: '2' };
  return { kind: 'message', keyword: null };
}

/** A date that many working days later (Saturdays and Sundays are skipped; holidays are not known here). */
export function businessDaysAfter(from: Date, days: number): Date {
  const out = new Date(from.getTime());
  let left = days;
  while (left > 0) {
    out.setUTCDate(out.getUTCDate() + 1);
    const day = out.getUTCDay();
    if (day !== 0 && day !== 6) left -= 1;
  }
  return out;
}

export const stopConfirmation = (agencyName: string, startRestores = false, phone?: string | null) => `${agencyName}: You will not get more texts from us.${startRestores ? ' Reply START to resume.' : ` To get them again, call ${phone || 'our office'}.`}`;
export const startConfirmation = (agencyName: string) => `${agencyName}: You will get texts from us again. Reply STOP to opt out.`;
export const helpReply = (agencyName: string, phone: string | null | undefined) => `${agencyName}: For help${phone ? ` call ${phone}` : ' call our office'}. Reply STOP to opt out.`;

// ---------- Frequency cap ----------

export interface FrequencyCaps { perDay: number | null; perWeek: number | null }
/** Texts to a number given for care, without a written agreement: 47 CFR 64.1200(a)(9)(iv), one a day and three a week. An agency can only be stricter. */
export const givenCaps = () => ({ perDay: stateNumber('text_day_limit'), perWeek: stateNumber('text_week_limit') });
/** Money may not be a subject of such a text. */
const MONEY = /\$\s?\d|(?<![\p{L}\p{N}])(?:(?<!utility |electric |electricity |water |gas |phone )bills?|billing|invoices?|payments?|co-?pays?|account balance|balance due|your balance|(?:billing|account) statements?|you owe|past due|amount due|facturas?|pagos?|saldo|adeuda|debe pagar|su estado de cuenta)(?![\p{L}\p{N}])/iu;
export const moneyIn = (text: string): string | null => MONEY.exec(text)?.[0] ?? null;

/** Counts are messages already sent or waiting for this phone number or email address. */
/** `given`: the text rests on a number that the person gave for their care. The federal limits then hold, whatever the agency allows. */
export function frequencyCheck(sentLastDay: number, sentLastWeek: number, caps: FrequencyCaps, given = false): { allowed: boolean; reason: string | null } {
  const GIVEN_CAPS = givenCaps();
  if (given && sentLastDay >= GIVEN_CAPS.perDay) return { allowed: false, reason: `This number already got a text in the last 24 hours. Without a written agreement the limit is ${GIVEN_CAPS.perDay} a day.` };
  if (given && sentLastWeek >= GIVEN_CAPS.perWeek) return { allowed: false, reason: `This number already got ${count(sentLastWeek, 'text')} in the last 7 days. Without a written agreement the limit is ${GIVEN_CAPS.perWeek} a week.` };
  if (caps.perDay !== null && caps.perDay >= 0 && sentLastDay >= caps.perDay) {
    return { allowed: false, reason: `This person has already been sent ${sentLastDay} ${sentLastDay === 1 ? 'message' : 'messages'} in the last 24 hours. Your agency’s limit is ${caps.perDay} a day.` };
  }
  if (caps.perWeek !== null && caps.perWeek >= 0 && sentLastWeek >= caps.perWeek) {
    return { allowed: false, reason: `This person has already been sent ${count(sentLastWeek, 'message')} in the last 7 days. Your agency’s limit is ${caps.perWeek} a week.` };
  }
  return { allowed: true, reason: null };
}

// ---------- Templates ----------

export type MergeData = Record<string, Record<string, unknown> | undefined>;
export interface Rendered { text: string; missing: string[] }
const MERGE = /\{\{\s*([a-z_]+)\.([a-z0-9_]+)\s*(?:\|([^}]*))?\}\}/gi;

/**
 * Fills merge fields such as {{member.first_name}} or {{member.preferred_name|there}} (the part after
 * the bar is used when the value is empty). Fields with no value and no fallback are listed in `missing`.
 */
export function renderTemplate(template: string, data: MergeData): Rendered {
  const missing: string[] = [];
  const text = template.replace(MERGE, (_whole, group: string, key: string, fallback: string | undefined) => {
    const value = data[group.toLowerCase()]?.[key.toLowerCase()];
    if (value !== undefined && value !== null && String(value).trim() !== '') return String(value);
    if (fallback !== undefined) return fallback.trim();
    missing.push(`${group}.${key}`);
    return '';
  });
  return { text: text.replace(/[ \t]{2,}/g, ' ').replace(/ ([,.!?])/g, '$1').trim(), missing: [...new Set(missing)] };
}

export const mergeFieldsIn = (template: string): string[] => [...new Set([...template.matchAll(MERGE)].map((m) => `${m[1]!.toLowerCase()}.${m[2]!.toLowerCase()}`))];

export interface TemplateVariant { id: string; language: string | null; variant_of_id: string | null; active?: boolean | null; approved?: boolean | null }

/**
 * The version of a template to use for a person: their language, else the agency's default language,
 * else English, else the original. A translation counts only once it is approved. `usedFallback` tells staff the person's
 * language was not available.
 */
export function pickVariant<T extends TemplateVariant>(all: T[], templateId: string, language: string | null | undefined, defaultLanguage = 'english'): { template: T | null; usedFallback: boolean } {
  const chosen = all.find((t) => t.id === templateId);
  if (!chosen) return { template: null, usedFallback: false };
  const rootId = chosen.variant_of_id ?? chosen.id;
  const family = all.filter((t) => (t.id === rootId || (t.variant_of_id === rootId && t.approved === true)) && t.active !== false);
  const by = (lang: string | null | undefined) => (lang ? family.find((t) => (t.language ?? 'english') === lang) : undefined);
  const wanted = language || defaultLanguage;
  const exact = by(wanted);
  if (exact) return { template: exact, usedFallback: false };
  const fallback = by(defaultLanguage) ?? by('english') ?? family.find((t) => t.id === rootId) ?? chosen;
  return { template: fallback, usedFallback: true };
}

// ---------- Text length ----------

const GSM = '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà^{}\\[~]|€';

/** How a text is billed by carriers: accented and non-Latin letters force a wider encoding and shorter parts. */
export function smsSegments(text: string): { length: number; segments: number; encoding: 'standard' | 'wide'; perSegment: number } {
  const wide = [...text].some((ch) => !GSM.includes(ch));
  const length = wide ? text.length : [...text].reduce((n, ch) => n + ('^{}\\[~]|€'.includes(ch) ? 2 : 1), 0);
  const single = wide ? 70 : 160; const multi = wide ? 67 : 153;
  const segments = length === 0 ? 0 : length <= single ? 1 : Math.ceil(length / multi);
  return { length, segments, encoding: wide ? 'wide' : 'standard', perSegment: segments <= 1 ? single : multi };
}

// ---------- Details that must not leave the secure inbox ----------

const DETAIL_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'a Social Security number', pattern: /\b\d{3}-\d{2}-\d{4}\b/ },
  { label: 'a Medi-Cal ID', pattern: /\b9\d{7}[A-Za-z]\b/ },
  { label: 'a date of birth', pattern: /\b(?:dob|date of birth|born)\b[^.\n]{0,20}\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/i },
  { label: 'a diagnosis or medication', pattern: /\b(?:diagnos(?:is|ed)|prescri(?:bed|ption)|medication|hiv|substance use|rehab|psychiatr|therapy session|lab results? (?:show|are)|mg\b)/i },
  // The same in Spanish: members and staff write in both (COMM-113). The date of birth too.
  { label: 'a date of birth', pattern: /\b(?:fecha de nacimiento|naci[oó])(?![a-zñáéíóú])[^.\n]{0,20}\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/i },
  { label: 'a diagnosis or medication', pattern: /(?<![a-zñáéíóú])(?:diagn[oó]stic[oa]|diagnosticad[oa]|medicamentos?|recetad[oa]|VIH|adicci[oó]n|psiqui[aá]tr|sesi[oó]n de terapia|resultados? de laboratorio)/i },
];

/** Plain-language names of details that look like health or identity information. */
export const detectDetails = (text: string): string[] => [...new Set(DETAIL_PATTERNS.filter((d) => d.pattern.test(text)).map((d) => d.label))];

// ---------- Wording that leaves the secure inbox ----------

/** The words the product writes by itself, in English and Spanish. The person's written language decides. */
export type Lang = 'en' | 'es';
export const langOf = (language: string | null | undefined): Lang => (/^(spanish|español|es)\b/i.test(language ?? '') && spanishIn('messages') ? 'es' : 'en');
export const optOutLine = 'Reply STOP to opt out.';
export const optOutIn = (lang: Lang) => (lang === 'es' ? 'Responda STOP para no recibir más mensajes.' : optOutLine);
export const neutralSms = (agencyName: string, link?: string | null, lang: Lang = 'en') => `${agencyName}: ${lang === 'es' ? 'Tiene un mensaje nuevo' : 'You have a new message'}${link ? ` ${link}` : ''}. ${optOutIn(lang)}`;
export const sensitiveSms = (agencyName: string, lang: Lang = 'en') => `${agencyName}: ${lang === 'es' ? 'Por favor llámenos.' : 'Please call us.'} ${optOutIn(lang)}`;
/** A name that tells what kind of care somebody gets. Such a name is kept out of subject lines, which a lock screen shows. */
export const namesCare = (name: string) => /recovery|mental|behavio|therap|substance|addiction|rehab|counsel|psych|detox|sober|methadone|\bhiv\b|housing|homeless|shelter/i.test(name);
export const neutralEmail = (agencyName: string, link?: string | null, lang: Lang = 'en') => lang === 'es'
  ? { subject: namesCare(agencyName) ? 'Notificación nueva' : `Mensaje nuevo de ${agencyName}`, body: `${agencyName} le envió un mensaje seguro. Inicie sesión para leerlo y responder.${link ? `\n\nLeer el mensaje: ${link}` : ''}` }
  : { subject: namesCare(agencyName) ? 'New notification' : `New message from ${agencyName}`, body: `${agencyName} sent you a secure message. Sign in to read it and reply.${link ? `\n\nRead message: ${link}` : ''}` };
/** Something waits on the member website. It never says what: a lock screen may be read by others. */
export const itemWords = (link: string, lang: Lang, count = 1, agencyName = '') => {
  const named = agencyName.trim() && !namesCare(agencyName) ? agencyName.trim() : null;
  const sms = lang === 'es' ? `Tiene 1 cosa por revisar ${link}` : `You have 1 item to review ${link}`;
  return { sms, subject: lang === 'es' ? (named ? `${named}: tiene algo por revisar` : 'Notificación nueva') : named ? `${named}: you have something to review` : 'New notification', email: lang === 'es' ? `${count === 1 ? 'Tiene algo nuevo' : `Tiene ${count} cosas`} por revisar en su cuenta.\n\nInicie sesión para revisar: ${link}` : `You have ${count === 1 ? 'something new' : `${count} things`} to review in your account.\n\nSign in to review: ${link}` };
};

/** Under every email: who it is from, the agency's own notice, and how to stop email. */
export const emailFoot = (name: string, lang: Lang, unsubscribeUrl?: string | null, notice?: string | null, postal?: string | null): string => {
  const stop = lang === 'es' ? unsubscribeUrl ? `Para no recibir más correos, abra ${unsubscribeUrl}` : 'Para no recibir más correos, responda con la palabra "unsubscribe".' : unsubscribeUrl ? `To stop getting email from us, open ${unsubscribeUrl}` : 'To stop getting email from us, reply with the word "unsubscribe".';
  // Only an announcement to many people carries a way out; a message about somebody’s care does not.
  return [name, postal, notice?.trim(), unsubscribeUrl ? stop : null].filter(Boolean).join('\n');
};
/** The first web address in a text, without the punctuation after it. */
const linkIn = (text: string): string | null => /https?:\/\/[^\s<>"]+/i.exec(text)?.[0].replace(/[.,;:!?)\]]+$/, '') ?? null;
/** The exact words that will leave: agency name in front, opt-out wording at the end, nothing else added. */
export function composeOutside(channel: 'sms' | 'email', purpose: Purpose, body: string, options: { agencyName: string; urgent?: boolean; link?: string | null; subject?: string | null; postal?: string | null; unsubscribeUrl?: string | null; signature?: string | null; notice?: string | null; lang?: Lang }): { subject: string | null; body: string } {
  const name = options.agencyName.trim(); const lang = options.lang ?? 'en';
  if (channel === 'sms') {
    if (purpose === 'sensitive') return { subject: null, body: sensitiveSms(name, lang) };
    if (purpose === 'secure_prompt') return { subject: null, body: neutralSms(name, options.link, lang) };
    // Something that waits: one fixed sentence and the link, whatever was written (COMM-142). Urgent adds “today” (COMM-143).
    if (purpose === 'action_prompt') {
      const link = linkIn(body) ?? options.link; const today = options.urgent ? (lang === 'es' ? ' hoy' : ' today') : '';
      return { subject: null, body: `${name}: ${lang === 'es' ? 'Tiene 1 cosa por revisar' : 'You have 1 item to review'}${today}${link ? ` ${link}` : ''}. ${optOutIn(lang)}` };
    }
    let text = body.trim();
    if (!text.toLowerCase().includes(name.toLowerCase())) text = `${name}: ${text}`;
    if (!/\bSTOP\b/.test(text)) text = `${text}${/[.!?]$/.test(text) ? '' : '.'} ${optOutIn(lang)}`;
    return { subject: null, body: text };
  }
  const footer = `\n\n--\n${emailFoot(name, lang, options.unsubscribeUrl, options.notice, options.postal)}`;
  if (purpose === 'sensitive' || purpose === 'secure_prompt') {
    const neutral = neutralEmail(name, options.link, lang);
    return { subject: neutral.subject, body: neutral.body + footer };
  }
  const text = `${body.trim()}${options.signature ? `\n\n${options.signature.trim()}` : ''}`;
  return { subject: (options.subject ?? '').trim() || (lang === 'es' ? `Un mensaje de ${name}` : `A message from ${name}`), body: text + footer };
}

/** How many characters of a person's own words fit in a text of this agency, once the sender's name, the number to call and the way to stop are added. Null without a limit. */
export function roomInText(agency: { displayName: string; helpPhone: string | null; maxSmsLength: number | null }, lang: Lang): number | null {
  if (agency.maxSmsLength === null) return null; const added = composeOutside('sms', 'operational', 'x.', { agencyName: agency.displayName, lang }).body.length - 2; const call = agency.helpPhone ? ` Call ${agency.helpPhone}.`.length + (lang === 'es' ? 5 : 0) : 0;
  return Math.max(60, agency.maxSmsLength - added - call);
}

// ---------- What a person agreed to ----------

/** What a text can be about. An agreement names these, one by one, for one number. `given`: may also go to a number the person gave for their care, without a written agreement; that list is an
 *  agency setting and starts with the topics marked so. `never`: always needs the written agreement. */
export const TOPICS = {
  appointments: { label: 'Appointments', es: 'Citas', given: true },
  care_notices: { label: 'Follow-up after a visit or hospital stay', es: 'Seguimiento después de una visita o estancia en el hospital', given: true },
  conversation: { label: 'Staff replies', es: 'Respuestas del personal', given: true },
  todos: { label: 'Tasks and documents to sign', es: 'Tareas y documentos por firmar', given: false },
  secure_notice: { label: 'Notice of a new secure message', es: 'Aviso de un nuevo mensaje seguro', given: false },
  notices: { label: 'Agency news and notices', es: 'Avisos de la agencia', given: false },
  safety_call: { label: 'Asking the person to call us', es: 'Avisos para que nos llame', given: false },
  billing: { label: 'Payments and statements', es: 'Pagos y estados de cuenta', given: false, never: true },
} as const satisfies Record<string, { label: string; es: string; given: boolean; never?: true }>;
export type Topic = keyof typeof TOPICS;
export const TOPIC_KEYS = Object.keys(TOPICS) as Topic[];
/** What the agency's texting agreement asks for. Payments are asked for apart. */
export const AGREEMENT_TOPICS: Topic[] = ['appointments', 'todos', 'secure_notice', 'notices', 'safety_call'];
export const topicOf = (purpose: Purpose): Topic => (purpose === 'sensitive' ? 'safety_call' : purpose === 'secure_prompt' ? 'secure_notice' : purpose === 'action_prompt' ? 'todos' : 'conversation');

/** `basis` null: the number on file is not one the person agreed to. */
export interface AgreementFacts { basis: 'number_given' | 'written' | null; topics: string[]; otherNumber?: string | null }
/** Whether a text on this topic rests on the number given for care, not on a written agreement that names the topic. */
export const restsOnNumber = (facts: AgreementFacts, topic: Topic): boolean => facts.basis !== null && !(facts.basis === 'written' && facts.topics.includes(topic));
/** `paid`: the agency’s number is one whose texts may cost the person money, in words. */
export function agreementProblem(facts: AgreementFacts, topic: Topic, givenTopics: string[], text: string, paid: string | null = null, callable = true): string | null {
  const t = TOPICS[topic]; const about = `“${t.label}”`;
  if (!facts.basis) return `No agreement to texts is on file for this number.${facts.otherNumber ? ` The person agreed for the number ending in ${facts.otherNumber.slice(-4)}.` : ''} Ask, then record it.`;
  if (!restsOnNumber(facts, topic)) return null;
  if ('never' in t || !givenTopics.includes(topic)) return facts.basis === 'written' ? `The person’s agreement to texts does not cover ${about}.` : `Texts about ${about} need a written agreement that names them.`;
  // Answers in a conversation are written by a person, one at a time.
  if (topic !== 'conversation' && text.length >= stateNumber('text_length')) return `Without a written agreement a text must be under ${stateNumber('text_length')} characters. This one is ${text.length}.`;
  const money = moneyIn(text); if (money) return `Without a written agreement a text may not be about bills or payments (“${money}”). Take it out, or ask for the agreement.`;
  if (!callable) return 'Without a written agreement a text must say which number to call, and your agency has none on file. Add “Phone number for help” in Setup, Texting and email.';
  return paid;
}

// ---------- The decision ----------

export interface SendInput {
  channel: Channel;
  purpose: Purpose;
  /** The staff member's own words (before the agency name and opt-out wording are added). */
  body: string;
  /** The exact text that would leave (after composeOutside). */
  outsideBody?: string; /** The subject of an email: it is read on lock screens too. */ subject?: string | null;
  fromApprovedTemplate: boolean;
  now: Date;
  urgent?: { reason: string | null } | null;
  agency: { name: string; timeZone: string; quietStart: string | null; quietEnd: string | null; caps: FrequencyCaps; freeTextAllowed: boolean; maxSmsLength: number | null; requireVerified: boolean };
  recipient: {
    kind: RecipientKind;
    address: string | null;
    /** Member or contact permission for this channel (OK to text / OK to email). */
    permission: boolean | null;
    /** For a text to a member or helper: why their agreement does not cover it. */
    agreement?: string | null; /** The text rests on a number given for care, not on a written agreement. */ restsOnNumber?: boolean; /** The member asked for no texts because they are not safe. */ unsafeToText?: boolean; /** Everything that would notify the member is a task for staff instead. */ staffAssisted?: boolean; /** The member turned this kind of notice off for this channel, in words. */ turnedOff?: string | null; /** Discreet notifications: the words are the product's own; `problem` says why nothing can go. */ discreet?: { problem: string | null } | null; /** A “Please call us” text goes only to the number the member named as safe. */ noSafePhone?: boolean;
    /** Someone at the agency confirmed this phone or email belongs to the person. */
    verified: boolean;
    optedOut: boolean;
    timeZone?: string | null;
    quietStart?: string | null;
    quietEnd?: string | null;
    appAccess?: boolean;
    doNotContact?: boolean;
    noBulk?: string | null;
  };
  /** The member the message is about (the recipient, or the person a helper acts for). */
  member?: { safetyHold: boolean; deceased?: boolean; /** Set only for a message that belongs to a case and may not go out after it ended. */ caseClosed?: boolean; /** Why a text or email may not use the contact details on file yet. */ unsafeContact?: string | null } | null;
  helper?: { mayReceiveMessages: boolean; validFrom: string | null; validUntil: string | null; revokedOn: string | null; /** Why the one visibility check keeps this from the helper. */ refused?: string | null } | null;
  sentLastDay: number;
  sentLastWeek: number;
  recipients?: number;
  /** The agency's postal address, which every email to many people carries. */
  postal?: string | null;
}

/** What to tell the person: a message that may not go at all does not also “wait until 9 AM” */
export const reasonsOf = (checks: Check[]): string[] => { const failed = checks.filter((c) => !c.passed); const blocks = failed.filter((c) => c.effect === 'block'); return (blocks.length ? blocks : failed).map((c) => c.message!).filter(Boolean); };
export interface Check { code: string; label: string; passed: boolean; message: string | null; effect: 'block' | 'hold' }
export interface SendDecision {
  outcome: 'send' | 'hold' | 'block';
  /** When a held message may go (end of quiet hours). */
  sendAt: Date | null;
  /** Plain-language reasons, in the order the checks ran. For a refusal only what refuses it, not that it would also have waited. */
  reasons: string[];
  checks: Check[];
  urgentOverride: boolean;
}

export const STAFF_ASSISTED = 'The member doesn’t use the app and doesn’t get texts or emails. Tell them by phone or in person.';
/** The order the checks run in. Every check runs every time; a block always wins over a hold. */
export const CHECK_ORDER = ['do_not_contact', 'audience', 'deceased', 'case_open', 'helper_scope', 'safety_hold', 'staff_assisted', 'safe_contact', 'unsafe', 'discreet', 'address', 'permission', 'agreement', 'own_choice', 'opt_out', 'ownership', 'wording', 'details', 'agency_name', 'length', 'frequency', 'quiet_hours'] as const;

const CHECK_LABELS: Record<(typeof CHECK_ORDER)[number], string> = {
  do_not_contact: 'May be contacted', audience: 'Right kind of message for the people receiving it', deceased: 'The member is living', case_open: 'The case is open', helper_scope: 'Helper is allowed to receive messages', safety_hold: 'Safety hold', staff_assisted: 'Gets notices by text and email', own_choice: 'Wants this kind of notice', safe_contact: 'Contact details checked for safety', unsafe: 'Texts are safe for the member', discreet: 'Discreet notifications', address: 'Phone number or email on file', agreement: 'Agreement covers this kind of text',
  permission: 'Permission for this channel', opt_out: 'Has not opted out', ownership: 'Phone or email confirmed as theirs', wording: 'Approved wording', details: 'No personal details outside the secure inbox',
  agency_name: 'Agency name in the message', length: 'Length', frequency: 'Not too many messages', quiet_hours: 'Quiet hours',
};

const channelWord = (channel: Channel) => (channel === 'sms' ? 'text' : channel === 'email' ? 'email' : 'message');
const today = (at: Date, timeZone: string) => { const p = localParts(at, timeZone); return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`; };

export function evaluateSend(input: SendInput): SendDecision {
  const { channel, purpose, recipient, agency } = input;
  const results = new Map<string, { passed: boolean; message: string | null; effect: 'block' | 'hold' }>();
  const fail = (code: (typeof CHECK_ORDER)[number], message: string, effect: 'block' | 'hold' = 'block') => results.set(code, { passed: false, message, effect });
  const outside = channel === 'sms' || channel === 'email';
  const who = recipient.kind === 'helper' ? 'This helper' : recipient.kind === 'member' ? 'This member' : 'This person';
  const timeZone = validTimeZone(recipient.timeZone) ? recipient.timeZone : agency.timeZone;

  // Internal notes never leave the agency: no outside rules apply.
  if (channel !== 'note') {
    // 0. Nobody writes to someone who asked for that, on any channel.
    if (recipient.doNotContact) fail('do_not_contact', `${who} asked not to be contacted.`);
    // 1. Audience: a message to several people may only be an operational notice.
    if ((input.recipients ?? 1) > 1 && purpose !== 'operational') fail('audience', 'Only operational notices may go to more than one person at a time.');

    else if ((input.recipients ?? 1) > 1 && recipient.noBulk) fail('audience', recipient.noBulk);
    // Nothing goes to, or about, a member who died; and nothing about a case that ended, unless the message is one that may follow it.
    if (input.member?.deceased) fail('deceased', 'The member is recorded as deceased. No message is sent.');
    if (input.member?.caseClosed) fail('case_open', 'The member’s case is closed, so this message is not sent.');
    // 2. Helper scope.
    if (recipient.kind === 'helper') {
      const h = input.helper; const day = today(input.now, timeZone);
      if (!h || !h.mayReceiveMessages) fail('helper_scope', 'This helper is not allowed to receive messages for the member. Change it on the helper’s record if the member has agreed.');
      else if (h.revokedOn && h.revokedOn.slice(0, 10) <= day) fail('helper_scope', 'This helper’s permission was withdrawn.');
      else if (h.validUntil && h.validUntil.slice(0, 10) < day) fail('helper_scope', 'This helper’s permission has ended.');
      else if (h.validFrom && h.validFrom.slice(0, 10) > day) fail('helper_scope', 'This helper’s permission has not started yet.');
      else if (purpose === 'sensitive') fail('helper_scope', 'Sensitive messages never go to a helper.');
      else if (h.refused && !input.member?.safetyHold) fail('helper_scope', `This helper may not hear of this. ${h.refused}.`);
    }

    // 3. Safety hold: nothing to helpers; outside channels carry only "Please call us" wording.
    if (input.member?.safetyHold) {
      if (recipient.kind === 'helper') fail('safety_hold', 'This member has a safety hold. Messages to helpers are blocked until a supervisor lifts it.');
      else if (outside && purpose !== 'sensitive') fail('safety_hold', 'The member has a safety hold. Only a “Please call us” message may be sent by text or email. Choose the Sensitive purpose, or send a secure message.');
    }

    if (outside) {
      // Neither the member nor a helper is written to while nobody has asked how it is safe to reach the member.
      if (input.member?.unsafeContact) fail('safe_contact', input.member.unsafeContact);
      if (channel === 'sms' && recipient.unsafeToText) fail('unsafe', 'It isn’t safe to text this member, so no text can be sent.');
      if (recipient.staffAssisted) fail('staff_assisted', STAFF_ASSISTED);
      if (recipient.turnedOff) fail('own_choice', recipient.turnedOff);
      if (recipient.discreet?.problem) fail('discreet', recipient.discreet.problem);
      // 4. Somewhere to send it.
      if (recipient.noSafePhone) fail('address', 'A “Please call us” text can go only to the member’s safe phone number, and none is recorded. Add one, or call.');
      else if (!recipient.address) fail('address', `${who} has no ${channel === 'sms' ? 'phone number' : 'email address'} on file.`);
      // 5. Permission for the channel.
      if (recipient.permission !== true) {
        fail('permission', recipient.kind === 'member' ? `The member has not agreed to ${channel === 'sms' ? 'texts' : 'email'}. Turn on “OK to ${channel === 'sms' ? 'text' : 'email'}” on the member’s record after they agree.`
          : recipient.kind === 'helper' ? 'The helper is not allowed to receive messages for the member.' : `${who} has asked not to get ${channel === 'sms' ? 'texts' : 'email'}, or has not agreed to them.`);
      }
      else if (recipient.agreement) fail('agreement', recipient.agreement);
      // 6. Opt-out applies to everyone who uses the number or address.
      if (recipient.optedOut) fail('opt_out', channel === 'sms' ? 'This number opted out of texts. You can text it again once the person agrees and you record it.' : 'This email address unsubscribed.');
      // 7. Ownership.
      if (agency.requireVerified && recipient.kind !== 'unknown' && recipient.address && !recipient.verified) fail('ownership', `No one has confirmed that this ${channel === 'sms' ? 'phone number' : 'email address'} belongs to this person. Confirm it with them first, then mark it as confirmed.`);
      // 8. Wording.
      if (channel === 'sms' && !recipient.discreet && !input.fromApprovedTemplate && !agency.freeTextAllowed && purpose === 'operational') {
        fail('wording', 'Texts must use an approved template. Pick a template, or send a secure message instead.');
      }
      // 9. Details that belong in the secure inbox.
      const details = purpose === 'secure_prompt' || purpose === 'sensitive' ? [] : detectDetails(`${input.subject ?? ''}\n${input.outsideBody ?? input.body}`);
      if (details.length) fail('details', `This message appears to include ${details.join(' and ')}, which can’t be sent by ${channelWord(channel)}. Send a secure message${channel === 'email' ? ', or choose Secure' : ''} instead.`);
      // 10. Agency name and opt-out wording in every text.
      const text = input.outsideBody ?? input.body; const nothing = Boolean(recipient.discreet?.problem);
      if (nothing) { /* No words were made, so there is nothing to check. */ }
      else if (channel === 'sms') {
        if (recipient.discreet) { if (!/\bSTOP\b/.test(text)) fail('agency_name', 'The text does not tell the person how to opt out.'); }
        else if (!agency.name.trim()) fail('agency_name', 'Add your agency’s name in Setup. Every text must say who it is from.');
        else if (!text.toLowerCase().includes(agency.name.trim().toLowerCase())) fail('agency_name', 'The text does not say which agency it is from.');
        else if (!/\bSTOP\b/.test(text)) fail('agency_name', 'The text does not tell the person how to opt out.');
      } else if ((input.recipients ?? 1) > 1 && !/unsubscribe|stop getting email|no recibir más correos/i.test(text)) fail('agency_name', 'The email does not tell the person how to stop getting email.');
      // SCRM-155: an email that goes to many names who sends it, where they are and how to stop it.
      else if ((input.recipients ?? 1) > 1 && !input.postal) fail('agency_name', 'Add your agency’s mailing address in Setup. Every bulk email must carry it.');
      // 11. Length.
      if (!text.trim() && !nothing) fail('length', 'The message is empty.');
      else if (channel === 'sms' && agency.maxSmsLength !== null && text.length > agency.maxSmsLength) fail('length', `The text is ${count(text.length, 'character')}. Your agency’s limit is ${agency.maxSmsLength}.`);
      // 12. Frequency cap, counted per phone number or address.
      if (channel === 'sms') {
        const frequency = frequencyCheck(input.sentLastDay, input.sentLastWeek, agency.caps, recipient.restsOnNumber === true);
        if (!frequency.allowed) fail('frequency', frequency.reason!);
      }
      // 13. Quiet hours on the person's own clock. The message waits unless it is urgent and a reason is given.
      const quiet = quietHours(input.now, timeZone, recipient.quietStart ?? agency.quietStart, recipient.quietEnd ?? agency.quietEnd);
      if (quiet.quiet) {
        const reason = input.urgent?.reason?.trim();
        if (input.urgent && !reason) fail('quiet_hours', 'Give a reason for sending during quiet hours.');
        else if (!input.urgent) {
          fail('quiet_hours', `It is quiet hours for this person (${formatClock(quiet.startMinutes!)} to ${formatClock(quiet.endMinutes!)}, ${zoneWords(timeZone, input.now)}). The message will wait until ${formatClock(quiet.endMinutes!)}.`, 'hold');
        }
      }
    } else if (channel === 'secure') {
      if (!input.body.trim()) fail('length', 'The message is empty.');
      if (recipient.kind !== 'member' && recipient.kind !== 'helper' && recipient.kind !== 'staff') fail('address', 'Secure messages are for members and their helpers. Use email or a text for this person.');
      else if (recipient.appAccess === false) fail('address', `${who} doesn’t have member website access, so they can’t read a secure message.`);
    }
  } else if (!input.body.trim()) fail('length', 'The note is empty.');

  const checks: Check[] = CHECK_ORDER.map((code) => {
    const r = results.get(code);
    return { code, label: CHECK_LABELS[code], passed: !r, message: r?.message ?? null, effect: r?.effect ?? 'block' };
  });
  const failed = checks.filter((c) => !c.passed);
  const blocked = failed.some((c) => c.effect === 'block');
  const held = failed.find((c) => c.effect === 'hold');
  const quietNow = outside && quietHours(input.now, timeZone, recipient.quietStart ?? agency.quietStart, recipient.quietEnd ?? agency.quietEnd);
  return {
    outcome: blocked ? 'block' : held ? 'hold' : 'send',
    sendAt: !blocked && held && quietNow ? quietNow.allowedAt : null,
    reasons: reasonsOf(checks),
    checks,
    urgentOverride: Boolean(!blocked && !held && quietNow && quietNow.quiet && input.urgent?.reason?.trim()),
  };
}

// ---------- Response targets ----------

export type SlaState = 'none' | 'waiting' | 'warning' | 'breached' | 'met' | 'met_late';
export interface SlaResult { state: SlaState; dueAt: Date | null; minutesLeft: number | null }

/** When the first reply is due: the moment the person started waiting plus the queue's target. */
export const firstResponseDue = (waitingSince: Date | null, targetMinutes: number | null | undefined): Date | null =>
  waitingSince && targetMinutes && targetMinutes > 0 ? new Date(waitingSince.getTime() + targetMinutes * 60_000) : null;

/** Warning starts when a quarter of the target (at least five minutes) is left. */
export function slaState(input: { waitingSince: Date | null; dueAt: Date | null; respondedAt: Date | null; closed?: boolean }, at: Date): SlaResult {
  if (!input.dueAt) return { state: 'none', dueAt: null, minutesLeft: null };
  if (input.respondedAt) return { state: input.respondedAt.getTime() <= input.dueAt.getTime() ? 'met' : 'met_late', dueAt: input.dueAt, minutesLeft: null };
  if (input.closed || !input.waitingSince) return { state: 'none', dueAt: input.dueAt, minutesLeft: null };
  const left = Math.floor((input.dueAt.getTime() - at.getTime()) / 60_000);
  if (at.getTime() >= input.dueAt.getTime()) return { state: 'breached', dueAt: input.dueAt, minutesLeft: left };
  const total = (input.dueAt.getTime() - input.waitingSince.getTime()) / 60_000;
  return { state: left <= Math.max(5, total / 4) ? 'warning' : 'waiting', dueAt: input.dueAt, minutesLeft: left };
}

// ---------- Automatic assignment ----------

export interface AssignRule {
  id: string; name: string; active: boolean; position: number;
  when: { /** 'new' (a new conversation, the default), 'every' (each message that arrives), 'unanswered' (no reply for `minutes`), 'sent' (staff send one), 'assigned' or 'tagged' (staff do that). */ trigger?: RuleTrigger; minutes?: number | null; /** One of the labels just added. */ tags?: string[]; kinds?: string[]; /** Time of day in the agency's time, "HH:MM". */ fromTime?: string | null; toTime?: string | null; fromContains?: string[]; subjectContains?: string[]; office?: 'open' | 'closed' | null; channels?: string[]; categories?: string[]; languages?: string[]; keywords?: string[]; hasMember?: boolean | null; unmatched?: boolean | null };
  then: { assign?: 'care_manager' | 'user' | 'queue' | null; userId?: string | null; queueId?: string | null; priority?: string | null; tags?: string[]; /** An approved template sent back to the person, under every sending rule. */ replyTemplateId?: string | null; /** Reply target for this conversation, in minutes the office is open. */ replyMinutes?: number | null };
}
export type RuleTrigger = 'new' | 'every' | 'unanswered' | 'sent' | 'assigned' | 'tagged';
export interface AssignFacts { trigger?: RuleTrigger; tags?: string[]; kind?: string | null; /** "HH:MM" now, in the agency's time. */ time?: string; from?: string | null; subject?: string | null; officeOpen?: boolean; /** Minutes the person has waited. */ waited?: number; channel: string; category?: string | null; language?: string | null; body: string; hasMember: boolean; careManagerId?: string | null }

/** The first active rule, in order, whose every condition matches. */
export function matchAssignRule(rules: AssignRule[], facts: AssignFacts): AssignRule | null {
  const sorted = [...rules].filter((r) => r.active).sort((a, b) => a.position - b.position);
  const text = facts.body.toLowerCase();
  const has = (list: string[] | undefined, value: string | null | undefined) => !list?.length || list.some((k) => k.trim() && (value ?? '').toLowerCase().includes(k.trim().toLowerCase()));
  for (const rule of sorted) {
    const w = rule.when;
    if ((w.trigger ?? 'new') !== (facts.trigger ?? 'new')) continue;
    if (w.trigger === 'unanswered' && (facts.waited ?? 0) < (w.minutes ?? 60)) continue;
    if (!has(w.fromContains, facts.from) || !has(w.subjectContains, facts.subject)) continue;
    if (w.tags?.length && !w.tags.some((x) => (facts.tags ?? []).some((y) => y.toLowerCase() === x.trim().toLowerCase()))) continue;
    if (w.kinds?.length && !(facts.kind && w.kinds.includes(facts.kind))) continue;
    // A window that ends before it starts runs over midnight.
    if (w.fromTime && w.toTime && facts.time && !(w.fromTime <= w.toTime ? facts.time >= w.fromTime && facts.time < w.toTime : facts.time >= w.fromTime || facts.time < w.toTime)) continue;
    if (w.office && (w.office === 'open') !== (facts.officeOpen ?? true)) continue;
    if (w.channels?.length && !w.channels.includes(facts.channel)) continue;
    if (w.categories?.length && !(facts.category && w.categories.includes(facts.category))) continue;
    if (w.languages?.length && !(facts.language && w.languages.includes(facts.language))) continue;
    if (w.keywords?.length && !w.keywords.some((k) => k.trim() && text.includes(k.trim().toLowerCase()))) continue;
    if (typeof w.hasMember === 'boolean' && w.hasMember !== facts.hasMember) continue;
    if (w.unmatched === true && facts.hasMember) continue;
    if (rule.then.assign === 'care_manager' && !facts.careManagerId) continue;
    return rule;
  }
  return null;
}

export interface OutOfOffice { from: string | null; until: string | null; coverUserId?: string | null; coverQueueId?: string | null; note?: string | null; /** Sent once to a person who emails while this user is away. */ autoReply?: string | null }
export const isAway = (ooo: OutOfOffice | null | undefined, at: Date): boolean => {
  if (!ooo || (!ooo.from && !ooo.until)) return false;
  const t = at.getTime();
  return (!ooo.from || new Date(ooo.from).getTime() <= t) && (!ooo.until || new Date(ooo.until).getTime() >= t);
};

/** Delay before retry number `attempt` (1 for the first retry): 30 seconds doubling, at most one hour. */
export const retryDelayMs = (attempt: number): number => Math.min(30_000 * 2 ** Math.max(0, attempt - 1), 3_600_000);
export const MAX_ATTEMPTS = 6;

/** Finds @mentions written as @[Name](user-id) and returns the ids. */
export const mentionIds = (body: string): string[] => [...new Set([...body.matchAll(/@\[[^\]]+\]\(([A-Za-z0-9_-]+)\)/g)].map((m) => m[1]!))];
export const plainMentions = (body: string): string => body.replace(/@\[([^\]]+)\]\([A-Za-z0-9_-]+\)/g, '@$1');
