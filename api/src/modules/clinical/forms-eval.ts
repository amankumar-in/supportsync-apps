// Form engine: the shape of a form definition and the pure functions that evaluate one
// (show/hide, skip logic, validation, calculated fields, scoring, interpretation bands,
// alerts, early stops, prefill, write-back, print payload, version compare).
//
// THIS FILE HAS NO SERVER IMPORTS ON PURPOSE. The web app evaluates forms live with the same
// code: copy this file to web/ unchanged. Keep it free of Node, database and platform imports.

/** The languages a form can be written in: English and the languages in which Medi-Cal materials are asked for in California. `own` is the name its readers know. */
export const languages = [
  { code: 'en', name: 'English', own: 'English' }, { code: 'es', name: 'Spanish', own: 'Español' }, { code: 'ar', name: 'Arabic', own: 'العربية', rtl: true }, { code: 'hy', name: 'Armenian', own: 'Հայերեն' },
  { code: 'km', name: 'Cambodian', own: 'ខ្មែរ' }, { code: 'zhhans', name: 'Chinese (simplified)', own: '简体中文', tag: 'zh-Hans' }, { code: 'zhhant', name: 'Chinese (traditional)', own: '繁體中文', tag: 'zh-Hant' }, { code: 'fa', name: 'Farsi', own: 'فارسی', rtl: true },
  { code: 'hi', name: 'Hindi', own: 'हिन्दी' }, { code: 'hmn', name: 'Hmong', own: 'Hmoob' }, { code: 'ja', name: 'Japanese', own: '日本語' }, { code: 'ko', name: 'Korean', own: '한국어' }, { code: 'lo', name: 'Lao', own: 'ລາວ' }, { code: 'ium', name: 'Mien', own: 'Mienh' },
  { code: 'pa', name: 'Punjabi', own: 'ਪੰਜਾਬੀ' }, { code: 'ru', name: 'Russian', own: 'Русский' }, { code: 'tl', name: 'Tagalog', own: 'Tagalog' }, { code: 'th', name: 'Thai', own: 'ไทย' }, { code: 'uk', name: 'Ukrainian', own: 'Українська' }, { code: 'vi', name: 'Vietnamese', own: 'Tiếng Việt' },
] as const satisfies ReadonlyArray<{ code: string; name: string; own: string; tag?: string; rtl?: boolean }>;
export type Lang = (typeof languages)[number]['code'];
interface Language { code: Lang; name: string; own: string; tag?: string; rtl?: boolean }
const byCode = new Map<string, Language>(languages.map((l) => [l.code, l]));
/** What is stored as a language, as one a form can be in. Anything else is read as English. */
export const asLang = (value: unknown): Lang => (byCode.has(String(value)) ? (String(value) as Lang) : 'en');
export const languageName = (lang: string) => byCode.get(lang)?.name ?? 'English';
export const languageOwnName = (lang: string) => byCode.get(lang)?.own ?? 'English';
/** The code a browser and a screen reader know. */
export const languageTag = (lang: string) => byCode.get(lang)?.tag ?? asLang(lang);
export const directionOf = (lang: string): 'rtl' | 'ltr' => (byCode.get(lang)?.rtl ? 'rtl' : 'ltr');
/** The language of a form for a member who reads this one: a code, or a name such as "Chinese (Traditional)" or "Persian". */
export function langFor(value: unknown): Lang {
  const v = String(value ?? '').trim().toLowerCase(); if (!v) return 'en'; if (byCode.has(v)) return v as Lang;
  const other: Array<[RegExp, Lang]> = [[/spanish|español/, 'es'], [/simplified|mandarin|zh-?hans|zh-?cn/, 'zhhans'], [/chinese|cantonese|zh/, 'zhhant'], [/farsi|persian|dari/, 'fa'], [/cambodian|khmer/, 'km'], [/tagalog|filipino/, 'tl'], [/panjabi|punjabi/, 'pa']];
  return other.find(([re]) => re.test(v))?.[1] ?? languages.find((l) => v.startsWith(l.name.toLowerCase()))?.code ?? 'en';
}
/** Text shown to people. A plain string is English; an object carries language variants. */
export type LText = string | ({ en: string } & { [K in Exclude<Lang, 'en'>]?: string });

export const tr = (text: LText | undefined | null, lang: Lang = 'en'): string =>
  text == null ? '' : typeof text === 'string' ? text : (text[lang] ?? text.en);

export const fieldTypes = [
  'short_text', 'long_text', 'number', 'date', 'time', 'single_choice', 'multi_choice', 'dropdown', 'yes_no',
  'scale', 'matrix', 'table', 'signature', 'file', 'calculated', 'score', 'heading', 'instructions', 'lookup',
  'address', 'phone', 'email',
  'rich_text', 'currency', 'url', 'person_name', 'datetime', 'date_range', 'rating', 'slider', 'ranking', 'grid', 'initials', 'image', 'divider', 'terms', 'body_map', 'contact', 'tool', 'hidden', 'unique_id', 'sequence', 'timestamp', 'pdf', 'video', 'barcode',
] as const;
export type FormFieldType = (typeof fieldTypes)[number];

export type ConditionOp = 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'not_in' | 'contains' | 'answered' | 'not_answered';
export type Condition =
  | { field: string; op: ConditionOp; value?: unknown }
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition };

export interface FormOption { value: string | number; label: LText; /** The goals of the care plan that this choice belongs to, the first that the answers also ask for. */ goal?: string[]; /** Small words under the choice, such as what an abbreviation stands for. */ hint?: LText; /** A long list is drawn under headings: the one this choice stands under. */ group?: LText; score?: number; /** Choosing this clears the other choices (for "None of the above"). */ exclusive?: boolean; /** "Other, please specify": the words typed are kept in <field>__other. */ other?: boolean; /** Offered only while this is true. */ showIf?: Condition; /** What this choice says for the care plan (planNotes). */ plan?: PlanWords }
/** What an answer says for the care plan: a strength, a small step the member can take, what staff can do for it, what gets in the way, what to respect in their care, or something to come back to in the conversation. */
export interface PlanWords { strength?: LText; step?: LText; staff?: LText; barrier?: LText; culture?: LText; follow?: LText }

export interface FieldValidation {
  min?: number; max?: number; integer?: boolean; decimals?: number;
  minLength?: number; maxLength?: number; pattern?: string; patternMessage?: LText;
  notFuture?: boolean; notPast?: boolean; minDate?: string; maxDate?: string;
  /** Date must be on or after the date in another field. */
  notBeforeField?: string;
  minSelected?: number; maxSelected?: number; minRows?: number; maxRows?: number;
  maxFiles?: number; maxFileMb?: number; fileTypes?: string[];
  /** zip, ssn, cin, or a pattern where 9 is a digit, A a letter and * either. */
  mask?: string;
  /** Days before (negative) or after today. */
  minDaysFromToday?: number; maxDaysFromToday?: number;
  /** No other completed copy of this form may hold the same answer (checked by the server). */
  unique?: boolean;
  /** Problems with this field warn and let the person go on. */
  soft?: boolean;
}

export interface FormField {
  key: string;
  /** Choices to offer beside a question that is answered in the person's own words: the key of that question. They are drawn under it, behind a button, and either one answers it. */
  ideasFor?: string;
  /** A short list of lines: the choices of this other question are offered here too. Tapping one writes its words on the next empty line. */
  ideasFrom?: string;
  /** What the person's own words here are for the care plan (planNotes); `steps`: the small steps of these choices count only then, and `keep`: as something to keep up. */
  forPlan?: { own?: keyof PlanWords | 'why'; steps?: Condition; keep?: Condition };
  type: FormFieldType;
  label: LText;
  /** Item number as printed on a standard form, e.g. "10a". */
  number?: string;
  help?: LText;
  /** Note printed with the question on the official form (shown to staff, kept with the wording). */
  note?: LText;
  placeholder?: LText;
  required?: boolean;
  requiredIf?: Condition;
  showIf?: Condition;
  readOnly?: boolean;
  /** Answer hidden from people without access to sensitive information. */
  sensitive?: boolean;
  default?: unknown;
  options?: FormOption[];
  /** Points for yes/no answers (default yes 1, no 0 when the field is used in a score). */
  scoreMap?: Record<string, number>;
  /** scale: lowest and highest value and their captions. */
  scale?: { min: number; max: number; step?: number; minLabel?: LText; maxLabel?: LText };
  /** matrix: one row per statement, all answered with the same options. */
  rows?: Array<{ key: string; label: LText; number?: string; /** The heading it stands under in a long list. */ group?: LText; /** Asked only while this is true. */ showIf?: Condition }>;
  /** table (repeating group): the columns of each row. */
  columns?: FormField[];
  /** calculated: expression over other answers, e.g. "round(weight_lb / (height_in * height_in) * 703, 1)". */
  formula?: string;
  /** score: key of the score (see FormDefinition.scoring) this field displays. */
  score?: string;
  /** lookup: record type to search (member, organization, contact, user, diagnosis, medication, service_code). */
  /** date: show the person's age beside it (a date of birth). */
  showAge?: boolean;
  /** pdf: a PDF kept in Documents, shown inside the form. */
  document?: { id: string; name: string };
  /** video: a video kept in Documents, with its captions, or one that plays on an outside page the agency chose. */
  video?: { id: string; name: string; captions?: { id: string; name: string } };
  lookup?: { object: string; filters?: Array<{ field: string; op: string; value: unknown }> };
  validation?: FieldValidation;
  /** Display hint for the page: number of columns this field spans, or "matrix" to render a run of same-option questions as a grid. */
  layout?: { span?: 1 | 2 | 3 | 4; group?: string };
  /** The wording is not loaded (licence or official form text still to be added). The form cannot be published for use while any field has this. */
  wordingPending?: boolean;
  /** Never drawn: filled from the record or by the server. */
  hidden?: boolean;
  readOnlyIf?: Condition;
  /** The answer is set to the first value whose condition is true. */
  valueIf?: Array<{ when: Condition; value: unknown }>;
  /** signature and initials: who signs. Signed through e-signature (member, helper) or the staff signature of the form (staff). */
  signer?: 'member' | 'helper' | 'staff';
  /** file: taken with the device instead of chosen. */
  capture?: 'photo' | 'audio' | 'video';
  /** rating: how it is drawn. */
  icon?: 'stars' | 'smileys';
  /** grid: what each cell takes. single and checkbox use the field's choices as columns; text and dropdown use cols. */
  grid?: { cell: 'single' | 'checkbox' | 'text' | 'dropdown'; cols?: Array<{ key: string; label: LText }> };
  /** image (a data address) and body_map (an own drawing in place of the body outline). */
  image?: string;
  /** Other words for the same question, for example to a parent. The first whose condition is true is asked. */
  wordings?: Array<{ when: Condition; label: LText; help?: LText }>;
  /** Read aloud exactly as written: a state question or a validated tool. */
  exact?: boolean;
  /** It does not apply to everybody, so it may stay empty without a word. */
  optional?: boolean;
  /** For staff to fill in. It is not asked aloud. */
  staffOnly?: boolean;
  /** Asked with nobody else listening. An answer of somebody under 18 is on no copy that leaves the chart. */
  private?: boolean;
  /** date: "about when" is enough, so a year or a month and year may stand alone. */
  about?: boolean;
  /** contact: which parts are asked for. */
  contact?: { parts: ContactPart[]; /** A doctor’s or dentist’s: the name of the office answers it as well. */ office?: true; /** Offers “Don’t know” beside the parts. The answer is then { unknown: true }. */ unknown?: true };
  /** table: the member's own records of this kind, shown and changed on the record itself. The answer is only the copy that a finished form keeps. */
  chart?: 'medication';
  /** The person named here joins the member's care team when the form is completed, once. */
  team?: { role: string };
  /** The field of the record this answer comes from. A corrected answer offers to update it, for example "member.phone". */
  record?: string;
  /** tool: the screening tools offered here, by the key of their form. */
  tools?: string[];
}
export type ContactPart = 'name' | 'relationship' | 'organization' | 'phone' | 'last_visit' | 'next_visit';
/** The answer of a `tool` question: the screening that was opened from it, and what it said once it was completed. */
export interface ToolAnswer { response_id: string; form_key: string; name: string; done?: boolean; result?: string | null; on?: string | null; /** The screening this result asks for, not given yet. */ next?: string; /** The completed ones before it, the oldest first. */ earlier?: ToolAnswer[] }

export interface FormSection { key: string; title?: LText; description?: LText; showIf?: Condition; collapsible?: boolean; fields: FormField[]; /** interview: where the questions of this part come from, for the first condition that is true; a source without one always counts. */ sources?: Array<{ when?: Condition; name: string }> }
export interface FormPage {
  key: string; title?: LText; showIf?: Condition; sections: FormSection[];
  /** interview: words to open the topic with, the first whose condition is true. */
  opening?: Array<{ when?: Condition; text: LText }>;
  /** interview: what staff do or say before the topic starts. */
  before?: LText;
  /** interview: the picture of the topic (web: modules/clinical/interview/art.tsx). */
  picture?: string;
  /** interview: a good moment to stop after this topic. */
  pause?: LText;
}

export type Severity = 'none' | 'low' | 'moderate' | 'high' | 'critical';
export interface ScoreBand {
  min: number; max: number; label: LText; severity?: Severity; color?: string; guidance?: LText;
  /** Band applies only when this is true (for thresholds that differ by sex or age). */
  when?: Condition;
  /** Machine-readable result, e.g. "refer_mcp". */
  result?: string;
}
export interface ScoreDef {
  key: string; label: LText;
  method: 'sum' | 'count' | 'mean' | 'formula';
  /** Field keys (or "matrixField.rowKey") that feed the score. */
  items?: string[];
  /** Items whose points are reversed (highest option becomes lowest). */
  reverse?: string[];
  weights?: Record<string, number>;
  formula?: string;
  /** count: the answer values that count as one point. */
  countValues?: unknown[];
  max?: number;
  bands?: ScoreBand[];
  /** The tool's own rule says that an unanswered or refused question scores 0 (DHCS 8765). Without it, open questions leave the range open. */
  openIsZero?: boolean;
}

export interface TaskTemplate {
  subject: LText; priority?: 'low' | 'normal' | 'high' | 'urgent'; dueInHours?: number;
  /** Who gets the task. */
  assignTo?: 'author' | 'care_manager' | 'supervisor';
  type?: string;
}
export interface AlertRule {
  key: string; when: Condition; severity: Severity; message: LText;
  /** Flag recorded on the response and shown on the member's chart, e.g. "suicide_risk". */
  flag?: string;
  task?: TaskTemplate;
  /** Also tell the supervisor (neutral text, no clinical detail). */
  notifySupervisor?: boolean;
  /** Counts every answer that was given, also to a question that a later answer hid: a warning about safety never goes away by itself. */
  always?: boolean;
}
/** What an answer says about a need, in words for the care plan. */
export interface FindingRule {
  key: string; /** The area of the care plan it belongs to (AREAS in plan-start.ts). */ area: string; when: Condition; words: LText;
  /** The goal of the library that fits it. Findings of one area with the same goal become one proposed goal. */
  goal?: string;
  /** Asks for a safety plan and not only for care. */
  crisis?: boolean; always?: boolean;
  /** The first thing to do about it, offered as the next step. */
  step?: LText;
  /** Other next steps that often help, offered beside the first one. */
  more?: LText[];
}
export interface FiredFinding { key: string; area: string; words: string; step?: string; more?: string[]; goal: string | null; crisis: boolean; /** Read from a sensitive answer. */ restricted: boolean; fields: string[] }
/** How often staff are in contact with the member, with the reasons one health plan gives for each tier. */
export interface ContactTiers {
  /** The plans these tiers belong to, by the start of their name. Empty: every plan without tiers of its own. */
  plans: string[]; source: LText;
  /** From the most contact to the least. */
  tiers: Array<{ key: string; label: LText; contact: LText; /** What the case is set to (its priority). */ acuity: string; reasons: Array<{ key: string; label: LText; when: Condition }> }>;
  /** What has to be known before a tier below the highest is suggested. */
  needs: Array<{ label: LText; fields: string[] }>;
}
/** Ends the form early. A stopped form has no total score. */
export interface StopRule { key: string; when: Condition; outcome: string; message: LText; task?: TaskTemplate; severity?: Severity }
/** Skip logic: when true, jump to a page or end the form. */
export interface SkipRule { key: string; when: Condition; action: 'goto_page' | 'end'; fromPage?: string; target?: string }
export interface CrossValidation { key: string; when: Condition; message: LText; level: 'error' | 'warning'; fields?: string[] }

