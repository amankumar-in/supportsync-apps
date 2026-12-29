// The field maps for each plan's own forms. Built by docs/scripts/build_planform_maps.py from the plan's published
// fillable PDFs: every control with its place on the page, its printed label and where its value comes from.
import cencalEcm from './maps/cencal-ecm.json' with { type: 'json' };
// Community Supports forms of the same plan, built by api/src/scripts/build-cs-form-maps.ts. A form is told apart by its program and its fingerprint, never by the letter the plan prints on it: both programs have a “Form E” (PROG-143).
import cencalCs from './maps/cencal-cs.json' with { type: 'json' };
import dhcsAscmi from './maps/dhcs-ascmi.json' with { type: 'json' };
// What each box is called, in the full words of the printed form: the text layer around a box is often cut or belongs to the next column.
import boxNames from './maps/names.json' with { type: 'json' };

export type Fill = 'record' | 'attested' | 'staff' | 'never';

export type DateShape = 'MM/DD/YYYY' | 'MM/DD/YY' | 'DD/MM/YY';
export interface Control {
  page: number; name: string; type: 'text' | 'check' | 'signature'; on?: string;
  x: number; y: number; w: number; h: number; label: string; labelRight?: string;
  /** The box in the full words of the printed form, the question it answers when it is one of several choices, and the heading it stands under. */
  title?: string; asks?: string; section?: string;
  /** The box takes a date and nothing else: how the form wants it written. */
  date?: DateShape;
  /** The day has already been: a death, a last contact, what somebody was told. */
  past?: true;
  /** The form says “choose one” over boxes that the file keeps apart: the question they answer together. */
  one?: string;
  fill: Fill; source?: string; transform?: string; attests?: string;
  /** The plan added this box to the state's standard: it may stay empty. */
  extra?: true;
  /** Why this control is left for a pen on the printed form. */
  byHand?: string;
  /** A list: what may be chosen. */
  options?: string[];
  /** What the plan's blank already holds in this box. It is cleared where nothing says that it is true. */
  preset?: string;
}

export interface FormWhen { referrer?: 'contracted' | 'other'; counties?: string[]; service?: string; product?: string }
export interface FormDef {
  id: string; title: string; number: string; language: string; url: string; sha256: string; pages: number; purpose: string;
  needsAuth: boolean; age?: [number, number]; step: string; phase: number; kind: 'referral' | 'screening' | 'assessment' | 'care_plan' | 'discontinuation' | 'consent'; channel: string;
  /** Whom the edition is for, as the plan says: the referrer's standing with the plan, the member's county, one service, one product line. Each is met by a recorded value only. */
  when?: FormWhen;
  /** Signed by hand even though the file has no signature control. */
  signed?: boolean;
  /** For a consent form: the consent it records, and which controls hold each of the member's answers. */
  consentType?: string;
  choices?: Record<string, { control: string; yes?: string; no?: string; options?: string[] }>;
  /** Answers the file cannot hold (two questions tied into one control): taken when the consent is recorded. */
  tied?: { control: string; permissions: string[] };
  controls: Control[];
  /** The program it belongs to, when the set holds forms of several. */
  program?: string;
  /** From the form library (library/store.ts): the version of its map. Without one, the map is the one shipped with the product. */
  mapId?: string; mapVersion?: number; flatten?: boolean;
  requirement?: 'required' | 'optional' | 'conditional'; requirementSource?: string;
  /** How many days before services end the plan wants its discontinuation form, by the plan's selection rule. */ noticeDays?: number;
}

export interface FormSet { key: string; plan: string; payerIds: string[]; program: string; retrieved: string; accepted: boolean; acceptanceNote: string; forms: FormDef[]; /** A state form set: for any payer of these types. */ statewide?: boolean; payerTypes?: string[]; /** The health plan in the console's list. */ planId?: string }

/** Boxes under one “choose one” of the printed form, by their place in the map (names.json). */
const ONE_OF: Record<string, Array<{ boxes: number[]; asks: string }>> = {
  'FORM-E': [{ boxes: [20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35], asks: 'Reason for discontinuation' }],
  'REF-ADULT': [{ boxes: [36, 42, 37], asks: 'Does the referring organization recommend that the Member be assigned to it as their ECM Provider?' }],
  'REF-CHILD': [{ boxes: [37, 42, 38], asks: 'Does the referring organization recommend that the Member be assigned to it as their ECM Provider?' }],
  'FORM-H-EN': [{ boxes: [75, 76], asks: 'Does Member or AR have any cultural, religious and/or spiritual beliefs that are important to your family’s health and wellness?' }],
  'FORM-C-EN': [{ boxes: [372, 373, 374, 375], asks: 'Over the past month (30 days), how many days have you felt lonely?' }],
  'FORM-C-ENES': [{ boxes: [370, 371, 372, 373], asks: 'Over the past month (30 days), how many days have you felt lonely?' }],
};
/** A box that asks for one date. Boxes that ask for words with a date in them, or for several dates, stay text. */
const ASKS_DATE = /^(date\b(?!\(s\))|assessment date$|due or complete date|document last date|document (the date|when) you were informed|provide (the |last )?date|include date you attempted to discuss|fecha\b)/i;
const PAST = /death|\blast\b|informed|incarcerated|enrolled in hospice|attempted|assessment date|updated or completed|signed|se actualizó|de la firma|último/i;
export function dateShape(title: string | undefined): DateShape | null {
  if (!title || !ASKS_DATE.test(title)) return null;
  return /\(DD\/MM\/(YY|AA)\)/.test(title) ? 'DD/MM/YY' : /\(MM\/DD\/(YY|AA)\)/.test(title) ? 'MM/DD/YY' : 'MM/DD/YYYY';
}
const NAMES = boxNames as unknown as Record<string, { sections: string[]; questions: string[]; boxes: Array<[string, number, number?]> }>;
/** The shipped names laid over a shipped form, box by box in the order of its map. */
function named<T extends { forms: unknown[] }>(set: T): T {
  return { ...set, forms: (set.forms as FormDef[]).map((f) => { const n = NAMES[f.id]; return !n || n.boxes.length !== f.controls.length ? f : { ...f, controls: f.controls.map((c, i) => { const [title, section, asks] = n.boxes[i]!; const one = c.type === 'check' ? ONE_OF[f.id]?.find((g) => g.boxes.includes(i)) : undefined; const date = c.type === 'text' ? dateShape(title) : null;
    return { ...c, title, section: n.sections[section]!, ...(asks === undefined ? {} : { asks: n.questions[asks]! }), ...(one ? { one: one.asks, asks: one.asks } : {}), ...(date ? { date, ...(PAST.test(title) ? { past: true as const } : {}) } : {}) }; }) }; }) };
}

