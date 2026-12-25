// Rules printed on a form that its boxes cannot enforce: "none of these" beside a list, and a notice that has to be given in time. By form and box name, from the printed forms.
import { addDays } from '../../lib/agency-date.js';
import { ENDED_FACTS, type Means } from '../casework/closing-reasons.js';
import type { Control, FormDef } from './maps.js';
import { boxName } from './names.js';

interface Rule { /** The box that says that none of the others applies. */ none?: { box: string; others: string[] }; /** The day services are meant to end, and how many days before it the member is told. */ ends?: { box: string; notice: number; source: string; /** Boxes of the reasons that staff often learn of only after services have ended. With one of them ticked, a past date is true and stands. */ sudden: Record<string, Means> } }
const RULES: Record<string, Rule> = {
  'FORM-B': { none: { box: 'Member Is Not Enrolled in any of these above programs andor unable to verify', others: ['Hospice', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'] } },
  'FORM-E': { ends: { box: 'Text8', notice: 10, source: 'CenCal Health ECM discontinuation request',
    // CenCal's own form is the rule here: it asks for the request "at least 10 days in advance of service discontinuation, to the extent possible". For these reasons it often is not possible, because staff learn of them afterwards.
    // The federal exceptions from advance notice (42 CFR 431.213) are about the member's notice, which the plan or the state sends; what is needed for them is in ENDED_FACTS. “No longer wishes services” needs the member's words before the date.
    sudden: { 'Check Box30': 'deceased', 'Check Box34': 'incarcerated', 'Check Box32': 'moved', 'Check Box33': 'moved', 'Check Box28': 'coverage_lost', 'Check Box36': 'plan_changed' } } },
  // The plan's Community Supports form asks for 14 days where its ECM form asks for 10. Its reasons are one group of choices, so a reason is named with its choice.
  'CS-CLOSE': { ends: { box: 'Text6', notice: 14, source: 'CenCal Health Community Supports discontinuation request', sudden: { 'Group14|Choice8': 'deceased', 'Group14|Choice12': 'incarcerated', 'Group14|Choice10': 'moved', 'Group14|Choice11': 'moved', 'Group14|Choice7': 'coverage_lost', 'Group14|Choice14': 'plan_changed' } } },
};
const chosen = (checks: Record<string, string>, box: string) => { const [name, on] = box.split('|'); return on ? checks[name!] === on : Boolean(checks[name!]); };
const usDay = (v: string | undefined): string | null => { const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(v ?? ''); return m ? `${m[3]}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}` : null; };
const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
export interface RuleFinding { box: string; message: string; /** hold: the form cannot be finished like this. notice: it can, and somebody says why it is short. */ level: 'hold' | 'notice' }
export function ruleFindings(form: FormDef, values: { text: Record<string, string>; checks: Record<string, string> }, today: string): RuleFinding[] {
  const r = ruleOfForm(form); const out: RuleFinding[] = []; if (!r) return out;
  if (r.none) { const none = form.controls.find((c) => c.name === r.none!.box); const ticked = r.none.others.filter((b) => values.checks[b]); if (none && values.checks[none.name] && ticked.length) out.push({ box: none.name, level: 'hold', message: 'A program and “not enrolled in any of these programs” are both checked. Only one can be true.' }); }
  if (r.ends) { const why = Object.entries(r.ends.sudden).find(([b]) => chosen(values.checks, b))?.[1]; const fact = why && ENDED_FACTS[why]; const text = values.text[r.ends.box]; const day = usDay(text); if (text && !day) out.push({ box: r.ends.box, level: 'hold', message: 'Write the date services end as MM/DD/YYYY.' }); else if (day && day <= today && fact) out.push({ box: r.ends.box, level: 'notice', message: `Services have already ended. Record on the closing of the case: ${fact.known ? `${fact.known.map(lower).join(', ')}, or, if none is known, ${lower(fact.none!)}` : lower(fact.ask)}.` }); else if (day && day <= today) out.push({ box: r.ends.box, level: 'hold', message: 'The service end date is today or past. The plan needs the request before services end, unless a reason checked on page 1 explains it (deceased, incarcerated, moved, lost Medi-Cal, switched plans).' }); else if (day && day < addDays(today, r.ends.notice)) out.push({ box: r.ends.box, level: 'notice', message: `Less than ${r.ends.notice} days’ notice.` }); }
  return out;
}
/** The populations of focus as the plans' forms print them, each with the values of the agency's own list that mean the same. */
const POPULATIONS: Array<[RegExp, string[]]> = [
  // A form for both ages prints a population twice: the words after it say for whom.
  [/^HOMELESSNESS: Adults/, ['homeless_adult']], [/^HOMELESSNESS: Homeless Families/, ['homeless_child']], [/^HOMELESSNESS:/, ['homeless_adult', 'homeless_child']],
  [/^AVOIDABLE HOSPITAL OR EMERGENCY DEPARTMENT/, ['avoidable_utilization']],
  [/^SERIOUS MENTAL HEALTH[^:]*: Adults/, ['smi_sud_adult']], [/^SERIOUS MENTAL HEALTH[^:]*: Children/, ['smi_sud_child']], [/^SERIOUS MENTAL HEALTH/, ['smi_sud_adult', 'smi_sud_child']],
  [/^JUSTICE INVOLVED: Adults/, ['justice_adult']], [/^JUSTICE INVOLVED: Children/, ['justice_child']], [/^JUSTICE INVOLVED:/, ['justice_adult', 'justice_child']],
  [/^LONG TERM CARE \(LTC\) INSTITUTIONALIZATION:/, ['ltc_risk']], [/^NURSING RESIDENTS TRANSITIONING/, ['nf_transition']],
  [/^CCS OR CCS WHOLE CHILD MODEL:/, ['ccs']], [/^FOSTER CARE:/, ['child_welfare']], [/^BIRTH EQUITY:/, ['birth_equity']],
];
/** Forms whose boxes cannot be told by their printed words (the words of a neighbor stand beside them in the file): the boxes by name. */
const BOXES: Record<string, { populations?: [string, number, number]; reasons?: [string, number, number] }> = {
  'FORM-D-EN': { populations: ['Check Box', 209, 222] }, 'FORM-D-ES': { populations: ['Check Box', 409, 422] }, 'FORM-E': { reasons: ['Check Box', 21, 37] },
};
const between = (form: FormDef, [prefix, from, to]: [string, number, number]) => form.controls.filter((c) => { if (c.type !== 'check' || !c.name.startsWith(prefix)) return false; const n = Number(c.name.slice(prefix.length)); return Number.isInteger(n) && n >= from && n <= to; });
/** The box of each population of focus on a form, with the values of the agency's list it stands for. */
export function populationBoxes(form: FormDef): Array<{ box: Control; means: string[] }> {
  const out: Array<{ box: Control; means: string[] }> = [];
  for (const c of form.controls) { if (c.type !== 'check') continue; const hit = POPULATIONS.find(([words]) => words.test(boxName(c))); if (hit) out.push({ box: c, means: hit[1] }); }
  return out;
}
/** An answer a form cannot go without, whatever its file marks with a star: it is answered when one of its boxes is. */
export interface Need { label: string; message: string; boxes: Control[] }
/** What a form of this kind has to say to be of any use to the plan: whom ECM is for, when the assessment took place, what the screening found, why services end. Read from the printed form, never from a star alone. */
export function neededAnswers(form: FormDef): Need[] {
  const out: Need[] = []; const named = BOXES[form.id]; const rule = RULES[form.id];
  const populations = named?.populations ? between(form, named.populations) : populationBoxes(form).map((p) => p.box);
  if (populations.length > 1) out.push({ label: 'Population of focus', message: 'Check at least one population of focus.', boxes: populations });
  if (form.kind === 'assessment') { const day = form.controls.filter((c) => c.type === 'text' && /assessment date/i.test(c.label)); if (day.length) out.push({ label: 'Assessment date', message: 'Write the day the assessment took place.', boxes: day }); }
  if (rule?.none) { const boxes = form.controls.filter((c) => c.type === 'check' && (c.name === rule.none!.box || rule.none!.others.includes(c.name))); if (boxes.length) out.push({ label: 'Other programs', message: 'Check each program the member is enrolled in, or that the member is in none of them.', boxes }); }
  if (form.kind === 'discontinuation') { const boxes = named?.reasons ? between(form, named.reasons) : form.controls.filter((c) => c.type === 'check' && c.section === 'Discontinuation reason'); if (boxes.length) out.push({ label: 'Reason services end', message: 'Check the reason services end.', boxes }); }
  return out;
}

/** The box of a discontinuation form that holds the day services end. No such request is complete without it, whatever the blank marks as required. */
export const endsBox = (form: FormDef): string | null => ruleOfForm(form)?.ends?.box ?? null;
export const shortNoticeDays = (form: FormDef) => ruleOfForm(form)?.ends?.notice ?? null;
/** The rule of a discontinuation form that has none of its own here: its box for the last day of services, found by its printed words, and the days its plan's rule gives. */
function ruleOfForm(form: FormDef): Rule | undefined {
  if (RULES[form.id] || form.kind !== 'discontinuation' || !form.noticeDays) return RULES[form.id];
  const day = form.controls.find((c) => c.type === 'text' && c.fill === 'staff' && /\bdate\b|\bday\b/i.test(c.label) && /discontinu|disenroll|terminat|effective|services? (will )?ends?|end of services?|last day/i.test(`${c.label} ${c.asks ?? ''}`));
  return day ? { ends: { box: day.name, notice: form.noticeDays, source: form.title, sudden: {} } } : undefined;
}