export interface PrefillMap { field: string; /** e.g. "member.first_name", "episode.number", "staff.name", "agency.name", "today". */ source: string; /** Staff can change the prefilled value. */ editable?: boolean }
export interface WritebackMap {
  field: string; /** e.g. "member.phone". */ target: string;
  /** overwrite: replace. if_empty: only when the record has no value. review: never automatic, listed for a person to accept. */
  mode: 'overwrite' | 'if_empty' | 'review';
}

export interface FormLicense {
  status: 'public_domain' | 'free_with_attribution' | 'permission_needed' | 'government_form' | 'agency_owned' | 'not_recorded';
  holder?: string; attribution?: string; terms?: string;
  /** A person must confirm the terms before the form is used with members. */
  confirmBeforeUse?: boolean;
}

export interface FormDefinition {
  schema: 1;
  key: string;
  title: LText;
  description?: LText;
  instructions?: LText;
  languages: Lang[];
  /** The words of buttons and messages in a language the product does not speak itself, written by the translator of the form. */
  words?: { [K in Lang]?: Record<string, string> };
  pages: FormPage[];
  scoring?: ScoreDef[];
  alerts?: AlertRule[];
  stops?: StopRule[];
  skips?: SkipRule[];
  validations?: CrossValidation[];
  /** A different last message by answer or score; the first that applies. */
  closings?: Array<{ key: string; when: Condition; message: LText }>;
  /** What the answers show, for the care plan. */
  findings?: FindingRule[];
  contactTiers?: ContactTiers[];
  /** The names of the areas its findings belong to. */
  areas?: Record<string, LText>;
  /** Answers that already say whether the member wants help in an area, so that it is not asked again. The first that applies. */
  saidHelp?: Array<{ area: string; help: 'now' | 'later' | 'no'; when: Condition }>;
  prefill?: PrefillMap[];
  writeback?: WritebackMap[];
  settings?: {
    whoMayFill?: Array<'staff' | 'member'>;
    requireSignature?: boolean;
    /** Wording, order and scoring come from an outside standard and must not be changed. */
    lockedContent?: boolean;
    /** Marks every screen and output "NOT FOR REFERRAL" until the agency records that its plan designated it. */
    practiceModeSetting?: string;
    /** Completing this form is not an assessment (printed on the result). */
    resultNote?: LText;
    /** A level-of-care tool: the named range of its first score is the recommended level, which a clinician may replace with a reason. */
    levelOfCare?: boolean;
    layout?: 'pages' | 'one_at_a_time' | 'interview';
    /** Not final until a licensed clinician reviewed and signed it. */
    clinicianSigns?: boolean;
    /** Keep the answer of a question that became hidden. Without it the answer is cleared when the form is completed. */
    keepHidden?: boolean;
  };
  source?: { name: string; edition?: string; url?: string; note?: string };
  license?: FormLicense;
}

export type Answers = Record<string, unknown>;
export interface EvalContext {
  /** Values from the member, episode, staff and agency used by prefill and by conditions as "$ctx.member.sex_at_birth". */
  ctx?: Record<string, unknown>;
  /** Today's date (YYYY-MM-DD) in the agency's time zone. Passed in so evaluation stays pure. */
  today?: string;
  lang?: Lang;
}

// ---------------------------------------------------------------------------------------------
// Walking a definition
// ---------------------------------------------------------------------------------------------

export function allFields(def: FormDefinition): FormField[] {
  return def.pages.flatMap((p) => p.sections.flatMap((s) => s.fields));
}
export function fieldMap(def: FormDefinition): Map<string, FormField> {
  return new Map(allFields(def).map((f) => [f.key, f]));
}
const inputTypes = new Set<FormFieldType>(['short_text', 'long_text', 'rich_text', 'number', 'date', 'time', 'single_choice', 'multi_choice', 'dropdown', 'yes_no', 'scale', 'matrix', 'table', 'signature', 'file', 'lookup', 'address', 'phone', 'email', 'currency', 'url', 'person_name', 'datetime', 'date_range', 'rating', 'slider', 'ranking', 'grid', 'initials', 'terms', 'body_map', 'barcode', 'contact', 'tool']);
/** Signed after the form is sent in, never typed into it. */
export const isSignature = (field: FormField) => field.type === 'signature' || field.type === 'initials';
export const otherKey = (key: string) => `${key}__other`;
export const isInput = (field: FormField) => inputTypes.has(field.type);

/** A question as a message names it: without its colon at the end, and a long one cut between two words, never inside one. */
const asNamed = (label: string, most: number): string => { const t = label.trim().replace(/[\s:.]+$/, ''); return t.length <= most ? t : `${t.slice(0, most).replace(/\s+\S*$/, '').replace(/[\s,;:(]+$/, '')}…`; };
export function isEmpty(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.values(value as object).every((v) => isEmpty(v));
  return false;
}

/** A screening tool that was opened but not completed is no answer yet, nor is one whose result asks for another. */
const toolOpen = (field: FormField, value: unknown): boolean => { const t = value as ToolAnswer | null; return field.type === 'tool' && (!t?.done || Boolean(t.next)); };
/** Whether a question has an answer: like isEmpty, for one kind of question. */
export const unanswered = (field: FormField, value: unknown): boolean => isEmpty(value) || (!isHidden(value) && toolOpen(field, value)) || (field.type === 'matrix' && typeof value === 'object' && value !== null && Object.values(value).every(isEmpty));

/** What stands in place of an answer that this person may not read. It is an answer all the same: never "No", never empty, never zero. */
export const HIDDEN_ANSWER = '•••••';
export const isHidden = (value: unknown): boolean => value === HIDDEN_ANSWER;

/** yes/no answers are stored as "yes" / "no"; booleans from older clients are accepted. */
export const normalizeYesNo = (value: unknown): unknown => (value === true ? 'yes' : value === false ? 'no' : typeof value === 'string' ? value.toLowerCase() : value);

// ---------------------------------------------------------------------------------------------
// Looking up values: answers, "$score.<key>", "$ctx.<path>", "matrixField.rowKey"
// ---------------------------------------------------------------------------------------------

interface Scope { answers: Answers; scores: Record<string, ScoreResult>; ctx: Record<string, unknown>; today: string }

function dig(source: unknown, path: string[]): unknown {
  let current: unknown = source;
  for (const part of path) {
    if (current === null || current === undefined || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export function lookupValue(path: string, scope: Scope): unknown {
  if (path === 'today' || path === '$today') return scope.today;
  if (path.startsWith('$score.')) {
    const [key, prop] = path.slice(7).split('.');
    const score = scope.scores[key ?? ''];
    if (!score) return undefined;
    return prop === 'band' ? score.band : prop === 'severity' ? score.severity : prop === 'result' ? score.result : score.value;
  }
  if (path.startsWith('$ctx.')) return dig(scope.ctx, path.slice(5).split('.'));
  if (path in scope.answers) return scope.answers[path];
  const parts = path.split('.');
  return parts.length > 1 ? dig(scope.answers, parts) : undefined;
}

const comparable = (value: unknown): unknown => {
  const v = normalizeYesNo(value);
  if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v)) && !/^\d{4}-\d{2}-\d{2}/.test(v)) return Number(v);
  return v;
};

export function testCondition(condition: Condition | undefined, scope: Scope): boolean {
  if (!condition) return true;
  if ('all' in condition) return condition.all.every((c) => testCondition(c, scope));
  if ('any' in condition) return condition.any.some((c) => testCondition(c, scope));
  if ('not' in condition) return !testCondition(condition.not, scope);
  const raw = lookupValue(condition.field, scope);
  const left = comparable(raw);
  const right = comparable(condition.value);
  switch (condition.op) {
    case 'answered': return !isEmpty(raw);
    case 'not_answered': return isEmpty(raw);
    case 'eq': return Array.isArray(raw) ? raw.map(comparable).includes(right) : left === right;
    case 'ne': return Array.isArray(raw) ? !raw.map(comparable).includes(right) : left !== right;
    case 'in': {
      const list = (Array.isArray(condition.value) ? condition.value : [condition.value]).map(comparable);
      return Array.isArray(raw) ? raw.map(comparable).some((v) => list.includes(v)) : list.includes(left);
    }
    case 'not_in': {
      const list = (Array.isArray(condition.value) ? condition.value : [condition.value]).map(comparable);
      return Array.isArray(raw) ? !raw.map(comparable).some((v) => list.includes(v)) : !list.includes(left);
    }
    case 'contains':
      if (Array.isArray(raw)) return raw.map(comparable).includes(right);
      return typeof raw === 'string' && raw.toLowerCase().includes(String(condition.value ?? '').toLowerCase());
    case 'gt': case 'gte': case 'lt': case 'lte': {
      if (isEmpty(raw) || left === undefined || right === undefined || left === null || right === null) return false;
      const a = left as number | string; const b = right as number | string;
      if (typeof a !== typeof b) return false;
      return condition.op === 'gt' ? a > b : condition.op === 'gte' ? a >= b : condition.op === 'lt' ? a < b : a <= b;
    }
    default: return false;
  }
}

/** Every field path a condition reads, for checking a definition and for drawing a logic map. */
export function conditionFields(condition: Condition | undefined): string[] {
  if (!condition) return [];
  if ('all' in condition) return condition.all.flatMap(conditionFields);
  if ('any' in condition) return condition.any.flatMap(conditionFields);
  if ('not' in condition) return conditionFields(condition.not);
  return [condition.field];
}

// ---------------------------------------------------------------------------------------------
// Formulas: a small, safe expression language (no eval). Numbers, text, field names, + - * / %,
// comparisons, && || !, a ? b : c, and functions.
// ---------------------------------------------------------------------------------------------

type Token = { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'id'; v: string } | { t: 'op'; v: string };

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (/\s/.test(ch)) { i++; continue; }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(source[i + 1] ?? ''))) {
      let j = i; while (j < source.length && /[0-9.]/.test(source[j]!)) j++;
      tokens.push({ t: 'num', v: Number(source.slice(i, j)) }); i = j; continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1; while (j < source.length && source[j] !== ch) j++;
      if (j >= source.length) throw new Error('Text in the formula is missing its closing quote.');
      tokens.push({ t: 'str', v: source.slice(i + 1, j) }); i = j + 1; continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i; while (j < source.length && /[A-Za-z0-9_$.]/.test(source[j]!)) j++;
      tokens.push({ t: 'id', v: source.slice(i, j) }); i = j; continue;
    }
    const two = source.slice(i, i + 2);
    if (['==', '!=', '>=', '<=', '&&', '||'].includes(two)) { tokens.push({ t: 'op', v: two }); i += 2; continue; }
    if ('+-*/%()<>!?:,'.includes(ch)) { tokens.push({ t: 'op', v: ch }); i++; continue; }
    throw new Error(`The formula has a character that is not allowed: ${ch}`);
  }
  return tokens;
}

type Node =
  | { k: 'num'; v: number } | { k: 'str'; v: string } | { k: 'ref'; v: string }
  | { k: 'un'; op: string; a: Node } | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'tern'; c: Node; a: Node; b: Node } | { k: 'call'; fn: string; args: Node[] };

const precedence: Record<string, number> = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };

export function parseFormula(source: string): Node {
  const tokens = tokenize(source);
  let pos = 0;
  const peek = () => tokens[pos];
  const isOp = (v: string) => { const tok = tokens[pos]; return tok?.t === 'op' && tok.v === v; };
  const expect = (v: string) => { if (!isOp(v)) throw new Error(`The formula is missing "${v}".`); pos++; };

  function primary(): Node {
    const tok = tokens[pos++];
    if (!tok) throw new Error('The formula ends too early.');
    if (tok.t === 'num') return { k: 'num', v: tok.v };
    if (tok.t === 'str') return { k: 'str', v: tok.v };
    if (tok.t === 'id') {
      if (isOp('(')) {
        pos++;
        const args: Node[] = [];
        if (!isOp(')')) { do { args.push(ternary()); } while (isOp(',') && ++pos); }
        expect(')');
        return { k: 'call', fn: tok.v.toLowerCase(), args };
      }
      if (tok.v === 'true') return { k: 'num', v: 1 };
      if (tok.v === 'false') return { k: 'num', v: 0 };
      return { k: 'ref', v: tok.v };
    }
    if (tok.v === '(') { const inner = ternary(); expect(')'); return inner; }
    if (tok.v === '-' || tok.v === '!') return { k: 'un', op: tok.v, a: unary() };
    throw new Error(`The formula has "${tok.v}" where a value was expected.`);
  }
  function unary(): Node {
    if (isOp('-') || isOp('!')) { const op = (tokens[pos++] as { v: string }).v; return { k: 'un', op, a: unary() }; }
    return primary();
  }
  function binary(min: number): Node {
    let left = unary();
    for (;;) {
      const tok = peek();
      if (!tok || tok.t !== 'op') break;
      const prec = precedence[tok.v];
      if (prec === undefined || prec < min) break;
      pos++;
      left = { k: 'bin', op: tok.v, a: left, b: binary(prec + 1) };
    }
    return left;
  }
  function ternary(): Node {
    const cond = binary(1);
    if (isOp('?')) { pos++; const a = ternary(); expect(':'); const b = ternary(); return { k: 'tern', c: cond, a, b }; }
    return cond;
  }
  const tree = ternary();
  if (pos < tokens.length) throw new Error('The formula has extra text at the end.');
  return tree;
}

export function formulaRefs(source: string): string[] {
  const out: string[] = [];
  const walk = (n: Node) => {
    if (n.k === 'ref') out.push(n.v);
    else if (n.k === 'un') walk(n.a);
    else if (n.k === 'bin') { walk(n.a); walk(n.b); }
    else if (n.k === 'tern') { walk(n.c); walk(n.a); walk(n.b); }
    else if (n.k === 'call') n.args.forEach(walk);
  };
  walk(parseFormula(source));
  return out;
}

const toNum = (value: unknown): number | null => {
  const v = normalizeYesNo(value);
  if (v === 'yes') return 1;
  if (v === 'no') return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
  return null;
};
const truthy = (value: unknown) => { const v = normalizeYesNo(value); return !(v === 0 || v === '' || v === null || v === undefined || v === false || v === 'no' || (Array.isArray(v) && !v.length)); };

const dayMs = 86_400_000;
const parseDay = (value: unknown): number | null => {
  if (typeof value === 'string' && /^\d{4}-\d{2}$/.test(value)) value = `${value}-01`; // "about when", as a month
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
  const ms = Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10)));
  return Number.isNaN(ms) ? null : ms;
};
/** Whole years between two dates (age on a date). */
export function yearsBetween(from: string, to: string): number | null {
  if (parseDay(from) === null || parseDay(to) === null) return null;
  let years = Number(to.slice(0, 4)) - Number(from.slice(0, 4));
  if (to.slice(5, 10) < from.slice(5, 10)) years--;
  return years;
}
/** Whole months between two dates. */
export function monthsBetween(from: string, to: string): number | null {
  if (parseDay(from) === null || parseDay(to) === null) return null;
  let months = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
  if (to.slice(8, 10) < from.slice(8, 10)) months--;
  return months;
}

