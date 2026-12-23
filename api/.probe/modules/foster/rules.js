// Foster care rules, with no database: what a home, a person or a placement needs and by when, how many children a home may
// take, how a home fits a child, and how placement days become money. Section numbers are the state's Foster Family Agency
// Interim Licensing Standards, Version 6. A limit from the standards can be shortened by an agency and never lengthened.
import { addMonths, calendarDaysBetween } from '../workflow/calendar.js';
import { addDays } from '../../lib/agency-date.js';
import { count } from '../../lib/words.js';
export const LAW = { children_per_worker: 18, home_children: 6, intake_days: 30, plan_update_months: 6, approval_months: 24, update_early_days: 60, update_late_days: 30, first_aid_days: 90, preapproval_hours: 12, annual_hours: 8, inactive_months: 24, correction_days: 30, alternative_care_hours: 72, monthly_log_day: 10 };
export const DEFAULTS = {
    on: false, license_number: null, license_name: null, license_from: null, licensing_office: null, confirmed_by: null, confirmed_by_name: null, confirmed_at: null, supervisor_id: null, program_id: null,
    children_per_worker: LAW.children_per_worker, intake_days: LAW.intake_days, plan_update_months: LAW.plan_update_months, first_aid_days: LAW.first_aid_days, preapproval_hours: LAW.preapproval_hours, annual_hours: LAW.annual_hours,
    child_visit_days: null, home_visit_days: null, visit_source: null,
};
export function settingsProblem(s) {
    const longer = ['children_per_worker', 'intake_days', 'plan_update_months', 'first_aid_days'].find((k) => !(s[k] >= 1 && s[k] <= LAW[k]));
    if (longer)
        return { children_per_worker: 'Children per social worker', intake_days: 'Intake', plan_update_months: 'Plan update', first_aid_days: 'CPR and first aid' }[longer] + ` can be from 1 to ${LAW[longer]}.`;
    if (s.preapproval_hours < LAW.preapproval_hours)
        return `Pre-approval training cannot be under ${LAW.preapproval_hours} hours.`;
    if (s.annual_hours < LAW.annual_hours)
        return `Annual training cannot be under ${LAW.annual_hours} hours.`;
    if ((s.child_visit_days || s.home_visit_days) && !s.visit_source)
        return 'Source is required with a visit frequency.';
    return null;
}
const S = 'Interim Licensing Standards';
export const RULES = [
    { key: 'application', scope: 'home', name: 'Application', basis: `${S} 88331`, blocks: true },
    { key: 'home_assessment', scope: 'home', name: 'Health and safety assessment (LIC 03)', basis: `${S} 88331.3`, blocks: true },
    { key: 'home_interview', scope: 'home', name: 'Interview in the home', basis: `${S} 88331.5`, blocks: true },
    { key: 'written_report', scope: 'home', name: 'Written report (RFA 05)', basis: `${S} 88331.7`, blocks: true },
    { key: 'interview', scope: 'caregiver', name: 'Individual interview', basis: `${S} 88331.5`, blocks: true },
    { key: 'references', scope: 'caregiver', name: 'Reference checks', basis: `${S} 88331.2`, blocks: true },
    { key: 'health', scope: 'caregiver', name: 'Health questionnaire (RFA 07)', basis: `${S} 88331`, blocks: true },
    { key: 'mandated_reporter', scope: 'caregiver', name: 'Signed mandated reporter statement', basis: `${S} 88331.6`, blocks: true },
    { key: 'preapproval_training', scope: 'caregiver', name: 'Pre-approval training', basis: `${S} 88331.6`, blocks: true },
    { key: 'first_aid', scope: 'caregiver', name: 'CPR and first aid certificates', basis: `${S} 88372`, due: (s) => s.first_aid_days, from: 'approval', expires: true },
    { key: 'annual_training', scope: 'caregiver', name: 'Annual training', basis: `${S} 88372`, due: () => 365, from: 'approval', repeat: () => 12 },
    { key: 'criminal_record', scope: 'adult', name: 'Criminal record clearance', basis: `${S} 88331.2`, blocks: true, reference: true },
    { key: 'caci', scope: 'adult', name: 'Child Abuse Central Index check', basis: `${S} 88331.2`, blocks: true, reference: true },
    { key: 'megans_law', scope: 'adult', name: 'Megan’s Law check', basis: `${S} 88331.2`, blocks: true },
    { key: 'admin_action', scope: 'adult', name: 'Administrative action and licensing records check', basis: `${S} 88331.2`, blocks: true },
    { key: 'out_of_state', scope: 'adult', name: 'Out-of-state child abuse registry check (LIC 198B)', basis: `${S} 88331.2`, blocks: true, reference: true, when: (p) => p.lived_elsewhere === true },
    { key: 'driving_record', scope: 'adult', name: 'Driving record', basis: `${S} 88331.2`, blocks: true, when: (p) => p.drives === true },
    { key: 'resident_interview', scope: 'adult', name: 'Interview', basis: `${S} 88331.5`, blocks: true, when: (p) => p.role !== 'applicant' },
    { key: 'intake_information', scope: 'placement', name: 'Information from the placement agency', basis: `${S} 88268.1`, due: (s) => s.intake_days },
    { key: 'agency_agreement', scope: 'placement', name: 'Agreement signed by the authorized representative', basis: `${S} 88268.1`, due: (s) => s.intake_days },
    { key: 'admission_agreement', scope: 'placement', name: 'Admission agreement with the family', basis: `${S} 88268.1`, due: (s) => s.intake_days },
    { key: 'orientation', scope: 'placement', name: 'Orientation and copy of the child’s rights (LIC 613B)', basis: `${S} 88268.1`, due: (s) => s.intake_days },
    { key: 'needs_plan', scope: 'placement', name: 'Needs and services plan', basis: `${S} 88268.2`, due: (s) => s.intake_days, repeat: (s) => s.plan_update_months },
    { key: 'removal_procedures', scope: 'placement', name: 'Signed removal procedures', basis: `${S} 88268.4`, due: (s) => s.intake_days },
    { key: 'medical_consent', scope: 'placement', name: 'Medical consent', basis: `${S} 88270` },
    { key: 'health_history', scope: 'placement', name: 'Medical and dental history', basis: `${S} 88270` },
    { key: 'education_record', scope: 'placement', name: 'Education record', basis: `${S} 88270` },
    { key: 'visitor_list', scope: 'placement', name: 'People who may and may not visit', basis: `${S} 88270` },
];
export const extraRule = (r) => ({ key: `agency:${r.id}`, scope: r.scope, name: r.name, basis: r.basis ?? 'Agency requirement', blocks: r.scope !== 'placement' && r.blocks, ...(r.due_days !== null ? { due: () => r.due_days } : {}), ...(r.repeat_months ? { repeat: () => r.repeat_months } : {}) });
export const isAdult = (dob, on) => addMonths(dob, 18 * 12) <= on;
export function ageOn(dob, on) { let age = Number(on.slice(0, 4)) - Number(dob.slice(0, 4)); if (on.slice(5) < dob.slice(5))
    age -= 1; return age; }
