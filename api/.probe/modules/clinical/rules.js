// Clinical rules as plain functions, so they can be tested without a database: note signing,
// locking, late entry and co-signature; consent expiry, revocation and the may-share check;
// closed-loop referral statuses; care plan comparison; small health calculations.
import { createHash } from 'node:crypto';
export const defaultClinicalSettings = {
    noteLateEntryHours: 24, noteSignDueHours: 72, cosignDays: null, signWithoutPlan: 'warn', cosignRoles: ['trainee'], cosignNoteTypes: [],
    copyForwardFields: ['type', 'contact_method', 'place_of_service', 'site_id', 'participants', 'core_services', 'plan', 'service_code', 'modifiers', 'diagnosis_code', 'template_form_id'],
    draftVersionMinutes: 5, carePlanReviewMonths: 6, carePlanReminderDays: [30, 7], reviewers: [],
    carePlanLevels: { need: { label: 'Need', shown: true }, goal: { label: 'Goal', shown: true }, objective: { label: 'Objective', shown: true }, action: { label: 'Action', shown: true } }, carePlanRequiresAssessment: true, consentReminderDays: 30, verbalConsentAccepted: false,
    housingConsentRequired: true, transitionFollowUpDays: 7, transitionAckHours: 24, transitionTasks: {}, referralStaleDays: 31, referralFollowUpDays: 14, screeningDesignated: false, reassessmentMonths: null,
    consentChecklist: ['privacy_notice', 'services', 'telehealth_video', 'telehealth_audio'],
};
/** Where each default comes from. "confirmed: false" means the agency must set it; it is not a rule from a source. */
export const clinicalSettingInfo = {
    noteLateEntryHours: { label: 'Hours after a service before a note counts as a late entry', confirmed: false, source: 'Agency policy. Not confirmed.' },
    signWithoutPlan: { label: 'Signing a service note without an active care plan', confirmed: false, source: 'Agency policy. The product warns and never blocks saving.' },
    cosignDays: { label: 'Days a note may wait for a co-signature', confirmed: false, source: 'Agency policy. No standard was found.' },
    noteSignDueHours: { label: 'Hours after a service by which the note should be signed', confirmed: false, source: 'Agency policy. Not confirmed.' },
    cosignRoles: { label: 'Roles whose notes need a co-signature', confirmed: true, source: 'Product scope CM-091 and CM-105: every trainee note needs a co-signature. Other roles are the agency’s choice.' },
    cosignNoteTypes: { label: 'Note types that always need a co-signature', confirmed: false, source: 'Agency policy.' },
    copyForwardFields: { label: 'What is carried over when a note is copied forward', confirmed: false, source: 'Agency policy. Narrative text is never carried over unless the agency adds it here (scope CM-092).' },
    draftVersionMinutes: { label: 'Minutes between saved draft versions', confirmed: true, source: 'Product setting.' },
    carePlanReviewMonths: { label: 'Months between care plan reviews', confirmed: false, source: 'Agency policy. CenCal asks for the care plan again with each reauthorization (scope CM-R48); no fixed review interval is published.' },
    carePlanReminderDays: { label: 'Days before a care plan review on which staff are reminded', confirmed: false, source: 'Agency policy.' },
    carePlanLevels: { label: 'Names of the levels of a care plan', confirmed: true, source: 'The agency’s own words. A goal and its actions are always used.' },
    reviewers: { label: 'Who reviews what', confirmed: false, source: 'Agency policy. Without a line of its own, the author’s supervisor reviews.' },
    carePlanRequiresAssessment: { label: 'A care plan needs a signed assessment before approval', confirmed: true, source: 'Product scope CM-070.' },
    consentReminderDays: { label: 'Days before a consent ends to remind staff', confirmed: true, source: 'Product scope CM-053: 30 days before the one-year expiry or the 18th birthday.' },
    verbalConsentAccepted: { label: 'Our plans accept a recorded verbal consent', confirmed: false, source: 'To verify with each plan (scope CM-R43). Off until the agency records it.' },
    housingConsentRequired: { label: 'Housing information needs the member’s permission', confirmed: false, source: 'Depends on the local Continuum of Care privacy notice (scope CM-R45). On until verified.' },
    transitionFollowUpDays: { label: 'Days after discharge by which a follow-up contact is due', confirmed: false, source: 'Common quality measure window (7 days). Agency setting; not a plan rule on file.' },
    transitionAckHours: { label: 'Hours to acknowledge a transition before it is escalated', confirmed: false, source: 'Agency setting. Not a plan or state deadline.' },
    transitionTasks: { label: 'Follow-up tasks made for each kind of transition', confirmed: false, source: 'The agency’s own template. A kind with no tasks of its own uses the built-in list.' },
    referralStaleDays: { label: 'Days without an update before a referral is flagged', confirmed: true, source: 'Product scope CM-R80 (31 days).' },
    referralFollowUpDays: { label: 'Default days until the first follow-up on a referral', confirmed: false, source: 'Agency policy.' },
    screeningDesignated: { label: 'The plan designated the agency in writing to use the DHCS screening tools', confirmed: false, source: 'APL 25-010 says “designated MCP staff”. Until recorded, screening runs in practice mode, marked NOT FOR REFERRAL (scope CM-064).' },
    consentChecklist: { label: 'Consents and notices collected from every member', confirmed: false, source: 'Agency policy (scope CM-054). A declined optional item is recorded and blocks nothing.' },
    reassessmentMonths: { label: 'Months until a reassessment reminder (empty for none)', confirmed: false, source: 'No annual reassessment is required for ECM (scope CM-R50). Reminders are the agency’s choice.' },
};
export function resolveClinicalSettings(agencySettings) {
    const stored = (agencySettings?.clinical ?? {});
    const out = { ...defaultClinicalSettings };
    for (const key of Object.keys(defaultClinicalSettings)) {
        const value = stored[key];
        if (value !== undefined)
            out[key] = value;
    }
    return out;
}
// ---------------------------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------------------------
export const isDay = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.slice(0, 10)) && !Number.isNaN(Date.parse(`${value.slice(0, 10)}T00:00:00Z`));
/** Database dates may arrive as Date objects; this gives YYYY-MM-DD either way. */
export function toDay(value) {
    if (value === null || value === undefined || value === '')
        return null;
    if (value instanceof Date)
        return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
    const text = String(value).slice(0, 10);
    return isDay(text) ? text : null;
}
export function addDays(day, days) {
    const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}