function run(node: Node, scope: Scope): unknown {
  switch (node.k) {
    case 'num': return node.v;
    case 'str': return node.v;
    case 'ref': return lookupValue(node.v, scope);
    case 'un': {
      const a = run(node.a, scope);
      if (node.op === '!') return truthy(a) ? 0 : 1;
      const n = toNum(a); return n === null ? null : -n;
    }
    case 'tern': return truthy(run(node.c, scope)) ? run(node.a, scope) : run(node.b, scope);
    case 'bin': {
      if (node.op === '&&') return truthy(run(node.a, scope)) && truthy(run(node.b, scope)) ? 1 : 0;
      if (node.op === '||') return truthy(run(node.a, scope)) || truthy(run(node.b, scope)) ? 1 : 0;
      const a = run(node.a, scope); const b = run(node.b, scope);
      if (node.op === '==' || node.op === '!=') {
        const same = comparable(a) === comparable(b) || (isEmpty(a) && isEmpty(b));
        return (node.op === '==') === same ? 1 : 0;
      }
      if (['<', '>', '<=', '>='].includes(node.op)) {
        const x = comparable(a); const y = comparable(b);
        if (isEmpty(x) || isEmpty(y) || typeof x !== typeof y) return 0;
        const l = x as number | string; const r = y as number | string;
        return (node.op === '<' ? l < r : node.op === '>' ? l > r : node.op === '<=' ? l <= r : l >= r) ? 1 : 0;
      }
      if (node.op === '+' && (typeof a === 'string' || typeof b === 'string') && (toNum(a) === null || toNum(b) === null)) return `${a ?? ''}${b ?? ''}`;
      const x = toNum(a); const y = toNum(b);
      if (x === null || y === null) return null;
      switch (node.op) {
        case '+': return x + y;
        case '-': return x - y;
        case '*': return x * y;
        case '/': return y === 0 ? null : x / y;
        case '%': return y === 0 ? null : x % y;
        default: return null;
      }
    }
    case 'call': {
      const args = node.args.map((a) => run(a, scope));
      const nums = args.flatMap((a) => (Array.isArray(a) ? a : [a])).map(toNum).filter((n): n is number => n !== null);
      switch (node.fn) {
        case 'sum': return nums.reduce((s, n) => s + n, 0);
        case 'mean': case 'avg': return nums.length ? nums.reduce((s, n) => s + n, 0) / nums.length : null;
        case 'min': return nums.length ? Math.min(...nums) : null;
        case 'max': return nums.length ? Math.max(...nums) : null;
        case 'count': return args.filter((a) => !isEmpty(a)).length;
        case 'has': return (Array.isArray(args[0]) ? args[0] : [args[0]]).map(comparable).includes(comparable(args[1])) ? 1 : 0;
        case 'abs': return nums[0] === undefined ? null : Math.abs(nums[0]);
        case 'floor': return nums[0] === undefined ? null : Math.floor(nums[0]);
        case 'ceil': return nums[0] === undefined ? null : Math.ceil(nums[0]);
        case 'round': {
          const n = toNum(args[0]); if (n === null) return null;
          const factor = 10 ** (toNum(args[1]) ?? 0);
          return Math.round((n + Number.EPSILON) * factor) / factor;
        }
        case 'num': return toNum(args[0]);
        case 'if': return truthy(args[0]) ? args[1] : args[2];
        case 'coalesce': return args.find((a) => !isEmpty(a)) ?? null;
        case 'answered': return isEmpty(args[0]) ? 0 : 1;
        case 'len': return Array.isArray(args[0]) ? args[0].length : typeof args[0] === 'string' ? args[0].length : 0;
        case 'concat': return args.filter((a) => !isEmpty(a)).join('');
        case 'today': return scope.today;
        case 'age': return typeof args[0] === 'string' ? yearsBetween(args[0], typeof args[1] === 'string' ? args[1] : scope.today) : null;
        case 'datediff': {
          const a = parseDay(args[0]); const b = parseDay(args[1]);
          if (a === null || b === null) return null;
          const unit = String(args[2] ?? 'days');
          if (unit === 'years') return yearsBetween(args[0] as string, args[1] as string);
          if (unit === 'months') return monthsBetween(args[0] as string, args[1] as string);
          return Math.round((b - a) / dayMs);
        }
        case 'bmi': {
          const lb = toNum(args[0]); const inches = toNum(args[1]);
          return lb === null || inches === null || inches <= 0 ? null : Math.round((lb / (inches * inches)) * 703 * 10) / 10;
        }
        case 'score': return scope.scores[String(args[0])]?.value ?? null;
        default: throw new Error(`The formula uses "${node.fn}", which is not a known function.`);
      }
    }
  }
}

const formulaCache = new Map<string, Node>();
export function evalFormula(source: string, scope: { answers: Answers; scores?: Record<string, ScoreResult>; ctx?: Record<string, unknown>; today?: string }): unknown {
  let tree = formulaCache.get(source);
  if (!tree) { tree = parseFormula(source); formulaCache.set(source, tree); }
  return run(tree, { answers: scope.answers, scores: scope.scores ?? {}, ctx: scope.ctx ?? {}, today: scope.today ?? '' });
}

// ---------------------------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------------------------

export interface ScoreResult {
  key: string; label: string; value: number | null; max: number | null;
  band: string | null; severity: Severity | null; color: string | null; guidance: string | null; result: string | null;
  /** Made from answers this person may not read: no number, range or color is given with it. */
  restricted?: true;
  /** Items that had no answer (they count as 0). */
  missing: string[];
  answered: number;
}

function optionScores(field: FormField): number[] {
  if (field.type === 'yes_no') { const map = field.scoreMap ?? { yes: 1, no: 0 }; return Object.values(map); }
  if ((field.type === 'scale' || field.type === 'slider' || field.type === 'rating') && field.scale) return [field.scale.min, field.scale.max];
  return (field.options ?? []).map((o) => o.score ?? 0);
}

/** Points for one answer. Unanswered or unknown answers give null (counted as 0 by sums). */
export function itemPoints(field: FormField, value: unknown): number | null {
  if (isEmpty(value)) return null;
  if (field.type === 'yes_no') { const map = field.scoreMap ?? { yes: 1, no: 0 }; const v = String(normalizeYesNo(value)); return v in map ? map[v]! : null; }
  if (['number', 'scale', 'calculated', 'currency', 'rating', 'slider'].includes(field.type)) return toNum(value);
  const options = field.options ?? [];
  const pointsOf = (v: unknown) => options.find((o) => String(o.value) === String(v))?.score;
  if (Array.isArray(value)) { const scores = value.map(pointsOf).filter((s): s is number => s !== undefined); return scores.length ? scores.reduce((s, n) => s + n, 0) : null; }
  return pointsOf(value) ?? null;
}

function itemField(path: string, fields: Map<string, FormField>): FormField | undefined {
  return fields.get(path) ?? fields.get(path.split('.')[0]!);
}

function computeScore(def: ScoreDef, fields: Map<string, FormField>, scope: Scope, visible: Record<string, boolean>, lang: Lang): ScoreResult {
  const missing: string[] = [];
  let answered = 0;
  let value: number | null = null;
  let max: number | null = def.max ?? null;
  /** What the questions still open could add. */
  let open = 0;
  if (def.method === 'formula') {
    value = def.formula ? toNum(run(parseCached(def.formula), scope)) : null;
  } else {
    let total = 0; let possible = 0;
    for (const path of def.items ?? []) {
      const field = itemField(path, fields);
      if (!field) continue;
      const weight = def.weights?.[path] ?? 1;
      const range = optionScores(field);
      const hi = range.length ? Math.max(...range) : 0; const lo = range.length ? Math.min(...range) : 0;
      possible += hi * weight;
      const raw = visible[field.key] === false ? undefined : lookupValue(path, scope);
      if (def.method === 'count') {
        if (isEmpty(raw)) { missing.push(path); if (visible[field.key] !== false) open += weight; continue; }
        answered++;
        const wanted = (def.countValues ?? ['yes']).map(comparable);
        if (wanted.includes(comparable(raw))) total += weight;
        continue;
      }
      let points = itemPoints(field, raw);
      if (points === null) { missing.push(path); if (visible[field.key] !== false) open += (hi - lo) * weight; continue; }
      answered++;
      if (def.reverse?.includes(path)) points = hi + lo - points;
      total += points * weight;
    }
    if (def.method === 'count') possible = (def.items ?? []).reduce((s, p) => s + (def.weights?.[p] ?? 1), 0);
    value = def.method === 'mean' ? (answered ? Math.round((total / answered) * 100) / 100 : null) : answered || def.openIsZero ? total : null; // nobody answered: there is no score, not a score of 0
    if (max === null && def.method !== 'mean') max = possible;
  }
  const withValue: Scope = { ...scope, scores: { ...scope.scores, [def.key]: { key: def.key, label: '', value, max, band: null, severity: null, color: null, guidance: null, result: null, missing, answered } } };
  const bandAt = (v: number) => (def.bands ?? []).find((b) => v >= b.min && v <= b.max && testCondition(b.when, withValue));
  const reached = value === null ? undefined : bandAt(value);
  // With questions still open, a range is named only when their answers could not change it: "None" from half a form would be false.
  const band = reached && open > 0 && !def.openIsZero && def.method !== 'mean' && bandAt(value! + open) !== reached ? undefined : reached;
  return {
    key: def.key, label: tr(def.label, lang), value, max,
    band: band ? tr(band.label, lang) : null, severity: band?.severity ?? null, color: band?.color ?? null,
    guidance: band?.guidance ? tr(band.guidance, lang) : null, result: band?.result ?? null, missing, answered,
  };
}
function parseCached(source: string): Node {
  let tree = formulaCache.get(source);
  if (!tree) { tree = parseFormula(source); formulaCache.set(source, tree); }
  return tree;
}

// ---------------------------------------------------------------------------------------------
// Validation of one answer
// ---------------------------------------------------------------------------------------------

export interface FieldError { field: string; message: string; level: 'error' | 'warning'; row?: number }

export interface BodyMark { side: 'front' | 'back'; x: number; y: number; note?: string }
/** A day moved by whole days. */
export const shiftDay = (day: string, days: number): string => new Date((parseDay(day) ?? 0) + days * dayMs).toISOString().slice(0, 10);

const MASKS: Record<string, { pattern: string; words: string }> = {
  zip: { pattern: '99999', words: 'a 5-digit ZIP code' }, ssn: { pattern: '999-99-9999', words: '999-99-9999' },
  // 9 letters or digits. Research default; not confirmed as a statewide format.
  cin: { pattern: '*********', words: '9 letters or digits' }, phone: { pattern: '(999) 999-9999', words: '(999) 999-9999' },
};
export const maskPattern = (mask: string) => MASKS[mask]?.pattern ?? mask;
const maskWords = (mask: string) => MASKS[mask]?.words ?? mask;
const maskTest: Record<string, RegExp> = { '9': /\d/, A: /[A-Za-z]/, '*': /[A-Za-z0-9]/ };
export function maskFits(mask: string, value: string): boolean {
  const pattern = maskPattern(mask);
  return value.length === pattern.length && [...pattern].every((p, i) => (maskTest[p] ? maskTest[p].test(value[i]!) : value[i] === p));
}
/** Puts typed characters into the mask, adding its punctuation. */
export function applyMask(mask: string, typed: string): string {
  const pattern = maskPattern(mask); const chars = [...typed.replace(/[^A-Za-z0-9]/g, '')]; let out = '';
  for (const p of pattern) {
    if (!chars.length) break;
    if (!maskTest[p]) { out += p; continue; }
    while (chars.length && !maskTest[p].test(chars[0]!)) chars.shift();
    if (chars.length) out += chars.shift()!.toUpperCase();
  }
  return out;
}

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

function checkValue(field: FormField, value: unknown, scope: Scope, lang: Lang, label: string, w: Say): string | null {
  const v = field.validation ?? {};
  const optionValues = (field.options ?? []).map((o) => String(o.value));
  switch (field.type) {
    case 'short_text': case 'long_text': {
      if (typeof value !== 'string') return `${label}: ${w('v_text')}`;
      if (v.minLength && value.trim().length < v.minLength) return `${label}: ${w('v_min_chars', v.minLength)}`;
      const maxLength = v.maxLength ?? (field.type === 'short_text' ? 500 : 50_000);
      if (value.length > maxLength) return `${label}: ${w('v_max_chars', maxLength)}`;
      if (v.mask && !maskFits(v.mask, value)) return `${label}: ${w('v_mask', maskWords(v.mask))}`;
      if (v.pattern) {
        let re: RegExp | null = null;
        try { re = new RegExp(v.pattern); } catch { re = null; }
        if (re && !re.test(value)) return `${label}: ${tr(v.patternMessage, lang) || w('v_format')}`;
      }
      return null;
    }
    case 'rich_text': return richWords(value).trim() ? (richWords(value).length > (v.maxLength ?? 50_000) ? `${label}: ${w('v_max_chars', v.maxLength ?? 50_000)}` : null) : `${label}: ${w('v_text')}`;
    case 'number': case 'scale': case 'currency': case 'rating': case 'slider': {
      const n = toNum(value);
      if (n === null) return `${label}: ${w('v_number')}`;
      const min = v.min ?? field.scale?.min; const max = v.max ?? field.scale?.max;
      if ((v.integer || field.type === 'scale' || field.type === 'rating') && !Number.isInteger(n) && !field.scale?.step) return `${label}: ${w('v_whole')}`;
      if (field.type === 'currency' && Math.round(n * 100) / 100 !== n) return `${label}: ${w('v_cents')}`;
      if (min !== undefined && n < min) return `${label}: ${w('v_min', min)}`;
      if (max !== undefined && n > max) return `${label}: ${w('v_max', max)}`;
      if (v.decimals !== undefined && Math.round(n * 10 ** v.decimals) / 10 ** v.decimals !== n) return `${label}: ${w('v_decimals', v.decimals)}`;
      return null;
    }
    case 'date': {
      // "About when": a year or a month is an answer as it stands, only never one still to come where the past is asked.
      if (field.about && typeof value === 'string' && /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(value)) return v.notFuture && scope.today && value > scope.today.slice(0, value.length) ? `${label}: ${w('v_future')}` : null;
      if (parseDay(value) === null) return `${label}: ${w('v_date')}`;
      const day = (value as string).slice(0, 10);
      if (v.notFuture && scope.today && day > scope.today) return `${label}: ${w('v_future')}`;
      if (v.notPast && scope.today && day < scope.today) return `${label}: ${w('v_past')}`;
      if (v.minDate && day < v.minDate) return `${label}: ${w('v_after', dayWords(v.minDate, lang))}`;
      if (v.maxDate && day > v.maxDate) return `${label}: ${w('v_before', dayWords(v.maxDate, lang))}`;
      if (scope.today && v.minDaysFromToday !== undefined && day < shiftDay(scope.today, v.minDaysFromToday)) return `${label}: ${w('v_after', dayWords(shiftDay(scope.today, v.minDaysFromToday), lang))}`;
      if (scope.today && v.maxDaysFromToday !== undefined && day > shiftDay(scope.today, v.maxDaysFromToday)) return `${label}: ${w('v_before', dayWords(shiftDay(scope.today, v.maxDaysFromToday), lang))}`;
      if (v.notBeforeField) {
        const other = lookupValue(v.notBeforeField, scope);
        if (typeof other === 'string' && parseDay(other) !== null && day < other.slice(0, 10)) return `${label}: ${w('v_early')}`;
      }
      return null;
    }
    case 'time': return typeof value === 'string' && timePattern.test(value.slice(0, 5)) ? null : `${label}: ${w('v_time')}`;
    case 'yes_no': return ['yes', 'no'].includes(String(normalizeYesNo(value))) ? null : `${label}: ${w('v_yes_no')}`;
    case 'single_choice': case 'dropdown': return optionValues.includes(String(value)) ? null : `${label}: ${w('v_listed')}`;
    case 'multi_choice': {
      if (!Array.isArray(value)) return `${label}: ${w('v_from_list')}`;
      if (value.some((x) => !optionValues.includes(String(x)))) return `${label}: ${w('v_from_list')}`;
      const exclusive = (field.options ?? []).filter((o) => o.exclusive).map((o) => String(o.value));
      if (value.length > 1 && value.some((x) => exclusive.includes(String(x)))) return `${label}: ${w('v_alone', tr(field.options!.find((o) => o.exclusive)!.label, lang))}`;
      if (v.minSelected && value.length < v.minSelected) return `${label}: ${w('v_min_choices', v.minSelected)}`;
      if (v.maxSelected && value.length > v.maxSelected) return `${label}: ${w('v_max_choices', v.maxSelected)}`;
      return null;
    }
    case 'matrix': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return `${label}: ${w('v_each_line')}`;
      for (const [row, answer] of Object.entries(value as Record<string, unknown>)) {
        if (!(field.rows ?? []).some((r) => r.key === row)) return `${label}: ${w('v_line', row)}`;
        if (!isEmpty(answer) && !optionValues.includes(String(answer))) return `${label}: ${w('v_line_listed')}`;
      }
      return null;
    }
    case 'email': return typeof value === 'string' && emailPattern.test(value.trim()) ? null : `${label}: ${w('v_email')}`;
    case 'phone': {
      const digits = String(value).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
      return /^[2-9]\d{9}$/.test(digits) ? null : `${label}: ${w('v_phone')}`;
    }
    case 'address': {
      if (typeof value !== 'object' || value === null) return `${label}: ${w('v_address')}`;
      const a = value as Record<string, unknown>;
      if (!isEmpty(a.zip) && !/^\d{5}(-\d{4})?$/.test(String(a.zip))) return `${label}: ${w('v_zip')}`;
      if (!isEmpty(a.state) && !/^[A-Za-z]{2}$/.test(String(a.state))) return `${label}: ${w('v_state')}`;
      return null;
    }
    case 'signature': {
      const s = value as Record<string, unknown> | null;
      if (typeof s !== 'object' || s === null || isEmpty(s.name)) return `${label}: ${w('v_signer')}`;
      return null;
    }
    case 'url': return typeof value === 'string' && /^(https?:\/\/)?[^\s/.]+(\.[^\s/.]+)+(\/\S*)?$/i.test(value.trim()) ? null : `${label}: ${w('v_url')}`;
    case 'barcode': return typeof value === 'string' && value.length <= 500 ? null : `${label}: ${w('v_code')}`;
    case 'person_name': {
      const p = value as Record<string, unknown>;
      return typeof p === 'object' && !isEmpty(p.first) && !isEmpty(p.last) ? null : `${label}: ${w('v_name')}`;
    }
    case 'datetime': return typeof value === 'string' && parseDay(value) !== null && timePattern.test(value.slice(11, 16)) ? null : `${label}: ${w('v_datetime')}`;
    case 'date_range': {
      const r = value as { from?: unknown; to?: unknown };
      if (parseDay(r?.from) === null || parseDay(r?.to) === null) return `${label}: ${w('v_both_dates')}`;
      return String(r.to) < String(r.from) ? `${label}: ${w('v_end_before')}` : null;
    }
    case 'ranking': {
      if (!Array.isArray(value)) return `${label}: ${w('v_order')}`;
      return value.some((x) => !optionValues.includes(String(x))) || new Set(value.map(String)).size !== value.length ? `${label}: ${w('v_rank_once')}` : null;
    }
    case 'grid': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return `${label}: ${w('v_each_line')}`;
      const cell = field.grid?.cell ?? 'single'; const known = (x: unknown) => isEmpty(x) || optionValues.includes(String(x));
      for (const [row, answer] of Object.entries(value as Record<string, unknown>)) {
        if (!(field.rows ?? []).some((r) => r.key === row)) return `${label}: ${w('v_line', row)}`;
        if (cell === 'single' && !known(answer)) return `${label}: ${w('v_line_listed')}`;
        if (cell === 'checkbox' && !(Array.isArray(answer) && answer.every(known))) return `${label}: ${w('v_from_list')}`;
        if (cell === 'dropdown' && !Object.values(answer as object).every(known)) return `${label}: ${w('v_from_list')}`;
      }
      return null;
    }
    case 'terms': return value === 'accepted' ? null : `${label}: ${w('v_terms')}`;
    case 'body_map': return Array.isArray(value) && value.length <= 40 && value.every((m) => typeof (m as BodyMark).x === 'number' && typeof (m as BodyMark).y === 'number') ? null : `${label}: ${w('v_mark')}`;
    case 'file': {
      if (!Array.isArray(value)) return `${label}: ${w('v_file')}`;
      if (v.maxFiles && value.length > v.maxFiles) return `${label}: ${w('v_max_files', v.maxFiles)}`;
      return null;
    }
    case 'lookup': {
      const id = typeof value === 'object' && value !== null ? (value as Record<string, unknown>).id : value;
      return typeof id === 'string' && id.length > 0 ? null : `${label}: ${w('v_record')}`;
    }
    default: return null;
  }
}

