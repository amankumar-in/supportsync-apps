// Rules printed on a form that its boxes cannot enforce: "none of these" beside a list, and a notice that has to be given in time. By form and box name, from the printed forms.
import { addDays } from '../../lib/agency-date.js';
import type { FormDef } from './maps.js';

interface Rule { /** The box that says that none of the others applies. */ none?: { box: string; others: string[] }; /** The day services are meant to end, and how many days before it the member is told. */ ends?: { box: string; notice: number; source: string; /** Reasons that are known only after services have ended. With one of them ticked, a past date is true and stands. */ sudden: string[] } }
const RULES: Record<string, Rule> = {
  'FORM-B': { none: { box: 'Member Is Not Enrolled in any of these above programs andor unable to verify', others: ['Hospice', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'] } },
  'FORM-E': { ends: { box: 'Text8', notice: 10, source: 'CenCal Health ECM discontinuation request',
    // 42 CFR 431.213 lifts the advance notice for a death (a), an institution (c) and Medicaid accepted elsewhere (e): deceased, incarcerated, moved out of the county. Three more are not named there and stand on the form itself, which has
    // these reasons and asks what was learned afterwards: moved out of the country, loss of Medi-Cal (page 7: within 60 days of the loss) and a switched health plan. “No longer wishes services” (b) needs the member's signed words
    // before the date, so it stays with the rule.
    sudden: ['Check Box30', 'Check Box34', 'Check Box32', 'Check Box33', 'Check Box28', 'Check Box36'] } },
};
const usDay = (v: string | undefined): string | null => { const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(v ?? ''); return m ? `${m[3]}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}` : null; };
export interface RuleFinding { box: string; message: string; /** hold: the form cannot be finished like this. notice: it can, and somebody says why it is short. */ level: 'hold' | 'notice' }
export function ruleFindings(form: FormDef, values: { text: Record<string, string>; checks: Record<string, string> }, today: string): RuleFinding[] {
  const r = RULES[form.id]; const out: RuleFinding[] = []; if (!r) return out;
  if (r.none) { const none = form.controls.find((c) => c.name === r.none!.box); const ticked = r.none.others.filter((b) => values.checks[b]); if (none && values.checks[none.name] && ticked.length) out.push({ box: none.name, level: 'hold', message: 'A program is ticked and “not enrolled in any of these programs” too. Only one can be true.' }); }
  if (r.ends) { const text = values.text[r.ends.box]; const day = usDay(text); if (text && !day) out.push({ box: r.ends.box, level: 'hold', message: 'Write the date services end as MM/DD/YYYY.' }); else if (day && day <= today && r.ends.sudden.some((b) => values.checks[b])) out.push({ box: r.ends.box, level: 'notice', message: 'Services have already ended. The closing of the case asks why the plan hears of it afterwards.' }); else if (day && day <= today) out.push({ box: r.ends.box, level: 'hold', message: 'The date services are meant to end has passed or is today. The plan needs the request before services end, unless a reason ticked on page 1 explains it (deceased, incarcerated, moved, lost Medi-Cal, switched plans).' }); else if (day && day < addDays(today, r.ends.notice)) out.push({ box: r.ends.box, level: 'notice', message: `Less than ${r.ends.notice} days’ notice.` }); }
  return out;
}
export const shortNoticeDays = (form: FormDef) => RULES[form.id]?.ends?.notice ?? null;