/** Adds months, keeping the day where the month has it (31 Jan + 1 month = 28 or 29 Feb). */
export function addMonths(day, months) {
    const y = Number(day.slice(0, 4));
    const m = Number(day.slice(5, 7)) - 1 + months;
    const d = Number(day.slice(8, 10));
    const year = y + Math.floor(m / 12);
    const month = ((m % 12) + 12) % 12;
    const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
export const addYears = (day, years) => addMonths(day, years * 12);
export const daysBetween = (from, to) => Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
export function ageOn(dob, on) {
    let years = Number(on.slice(0, 4)) - Number(dob.slice(0, 4));
    if (on.slice(5, 10) < dob.slice(5, 10))
        years--;
    return years;
}
/** Today's date in a time zone. */
export { dayIn } from '../../lib/agency-date.js';
/** The moment (UTC) of a local date and time in a time zone. */
export function zonedTime(day, time, timezone) {
    const [h = 0, m = 0] = time.split(':').map(Number);
    const guess = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), h, m);
    const offsetAt = (ms) => {
        const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms));
        const get = (type) => Number(parts.find((p) => p.type === type)?.value ?? 0);
        return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - ms;
    };
    const first = guess - offsetAt(guess);
    return new Date(guess - offsetAt(first));
}
/** When the service ended (or started, or the end of the service day when no time was recorded). */
export function serviceMoment(note, timezone) {
    const time = (note.end_time ?? note.start_time ?? '23:59').slice(0, 5);
    return zonedTime(note.service_date.slice(0, 10), time, timezone);
}
/** A note is a late entry when it was entered more than the agency's number of hours after the service. */
export function lateEntry(note, enteredAt, timezone, thresholdHours) {
    const hoursAfter = (enteredAt.getTime() - serviceMoment(note, timezone).getTime()) / 3_600_000;
    return { late: hoursAfter > thresholdHours, hoursAfter: Math.round(hoursAfter * 10) / 10 };
}
export function signDueAt(note, timezone, dueHours) {
    return new Date(serviceMoment(note, timezone).getTime() + dueHours * 3_600_000);
}
/** Where an unsigned note stands against its signing deadline. */
export function noteAging(dueAt, at) {
    const hoursLeft = (dueAt.getTime() - at.getTime()) / 3_600_000;
    const daysOverdue = hoursLeft < 0 ? Math.floor(-hoursLeft / 24) : 0;
    const bucket = hoursLeft > 24 ? 'not_due' : hoursLeft >= 0 ? 'due_soon' : daysOverdue >= 30 ? 'overdue_30_days' : daysOverdue >= 7 ? 'overdue_7_days' : 'overdue';
    return { bucket, hoursLeft: Math.round(hoursLeft * 10) / 10, daysOverdue };
}
/** The parts of a note that the signature covers. */
export const signedNoteFields = [
    'member_id', 'episode_id', 'program_id', 'type', 'service_date', 'start_time', 'end_time', 'duration_minutes', 'contact_method', 'place_of_service',
    'site_id', 'participants', 'core_services', 'narrative', 'member_response', 'plan', 'billable', 'service_code', 'modifiers', 'units', 'diagnosis_code',
    'encounter_status', 'template_form_id', 'template_version', 'content', 'shared_section', 'goal_links', 'group_session_id', 'copied_from_note_id',
];
function canonical(value) {
    if (value instanceof Date)
        return value.toISOString();
    if (Array.isArray(value))
        return value.map(canonical);
    if (value && typeof value === 'object')
        return Object.fromEntries(Object.keys(value).sort().map((k) => [k, canonical(value[k])]));
    if (value === undefined || value === '')
        return null;
    return value;
}
/** Stable SHA-256 of any content: the same content always gives the same hash, whatever the key order. */
export const hashOf = (content) => createHash('sha256').update(JSON.stringify(canonical(content))).digest('hex');
/** Hash of exactly what was signed. If the stored note ever differs from this, it was changed after signing. */
export function noteContentHash(note) {
    const content = {};
    for (const key of signedNoteFields) {
        let value = note[key];
        if (key === 'service_date')
            value = toDay(value);
        if ((key === 'start_time' || key === 'end_time') && typeof value === 'string')
            value = value.slice(0, 5);
        if ((key === 'duration_minutes' || key === 'units' || key === 'template_version') && value !== null && value !== undefined && value !== '')
            value = Number(value);
        content[key] = value ?? null;
    }
    return hashOf(content);
}
/** Whether a note must wait for a supervisor's co-signature. */
export function cosignRequirement(input, settings) {
    if (settings.cosignRoles.includes(input.roleKey))
        return { required: true, reason: 'Notes written in this role need a supervisor’s co-signature.' };
    if (input.personFlag)
        return { required: true, reason: 'This person’s notes need a supervisor’s co-signature.' };
    if (input.noteType && settings.cosignNoteTypes.includes(input.noteType))
        return { required: true, reason: 'This type of note needs a co-signature.' };
    if (input.requested)
        return { required: true, reason: 'The author asked for a co-signature.' };
    return { required: false, reason: null };
}
export const noteIsLocked = (status) => ['pending_cosign', 'signed', 'amended'].includes(String(status));
/** What must be true before a note can be signed. Returns plain-language problems; empty means ready. */
export function signingProblems(note, options = {}) {
    const problems = [];
    if (note.status && note.status !== 'draft')
        problems.push('This note is already signed.');
    if (!note.member_id)
        problems.push('Choose the member.');
    if (!note.type)
        problems.push('Choose the type of note.');
    if (!toDay(note.service_date))
        problems.push('Enter the date of service.');
    const hasText = [note.narrative, note.shared_section].some((v) => typeof v === 'string' && v.trim() !== '') || (note.content && typeof note.content === 'object' && Object.values(note.content).some((v) => v !== null && v !== '' && !(Array.isArray(v) && !v.length)));
    if (options.requireNarrative !== false && !hasText)
        problems.push('Write what happened before signing.');
    // Place of service 02 and 10 mean telehealth (outside or in the member's home); they cannot describe an in-person contact.
    if (note.contact_method === 'in_person' && ['02', '10'].includes(String(note.place_of_service ?? '')))
        problems.push('The contact was in person, but the place of service is telehealth (02 or 10). Change one of them.');
    const status = String(note.encounter_status ?? 'completed');
    // A contact that took place took time. The end is after the start, and a service that is billed says how long it was.
    const start = String(note.start_time ?? '').slice(0, 5);
    const end = String(note.end_time ?? '').slice(0, 5);
    const minutes = Number(note.duration_minutes ?? 0);
    if (status === 'completed' && start && end && start === end)
        problems.push('The start and end time are the same. Enter when the contact ended.');
    else if (status === 'completed' && note.duration_minutes !== null && note.duration_minutes !== undefined && note.duration_minutes !== '' && minutes <= 0)
        problems.push('The contact has 0 minutes. Enter the start and end time, or the minutes.');
    else if (status === 'completed' && note.billable === true && !(minutes > 0) && !(start && end))
        problems.push('A billable service needs its time. Enter the start and end time, or the minutes.');
    // An outreach attempt that reached no one is still a billable service (DHCS pays for ECM outreach attempts, successful or not).
    const attemptOk = status === 'attempted' && (options.billableAttempt ?? note.type === 'outreach');
    if (status !== 'completed' && note.billable === true && !attemptOk)
        problems.push(status === 'attempted' ? 'A contact attempt that reached no one is billable only as an outreach attempt. Use an outreach note, or clear “Billable”.' : 'A visit that did not happen cannot be billed. Clear “Billable” or change the outcome.');
    return problems;
}
/** Builds the amendment that is appended to a signed note. The signed text itself is never changed. */
export function buildAmendment(note, input, by, at, id) {
    if (!['signed', 'amended'].includes(String(note.status)))
        throw new Error(note.status === 'pending_cosign' ? 'This note is waiting for a co-signature. It can be amended after it is co-signed or returned.' : 'Only a signed note can be amended. Edit the draft instead.');
    const reason = input.reason.trim();
    const text = input.text.trim();
    if (reason.length < 3)
        throw new Error('Give the reason for the amendment.');
    if (text.length < 1)
        throw new Error('Write the amendment.');
    const existing = Array.isArray(note.amendments) ? note.amendments : [];
    const entry = { id, kind: input.kind ?? 'amendment', at: at.toISOString(), by: by.id, by_name: by.name, credentials: by.credentials, reason, text };
    return [...existing, { ...entry, hash: hashOf({ ...entry, previous: existing.at(-1)?.hash ?? note.content_hash ?? null }) }];
}
const minutesOf = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
/** True when two services on the same day overlap in time. Blocks without a start time cannot be compared. */
export function timesOverlap(a, b) {
    if (toDay(a.service_date) !== toDay(b.service_date) || !a.start_time || !b.start_time)
        return false;
    const range = (x) => { const start = minutesOf(x.start_time); const end = x.end_time ? minutesOf(x.end_time) : start + Number(x.duration_minutes ?? 0); return [start, end]; };
    const [s1, e1] = range(a);
    const [s2, e2] = range(b);
    if (e1 <= s1 || e2 <= s2)
        return false;
    return s1 < e2 && s2 < e1;
}
/** Values for a new note copied forward from an earlier one, and the list of what was copied (shown on the note). */
export function copyForward(previous, fields) {
    const never = new Set(['status', 'signed_at', 'signed_by', 'signer_name', 'signature_credentials', 'content_hash', 'cosigner_id', 'cosigned_at', 'amendments', 'service_date', 'start_time', 'end_time', 'duration_minutes', 'service_line_id', 'entered_late_at', 'number', 'id']);
    const values = {};
    const copied = [];
    for (const field of fields) {
        if (never.has(field))
            continue;
        const value = previous[field];
        if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length))
            continue;
        values[field] = value;
        copied.push(field);
    }
    return { values, copied };
}
// ---------------------------------------------------------------------------------------------
// Consent (ASCMI and the agency's own consents)
// ---------------------------------------------------------------------------------------------
export const ascmiForms = {
    ascmi_ab133: { number: 'DHCS 0303', edition: 'Revised 08/2025, Version 2.0', permissions: ['SUD_PART2', 'HOUSING'] },
    ascmi_non_ab133: { number: 'DHCS 0309', edition: 'New 08/2025, Version 2.0', permissions: ['SUD_PART2', 'HOUSING', 'MENTAL_HEALTH', 'IDD', 'HIV', 'GENETIC'] },
};
export const ascmiRevocationForm = { number: 'DHCS 0310', edition: 'New 08/2025' };
export const isAscmi = (type) => type === 'ascmi_ab133' || type === 'ascmi_non_ab133';
/** The "Your Consent" sentences exactly as printed on the forms. */
export const ascmiPermissionText = {
    SUD_PART2: 'I give permission for my substance use disorder treatment providers to share my past, present, and future substance use disorder information, including information that is protected by Part 2.',
    HOUSING: 'I give my permission for my local housing provider to share personal information about me related to housing including my housing status, history, and supports with its Homeless Management Information System and other Care Partners, such as my health care provider.',
    MENTAL_HEALTH: 'I give permission for my Care Partners to share my mental health information.',
    IDD: 'I give permission for my Care Partners to share my intellectual and developmental disability information.',
    HIV: 'I give permission for my Care Partners to share my HIV test results.',
    GENETIC: 'I give permission for my Care Partners to share my genetic test results.',
};
export const ascmiAnswers = ['Yes', 'No / Does not apply to me'];
export const ascmiContactChoices = ['Text and phone call', 'Text only', 'Phone call only', 'No'];
/** Which ASCMI form applies. Staff must answer all three questions; nothing is inferred. */
export function ascmiFormFor(criteria) {
    const values = [criteria.managed_care, criteria.bh_services, criteria.ji_prerelease];
    if (values.some((v) => typeof v !== 'boolean'))
        throw new Error('Answer all three questions (Yes or No) before choosing the form.');
    return values.some(Boolean) ? 'ascmi_ab133' : 'ascmi_non_ab133';
}
/**
 * When a consent ends. ASCMI: one year from the date signed (29 Feb gives 28 Feb), and earlier if the member
 * turns 18 or guardianship changes. Other consents: the date given, or none.
 */