// ---------------------------------------------------------------------------------------------
// The words of buttons and messages
// ---------------------------------------------------------------------------------------------

/** Every word a form says by itself, in English and Spanish. `{n}` is a number, a day or a quoted answer. A word used by some questions only names their types:
 *  a translator into another language is asked for the ones the form uses. A key that ends in 1 is said when the number is one. */
export const FORM_WORDS: Record<string, { en: string; es: string; for?: readonly FormFieldType[] }> = {
  next: { en: 'Next', es: 'Siguiente' }, back: { en: 'Back', es: 'Atrás' }, edit: { en: 'Change', es: 'Cambiar' }, review: { en: 'Check my answers', es: 'Revisar mis respuestas' }, checkTitle: { en: 'Check your answers', es: 'Revise sus respuestas' }, send: { en: 'Send my answers', es: 'Enviar mis respuestas' },
  saved: { en: 'Saved', es: 'Guardado' }, saving: { en: 'Saving…', es: 'Guardando…' }, offline: { en: 'No connection. Your answers are kept on this device and sent when it’s back.', es: 'Sin conexión. Sus respuestas se guardan en este dispositivo y se envían cuando vuelva.' },
  fix: { en: 'Fix these before sending', es: 'Corrija esto antes de enviar' }, expires: { en: 'You can come back to this link until', es: 'Puede volver a este enlace hasta el' }, step: { en: 'of', es: 'de' },
  carried: { en: 'Is this still right?', es: '¿Sigue siendo correcto?' }, confirmed: { en: 'Confirmed', es: 'Confirmado' },
  done: { en: 'Thank you', es: 'Gracias' }, doneSub: { en: 'Your answers were sent. Your care team will go over them with you.', es: 'Sus respuestas fueron enviadas. Su equipo de atención las revisará con usted.' }, print: { en: 'Print or save a copy', es: 'Imprimir o guardar una copia' },
  sign: { en: 'Sign now', es: 'Firmar ahora', for: ['signature', 'initials'] }, signLater: { en: 'You sign after you send the form', es: 'Usted firma después de enviar el formulario', for: ['signature', 'initials'] }, signStaff: { en: 'Signed when staff sign the form', es: 'Se firma cuando el personal firma el formulario', for: ['signature', 'initials'] }, signRecord: { en: 'Collected by e-signature', es: 'Se firma con firma electrónica', for: ['signature', 'initials'] },
  yes: { en: 'Yes', es: 'Sí' }, no: { en: 'No', es: 'No' }, required: { en: 'required', es: 'obligatorio' }, notAnswered: { en: 'Not answered', es: 'Sin respuesta' },
  choose: { en: 'Choose', es: 'Elija', for: ['dropdown', 'multi_choice', 'grid'] }, other: { en: 'Please specify', es: 'Especifique', for: ['single_choice', 'multi_choice', 'dropdown'] }, search: { en: 'Type to search', es: 'Escriba para buscar', for: ['lookup'] },
  addRow: { en: 'Add another', es: 'Agregar otro', for: ['table'] }, addFirst: { en: 'Add', es: 'Agregar', for: ['table'] }, remove: { en: 'Remove', es: 'Quitar', for: ['table', 'body_map'] }, row: { en: 'Entry', es: 'Entrada', for: ['table'] },
  typedName: { en: 'Type your full name', es: 'Escriba su nombre completo', for: ['signature'] },
  street: { en: 'Street address', es: 'Dirección', for: ['address'] }, unit: { en: 'Apt or unit', es: 'Apto. o unidad', for: ['address'] }, city: { en: 'City', es: 'Ciudad', for: ['address'] }, state: { en: 'State', es: 'Estado', for: ['address'] }, zip: { en: 'ZIP code', es: 'Código postal', for: ['address'] },
  attach: { en: 'Attach a file', es: 'Adjuntar un archivo', for: ['file'] }, photo: { en: 'Take a photo', es: 'Tomar una foto', for: ['file'] }, audio: { en: 'Record audio', es: 'Grabar audio', for: ['file'] }, video: { en: 'Record video', es: 'Grabar video', for: ['file'] },
  filesStaff: { en: 'Give files to staff. They can’t be attached here.', es: 'Entregue los archivos al personal. No se pueden adjuntar aquí.', for: ['file'] }, filesNone: { en: 'No file can be attached here.', es: 'No se puede adjuntar un archivo aquí.', for: ['file'] }, saveFail: { en: 'The file could not be saved.', es: 'No se pudo guardar el archivo.', for: ['file'] },
  score: { en: 'Score', es: 'Puntuación', for: ['score'] }, outOf: { en: 'out of', es: 'de', for: ['score'] }, noScore: { en: 'Not scored yet', es: 'Aún sin puntuación', for: ['score'] }, missing: { en: 'not answered', es: 'preguntas por responder', for: ['score'] },
  restricted: { en: 'Restricted', es: 'Restringido' }, answerAgain: { en: 'Answer again', es: 'Responder de nuevo' },
  accept: { en: 'I accept', es: 'Acepto', for: ['terms'] }, accepted: { en: 'Accepted', es: 'Aceptado', for: ['terms'] }, v_terms: { en: 'accept the terms.', es: 'acepte las condiciones.', for: ['terms'] },
  up: { en: 'Move up', es: 'Subir', for: ['ranking'] }, down: { en: 'Move down', es: 'Bajar', for: ['ranking'] },
  front: { en: 'Front', es: 'Frente', for: ['body_map'] }, side_back: { en: 'Back', es: 'Espalda', for: ['body_map'] }, mark: { en: 'Tap the picture to mark a place', es: 'Toque el dibujo para marcar un lugar', for: ['body_map'] }, note: { en: 'What is there?', es: '¿Qué hay allí?', for: ['body_map'] }, v_mark: { en: 'mark a place on the picture.', es: 'marque un lugar en el dibujo.', for: ['body_map'] },
  scan: { en: 'Scan a photo', es: 'Escanear una foto', for: ['barcode'] }, noCode: { en: 'No code was found in that photo.', es: 'No se encontró un código en esa foto.', for: ['barcode'] }, v_code: { en: 'enter the code.', es: 'escriba el código.', for: ['barcode'] },
  from: { en: 'From', es: 'Desde', for: ['date_range'] }, to: { en: 'To', es: 'Hasta', for: ['date_range'] }, v_both_dates: { en: 'enter both dates.', es: 'escriba las dos fechas.', for: ['date_range'] }, v_end_before: { en: 'the end date is before the start date.', es: 'la fecha final es anterior a la inicial.', for: ['date_range'] },
  first: { en: 'First name', es: 'Nombre', for: ['person_name'] }, middle: { en: 'Middle name', es: 'Segundo nombre', for: ['person_name'] }, last: { en: 'Last name', es: 'Apellido', for: ['person_name'] }, prefix: { en: 'Prefix', es: 'Tratamiento', for: ['person_name'] }, suffix: { en: 'Suffix', es: 'Sufijo', for: ['person_name'] }, v_name: { en: 'enter a first and last name.', es: 'escriba el nombre y el apellido.', for: ['person_name'] },
  lines: { en: 'Question', es: 'Pregunta', for: ['matrix', 'grid'] }, openPdf: { en: 'Open the PDF', es: 'Abrir el PDF', for: ['pdf'] }, pageOf: { en: 'Page {n}', es: 'Página {n}', for: ['pdf'] },
  bold: { en: 'Bold', es: 'Negrita', for: ['rich_text'] }, italic: { en: 'Italic', es: 'Cursiva', for: ['rich_text'] }, bullets: { en: 'Bulleted list', es: 'Lista con viñetas', for: ['rich_text'] }, numbers: { en: 'Numbered list', es: 'Lista numerada', for: ['rich_text'] },
  years: { en: 'Age {n}', es: '{n} años', for: ['date'] }, prefilled: { en: 'Filled in from', es: 'Completado desde' }, check: { en: 'Check that it is still right.', es: 'Revise que siga siendo correcto.' },
  v_needed: { en: 'an answer is needed.', es: 'falta una respuesta.' },
  v_text: { en: 'enter text.', es: 'escriba un texto.', for: ['short_text', 'long_text', 'rich_text'] }, v_min_chars: { en: 'enter at least {n} characters.', es: 'escriba al menos {n} caracteres.', for: ['short_text', 'long_text'] }, v_min_chars1: { en: 'enter at least {n} character.', es: 'escriba al menos {n} carácter.', for: [] }, v_max_chars: { en: 'use {n} characters or fewer.', es: 'use {n} caracteres o menos.', for: ['short_text', 'long_text', 'rich_text'] }, v_max_chars1: { en: 'use {n} character or fewer.', es: 'use {n} carácter o menos.', for: [] },
  v_mask: { en: 'enter it as {n}.', es: 'escríbalo así: {n}.', for: ['short_text'] }, v_format: { en: 'the format is not right.', es: 'el formato no es correcto.', for: ['short_text', 'long_text'] },
  v_number: { en: 'enter a number.', es: 'escriba un número.', for: ['number', 'scale', 'currency', 'rating', 'slider'] }, v_whole: { en: 'enter a whole number.', es: 'escriba un número entero.', for: ['number', 'scale'] }, v_cents: { en: 'use dollars and cents.', es: 'use dólares y centavos.', for: ['currency'] }, v_min: { en: 'enter {n} or more.', es: 'escriba {n} o más.', for: ['number', 'currency'] }, v_max: { en: 'enter {n} or less.', es: 'escriba {n} o menos.', for: ['number', 'currency'] }, v_decimals: { en: 'use up to {n} decimal places.', es: 'use hasta {n} decimales.', for: ['number'] },
  v_date: { en: 'enter a date.', es: 'escriba una fecha.', for: ['date'] }, v_future: { en: 'the date cannot be in the future.', es: 'la fecha no puede ser futura.', for: ['date'] }, v_past: { en: 'the date cannot be in the past.', es: 'la fecha no puede ser pasada.', for: ['date'] }, v_after: { en: 'enter a date on or after {n}.', es: 'escriba una fecha a partir del {n}.', for: ['date'] }, v_before: { en: 'enter a date on or before {n}.', es: 'escriba una fecha hasta el {n}.', for: ['date'] }, v_early: { en: 'the date is earlier than allowed.', es: 'la fecha es anterior a la permitida.', for: ['date'] },
  v_time: { en: 'enter a time.', es: 'escriba una hora.', for: ['time'] }, v_datetime: { en: 'enter a date and time.', es: 'escriba la fecha y la hora.', for: ['datetime'] },
  v_yes_no: { en: 'choose Yes or No.', es: 'elija Sí o No.', for: ['yes_no'] }, v_listed: { en: 'choose one of the listed answers.', es: 'elija una de las respuestas de la lista.', for: ['single_choice', 'dropdown'] }, v_from_list: { en: 'choose from the listed answers.', es: 'elija entre las respuestas de la lista.', for: ['multi_choice', 'grid', 'ranking'] }, v_alone: { en: '"{n}" cannot be combined with other answers.', es: '"{n}" no se puede combinar con otras respuestas.', for: ['multi_choice'] }, v_min_choices: { en: 'choose at least {n}.', es: 'elija al menos {n}.', for: ['multi_choice'] }, v_max_choices: { en: 'choose up to {n}.', es: 'elija hasta {n}.', for: ['multi_choice'] }, v_other: { en: 'say what the other answer is.', es: 'diga cuál es la otra respuesta.', for: ['single_choice', 'multi_choice', 'dropdown'] },
  v_each_line: { en: 'answer each line.', es: 'responda cada línea.', for: ['matrix', 'grid'] }, v_line_listed: { en: 'choose one of the listed answers on each line.', es: 'elija una de las respuestas de la lista en cada línea.', for: ['matrix', 'grid'] }, v_line: { en: 'unknown line "{n}".', es: 'línea desconocida "{n}".', for: [] }, v_answer: { en: 'answer "{n}".', es: 'responda "{n}".', for: ['matrix', 'grid'] },
  v_email: { en: 'enter a valid email address.', es: 'escriba un correo electrónico válido.', for: ['email'] }, v_phone: { en: 'enter a 10-digit US phone number.', es: 'escriba un teléfono de EE. UU. de 10 dígitos.', for: ['phone'] }, v_url: { en: 'enter a web address.', es: 'escriba una dirección web.', for: ['url'] },
  v_address: { en: 'enter an address.', es: 'escriba una dirección.', for: ['address'] }, v_zip: { en: 'enter a 5-digit or 9-digit ZIP code.', es: 'escriba un código postal de 5 o 9 dígitos.', for: ['address'] }, v_state: { en: 'enter a 2-letter state.', es: 'escriba el estado con 2 letras.', for: ['address'] },
  v_signer: { en: 'type the signer’s full name.', es: 'escriba el nombre completo de quien firma.', for: ['signature'] }, v_order: { en: 'put the answers in order.', es: 'ponga las respuestas en orden.', for: ['ranking'] }, v_rank_once: { en: 'rank each answer once.', es: 'ordene cada respuesta una sola vez.', for: ['ranking'] },
  v_file: { en: 'attach a file.', es: 'adjunte un archivo.', for: ['file'] }, v_max_files: { en: 'attach up to {n} files.', es: 'adjunte hasta {n} archivos.', for: ['file'] }, v_max_files1: { en: 'attach up to {n} file.', es: 'adjunte hasta {n} archivo.', for: [] }, v_record: { en: 'choose a record.', es: 'elija un registro.', for: ['lookup'] },
  v_rows: { en: 'add rows.', es: 'agregue filas.', for: ['table'] }, v_row: { en: 'row {n}', es: 'fila {n}', for: ['table'] }, v_min_rows: { en: 'add at least {n}.', es: 'agregue al menos {n}.', for: ['table'] }, v_max_rows: { en: 'keep to {n} or fewer.', es: 'deje {n} o menos.', for: ['table'] },
};
/** The words in one language. What a translator has not given yet is read in English. */
export function formWords(def: Pick<FormDefinition, 'words'> | null | undefined, lang: Lang): Record<string, string> {
  const given = def?.words?.[lang];
  return Object.fromEntries(Object.entries(FORM_WORDS).map(([key, w]) => [key, lang === 'es' ? w.es : given?.[key]?.trim() || w.en]));
}
type Say = (key: string, n?: string | number) => string;
function say(def: FormDefinition, lang: Lang): Say {
  const given = lang === 'en' || lang === 'es' ? undefined : def.words?.[lang];
  return (key, n) => {
    const at = n === 1 && FORM_WORDS[`${key}1`] ? `${key}1` : key;
    return (lang === 'es' ? FORM_WORDS[at]!.es : given?.[key]?.trim() || FORM_WORDS[at]!.en).replace('{n}', () => String(n ?? ''));
  };
}
/** The words this form can say, for its translator. */
export function wordsNeeded(def: FormDefinition): string[] {
  const types = new Set<FormFieldType>(allFields(def).flatMap((f) => [f.type, ...(f.columns ?? []).map((c) => c.type)]));
  // What only staff read is not asked for.
  return Object.entries(FORM_WORDS).filter(([key, w]) => !['prefilled', 'check', 'signStaff', 'signRecord'].includes(key) && (!w.for || w.for.some((t) => types.has(t)))).map(([key]) => key);
}