const withCs = <T extends { forms: FormDef[] }>(set: T): T => ({ ...set, forms: [...set.forms, ...(cencalCs.forms as unknown as FormDef[])] });
const BUILT_IN: FormSet[] = [{ key: 'cencal_ecm', planId: 'P06', ...withCs(named(cencalEcm as unknown as Omit<FormSet, 'key'>)) }, { key: 'dhcs_ascmi', ...named(dhcsAscmi as unknown as Omit<FormSet, 'key'>) }];
export const builtInSets = () => BUILT_IN;
/** A newer edition keeps the names of the boxes that stand where they stood: the same box, on the same page, in the same place. */
export function namesFromBefore(formId: string, controls: Control[]): Control[] {
  const before = BUILT_IN.flatMap((s) => s.forms).find((f) => f.id === formId); if (!before) return controls;
  const old = new Map(before.controls.map((c) => [`${c.page} ${c.name} ${c.on ?? ''}`, c]));
  return controls.map((c) => { const o = old.get(`${c.page} ${c.name} ${c.on ?? ''}`); return o?.title && o.type === c.type && Math.abs(o.x - c.x) < 6 && Math.abs(o.y - c.y) < 6 ? { ...c, title: o.title, section: o.section, ...(o.asks ? { asks: o.asks } : {}), ...(o.one ? { one: o.one } : {}), ...(o.date ? { date: o.date, ...(o.past ? { past: true as const } : {}) } : {}) } : c; });
}

let SETS: FormSet[] = BUILT_IN;
/** Lays the active forms of the library over the shipped ones: a newer edition takes the place of its form, a new form joins its plan, a new plan gets its own set. */
export function setLibrary(library: FormSet[], retired: Array<{ set_key: string; form_key: string }> = []): void {
  const off = new Set(retired.map((x) => `${x.set_key}/${x.form_key}`)); const of = (key: string) => library.find((s) => s.key === key)?.forms ?? [];
  SETS = [...BUILT_IN.map((s) => ({ ...s, forms: [...s.forms.filter((f) => !off.has(`${s.key}/${f.id}`) && !of(s.key).some((x) => x.id === f.id)), ...of(s.key)] })), ...library.filter((s) => !BUILT_IN.some((b) => b.key === s.key))];
}

export const formSets = () => SETS;
export const formSet = (key: string) => SETS.find((s) => s.key === key) ?? null;

/** True when the forms chosen for a payer belong to another health plan and that payer has not confirmed in writing that it takes them (PROG-245). */
export function foreignForms(payer: Record<string, unknown> | null | undefined, planId?: string | null): boolean { const set = typeof payer?.form_set === 'string' ? formSet(payer.form_set) : null; return Boolean(set?.planId && set.planId !== (planId ?? null) && !String(payer?.form_set_ref ?? '').trim()); }

/** The form set for a payer: the one chosen in its setup, else the one of its health plan (`planOfPayer`) or payer ID. */
export function formSetFor(payer: Record<string, unknown> | null | undefined, planId?: string | null): FormSet | null {
  if (!payer) return null;
  if (payer.form_set === 'none') return null;
  if (typeof payer.form_set === 'string' && payer.form_set && !(planId && foreignForms(payer, planId))) return formSet(payer.form_set);
  return SETS.find((s) => !s.statewide && typeof payer.payer_id === 'string' && s.payerIds.includes(payer.payer_id)) ?? (planId ? SETS.find((s) => s.planId === planId) : null) ?? null;
}

/** Every form set that applies to a payer: the plan's own, then the state's for that kind of payer. */
export function formSetsFor(payer: Record<string, unknown> | null | undefined, planId?: string | null): FormSet[] {
  if (!payer) return [];
  const plan = formSetFor(payer, planId);
  return [...(plan ? [plan] : []), ...SETS.filter((s) => s.key === 'state' || (s.statewide && (s.payerTypes ?? []).includes(String(payer.type ?? ''))))];
}

/** True when the final copy must be one a person signed. */
export const needsSignedCopy = (form: FormDef) => form.signed === true || form.controls.some((c) => c.type === 'signature');

export function formDef(setKey: string, formId: string): FormDef | null {
  return formSet(setKey)?.forms.find((f) => f.id === formId) ?? BUILT_IN.find((s) => s.key === setKey)?.forms.find((f) => f.id === formId) ?? null;
}

/** True when several controls share this name: together they are one choice (a radio group). */
export function groups(form: FormDef): Map<string, Control[]> {
  const by = new Map<string, Control[]>();
  for (const control of form.controls) if (control.type === 'check') by.set(control.name, [...(by.get(control.name) ?? []), control]);
  return by;
}