/** Whether a rule is asked of this person. A resident who turns 18 is asked for the checks of an adult from that day. */
export function appliesTo(rule, p, today) {
    if (p.left_on && p.left_on <= today)
        return false;
    if (rule.scope === 'caregiver')
        return p.role === 'applicant' && (rule.when?.(p) ?? true);
    if (rule.scope !== 'adult')
        return false;
    // Everyone in the home is interviewed, whatever their age.
    if (rule.key === 'resident_interview')
        return p.role !== 'applicant';
    return (p.role !== 'child' || isAdult(p.date_of_birth, today)) && (rule.when?.(p) ?? true);
}
export const dueDate = (rule, s, start, approved) => {
    const from = rule.from === 'approval' ? approved : start;
    if (!rule.due || !from)
        return null;
    // Annual training is due on the anniversary of the approval, also in a leap year.
    return rule.key === 'annual_training' ? addMonths(from, 12) : addDays(from, rule.due(s));
};
// ---------- Capacity ----------
/** Children in a home, with the family's own, may not pass six without an approved Documented Alternative Plan (88362). */
export function capacityProblem(input) {
    if (!Number.isInteger(input.capacity) || input.capacity < 1)
        return 'Approved capacity: enter a whole number of 1 or more.';
    const total = input.capacity + input.own_children;
    if (total <= LAW.home_children)
        return null;
    const why = `${count(input.capacity, 'child', 'children')} plus ${count(input.own_children, 'child', 'children')} of the family is more than ${LAW.home_children}.`;
    if (input.home_type && input.home_type !== 'resource_family')
        return `${why} A Documented Alternative Plan is not available for this home type.`;
    return input.dap ? null : `${why} Lower the capacity or enter the approved Documented Alternative Plan.`;
}
export const planProblem = (p) => {
    const served = String(p.served_on ?? '').slice(0, 10);
    const by = String(p.correct_by ?? '').slice(0, 10);
    if (!served || !by)
        return null;
    if (by < served)
        return 'Correct by cannot be before the date given to the family.';
    if (p.immediate === true && by > addDays(served, 1))
        return 'An immediate threat must be corrected within 24 hours.';
    if (by > addDays(served, LAW.correction_days) && !String(p.interim ?? '').trim())
        return 'Interim actions are required when the date is more than 30 days away.';
    return null;
};
/** An approval update may start 60 days before it is due and must finish within 30 days after. */
export const updateWindow = (due) => ({ opens: addDays(due, -LAW.update_early_days), closes: addDays(due, LAW.update_late_days) });
/** A stop keeps the child out of the home whoever asks. A conflict is a preference a supervisor may accept with a reason. */
export function matchHome(h, k, label) {
    const stops = [];
    const conflicts = [];
    const fits = [];
    const open = Math.max(0, (h.capacity ?? 0) - h.placed - h.held);
    if (h.status !== 'approved')
        stops.push(h.status === 'applicant' ? 'Not approved yet' : 'Not active');
    for (const b of h.blockers)
        stops.push(b);
    if (h.approval_closes && h.approval_closes < k.needed_by)
        stops.push('Approval update is overdue');
    if (h.is_current)
        stops.push('The child lives here now');
    if (open < 1 && h.status === 'approved')
        stops.push('No open bed');
    if (h.on_hold_until && h.on_hold_until >= k.needed_by)
        conflicts.push(`No placements until ${usDay(h.on_hold_until)}`);
    if (h.specific_child)
        conflicts.push('Approved for a specific child');
    if (k.keep_with > 0 && !h.sibling_here && open < k.keep_with + 1 && open > 0)
        conflicts.push(`No room for the sibling group of ${k.keep_with + 1}`);
    if (k.keep_with > 0 && h.siblings_max !== null && h.siblings_max < k.keep_with + 1)
        conflicts.push(`Takes sibling groups of up to ${h.siblings_max}`);
    if ((h.min_age !== null && k.age < h.min_age) || (h.max_age !== null && k.age > h.max_age))
        conflicts.push(`Accepts ages ${h.min_age ?? 0} to ${h.max_age ?? 21}`);
    else if (h.min_age !== null || h.max_age !== null)
        fits.push('Age');
    if (h.genders.length && k.gender && !h.genders.includes(k.gender))
        conflicts.push(`Accepts ${h.genders.map((g) => label('foster_gender', g).toLowerCase()).join(', ')}`);
    for (const n of k.needs)
        (h.needs_accepted.includes(n) ? fits : conflicts).push(h.needs_accepted.includes(n) ? label('foster_need', n) : `Does not list ${label('foster_need', n).toLowerCase()}`);
    if (k.no_pets && h.pets)
        conflicts.push('Pets in the home');
    if (k.no_smoking && h.smokers)
        conflicts.push('Smoking in the home');
    if (k.no_other_children && h.placed + h.held + h.other_children > 0)
        conflicts.push('Other children in the home');
    if (k.urgency === 'emergency')
        (h.emergency ? fits : conflicts).push(h.emergency ? 'Takes emergency placements' : 'Does not take emergency placements');
    if (h.declined)
        conflicts.push('Declined this request');
    if (h.sibling_here)
        fits.push('Sibling lives here');
    if (k.language && h.languages.includes(k.language))
        fits.push(label('language', k.language));
    else if (k.language && k.language !== 'english')
        conflicts.push(`Does not list ${label('language', k.language)}`);
    if (k.school_district && h.school_district && k.school_district.trim().toLowerCase() === h.school_district.trim().toLowerCase())
        fits.push('Same school district');
    if (k.county && h.county === k.county)
        fits.push('Same county');
    const score = (h.sibling_here ? 40 : 0) + (fits.includes('Same school district') ? 15 : 0) + (fits.includes('Same county') ? 10 : 0) + fits.length * 5 - conflicts.length * 12 - stops.length * 100;
    return { home_id: h.id, name: h.name, county: h.county, open_beds: open, fits, conflicts, stops, score };
}
const usDay = (d) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;
export const monthOf = (day) => ({ from: `${day.slice(0, 7)}-01`, to: addDays(addMonths(`${day.slice(0, 7)}-01`, 1), -1) });
/** The nights a child was placed in a period: the first day counts and the day the child leaves does not, so a move never counts twice. */
export function placementDays(p, absences, from, to) {
    const first = p.start_on > from ? p.start_on : from;
    const last = p.end_on && addDays(p.end_on, -1) < to ? addDays(p.end_on, -1) : to;
    let days = 0;
    let unpaid = 0;
    let undecided = 0;
    for (let d = first; d <= last; d = addDays(d, 1)) {
        const away = absences.filter((a) => a.from_on <= d && (!a.to_on || d < a.to_on));
        if (away.some((a) => a.paid === 'undecided'))
            undecided += 1;
        else if (away.some((a) => a.paid === 'no'))
            unpaid += 1;
        else
            days += 1;
    }
    return { days, unpaid, undecided };
}
/** A monthly rate is shared by the days of that month. Whole cents, rounded once per line. */
export const amountFor = (rate, days, daysInMonth) => Math.round(rate.unit === 'day' ? rate.amount * 100 * days : (rate.amount * 100 * days) / daysInMonth) / 100;
export const daysIn = (from, to) => calendarDaysBetween(from, to) + 1;
/** The rate set on the placement, else the one in effect that names the most about it. Two equally good rates are never guessed between. */
export function pickRate(rates, p, on) {
    const inEffect = rates.filter((r) => r.effective_from <= on && (!r.effective_to || r.effective_to >= on));
    const same = (a, b) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();
    if (p.rate_id)
        return rates.find((r) => r.id === p.rate_id) ?? null;
    const fit = inEffect.filter((r) => (!r.home_type || r.home_type === p.home_type) && (!r.placing_agency_id || r.placing_agency_id === p.placing_agency_id) && (!r.level_of_care || same(r.level_of_care, p.level_of_care)));
    const weight = (r) => (r.level_of_care ? 4 : 0) + (r.placing_agency_id ? 2 : 0) + (r.home_type ? 1 : 0);
    const best = Math.max(-1, ...fit.map(weight));
    const top = fit.filter((r) => weight(r) === best);
    return top.length > 1 ? 'several' : top[0] ?? null;
}