export function consentExpiry(input) {
    if (!isAscmi(input.type))
        return input.expires_on ?? null;
    let expiry = addYears(input.signed_on, 1);
    if (input.date_of_birth && ageOn(input.date_of_birth, input.signed_on) < 18) {
        const eighteenth = addYears(input.date_of_birth, 18);
        if (eighteenth < expiry)
            expiry = eighteenth;
    }
    if (input.guardianship_changed_on && input.guardianship_changed_on >= input.signed_on && input.guardianship_changed_on < expiry)
        expiry = input.guardianship_changed_on;
    return expiry;
}
/** A revocation applies from the later of the date it was signed and the date the agency received it. */
export function revocationEffective(signedOn, receivedOn) {
    if (!signedOn || !receivedOn)
        return null;
    return signedOn > receivedOn ? signedOn : receivedOn;
}
/** Status on a given day. Sharing is refused on and after the expiry date. */
export function consentStatus(consent, today, expiringDays = 30) {
    if (consent.declined)
        return 'declined';
    if (!consent.signed_on || consent.signed_on > today)
        return 'not_signed';
    if (consent.superseded_on && consent.superseded_on <= today)
        return 'superseded';
    const revoked = revocationEffective(consent.revocation_signed_on, consent.revocation_received_on);
    if (revoked && revoked <= today)
        return 'revoked';
    if (consent.ended_on && consent.ended_on <= today)
        return 'ended';
    if (consent.expires_on && consent.expires_on <= today)
        return 'expired';
    if (consent.expires_on && daysBetween(today, consent.expires_on) <= expiringDays)
        return 'expiring';
    return 'active';
}
export const consentInEffect = (consent, on) => ['active', 'expiring'].includes(consentStatus(consent, on));
/** Checks an ASCMI record against the form's own rules. Returns plain-language problems; empty means it can be saved. */
export function ascmiProblems(input, settings) {
    const problems = [];
    if (!isAscmi(input.type))
        return ['Choose the AB 133 or the Non-AB 133 form.'];
    if (input.criteria) {
        try {
            if (ascmiFormFor(input.criteria) !== input.type)
                problems.push(input.type === 'ascmi_non_ab133' ? 'This member meets an AB 133 condition, so the AB 133 form (DHCS 0303) is the one to use.' : 'This member meets none of the AB 133 conditions, so the Non-AB 133 form (DHCS 0309) is the one to use.');
        }
        catch (error) {
            problems.push(error.message);
        }
    }
    const wanted = ascmiForms[input.type].permissions;
    const given = Object.keys(input.choices ?? {});
    for (const permission of wanted) {
        const answer = input.choices?.[permission];
        if (answer === undefined)
            problems.push(`Record the member’s answer for each permission on the form (missing: ${permission}).`);
        else if (!ascmiAnswers.includes(answer))
            problems.push(`Each permission is answered “Yes” or “No / Does not apply to me” (check ${permission}).`);
    }
    for (const permission of given)
        if (!wanted.includes(permission))
            problems.push(`${permission} is not on this form.`);
    if (!ascmiContactChoices.includes(input.contact_choice))
        problems.push('Record the member’s choice about text and phone contact.');
    else if (input.contact_choice !== 'No' && !String(input.contact_phone ?? '').replace(/\D/g, ''))
        problems.push('“Yes” to text or phone contact needs a phone number.');
    const signers = input.signers ?? [];
    if (!signers.length || signers.some((s) => !['member', 'representative'].includes(s)))
        problems.push('Record who signed: the member, the parent, guardian or legal representative, or both.');
    if (!input.determined_by)
        problems.push('Record the staff member who determined who signs.');
    if (!isDay(input.signed_on))
        problems.push('Enter the date signed.');
    if (input.date_of_birth && isDay(input.signed_on)) {
        const age = ageOn(input.date_of_birth, input.signed_on);
        if (age >= 18 && !signers.includes('member') && !input.legal_rep_authority)
            problems.push('An adult signs for themself unless a legal representative’s authority is on file.');
        if (age < 12 && input.choices?.SUD_PART2 === 'Yes' && !(signers.includes('member') && signers.includes('representative')))
            problems.push('For a child under 12, permission to share Part 2 substance use information needs both the child and the parent or guardian to sign.');
    }
    if (!['written', 'electronic', 'verbal'].includes(input.method))
        problems.push('Choose how the form was signed.');
    if (input.method === 'verbal') {
        if (!settings.verbalConsentAccepted)
            problems.push('A recorded verbal consent can be used only after the agency records that its plans accept it.');
        if (input.choices?.SUD_PART2 === 'Yes')
            problems.push('Permission to share Part 2 substance use information must be in writing.');
    }
    return [...new Set(problems)];
}
export const disclosureCategories = ['general_medical', 'health_insurance', 'mental_health', 'sud_part2', 'sud_other', 'housing', 'idd', 'hiv', 'genetic', 'criminal_legal', 'minor_consent_service', 'reproductive_health', 'gender_affirming_care'];
const ascmiPermissionFor = { sud_part2: 'SUD_PART2', housing: 'HOUSING', mental_health: 'MENTAL_HEALTH', idd: 'IDD', hiv: 'HIV', genetic: 'GENETIC' };
const carePurposes = ['treatment', 'payment', 'operations', 'care_coordination'];
/**
 * May this category of a member's information be shared with this recipient on this date?
 * Only the sharing date counts, not when the information was collected.
 */