// ---------------------------------------------------------------------------------------------
// Formatted text
// ---------------------------------------------------------------------------------------------

/** A formatted answer is kept as a small tree (the editor's own shape), never as HTML. Only these parts are known: anything else is dropped. */
export interface RichPart { type: string; text?: string; marks?: Array<{ type: string }>; content?: RichPart[]; attrs?: { start?: number } }
const RICH_BLOCKS = new Set(['doc', 'paragraph', 'bulletList', 'orderedList', 'listItem', 'hardBreak']); const RICH_MARKS = new Set(['bold', 'italic', 'underline']);
export function cleanRich(value: unknown): RichPart | null {
  const walk = (raw: unknown, depth: number): RichPart | null => {
    const n = raw as RichPart | null; if (!n || typeof n !== 'object' || depth > 12) return null;
    if (n.type === 'text') { if (typeof n.text !== 'string' || !n.text) return null; const marks = (Array.isArray(n.marks) ? n.marks : []).filter((m) => RICH_MARKS.has(m?.type)).map((m) => ({ type: m.type })); return { type: 'text', text: n.text, ...(marks.length ? { marks } : {}) }; }
    if (!RICH_BLOCKS.has(n.type)) return null;
    const content = (Array.isArray(n.content) ? n.content : []).map((c) => walk(c, depth + 1)).filter((c): c is RichPart => c !== null);
    return { type: n.type, ...(content.length ? { content } : {}) };
  };
  if (typeof value === 'string') return value.trim() ? { type: 'doc', content: value.split(/\n+/).map((line) => ({ type: 'paragraph', ...(line ? { content: [{ type: 'text', text: line }] } : {}) })) } : null;
  const doc = walk(value, 0);
  return doc?.type === 'doc' && richWords(doc).trim() ? doc : null;
}
/** The same answer as plain text: what is searched, scored, printed in a list and sent on. */
export function richWords(value: unknown): string {
  if (typeof value === 'string') return value;
  const inline = (n: RichPart): string => (n.content ?? []).map((c) => (c.type === 'hardBreak' ? '\n' : c.type === 'text' ? c.text ?? '' : inline(c))).join('');
  const block = (n: RichPart, indent: string): string => (n.type === 'bulletList' || n.type === 'orderedList'
    ? (n.content ?? []).map((item, i) => `${indent}${n.type === 'bulletList' ? '•' : `${i + 1}.`} ${(item.content ?? []).map((c) => block(c, `${indent}  `).trimStart()).join(`\n${indent}  `)}`).join('\n')
    : indent + inline(n));
  const doc = value as RichPart | null;
  return doc && typeof doc === 'object' && doc.type === 'doc' ? (doc.content ?? []).map((n) => block(n, '')).join('\n') : '';
}


// ---------------------------------------------------------------------------------------------
// Evaluating a whole form
// ---------------------------------------------------------------------------------------------

export interface FiredAlert { key: string; severity: Severity; message: string; flag: string | null; task: TaskTemplate | null; notifySupervisor: boolean; /** Its rule reads a sensitive question: what is written for others to see uses neutral words. */ restricted?: boolean; /** Its rule reads a sensitive question among others, and the others alone make it true: it says nothing about the sensitive one, so it keeps its words for everybody. */ open?: true; /** About safety: it stands whatever is answered elsewhere, and is followed up at once. */ standing?: true }
export interface FormEvaluation {
  /** Answers after hidden fields are removed and calculated fields are added. */
  values: Answers;
  visible: Record<string, boolean>;
  required: Record<string, boolean>;
  pages: Array<{ key: string; visible: boolean; reachable: boolean }>;
  errors: FieldError[];
  warnings: FieldError[];
  scores: Record<string, ScoreResult>;
  alerts: FiredAlert[];
  /** Set when a stop rule ended the form early. No total score is given. */
  stop: { key: string; outcome: string; message: string; severity: Severity; task: TaskTemplate | null; restricted?: boolean } | null;
  progress: { answered: number; total: number; percent: number };
  /** No errors: the form can be completed. */
  complete: boolean;
  /** Fields that a condition made read-only or set. */
  readOnly: Record<string, boolean>;
  /** The choices still offered, for fields whose choices depend on other answers. */
  options: Record<string, Array<string | number>>;
  /** The closing message that applies, when the form has several. */
  closing: string | null;
  /** The words to ask with, for questions that have several. */
  wording: Record<string, { label: LText; help?: LText }>;
  /** The lines still asked, for lists whose lines depend on other answers. */
  rows: Record<string, string[]>;
  findings: FiredFinding[];
}
/** The question as it is asked of this member. */
export const labelOf = (field: FormField, evaluation?: Pick<FormEvaluation, 'wording'> | null): LText => evaluation?.wording?.[field.key]?.label ?? field.label;

/** Questions the person saw and left open, that the form does not insist on. Free text is left out: an empty "anything else" says nothing was added. */
export interface OpenQuestion { field: string; label: string; section: string }
const ASKED = new Set<FormFieldType>(['single_choice', 'multi_choice', 'dropdown', 'yes_no', 'scale', 'matrix', 'date', 'number', 'tool']);
/** The questions that were answered with an idea that was offered, whether or not the person said more. */
export const answeredByIdeas = (fields: FormField[], values: Answers): Set<string> => new Set(fields.filter((f) => f.ideasFor && !isEmpty(values[f.key])).map((f) => f.ideasFor!));

/** Pure: the next step of a need as it was written: the steps that were picked, then the staff member's own words. Between them stands "; ". */
export function splitNext(value: string, known: string[]): { picked: string[]; own: string } {
  const picked: string[] = []; let own = value; const long = [...known].sort((a, b) => b.length - a.length);
  for (;;) { const k = long.find((x) => own === x || own.startsWith(`${x}; `)); if (!k) return { picked, own }; if (!picked.includes(k)) picked.push(k); own = own.slice(k.length + 2); }
}

/** One line for the care plan, with the question it came from. `own`: in the person's own words. */
export interface PlanNote { text: string; own: boolean; field: string; /** The choice as it was offered. */ said?: string; /** What staff can do for this step. */ staff?: string; /** The goals it belongs to. */ goal?: string[] }
export type PlanNotes = Record<keyof PlanWords | 'why', PlanNote[]>;
/** Pure: what the answers say for the care plan beside the needs. An answer that not everybody may read is left out. */
export function planNotes(def: FormDefinition, evaluation: Pick<FormEvaluation, 'values' | 'visible' | 'scores'>, scope: { ctx?: Record<string, unknown>; today?: string } = {}): PlanNotes {
  const out: PlanNotes = { strength: [], step: [], staff: [], barrier: [], culture: [], follow: [], why: [] };
  const holds = (c: Condition | undefined) => testCondition(c, { answers: evaluation.values, scores: evaluation.scores, ctx: scope.ctx ?? {}, today: scope.today ?? '' });
  const add = (kind: keyof PlanNotes, note: PlanNote) => { if (!out[kind].some((n) => n.text.toLowerCase() === note.text.toLowerCase())) out[kind].push(note); };
  for (const f of allFields(def)) {
    const value = evaluation.values[f.key]; if (f.sensitive || f.private || evaluation.visible[f.key] === false || isEmpty(value) || isHidden(value)) continue;
    if (f.forPlan?.own && typeof value === 'string' && value.trim()) add(f.forPlan.own, { text: value.trim(), own: true, field: f.key });
    if (f.ideasFrom && Array.isArray(value)) {
      const lines = (value as Array<Record<string, unknown>>).flatMap((r) => Object.values(r)).map((x) => String(x ?? '').trim());
      for (const o of allFields(def).find((x) => x.key === f.ideasFrom)?.options ?? []) if (o.plan?.step && (lines.includes(tr(o.label)) || lines.includes(tr(o.label, 'es')))) add('step', { text: tr(o.plan.step), own: false, field: f.key, said: tr(o.label), ...(o.plan.staff ? { staff: tr(o.plan.staff) } : {}), ...(o.goal ? { goal: o.goal } : {}) });
    }
    const chosen = (Array.isArray(value) ? value : [value]).map(String);
    for (const o of f.options ?? []) {
      if (!o.plan || !chosen.includes(String(o.value))) continue; const said = tr(o.label);
      for (const kind of ['strength', 'step', 'staff', 'barrier', 'culture', 'follow'] as const) {
        const text = tr(o.plan[kind]); if (!text || (kind === 'step' && f.forPlan?.steps && !holds(f.forPlan.steps))) continue;
        const kept = kind === 'step' && f.forPlan?.keep && holds(f.forPlan.keep) ? `Keep up: ${text.charAt(0).toLowerCase()}${text.slice(1)}` : text;
        add(kind, { text: kept, own: false, field: f.key, said, ...(kind === 'step' && o.plan.staff ? { staff: tr(o.plan.staff) } : {}), ...(kind === 'step' && o.goal ? { goal: o.goal } : {}) });
      }
    }
  }
  return out;
}

export function openQuestions(def: FormDefinition, evaluation: Pick<FormEvaluation, 'values' | 'visible' | 'required' | 'stop'> & Partial<Pick<FormEvaluation, 'wording'>>, lang: Lang = 'en'): OpenQuestion[] {
  if (evaluation.stop) return [];
  const noAnswer = (f: FormField) => unanswered(f, evaluation.values[f.key]);
  return def.pages.flatMap((p) => p.sections.flatMap((s) => s.fields.filter((f) => ASKED.has(f.type) && !f.optional && evaluation.visible[f.key] && !evaluation.required[f.key] && noAnswer(f)).map((f) => ({ field: f.key, label: tr(evaluation.wording?.[f.key]?.label ?? f.label, lang), section: tr(s.title ?? p.title ?? '', lang) }))));
}
/** Why an open question has no answer. */
export interface Unanswered { field: string; state: 'declined' | 'not_asked'; reason?: string | null }
export const unansweredWords = (u: Unanswered | undefined): string => (!u ? 'Not answered' : `${u.state === 'declined' ? 'Declined' : 'Not asked'}${u.reason ? `: ${u.reason}` : ''}`);

