// Rules printed on a form that its boxes cannot enforce: "none of these" beside a list, and a notice that has to be given in time. By form and box name, from the printed forms.
import { addDays } from '../../lib/agency-date.js';
const RULES = {
    'FORM-B': { none: { box: 'Member Is Not Enrolled in any of these above programs andor unable to verify', others: ['Hospice', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'] } },
    'FORM-E': { ends: { box: 'Text8', notice: 10, source: 'CenCal Health ECM discontinuation request' } },
};
const usDay = (v) => { const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(v ?? ''); return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null; };
export function ruleFindings(form, values, today) {
    const r = RULES[form.id];
    const out = [];
    if (!r)
        return out;
    if (r.none) {
        const none = form.controls.find((c) => c.name === r.none.box);
        const ticked = r.none.others.filter((b) => values.checks[b]);
        if (none && values.checks[none.name] && ticked.length)
            out.push({ box: none.name, level: 'hold', message: 'A program is ticked and “not enrolled in any of these programs” too. Only one can be true.' });
    }
    if (r.ends) {
        const text = values.text[r.ends.box];
        const day = usDay(text);
        if (text && !day)
            out.push({ box: r.ends.box, level: 'hold', message: 'Write the date services end as MM/DD/YYYY.' });
        else if (day && day <= today)
            out.push({ box: r.ends.box, level: 'hold', message: 'The date services are meant to end has passed or is today. The plan needs the request before services end.' });
        else if (day && day < addDays(today, r.ends.notice))
            out.push({ box: r.ends.box, level: 'notice', message: `Less than ${r.ends.notice} days’ notice.` });
    }
    return out;
}
export const shortNoticeDays = (form) => RULES[form.id]?.ends?.notice ?? null;