export function mayShare(consents, request) {
    const { category, on } = request;
    const no = (reason, next = 'offer_consent') => ({ allowed: false, reason, basis: 'none', consent_id: null, next });
    // A release of information signed for this recipient and this kind of information.
    const release = consents.find((c) => c.type === 'release_of_information' && consentInEffect(c, on) && (c.categories ?? []).includes(category)
        && ((c.recipient_organization_id && c.recipient_organization_id === request.recipient_organization_id)
            || (c.recipient_name && request.recipient_name && c.recipient_name.trim().toLowerCase() === request.recipient_name.trim().toLowerCase())));
    if (release)
        return { allowed: true, reason: 'A signed release of information covers this recipient and this kind of information.', basis: 'release_of_information', consent_id: release.id ?? null, next: null };
    if (category === 'minor_consent_service')
        return no('This is a record of a service the minor consented to on their own. It is shared only with the minor’s own signed release. Ask the privacy officer.', 'privacy_review');
    if (category === 'reproductive_health' || category === 'gender_affirming_care') {
        return no(request.out_of_state ? 'This kind of record is not sent to a recipient outside California without the member’s own signed release. Ask the privacy officer.' : 'This kind of record needs the member’s own signed release for this recipient.', 'privacy_review');
    }
    const permission = ascmiPermissionFor[category];
    const needsPermission = permission !== undefined && !(category === 'housing' && request.housing_consent_required === false);
    if (!needsPermission) {
        if (request.purpose && !carePurposes.includes(request.purpose))
            return no('Sharing for this purpose needs a signed release of information for this recipient.');
        return { allowed: true, reason: 'This kind of information may be shared for treatment, payment, health care operations and care coordination without a separate consent.', basis: 'treatment_payment_operations', consent_id: null, next: null };
    }
    const ascmi = consents.filter((c) => isAscmi(c.type) && c.signed_on && c.signed_on <= on && !c.declined).sort((a, b) => (a.signed_on < b.signed_on ? 1 : -1))[0];
    if (!ascmi)
        return no('No signed consent (ASCMI form) is on file.');
    const status = consentStatus(ascmi, on, 0);
    if (status === 'superseded')
        return no('The consent on file was replaced. Check the newer form.');
    if (status === 'revoked')
        return no(`The member took back consent. It stopped applying on ${revocationEffective(ascmi.revocation_signed_on, ascmi.revocation_received_on)}.`);
    if (status === 'ended')
        return no(`The consent ended on ${ascmi.ended_on}${ascmi.ended_reason ? ` (${ascmi.ended_reason})` : ''}. A new form is needed.`);
    if (status === 'expired')
        return no(`The consent expired on ${ascmi.expires_on}. A new form is needed.`);
    const type = ascmi.type;
    const onForm = ascmiForms[type].permissions.includes(permission);
    if (!onForm) {
        // The AB 133 form lists only Part 2 and housing: the other kinds are covered for care coordination among Medi-Cal partners without extra consent.
        if (request.purpose && !carePurposes.includes(request.purpose))
            return no('Sharing for this purpose needs a signed release of information for this recipient.');
        return { allowed: true, reason: 'The member is covered by the AB 133 form, which allows this kind of information to be shared with Care Partners for care coordination without extra consent.', basis: 'ab133', consent_id: ascmi.id ?? null, next: null };
    }
    // The form lets partners share for care. A lawyer, an employer or a court needs a release of their own.
    if (request.purpose && !carePurposes.includes(request.purpose))
        return no('Sharing for this purpose needs a signed release of information for this recipient.');
    const answer = ascmi.choices?.[permission];
    if (answer !== 'Yes')
        return no(answer ? 'The member answered “No / Does not apply to me” for this kind of information.' : 'The form on file has no answer for this kind of information.');
    return { allowed: true, reason: `The member gave permission on the ${ascmiForms[type].number} form signed ${ascmi.signed_on}.`, basis: 'ascmi_permission', consent_id: ascmi.id ?? null, next: null };
}
// ---------------------------------------------------------------------------------------------
// Closed-loop referrals (DHCS statuses) and referral aging
// ---------------------------------------------------------------------------------------------
export const loopStatuses = ['pending', 'accepted', 'declined', 'outreach_initiated', 'loop_closed'];
export const loopClosureReasons = {
    '1': 'Services Received', '2': 'Service Provider Declined', '3': 'Unable to Reach Member', '4': 'Member No Longer Eligible for Services',
    '5': 'Member No Longer Needs Services or Declines Services', '6': 'Other', '7': 'Authorization Denied',
};
/** Checks a new status entry. `problems` stop the save; `warnings` are shown and the save goes ahead. */
export function loopEntryProblems(history, entry, facts) {
    const problems = [];
    const warnings = [];
    if (!loopStatuses.includes(entry.status))
        problems.push('Choose one of the five referral statuses.');
    if (!isDay(entry.on))
        problems.push('Enter the date of the status.');
    else {
        if (entry.on > facts.today)
            problems.push('The status date cannot be in the future.');
        const last = history.at(-1);
        if (last && entry.on < last.on)
            problems.push(`The status date cannot be earlier than the previous entry (${last.on}).`);
    }
    if (history.some((h) => h.status === 'loop_closed'))
        problems.push('This referral loop is closed. A new need is recorded as a new linked referral.');
    if (facts.plan_authorized && !facts.authorization_decision_on)
        problems.push('This service needs the plan’s authorization. Record the plan’s decision before recording a referral status.');
    if (entry.status === 'loop_closed') {
        if (!entry.closure_reason || !(entry.closure_reason in loopClosureReasons))
            problems.push('Choose the reason the referral loop closed.');
        else if (entry.closure_reason === '7' && !facts.plan_denied)
            problems.push('“Authorization Denied” can be used only when the plan’s denial is recorded.');
    }
    else if (entry.status === 'declined' && !entry.closure_reason)
        warnings.push('No reason was given for “Declined”. The state’s guidance asks for one.');
    return { problems, warnings };
}
export function referralAging(sentOn, lastStatusOn, today, staleDays = 31) {
    const ageDays = Math.max(0, daysBetween(sentOn, today));
    const daysSinceUpdate = Math.max(0, daysBetween(lastStatusOn ?? sentOn, today));
    const bucket = ageDays >= 90 ? '90_plus' : ageDays >= 60 ? '60_to_89' : ageDays >= 30 ? '30_to_59' : 'under_30';
    return { ageDays, bucket, stale: daysSinceUpdate > staleDays, daysSinceUpdate };
}
// ---------------------------------------------------------------------------------------------
// Health record
// ---------------------------------------------------------------------------------------------
/** Body mass index from pounds and inches, one decimal place. */
export function bmi(weightLb, heightIn) {
    if (!weightLb || !heightIn || weightLb <= 0 || heightIn <= 0)
        return null;
    return Math.round((weightLb / (heightIn * heightIn)) * 703 * 10) / 10;
}
/** Adult categories (age 20 and older). Children use growth charts, which are not built in. */
export function bmiCategory(value, age) {
    if (value === null)
        return null;
    if (age !== null && age !== undefined && age < 20)
        return 'Use a growth chart for this age';
    return value < 18.5 ? 'Underweight' : value < 25 ? 'Healthy weight' : value < 30 ? 'Overweight' : 'Obesity';
}
/** Follow-up after a discharge: due within the agency's number of days (default 7). */
export function transitionFollowUp(event, today, days = 7) {
    if (!event.discharge_date)
        return { due_on: null, status: 'not_discharged', days_left: null };
    const due = addDays(event.discharge_date, days);
    if (event.follow_up_done_on)
        return { due_on: due, status: event.follow_up_done_on <= due ? 'done_in_time' : 'done_late', days_left: null };
    return { due_on: due, status: today > due ? 'overdue' : 'due', days_left: daysBetween(today, due) };
}
// ---------------------------------------------------------------------------------------------
// Care plans
// ---------------------------------------------------------------------------------------------
/** DHCS care plan domains (scope CM-070): each has an entry or a recorded "no need identified". */
/** Areas that the state's list holds under another name: a goal about daily living is one for long-term services and supports. */
const HELD_BY = { functional: 'ltss', cognitive: 'dementia', income_benefits: 'community_social' };
export const planArea = (domain) => HELD_BY[String(domain)] ?? String(domain);
export const carePlanDomains = [
    ['physical_developmental', 'Physical and developmental health'], ['mental_health', 'Mental health'], ['dementia', 'Dementia'],
    ['substance_use', 'Substance use disorder'], ['ltss', 'Long-term services and supports'], ['oral_health', 'Oral health'],
    ['palliative', 'Palliative care'], ['community_social', 'Community-based and social services'], ['housing', 'Housing'],
];
const planFields = ['preferences', 'culture', 'graduation', 'strengths', 'barriers', 'member_words', 'summary', 'domains', 'review_cycle_months', 'start_date', 'participation_method', 'participants'];
const goalFields = ['domain', 'problem', 'goal', 'member_words', 'specific', 'measurable', 'achievable', 'relevant', 'time_bound', 'target_date', 'status', 'progress_pct', 'priority', 'strengths', 'barriers', 'objectives', 'core_services', 'owner_id', 'need_status', 'barrier_plans'];
const interventionFields = ['goal_lineage_id', 'description', 'responsible_type', 'responsible_user_id', 'responsible_name', 'service_type', 'frequency', 'duration', 'start_date', 'due_date', 'status'];
/** Nothing chosen is one thing, however it is stored. */
const filled = (v) => (v === '' || (Array.isArray(v) && !v.length) ? null : v);
const same = (x, y, a = filled(x), b = filled(y)) => JSON.stringify(canonical(a instanceof Date ? toDay(a) : a) ?? null) === JSON.stringify(canonical(b instanceof Date ? toDay(b) : b) ?? null);
function diffItems(before, after, fields, titleField) {
    const old = new Map(before.map((i) => [i.lineage_id, i]));
    const fresh = new Map(after.map((i) => [i.lineage_id, i]));
    return {
        added: after.filter((i) => !old.has(i.lineage_id)),
        removed: before.filter((i) => !fresh.has(i.lineage_id)),
        changed: after.flatMap((item) => {
            const prior = old.get(item.lineage_id);
            if (!prior)
                return [];
            const changes = fields.filter((f) => !same(prior[f], item[f])).map((f) => ({ field: f, from: prior[f] ?? null, to: item[f] ?? null }));
            return changes.length ? [{ lineage_id: item.lineage_id, title: String(item[titleField] ?? ''), changes }] : [];
        }),
    };
}
/** What changed between two versions of a care plan. Goals and actions are matched by their lineage id, which is kept from version to version. */
export function diffCarePlans(before, after) {
    const plan = planFields.filter((f) => !same(before.plan[f], after.plan[f])).map((f) => ({ field: f, from: before.plan[f] ?? null, to: after.plan[f] ?? null }));
    const goals = diffItems(before.goals, after.goals, goalFields, 'goal');
    const interventions = diffItems(before.interventions, after.interventions, interventionFields, 'description');
    const unchanged = !plan.length && [goals, interventions].every((d) => !d.added.length && !d.removed.length && !d.changed.length);
    return { plan, goals, interventions, unchanged };
}
/** What must be true before a care plan is sent for approval. */
/** `areas`: the program asks for every one of the state's areas (ECM); a plan of another program has goals only. */
/** Words that say an area has no need. That is an answer about the area, never a goal. "No longer needs a walker" is a goal. */
export const saysNoNeed = (text) => /^(there (is|are) )?(no|none)( (known|current|identified|unmet|additional|new)| [\p{L}-]+( [\p{L}-]+){0,3}?)? needs?( (was|were|is|are|has been|have been))?( (identified|found|reported|noted|known))?( (at this time|now|currently|today))?[.\s]*$|^(none|n\/a|not applicable|no goals?|no_need)[.\s]*$/iu.test(String(text ?? '').trim());
/** A goal named in a sentence: cut after a whole word. The page finds the goal again by this name. */
export const shortGoal = (goal) => { const g = String(goal ?? '').trim(); return g.length <= 60 ? g : `${g.slice(0, 60).replace(/\s+\S*$/, '')}…`; };
export function carePlanProblems(snapshot, areas = true) {
    const problems = [];
    if (!snapshot.goals.length)
        problems.push('Add at least one goal.');
    for (const goal of snapshot.goals) {
        const name = shortGoal(goal.goal) || 'A goal';
        if (!String(goal.goal ?? '').trim())
            problems.push('Every goal needs a goal statement.');
        if (areas && !(Array.isArray(goal.core_services) && goal.core_services.length) && !['met', 'discontinued'].includes(String(goal.status)))
            problems.push(`“${name}”: choose at least one ECM core service.`);
        if (!goal.domain)
            problems.push(`“${name}”: choose the area of need.`);
        if (!snapshot.interventions.some((i) => i.goal_lineage_id === goal.lineage_id) && !['met', 'discontinued'].includes(String(goal.status)))
            problems.push(`“${name}”: add at least one action.`);
    }
    const domains = (snapshot.plan.domains ?? {});
    const covered = new Set(snapshot.goals.map((g) => planArea(g.domain)));
    const missing = carePlanDomains.filter(([key]) => !covered.has(key) && domains[key] !== 'no_need').map(([, label]) => label);
    if (areas && missing.length)
        problems.push(`For each area, add a goal or record “No need identified”: ${missing.join(', ')}.`);
    return [...new Set(problems)];
}
const PLAIN = new Set(['a', 'an', 'the', 'and', 'or', 'to', 'of', 'in', 'on', 'at', 'for', 'with', 'by', 'from', 'be', 'is', 'are', 'their', 'his', 'her', 'its', 'that', 'this', 'have', 'has']);
const goalWords = (s) => new Set((s.toLowerCase().replace(/[’']/g, '').match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !PLAIN.has(w)).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w)));
/** Two wordings of one goal: only small words, punctuation or plurals differ. Any other word may change what the goal is. */
export const sameGoal = (a, b) => { const x = goalWords(a); const y = goalWords(b); return x.size === y.size && [...x].every((w) => y.has(w)); };
export const sharedWords = (a, b) => { const x = goalWords(a); const y = goalWords(b); return x.size ? [...x].filter((w) => y.has(w)).length / x.size : 0; };
export const clampPercent = (value) => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