export function evaluateForm(def: FormDefinition, input: Answers, context: EvalContext = {}): FormEvaluation {
  const lang = context.lang ?? 'en'; const w = say(def, lang);
  const fields = allFields(def);
  const map = new Map(fields.map((f) => [f.key, f]));
  const ctx = context.ctx ?? {};
  const today = context.today ?? '';

  const normalized: Answers = {};
  for (const field of fields) {
    if (!(field.key in input)) continue;
    const value = input[field.key];
    normalized[field.key] = field.type === 'yes_no' ? normalizeYesNo(value) : value;
    if (field.options?.some((o) => o.other) && !isEmpty(input[otherKey(field.key)])) normalized[otherKey(field.key)] = input[otherKey(field.key)];
  }

  // Visibility settles in a few passes: an answer in a hidden field does not count, which can hide more fields.
  let visible: Record<string, boolean> = {};
  let pageVisible: Record<string, boolean> = {};
  let effective: Answers = { ...normalized };
  for (let pass = 0; pass < 6; pass++) {
    const scope: Scope = { answers: effective, scores: {}, ctx, today };
    const nextVisible: Record<string, boolean> = {};
    const nextPages: Record<string, boolean> = {};
    for (const page of def.pages) {
      const pageOn = testCondition(page.showIf, scope);
      nextPages[page.key] = pageOn;
      for (const section of page.sections) {
        const sectionOn = pageOn && testCondition(section.showIf, scope);
        for (const field of section.fields) nextVisible[field.key] = sectionOn && !field.hidden && field.type !== 'hidden' && testCondition(field.showIf, scope);
      }
    }
    const nextEffective: Answers = {};
    // A hidden-type value still counts in conditions; a question hidden by a rule does not.
    for (const [key, value] of Object.entries(normalized)) if (nextVisible[key.split('__')[0]!] || map.get(key)?.hidden || map.get(key)?.type === 'hidden') nextEffective[key] = value;
    const settled = JSON.stringify(nextVisible) === JSON.stringify(visible);
    visible = nextVisible; pageVisible = nextPages; effective = nextEffective;
    if (settled) break;
  }

  // Calculated fields, in order (a later one may use an earlier one).
  const errors: FieldError[] = [];
  const warnings: FieldError[] = [];
  for (const field of fields) {
    if (field.type !== 'calculated' || !visible[field.key] || !field.formula) continue;
    try {
      const result = run(parseCached(field.formula), { answers: effective, scores: {}, ctx, today });
      if (!isEmpty(result)) effective[field.key] = result; else delete effective[field.key];
    } catch (error) {
      errors.push({ field: field.key, message: `${tr(field.label, lang)}: ${(error as Error).message}`, level: 'error' });
    }
  }

  const readOnly: Record<string, boolean> = {};
  const options: Record<string, Array<string | number>> = {};
  for (const field of fields) {
    const scope: Scope = { answers: effective, scores: {}, ctx, today };
    if (field.readOnlyIf && testCondition(field.readOnlyIf, scope)) readOnly[field.key] = true;
    const set = visible[field.key] ? field.valueIf?.find((r) => testCondition(r.when, scope)) : undefined;
    if (set) { effective[field.key] = set.value; readOnly[field.key] = true; }
    if (field.options?.some((o) => o.showIf)) {
      const offered = field.options.filter((o) => testCondition(o.showIf, scope)).map((o) => o.value);
      options[field.key] = offered;
      // A choice that is no longer offered is not kept.
      const value = effective[field.key]; const still = (x: unknown) => offered.some((o) => String(o) === String(x));
      if (Array.isArray(value)) effective[field.key] = value.filter(still);
      else if (value !== undefined && field.type !== 'grid' && field.type !== 'matrix' && !still(value)) delete effective[field.key];
    }
  }

  const baseScope: Scope = { answers: effective, scores: {}, ctx, today };
  const wording: FormEvaluation['wording'] = {}; const rows: FormEvaluation['rows'] = {};
  for (const field of fields) {
    const said = field.wordings?.find((x) => testCondition(x.when, baseScope)); if (said) wording[field.key] = { label: said.label, ...(said.help ? { help: said.help } : {}) };
    if (field.rows?.some((x) => x.showIf)) rows[field.key] = field.rows.filter((x) => testCondition(x.showIf, baseScope)).map((x) => x.key);
  }
  const asked = (field: FormField) => tr(wording[field.key]?.label ?? field.label, lang); const lines = (field: FormField) => (field.rows ?? []).filter((x) => !rows[field.key] || rows[field.key]!.includes(x.key));

  // Early stops are checked in order; the first that applies ends the form.
  let stop: FormEvaluation['stop'] = null;
  for (const rule of def.stops ?? []) {
    if (testCondition(rule.when, baseScope)) {
      stop = { key: rule.key, outcome: rule.outcome, message: tr(rule.message, lang), severity: rule.severity ?? 'high', task: rule.task ?? null, ...(readsHidden(def, rule.when) ? { restricted: true } : {}) };
      break;
    }
  }

  // Skip logic decides which pages are reached.
  const reachable: Record<string, boolean> = {};
  {
    let index = 0; let ended = false;
    const order = def.pages.map((p) => p.key);
    const seen = new Set<string>();
    while (index < order.length && !ended) {
      const key = order[index]!;
      if (seen.has(key)) break; // a loop in the skip rules
      seen.add(key);
      if (pageVisible[key]) {
        reachable[key] = true;
        const rule = (def.skips ?? []).find((s) => (!s.fromPage || s.fromPage === key) && testCondition(s.when, baseScope) && (s.action === 'end' || (s.target !== undefined && order.indexOf(s.target) > index)));
        if (rule) {
          if (rule.action === 'end') { ended = true; continue; }
          index = order.indexOf(rule.target!); continue;
        }
      }
      index++;
    }
  }
  for (const page of def.pages) {
    if (reachable[page.key]) continue;
    for (const section of page.sections) for (const field of section.fields) { visible[field.key] = false; delete effective[field.key]; }
  }

  // Scores (none when the form stopped early).
  const scores: Record<string, ScoreResult> = {};
  if (!stop) {
    for (const scoreDef of def.scoring ?? []) {
      try { scores[scoreDef.key] = computeScore(scoreDef, map, { ...baseScope, scores }, visible, lang); }
      catch (error) { errors.push({ field: scoreDef.key, message: (error as Error).message, level: 'error' }); }
    }
    for (const field of fields) if (field.type === 'score' && field.score && scores[field.score] && visible[field.key]) effective[field.key] = scores[field.score]!.value;
  }
  const scope: Scope = { ...baseScope, scores };

  // Required and validation. After a stop, only what was answered is checked: nothing more is required.
  const required: Record<string, boolean> = {};
  let answered = 0; let total = 0;
  // The same question asked in several sections is named with its section, so that a message says which one is meant.
  const seen = new Map<string, number>(); for (const f of fields) if (isInput(f)) { const l = asked(f); seen.set(l, (seen.get(l) ?? 0) + 1); }
  const sectionOf = new Map(def.pages.flatMap((p) => p.sections.flatMap((s) => s.fields.map((f) => [f.key, tr(s.title ?? p.title ?? '', lang)] as const))));
  for (const field of fields) {
    if (!isInput(field) || !visible[field.key] || isSignature(field)) continue;
    const own = asNamed(asked(field), 80) || field.key; const label = (seen.get(asked(field)) ?? 0) > 1 && sectionOf.get(field.key) ? `${sectionOf.get(field.key)}, ${own}` : own;
    const value = effective[field.key];
    const must = !stop && (field.type === 'terms' && field.required !== false ? true : Boolean(field.required) || (field.requiredIf ? testCondition(field.requiredIf, scope) : false));
    required[field.key] = must;
    total++;
    const empty = isEmpty(value) || (!isHidden(value) && toolOpen(field, value));
    if (!empty) answered++;
    if (empty) { if (must) errors.push({ field: field.key, message: `${label}: ${w('v_needed')}`, level: 'error' }); continue; }
    // A hidden answer was checked where it was given.
    if (isHidden(value)) continue;
    if (field.type === 'table') {
      const rows = Array.isArray(value) ? (value as Array<Record<string, unknown>>) : null;
      if (!rows) { errors.push({ field: field.key, message: `${label}: ${w('v_rows')}`, level: 'error' }); continue; }
      const v = field.validation ?? {};
      if (v.minRows && rows.length < v.minRows) errors.push({ field: field.key, message: `${label}: ${w('v_min_rows', v.minRows)}`, level: 'error' });
      if (v.maxRows && rows.length > v.maxRows) errors.push({ field: field.key, message: `${label}: ${w('v_max_rows', v.maxRows)}`, level: 'error' });
      rows.forEach((row, index) => {
        for (const column of field.columns ?? []) {
          const cell = row?.[column.key];
          const columnLabel = `${label}, ${w('v_row', index + 1)}, ${tr(column.label, lang)}`;
          if (isEmpty(cell)) { if (column.required) errors.push({ field: field.key, row: index, message: `${columnLabel}: ${w('v_needed')}`, level: 'error' }); continue; }
          const problem = checkValue(column, column.type === 'yes_no' ? normalizeYesNo(cell) : cell, scope, lang, columnLabel, w);
          if (problem) errors.push({ field: field.key, row: index, message: problem, level: 'error' });
        }
      });
      continue;
    }
    if (field.type === 'matrix' && must) {
      const missingRow = lines(field).find((r) => isEmpty((value as Record<string, unknown>)?.[r.key]));
      if (missingRow) errors.push({ field: field.key, message: `${label}: ${w('v_answer', asNamed(tr(missingRow.label, lang), 60))}`, level: 'error' });
    }
    if (field.type === 'grid' && must) {
      const missingRow = lines(field).find((r) => isEmpty((value as Record<string, unknown>)?.[r.key]));
      if (missingRow) errors.push({ field: field.key, message: `${label}: ${w('v_answer', asNamed(tr(missingRow.label, lang), 60))}`, level: 'error' });
    }
    const chosen = Array.isArray(value) ? value.map(String) : [String(value)];
    if (field.options?.some((o) => o.other && chosen.includes(String(o.value))) && isEmpty(effective[otherKey(field.key)])) errors.push({ field: field.key, message: `${label}: ${w('v_other')}`, level: 'error' });
    const problem = checkValue(field, value, scope, lang, label, w);
    if (problem) (field.validation?.soft ? warnings : errors).push({ field: field.key, message: problem, level: field.validation?.soft ? 'warning' : 'error' });
  }
  for (const rule of def.validations ?? []) {
    if (!testCondition(rule.when, scope)) continue;
    const entry: FieldError = { field: rule.fields?.[0] ?? rule.key, message: tr(rule.message, lang), level: rule.level };
    (rule.level === 'error' ? errors : warnings).push(entry);
  }

  const alerts: FiredAlert[] = [];
  // A question can be hidden by a later answer, such as another version of the form. What was said about safety is still true.
  const everGiven: Scope = { ...scope, answers: { ...normalized, ...effective } };
  for (const rule of def.alerts ?? []) {
    if (testCondition(rule.when, rule.always ? everGiven : scope)) alerts.push({ key: rule.key, severity: rule.severity, message: tr(rule.message, lang), flag: rule.flag ?? null, task: rule.task ?? null, ...(rule.always ? { standing: true as const } : {}), notifySupervisor: Boolean(rule.notifySupervisor), ...(!readsHidden(def, rule.when) ? {} : standsWithout(def, rule.when, rule.always ? everGiven : scope) ? { open: true as const } : { restricted: true }) });
  }
  const findings: FiredFinding[] = (def.findings ?? []).filter((f) => testCondition(f.when, f.always ? everGiven : scope)).map((f) => ({ key: f.key, area: f.area, words: tr(f.words, lang), ...(f.step ? { step: tr(f.step, lang) } : {}), ...(f.more ? { more: f.more.map((m) => tr(m, lang)) } : {}), goal: f.goal ?? null, crisis: Boolean(f.crisis), restricted: readsHidden(def, f.when), fields: [...new Set(conditionFields(f.when).map((x) => x.split('.')[0]!).filter((x) => map.has(x)))] }));

  return {
    values: effective, visible, required,
    pages: def.pages.map((p) => ({ key: p.key, visible: Boolean(pageVisible[p.key]), reachable: Boolean(reachable[p.key]) })),
    errors, warnings, scores, alerts, stop,
    progress: { answered, total, percent: total ? Math.round((answered / total) * 100) : 100 },
    complete: errors.length === 0,
    readOnly, options, wording, rows, findings,
    closing: ((found) => (found ? tr(found.message, lang) : null))((def.closings ?? []).find((c) => testCondition(c.when, scope))),
  };
}

// ---------------------------------------------------------------------------------------------
// The contact tier: how often staff are in contact with the member
// ---------------------------------------------------------------------------------------------

export interface TierSuggestion { set: ContactTiers; /** Null while the answers are not enough to say. */ tier: string | null; reasons: Array<{ tier: string; key: string; label: string }>; /** What is still unknown. */ open: Array<{ label: string; fields: string[] }> }
/** The tier the answers point to, for the member's plan. The highest tier with a reason leads. Blank answers never make it a lower one: they are listed as open. */
export function suggestTier(def: FormDefinition, evaluation: Pick<FormEvaluation, 'values' | 'visible'>, planName: string | null | undefined, context: EvalContext = {}): TierSuggestion | null {
  const sets = def.contactTiers ?? []; const name = (planName ?? '').trim().toLowerCase(); const set = sets.find((x) => x.plans.some((p) => name.startsWith(p.toLowerCase()))) ?? sets.find((x) => !x.plans.length);
  if (!set) return null;
  const lang = context.lang ?? 'en'; const scope: Scope = { answers: evaluation.values, scores: {}, ctx: context.ctx ?? {}, today: context.today ?? '' };
  const reasons = set.tiers.flatMap((t) => t.reasons.filter((x) => testCondition(x.when, scope)).map((x) => ({ tier: t.key, key: x.key, label: tr(x.label, lang) })));
  // "Not sure", "Not today" and "Declined to answer" are no answer to go by.
  const known = (key: string) => { const v = evaluation.values[key]; return !isEmpty(v) && !['not_sure', 'not_today', 'declined', HIDDEN_ANSWER].includes(String(v)); };
  const open = set.needs.map((n) => ({ label: tr(n.label, lang), fields: n.fields.filter((f) => evaluation.visible[f] && !known(f)) })).filter((n) => n.fields.length);
  const lead = set.tiers.find((t) => reasons.some((x) => x.tier === t.key))?.key ?? null;
  return { set, tier: lead === set.tiers[0]?.key || !open.length ? lead : null, reasons, open };
}

// ---------------------------------------------------------------------------------------------
// Prefill and write-back
// ---------------------------------------------------------------------------------------------

/** Starting answers from record fields. Only fields listed in the definition's prefill map are filled; nothing else is ever guessed. */
export function resolvePrefill(def: FormDefinition, ctx: Record<string, unknown>, today = ''): Answers {
  const out: Answers = {};
  const fields = fieldMap(def);
  for (const map of def.prefill ?? []) {
    if (!fields.has(map.field)) continue;
    const value = map.source === 'today' ? today : dig(ctx, map.source.split('.'));
    if (!isEmpty(value)) out[map.field] = value;
  }
  for (const field of fields.values()) if (field.default !== undefined && !(field.key in out) && (isInput(field) || field.type === 'hidden')) out[field.key] = field.default;
  return out;
}

export interface WritebackChange { field: string; target: string; object: string; property: string; value: unknown; current: unknown; mode: WritebackMap['mode']; apply: boolean; reason: string }

/**
 * What completing the form would write to records. Nothing is applied unless the answers are verified
 * (entered or checked by staff): member-reported answers never overwrite a record on their own.
 */
export function planWriteback(def: FormDefinition, values: Answers, current: Record<string, unknown>, verified: boolean): WritebackChange[] {
  const out: WritebackChange[] = [];
  for (const map of def.writeback ?? []) {
    const value = values[map.field];
    if (isEmpty(value)) continue;
    const [object, ...rest] = map.target.split('.');
    const property = rest.join('.');
    if (!object || !property) continue;
    const existing = dig(current, [object, ...rest]);
    if (JSON.stringify(existing ?? null) === JSON.stringify(value)) continue;
    let apply = true; let reason = 'Will be saved to the record.';
    if (!verified) { apply = false; reason = 'Reported by the member. A staff member must check it before it is saved.'; }
    else if (map.mode === 'review') { apply = false; reason = 'Needs review and acceptance.'; }
    else if (map.mode === 'if_empty' && !isEmpty(existing)) { apply = false; reason = 'The record already has a value.'; }
    out.push({ field: map.field, target: map.target, object, property, value, current: existing ?? null, mode: map.mode, apply, reason });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Print / PDF payload
// ---------------------------------------------------------------------------------------------

// How a value reads: dates, times and numbers as the rest of the product writes them, in the form's language. What is stored stays as it was.
const localeOf = (lang: Lang) => (lang === 'es' ? 'es-US' : lang === 'en' || lang === 'ium' || lang === 'hmn' ? 'en-US' : `${languageTag(lang)}-u-nu-latn-ca-gregory`);
/** A plain date is read as written, never shifted by a time zone. Anything that is not a date is left as it is. */
export function dayWords(value: unknown, lang: Lang = 'en'): string {
  const month = /^(\d{4})-(\d\d)$/.exec(String(value ?? '')); if (month) return new Date(Date.UTC(Number(month[1]), Number(month[2]) - 1, 1)).toLocaleDateString(localeOf(lang), { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(String(value ?? ''));
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).toLocaleDateString(localeOf(lang), { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : String(value ?? '');
}
export function clockWords(value: unknown): string {
  const m = /^(\d{1,2}):(\d\d)/.exec(String(value ?? ''));
  return m ? `${((Number(m[1]) + 11) % 12) + 1}:${m[2]} ${Number(m[1]) < 12 ? 'AM' : 'PM'}` : String(value ?? '');
}
/** A moment the system stamped, on California's clock. */
const momentWords = (value: unknown, lang: Lang) => { const at = new Date(String(value)); return Number.isNaN(at.getTime()) ? String(value) : at.toLocaleString(localeOf(lang), { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' }); };
const numberWords = (value: unknown, lang: Lang) => { const n = Number(value); return value === '' || !Number.isFinite(n) ? String(value) : n.toLocaleString(localeOf(lang), { maximumFractionDigits: 10 }); };
const phoneWords = (value: unknown) => { const d = String(value).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(value); };

/** Whole years from a date of birth to a day. */
export function ageOn(birth: unknown, today: string): number | null {
  const b = /^(\d{4})-(\d\d-\d\d)/.exec(String(birth ?? ''));
  if (!b || !/^\d{4}-\d\d-\d\d/.test(today)) return null;
  const years = Number(today.slice(0, 4)) - Number(b[1]) - (today.slice(5, 10) < b[2]! ? 1 : 0);
  return years >= 0 && years < 150 ? years : null;
}

/** A whole date written as it is stored reads as a date wherever it turns up: a typed cell, a hidden value, a short answer filled from the record. */
const written = (value: unknown, lang: Lang) => (typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) ? dayWords(value, lang) : String(value));

export function displayValue(field: FormField, value: unknown, lang: Lang = 'en', words?: Record<string, string>): string {
  if (isEmpty(value)) return '';
  if (isHidden(value)) return words?.restricted ?? (lang === 'es' ? 'Restringido' : 'Restricted');
  const optionLabel = (v: unknown) => { const o = (field.options ?? []).find((x) => String(x.value) === String(v)); return o ? tr(o.label, lang) : String(v); };
  switch (field.type) {
    case 'yes_no': { const said = normalizeYesNo(value); return said === 'yes' ? words?.yes ?? (lang === 'es' ? 'Sí' : 'Yes') : said === 'no' ? words?.no ?? 'No' : words?.notAnswered ?? (lang === 'es' ? 'Sin respuesta' : 'Not answered'); }
    case 'ranking': return (value as unknown[]).map((v, i) => `${i + 1}. ${optionLabel(v)}`).join('; ');
    case 'rich_text': return richWords(value);
    case 'person_name': { const p = value as Record<string, unknown>; return [p.prefix, p.first, p.middle, p.last, p.suffix].filter((x) => !isEmpty(x)).join(' '); }
    case 'date': return dayWords(value, lang);
    case 'time': return clockWords(value);
    case 'date_range': { const r = value as Record<string, unknown>; return `${dayWords(r.from, lang)} – ${dayWords(r.to, lang)}`; }
    case 'datetime': { const [day, time] = String(value).split('T'); return time ? `${dayWords(day, lang)} ${clockWords(time)}` : dayWords(day, lang); }
    case 'timestamp': return momentWords(value, lang);
    case 'phone': return phoneWords(value);
    case 'number': return numberWords(value, lang);
    case 'calculated': return typeof value === 'number' ? numberWords(value, lang) : /^\d{4}-\d\d-\d\d$/.test(String(value)) ? dayWords(value, lang) : String(value);
    case 'currency': { const n = toNum(value); return n === null ? String(value) : n.toLocaleString('en-US', { style: 'currency', currency: 'USD' }); }
    case 'terms': return value === 'accepted' ? words?.accepted ?? (lang === 'es' ? 'Aceptado' : 'Accepted') : '';
    case 'body_map': return (value as BodyMark[]).map((m, i) => `${i + 1}. ${m.side}${m.note ? `: ${m.note}` : ''}`).join('; ');
    case 'grid': return (field.rows ?? []).map((r) => {
      const a = (value as Record<string, unknown>)[r.key]; const cell = field.grid?.cell ?? 'single';
      const words = isEmpty(a) ? '—' : cell === 'single' ? optionLabel(a) : cell === 'checkbox' ? (a as unknown[]).map(optionLabel).join(', ') : (field.grid?.cols ?? []).map((c) => `${tr(c.label, lang)}: ${cell === 'dropdown' ? optionLabel((a as Record<string, unknown>)[c.key] ?? '—') : written((a as Record<string, unknown>)[c.key] ?? '—', lang)}`).join(', ');
      return `${tr(r.label, lang)}: ${words}`;
    }).join('\n');
    case 'initials': return String((value as Record<string, unknown>).name ?? '');
    case 'single_choice': case 'dropdown': return optionLabel(value);
    case 'multi_choice': return (value as unknown[]).map(optionLabel).join('; ');
    case 'matrix': return (field.rows ?? []).filter((r) => !r.showIf || !isEmpty((value as Record<string, unknown>)[r.key])).map((r) => `${tr(r.label, lang)}: ${optionLabel((value as Record<string, unknown>)[r.key]) || '—'}`).join('\n');
    case 'table': return (value as Array<Record<string, unknown>>).map((row, i) => `${i + 1}. ${(field.columns ?? []).map((c) => `${tr(c.label, lang)}: ${displayValue(c, row[c.key], lang, words) || '—'}`).join(', ')}`).join('\n');
    case 'address': { const a = value as Record<string, unknown>; return [a.street, a.unit, a.city, a.state, a.zip].filter((x) => !isEmpty(x)).join(', '); }
    case 'contact': { const c = value as Partial<Record<ContactPart | 'unknown', unknown>>; if (c.unknown === true) return lang === 'es' ? 'No sabe' : 'Don’t know'; return [c.name, c.relationship, c.organization, isEmpty(c.phone) ? '' : phoneWords(c.phone), isEmpty(c.last_visit) ? '' : `last visit ${dayWords(c.last_visit, lang)}`, isEmpty(c.next_visit) ? '' : `next visit ${dayWords(c.next_visit, lang)}`].filter((x) => !isEmpty(x)).join(', '); }
    case 'tool': { const t = value as ToolAnswer; return [...(t.earlier ?? []), t].filter((x) => x.done).map((x) => [x.name, x.result, x.on ? dayWords(x.on, lang) : ''].filter(Boolean).join(', ')).join('; '); }
    case 'signature': { const s = value as Record<string, unknown>; return `${s.name ?? ''}${s.signedAt ? ` (${momentWords(s.signedAt, lang)})` : ''}`; }
    case 'file': return (value as Array<Record<string, unknown>>).map((f) => String(f.name ?? f.id ?? '')).join('; ');
    case 'lookup': return typeof value === 'object' ? String((value as Record<string, unknown>).name ?? (value as Record<string, unknown>).id ?? '') : String(value);
    default: return written(value, lang);
  }
}

export interface PrintPayload {
  title: string; formKey: string; version: number | null; language: Lang; watermark: string | null;
  header: Array<{ label: string; value: string }>; /** What stands above the questions, such as the period they ask about. */ instructions: string;
  pages: Array<{ title: string; sections: Array<{ title: string; description: string; rows: Array<{ key: string; number: string | null; label: string; value: string; note: string; kind: FormFieldType }> }> }>;
  scores: ScoreResult[]; alerts: Array<{ severity: Severity; message: string }>; stop: string | null;
  resultNote: string | null; signatures: Array<{ role: string; name: string; credentials: string | null; signedAt: string | null }>;
  amendments: Array<{ at: string; by: string; reason: string; text: string }>;
  source: string | null; license: string | null;
}

/** Everything a PDF renderer needs, in reading order, with only the questions that were shown. */
// A warning that came from a hidden answer still stands: that there is a concern and whom to ask, never what was answered.
/**
 * What is worked out from questions that are hidden: the hidden questions themselves, calculated answers that use them, and every score
 * that counts one of them. A score gives its answers away (20 of 20 is every answer at the highest), so it is hidden with them.
 */
export function madeFrom(def: FormDefinition, hidden: Set<string>): { fields: Set<string>; scores: Set<string> } {
  const fields = new Set(hidden); const scores = new Set<string>(); const all = allFields(def);
  const uses = (formula: string | undefined) => Boolean(formula) && [...fields, ...scores].some((name) => new RegExp(`(^|[^A-Za-z0-9_])${name}([^A-Za-z0-9_]|$)`).test(formula!));
  for (let added = true; added;) {
    added = false;
    for (const s of def.scoring ?? []) if (!scores.has(s.key) && ((s.items ?? []).some((i) => fields.has(i.split('.')[0]!)) || uses(s.formula))) { scores.add(s.key); added = true; }
    for (const f of all) if (!fields.has(f.key) && ((f.type === 'calculated' && uses(f.formula)) || (f.type === 'score' && scores.has(f.score ?? '')))) { fields.add(f.key); added = true; }
  }
  return { fields, scores };
}
export const hiddenScore = (s: ScoreResult): ScoreResult => ({ key: s.key, label: s.label, value: null, max: null, band: null, severity: null, color: null, guidance: null, result: null, missing: [], answered: 0, restricted: true });
export const hideScores = (scores: Record<string, ScoreResult>, hidden: Set<string>): Record<string, ScoreResult> => Object.fromEntries(Object.entries(scores).map(([k, s]) => [k, hidden.has(k) ? hiddenScore(s) : s]));
/** The hidden questions that have an answer: an open question gives nothing away. */
export const answeredAmong = (keys: Set<string>, answers: Answers): Set<string> => new Set([...keys].filter((k) => !isEmpty(answers[k])));
export const sensitiveKeys = (def: FormDefinition): Set<string> => new Set(allFields(def).filter((f) => f.sensitive).map((f) => f.key));

const readsHidden = (def: FormDefinition, when: Condition | undefined, only?: Set<string>) => { const hidden = madeFrom(def, only ?? sensitiveKeys(def)); return conditionFields(when).some((path) => hidden.fields.has(path.split('.')[0]!) || (path.startsWith('$score.') && hidden.scores.has(path.slice(7).split('.')[0]!))); };
/** Whether a rule is true by its readable parts alone: one branch of an "any" that reads no sensitive answer is true, or every part of an "all" is true that way. A part that reads a sensitive answer never counts, and neither does a "not" around one. */
function standsWithout(def: FormDefinition, when: Condition | undefined, scope: Scope): boolean {
  if (!when) return true;
  if (!readsHidden(def, when)) return testCondition(when, scope);
  if ('any' in when) return when.any.some((c) => standsWithout(def, c, scope));
  if ('all' in when) return when.all.every((c) => standsWithout(def, c, scope));
  return false;
}
/** Whether a condition reads one of these answers, or something worked out from them. */
export const readsAnswers = (def: FormDefinition, when: Condition | undefined, keys: Set<string>): boolean => readsHidden(def, when, keys);
export const neutralWords = (severity: Severity, flag: string | null | undefined, lang: Lang) => {
  const safety = severity === 'critical' || severity === 'high' || flag === 'suicide_risk' || flag === 'safety';
  if (lang === 'es') return safety ? 'Hay una preocupación de seguridad en una respuesta restringida. Siga el protocolo de crisis y avise a su supervisor.' : 'Una respuesta restringida requiere seguimiento. Pregunte a su supervisor.';
  return safety ? 'Safety concern in a restricted answer. Follow the crisis protocol and tell your supervisor.' : 'A restricted answer needs follow-up. Ask your supervisor.';
};
export function neutralAlerts<T extends { key: string; severity: Severity; message: string; flag?: string | null }>(def: FormDefinition, alerts: T[], lang: Lang = 'en', only?: Set<string>): T[] {
  const out: T[] = [];
  for (const alert of alerts) {
    if (('open' in alert && alert.open === true) || !readsHidden(def, def.alerts?.find((r) => r.key === alert.key)?.when, only)) { out.push(alert); continue; }
    const message = neutralWords(alert.severity, alert.flag, lang);
    // The task a rule asks for names the answer too.
    if (!out.some((a) => a.message === message && a.flag === alert.flag)) out.push({ ...alert, message, ...('task' in alert ? { task: null } : {}) });
  }
  return out;
}
export function neutralStop<T extends { key: string; severity: Severity; message: string }>(def: FormDefinition, stop: T, lang: Lang = 'en', only?: Set<string>): T {
  return readsHidden(def, def.stops?.find((r) => r.key === stop.key)?.when, only) ? { ...stop, message: neutralWords(stop.severity, null, lang), ...('task' in stop ? { task: null } : {}) } : stop;
}

/** Stands on every copy for somebody under 18, whatever was answered, so that it gives nothing away. */
export const PRIVATE_NOTE = 'Questions that are asked in private are kept in the chart and are never on a copy.';
export function buildPrintPayload(def: FormDefinition, evaluation: FormEvaluation, meta: {
  lang?: Lang; version?: number | null; header?: Array<{ label: string; value: string }>; watermark?: string | null;
  signatures?: PrintPayload['signatures']; amendments?: PrintPayload['amendments']; hideSensitive?: boolean;
  /** The member is under 18: a parent may read this paper, so no question that was asked in private is on it, answered or not. */
  minor?: boolean;
  /** Why a question has no answer, as recorded when the form was completed. */
  unanswered?: Unanswered[];
} = {}): PrintPayload {
  const lang = meta.lang ?? 'en';
  const why = new Map((meta.unanswered ?? []).map((u) => [u.field, unansweredWords(u)]));
  const restrictedFields = madeFrom(def, answeredAmong(sensitiveKeys(def), evaluation.values)).fields;
  const answered = (f: FormField) => {
    const v = evaluation.values[f.key];
    if (unanswered(f, v)) return why.get(f.key) ?? '';
    if (meta.hideSensitive && (f.sensitive || restrictedFields.has(f.key))) return lang === 'es' ? 'Restringido' : 'Restricted';
    return [displayValue(f, v, lang, def.words?.[lang]), f.options?.some((o) => o.other) ? evaluation.values[otherKey(f.key)] : ''].filter(Boolean).join(': ');
  };
  return {
    title: tr(def.title, lang), formKey: def.key, version: meta.version ?? null, language: lang, watermark: meta.watermark ?? null,
    header: meta.header ?? [], instructions: tr(def.instructions, lang),
    pages: def.pages.filter((p) => evaluation.pages.find((x) => x.key === p.key)?.reachable).map((page) => ({
      title: tr(page.title, lang),
      sections: page.sections.map((section) => ({
        title: tr(section.title, lang), description: tr(section.description, lang),
        rows: section.fields.filter((f) => evaluation.visible[f.key] && !(meta.minor && f.private)).map((f) => ({
          key: f.key, number: f.number ?? null, label: tr(labelOf(f, evaluation), lang), kind: f.type, note: tr(f.note, lang),
          value: answered(f),
        })),
      })).filter((s) => s.rows.length),
    })).filter((p) => p.sections.length || !meta.minor),
    scores: Object.values(meta.hideSensitive ? hideScores(evaluation.scores, madeFrom(def, answeredAmong(sensitiveKeys(def), evaluation.values)).scores) : evaluation.scores),
    alerts: (meta.hideSensitive ? neutralAlerts(def, evaluation.alerts, lang) : evaluation.alerts).filter((a) => !(meta.minor && a.restricted)).map((a) => ({ severity: a.severity, message: a.message })),
    stop: evaluation.stop ? (meta.hideSensitive ? neutralStop(def, evaluation.stop, lang).message : evaluation.stop.message) : null,
    resultNote: [def.settings?.resultNote ? tr(def.settings.resultNote, lang) : '', meta.minor && allFields(def).some((f) => f.private) ? PRIVATE_NOTE : ''].filter(Boolean).join(' ') || null,
    signatures: meta.signatures ?? [], amendments: meta.amendments ?? [],
    source: def.source ? [def.source.name, def.source.edition].filter(Boolean).join(', ') : null,
    license: def.license?.attribution ?? null,
  };
}

// ---------------------------------------------------------------------------------------------
// Checking and comparing definitions
// ---------------------------------------------------------------------------------------------

/** Problems that must be fixed before a definition is saved or published. */
export function checkDefinition(def: FormDefinition): string[] {
  const problems: string[] = [];
  if (!def || def.schema !== 1) return ['This form file isn’t supported.'];
  if (!/^[a-z][a-z0-9_]*$/.test(def.key ?? '')) problems.push('The form key must start with a letter and use lowercase letters, numbers and underscores.');
  if (!tr(def.title)) problems.push('Give the form a title.');
  if (!Array.isArray(def.pages) || !def.pages.length) problems.push('Add at least one page.');
  const seen = new Set<string>(); const pageKeys = new Set<string>();
  const fields = new Map<string, FormField>();
  for (const page of def.pages ?? []) {
    if (pageKeys.has(page.key)) problems.push(`Two pages share the key "${page.key}".`);
    pageKeys.add(page.key);
    for (const section of page.sections ?? []) {
      for (const field of section.fields ?? []) {
        if (!/^[a-z][a-z0-9_]*$/.test(field.key)) problems.push(`Field key "${field.key}" must use lowercase letters, numbers and underscores.`);
        if (seen.has(field.key)) problems.push(`Two fields share the key "${field.key}".`);
        seen.add(field.key); fields.set(field.key, field);
        if (!(fieldTypes as readonly string[]).includes(field.type)) problems.push(`Field "${field.key}" has an unknown type "${field.type}".`);
        if ((['single_choice', 'multi_choice', 'dropdown', 'matrix', 'ranking'].includes(field.type) || (field.type === 'grid' && field.grid?.cell !== 'text')) && !(field.options?.length)) problems.push(`Field "${field.key}" needs answer choices.`);
        if (field.options && new Set(field.options.map((o) => String(o.value))).size !== field.options.length) problems.push(`Field "${field.key}" has two choices with the same value.`);
        if (field.type === 'matrix' && !(field.rows?.length)) problems.push(`Field "${field.key}" needs at least one line.`);
        if (field.type === 'table' && !(field.columns?.length)) problems.push(`Field "${field.key}" needs at least one column.`);
        if (['scale', 'slider', 'rating'].includes(field.type) && !field.scale) problems.push(`Field "${field.key}" needs a lowest and highest value.`);
        if (field.type === 'grid' && (!field.rows?.length || (['text', 'dropdown'].includes(field.grid?.cell ?? '') && !field.grid?.cols?.length))) problems.push(`Field "${field.key}" needs lines and columns.`);
        if (field.type === 'contact' && !field.contact?.parts.length) problems.push(`Field "${field.key}" needs at least one part of a contact.`);
        if (field.type === 'video' && !field.video) problems.push(`Field "${field.key}" needs a video.`);
        if (field.type === 'image' && !field.image) problems.push(`Field "${field.key}" needs a picture.`);
        if (field.image && (field.image.length > 600_000 || !/^data:image\/(png|jpe?g);base64,/.test(field.image))) problems.push(`Field "${field.key}": use a PNG or JPG picture under 400 KB.`);
        if (field.key.includes('__')) problems.push(`Field key "${field.key}" cannot have two underscores in a row.`);
        if (field.type === 'calculated') {
          if (!field.formula) problems.push(`Field "${field.key}" needs a formula.`);
          else try { parseFormula(field.formula); } catch (error) { problems.push(`Field "${field.key}": ${(error as Error).message}`); }
        }
        if (field.validation?.pattern) { try { new RegExp(field.validation.pattern); } catch { problems.push(`Field "${field.key}" has a pattern that cannot be read.`); } }
      }
    }
  }
  const scoreKeys = new Set((def.scoring ?? []).map((s) => s.key));
  const known = (path: string) => path === 'today' || path.startsWith('$ctx.') || (path.startsWith('$score.') ? scoreKeys.has(path.slice(7).split('.')[0]!) : fields.has(path) || fields.has(path.split('.')[0]!));
  const checkCondition = (where: string, condition?: Condition) => { for (const path of conditionFields(condition)) if (!known(path)) problems.push(`${where} refers to "${path}", which is not in the form.`); };
  for (const page of def.pages ?? []) {
    checkCondition(`Page "${page.key}"`, page.showIf);
    for (const section of page.sections ?? []) {
      checkCondition(`Section "${section.key}"`, section.showIf);
      for (const field of section.fields ?? []) {
        for (const c of [field.showIf, field.requiredIf, field.readOnlyIf, ...(field.valueIf ?? []).map((r) => r.when), ...(field.options ?? []).map((o) => o.showIf), ...(field.wordings ?? []).map((x) => x.when), ...(field.rows ?? []).map((x) => x.showIf)]) checkCondition(`Field "${field.key}"`, c);
        if (field.type === 'score' && (!field.score || !scoreKeys.has(field.score))) problems.push(`Field "${field.key}" shows a score that is not defined.`);
        if (field.type === 'calculated' && field.formula) { try { for (const ref of formulaRefs(field.formula)) if (!known(ref)) problems.push(`Field "${field.key}" formula refers to "${ref}", which is not in the form.`); } catch { /* reported above */ } }
      }
    }
  }
  for (const score of def.scoring ?? []) {
    for (const item of score.items ?? []) if (!fields.has(item) && !fields.has(item.split('.')[0]!)) problems.push(`Score "${score.key}" uses "${item}", which is not in the form.`);
    if (score.method === 'formula') { if (!score.formula) problems.push(`Score "${score.key}" needs a formula.`); else try { parseFormula(score.formula); } catch (error) { problems.push(`Score "${score.key}": ${(error as Error).message}`); } }
    const bands = [...(score.bands ?? [])].filter((b) => !b.when).sort((a, b) => a.min - b.min);
    for (let i = 1; i < bands.length; i++) if (bands[i]!.min <= bands[i - 1]!.max) problems.push(`Score "${score.key}" has overlapping ranges.`);
    for (const band of score.bands ?? []) checkCondition(`Score "${score.key}" range`, band.when);
  }
  for (const rule of def.alerts ?? []) checkCondition(`Alert "${rule.key}"`, rule.when);
  for (const rule of def.findings ?? []) checkCondition(`Finding "${rule.key}"`, rule.when);
  for (const rule of def.saidHelp ?? []) checkCondition(`Help with "${rule.area}"`, rule.when);
  for (const set of def.contactTiers ?? []) for (const t of set.tiers) for (const x of t.reasons) checkCondition(`Contact tier reason "${x.key}"`, x.when);
  for (const rule of def.stops ?? []) checkCondition(`Stop rule "${rule.key}"`, rule.when);
  for (const rule of def.validations ?? []) checkCondition(`Check "${rule.key}"`, rule.when);
  for (const rule of def.closings ?? []) checkCondition(`Closing "${rule.key}"`, rule.when);
  for (const rule of def.skips ?? []) {
    checkCondition(`Skip rule "${rule.key}"`, rule.when);
    if (rule.action === 'goto_page' && (!rule.target || !pageKeys.has(rule.target))) problems.push(`Skip rule "${rule.key}" jumps to a page that does not exist.`);
  }
  for (const map of def.prefill ?? []) if (!fields.has(map.field)) problems.push(`Prefill refers to "${map.field}", which is not in the form.`);
  for (const map of def.writeback ?? []) {
    if (!fields.has(map.field)) problems.push(`Save-to-record refers to "${map.field}", which is not in the form.`);
    if (!/^[a-z_]+\.[a-z0-9_.]+$/.test(map.target)) problems.push(`Save-to-record target "${map.target}" must look like member.phone.`);
  }
  return [...new Set(problems)];
}

/** Fields whose wording is not loaded yet. A form with any of these cannot be used with members. */
export const pendingWording = (def: FormDefinition): string[] => allFields(def).filter((f) => f.wordingPending).map((f) => f.key);

export interface DefinitionDiff { added: string[]; removed: string[]; changed: Array<{ key: string; what: string[] }>; other: string[] }
/** What changed between two versions of a form. */
export function diffDefinitions(before: FormDefinition, after: FormDefinition): DefinitionDiff {
  const a = fieldMap(before); const b = fieldMap(after);
  const diff: DefinitionDiff = { added: [], removed: [], changed: [], other: [] };
  for (const key of b.keys()) if (!a.has(key)) diff.added.push(key);
  for (const key of a.keys()) if (!b.has(key)) diff.removed.push(key);
  for (const [key, field] of b) {
    const old = a.get(key); if (!old) continue;
    const what: string[] = [];
    for (const prop of ['type', 'label', 'help', 'note', 'required', 'requiredIf', 'showIf', 'readOnlyIf', 'valueIf', 'options', 'validation', 'formula', 'rows', 'columns', 'grid', 'scale', 'scoreMap', 'sensitive', 'hidden', 'signer', 'video', 'document', 'image', 'capture'] as const) {
      if (JSON.stringify(old[prop] ?? null) !== JSON.stringify(field[prop] ?? null)) what.push(prop);
    }
    if (what.length) diff.changed.push({ key, what });
  }
  for (const prop of ['title', 'scoring', 'alerts', 'stops', 'skips', 'validations', 'closings', 'prefill', 'writeback', 'settings', 'languages', 'words'] as const) {
    if (JSON.stringify(before[prop] ?? null) !== JSON.stringify(after[prop] ?? null)) diff.other.push(prop);
  }
  const order = (d: FormDefinition) => allFields(d).map((f) => f.key).filter((k) => a.has(k) && b.has(k)).join(',');
  if (order(before) !== order(after)) diff.other.push('order');
  return diff;
}

/** One text of a form that a person reads, where it stands, and a way to change it. */
export interface FormText { id: string; where: string; value: LText; set: (value: LText) => void }
/** Every text of a form in reading order, for its translator. */
export function textsOf(def: FormDefinition): FormText[] {
  const out: FormText[] = [];
  const add = <T extends object>(id: string, where: string, holder: T, key: keyof T) => { const value = holder[key] as LText | undefined; if (value !== undefined && tr(value).trim()) out.push({ id, where, value, set: (v) => { (holder as Record<keyof T, unknown>)[key] = v; } }); };
  add('title', 'Form title', def, 'title'); add('description', 'Description', def, 'description'); add('instructions', 'Instructions', def, 'instructions');
  const fieldTexts = (f: FormField, at: string, where: string) => {
    if (f.type === 'divider' || f.type === 'hidden' || f.hidden) return;
    add(at, where, f, 'label'); add(`${at}/help`, 'Help text', f, 'help'); add(`${at}/placeholder`, 'Placeholder', f, 'placeholder');
    f.wordings?.forEach((x, i) => { add(`${at}/words/${i}`, 'Question in other words', x, 'label'); add(`${at}/words/${i}/help`, 'Help text', x, 'help'); });
    if (f.validation) add(`${at}/pattern`, 'Message', f.validation, 'patternMessage');
    for (const o of f.options ?? []) { add(`${at}/choice/${o.value}`, 'Choice', o, 'label'); add(`${at}/choice/${o.value}/hint`, 'Words under the choice', o, 'hint'); }
    for (const r of f.rows ?? []) add(`${at}/line/${r.key}`, 'Line', r, 'label');
    for (const c of f.grid?.cols ?? []) add(`${at}/column/${c.key}`, 'Column', c, 'label');
    if (f.scale) { add(`${at}/low`, 'Low label', f.scale, 'minLabel'); add(`${at}/high`, 'High label', f.scale, 'maxLabel'); }
    for (const c of f.columns ?? []) fieldTexts(c, `${at}/column/${c.key}`, 'Entry field');
  };
  for (const page of def.pages) {
    add(`page/${page.key}`, 'Page title', page, 'title'); add(`page/${page.key}/before`, 'Before the topic', page, 'before'); add(`page/${page.key}/pause`, 'After the topic', page, 'pause'); page.opening?.forEach((x, i) => add(`page/${page.key}/opening/${i}`, 'Opening words', x, 'text'));
    for (const section of page.sections) {
      add(`section/${page.key}/${section.key}`, 'Section title', section, 'title'); add(`section/${page.key}/${section.key}/text`, 'Section text', section, 'description');
      for (const f of section.fields) fieldTexts(f, `field/${f.key}`, f.type === 'heading' ? 'Heading' : f.type === 'instructions' ? 'Instructions' : f.type === 'terms' ? 'Terms' : 'Question');
    }
  }
  for (const r of def.stops ?? []) add(`stop/${r.key}`, 'Message that ends the form', r, 'message');
  for (const r of def.validations ?? []) add(`check/${r.key}`, 'Message', r, 'message');
  for (const r of def.closings ?? []) add(`closing/${r.key}`, 'Closing message', r, 'message');
  return out;
}
/** A text with its wording in one language set. An empty wording is taken out. */
export function withText(value: LText | undefined, lang: Lang, words: string): LText {
  const all: { en: string } & Partial<Record<Lang, string>> = typeof value === 'object' && value ? { ...value } : { en: value ?? '' };
  if (lang === 'en') all.en = words; else if (words) all[lang] = words; else delete all[lang];
  return Object.keys(all).length > 1 ? all : all.en;
}

/** Where a text has no translation yet, for a language the form says it supports. */
export function missingTranslations(def: FormDefinition, lang: Lang): string[] {
  if (lang === 'en') return [];
  const missing = textsOf(def).filter((t) => typeof t.value === 'string' || !t.value[lang]?.trim()).map((t) => { const words = tr(t.value); return `${t.where}: “${words.length > 40 ? `${words.slice(0, 38).trimEnd()}…` : words}”`; });
  // Spanish buttons and messages come with the product.
  if (lang !== 'es') for (const key of wordsNeeded(def)) if (!def.words?.[lang]?.[key]?.trim()) missing.push(`Button or message: “${FORM_WORDS[key]!.en}”`);
  return missing;
}

// ---------------------------------------------------------------------------------------------
// Piping and the logic map
// ---------------------------------------------------------------------------------------------

/** Record facts a label may show. The viewer already has to see the member to see the form. */
const PIPED_MEMBER = new Set(['first_name', 'last_name', 'preferred_name', 'full_name', 'age']);
/** Puts {{question_key}} and {{member.first_name}} into words. What has no value leaves a blank line. */
export function pipe(text: string, def: FormDefinition, answers: Answers, ctx: Record<string, unknown> = {}, lang: Lang = 'en'): string {
  if (!text.includes('{{')) return text;
  const fields = fieldMap(def);
  return text.replace(/\{\{\s*([a-z0-9_.]+)\s*\}\}/gi, (_all, path: string) => {
    if (path.startsWith('member.')) {
      const prop = path.slice(7); const v = PIPED_MEMBER.has(prop) ? dig(ctx, ['member', prop]) : undefined;
      return isEmpty(v) ? '___' : String(v);
    }
    const field = fields.get(path);
    return field && !isEmpty(answers[path]) ? displayValue(field, answers[path], lang, def.words?.[lang]) : '___';
  });
}

export interface LogicLink { from: string; to: string; kind: 'shows' | 'requires' | 'locks' | 'choices' | 'skips' | 'ends' }
export interface LogicReport { links: LogicLink[]; unreachable: Array<{ key: string; why: string }>; loops: string[][] }
/** Every branch of a form, the questions nobody can ever reach, and rules that depend on each other in a circle. */
export function logicReport(def: FormDefinition): LogicReport {
  const fields = fieldMap(def); const links: LogicLink[] = []; const unreachable: LogicReport['unreachable'] = [];
  const root = (p: string) => p.split('.')[0]!;
  const add = (to: string, kind: LogicLink['kind'], c?: Condition) => { for (const p of conditionFields(c)) if (fields.has(root(p))) links.push({ from: root(p), to, kind }); };
  /** Why a condition can never be true, or null. Only contradictions that are certain are named. */
  const never = (c: Condition | undefined, dead: Set<string>): string | null => {
    if (!c) return null;
    if ('all' in c) {
      for (const part of c.all) { const why = never(part, dead); if (why) return why; }
      const equals = new Map<string, string>();
      for (const part of c.all) if ('field' in part && part.op === 'eq' && fields.get(part.field)?.type !== 'multi_choice') {
        const before = equals.get(part.field);
        if (before !== undefined && before !== String(part.value)) return `it requires two different answers to "${part.field}"`;
        equals.set(part.field, String(part.value));
      }
      return null;
    }
    if ('any' in c) { const whys = c.any.map((p) => never(p, dead)); return c.any.length && whys.every(Boolean) ? whys[0]! : null; }
    if ('not' in c) return null;
    const source = fields.get(c.field);
    if (!source) return null;
    if (dead.has(source.key) && c.op !== 'not_answered') return `it depends on "${source.key}", which is never shown`;
    if (source.options?.length && (c.op === 'eq' || c.op === 'contains') && !source.options.some((o) => String(o.value) === String(c.value))) return `"${source.key}" has no choice "${String(c.value)}"`;
    if (source.type === 'yes_no' && c.op === 'eq' && !['yes', 'no'].includes(String(normalizeYesNo(c.value)))) return `"${source.key}" is answered Yes or No`;
    return null;
  };
  const dead = new Set<string>();
  for (let pass = 0; pass < 4; pass++) {
    for (const page of def.pages) for (const section of page.sections) for (const field of section.fields) {
      if (dead.has(field.key)) continue;
      const why = never(page.showIf, dead) ?? never(section.showIf, dead) ?? never(field.showIf, dead);
      if (why) { dead.add(field.key); unreachable.push({ key: field.key, why }); }
    }
  }
  for (const page of def.pages) for (const section of page.sections) for (const field of section.fields) {
    add(field.key, 'shows', page.showIf); add(field.key, 'shows', section.showIf); add(field.key, 'shows', field.showIf);
    add(field.key, 'requires', field.requiredIf); add(field.key, 'locks', field.readOnlyIf);
    for (const r of field.valueIf ?? []) add(field.key, 'locks', r.when);
    for (const o of field.options ?? []) add(field.key, 'choices', o.showIf);
    if (field.formula) { try { for (const ref of formulaRefs(field.formula)) if (fields.has(root(ref))) links.push({ from: root(ref), to: field.key, kind: 'locks' }); } catch { /* checkDefinition reports it */ } }
  }
  for (const rule of def.skips ?? []) for (const p of conditionFields(rule.when)) links.push({ from: root(p), to: rule.action === 'end' ? 'end' : rule.target ?? 'end', kind: rule.action === 'end' ? 'ends' : 'skips' });
  // Circles among questions.
  const next = new Map<string, Set<string>>();
  for (const l of links) if (l.kind !== 'skips' && l.kind !== 'ends') (next.get(l.from) ?? next.set(l.from, new Set()).get(l.from)!).add(l.to);
  const loops: string[][] = []; const found = new Set<string>(); const done = new Set<string>(); const path: string[] = [];
  const walk = (key: string) => {
    const at = path.indexOf(key);
    if (at >= 0) { const loop = path.slice(at); const id = [...loop].sort().join(); if (!found.has(id)) { found.add(id); loops.push(loop); } return; }
    if (done.has(key)) return;
    path.push(key); for (const to of next.get(key) ?? []) walk(to); path.pop(); done.add(key);
  };
  for (const key of next.keys()) walk(key);
  const seen = new Set<string>();
  return { links: links.filter((l) => { const id = `${l.from}>${l.to}>${l.kind}`; if (seen.has(id)) return false; seen.add(id); return true; }), unreachable, loops };
}
