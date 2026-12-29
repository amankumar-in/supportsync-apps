// Clinical rules as plain functions, so they can be tested without a database: note signing,
// locking, late entry and co-signature; consent expiry, revocation and the may-share check;
// closed-loop referral statuses; care plan comparison; small health calculations.
import { usDays } from '../../lib/words.js';
import { OWN_SUD_CONSENT, rules as minorRules, SUD_HOLD_WORDS, underOwnAge, type SudHold } from '../documents/minor-rules.js';
import { createHash } from 'node:crypto';

// ---------------------------------------------------------------------------------------------
// Settings an agency can change (Setup). Values without a confirmed source are marked so.
// ---------------------------------------------------------------------------------------------

export interface ClinicalSettings {
  /** A note entered more than this many hours after the service is marked as a late entry. */
  noteLateEntryHours: number;
  /** Notes should be signed within this many hours of the service. */
  noteSignDueHours: number;
  /** Days a note may wait for a co-signature before the supervisor is reminded. Null: no reminders. */
  cosignDays: number | null;
  /** Signing a service note while the case has no active care plan. */
  signWithoutPlan: 'warn' | 'block' | 'off';
  /** Roles whose notes always wait for a supervisor's co-signature. */
  cosignRoles: string[];
  /** Note types that always need a co-signature, whoever writes them. */
  cosignNoteTypes: string[];
  /** Fields carried over when a note is copied forward from the previous one. */
  copyForwardFields: string[];
  /** Days after the service at which an unsigned note goes to the supervisor and is frozen. Null: never (CLIN-084). */
  noteFreezeDays: number | null;
  /** Start and end time are asked for on every contact (CLIN-021), and logged at all (CLIN-015). A note type rule can differ. */
  requireNoteTimes: boolean; logNoteTimes: boolean; /** Staff are offered a note template only after a named administrator approved its version. */ templatesNeedApproval: boolean;
  /** A note started from the chart or an appointment opens at once, without the start screen (CLIN-015). */
  skipNoteStartScreen: boolean;
  /** A risk level in a note at or above this opens an urgent task. Null: not set (CLIN-060). */
  riskTaskLevel: 'low' | 'moderate' | 'high' | 'imminent' | null;
  /** Co-signature set for one person by the agency, and who co-signs for them (CLIN-071). */
  cosignStaff: Record<string, { required: boolean; cosignerId: string | null }>;
  /** Minutes between saved draft versions while autosaving. */
  draftVersionMinutes: number;
  carePlanReviewMonths: number;
  /** Days before a care plan review is due on which the care manager is reminded, the earliest first. */
  carePlanReminderDays: number[];
  /** What the agency calls the levels of a care plan, and which of them it uses. */
  carePlanLevels: Record<PlanLevel, { label: string; shown: boolean }>;
  /** Who reviews what: the first line that fits the type and the program counts, else the author's supervisor. */
  reviewers: Array<{ type: string; program_id?: string | null; user_id?: string | null; role_id?: string | null }>;
  /** What a reviewer ticks before approving, by kind of review. */
  reviewChecklists: Record<string, string[]>;
  /** The Trainee role can be given to staff. Null: nobody decided; then it can where somebody already has it. */
  traineesOn: boolean | null;
  /** What staff in the Trainee role tell a member about their status, in the words of the agency's lawyer. Never written by the product. */
  traineeDisclosure: string;
  /** A care plan needs a signed assessment first (scope CM-070). */
  carePlanRequiresAssessment: boolean;
  consentReminderDays: number;
  /** The agency has recorded that its plans accept a recorded verbal consent. */
  /** Housing information needs the member's permission (depends on the local Continuum of Care privacy notice). */
  housingConsentRequired: boolean;
  /** Days after a hospital or emergency discharge by which a follow-up contact is due. */
  transitionFollowUpDays: number;
  /** Hours the owner has to acknowledge a transition before it goes to the backup and the supervisors. */
  transitionAckHours: number;
  /** The agency's own follow-up tasks per kind of transition. A kind with none here uses the built-in list. */
  transitionTasks?: Record<string, Array<{ subject: string; dueDays: number; priority?: 'normal' | 'high' }>>;
  /** An open referral with no update for more than this many days is flagged. */
  referralStaleDays: number;
  /** Default days until the first follow-up on a referral out. */
  referralFollowUpDays: number;
  /** The parts of the health record each program uses, by program. A program without a line uses all of them (CLIN-212). */
  healthSections: Record<string, string[]>;
  /** The agency's own normal ranges. Null: the shipped list with its sources (vital-ranges.ts). */
  vitalRanges: unknown[] | null;
  /** The plan has designated the agency in writing to use the DHCS screening tools for real referrals. */
  screeningDesignated: boolean;
  crisisProtocol: string; /** The agency's own crisis line, answered day and night. Null: none. */ crisisPhone: string | null; flagTaskRoles: Record<string, string>; under21AssessmentReminderDays: number | null; assessmentFormDeciderId: string | null; riskFormula: { inputs: Array<{ label: string; kind: 'ed_visits' | 'admissions' | 'flag' | 'answer'; match?: string | null; points: number }>; levels: Array<{ label: string; min: number }> } | null;
  reassessmentMonths: number | null;
  /** Consents and notices the agency collects from every member (besides the ASCMI form). */
  consentChecklist: string[];
  /** What members of one program, health plan or county are asked for besides. */
  consentRules: Array<{ types: string[]; program_id?: string | null; payer_id?: string | null; county?: string | null }>;
  /** Counties whose rule for housing information somebody checked, with where they read it. */
  housingCounties: Array<{ county: string; required: boolean; source: string }>;
}

export type PlanLevel = 'need' | 'goal' | 'objective' | 'action';
export const defaultClinicalSettings: ClinicalSettings = {
  noteLateEntryHours: 24, noteSignDueHours: 72, cosignDays: null, signWithoutPlan: 'warn', cosignRoles: ['trainee'], cosignNoteTypes: [],
  copyForwardFields: ['type', 'contact_method', 'place_of_service', 'site_id', 'participants', 'core_services', 'plan', 'service_code', 'modifiers', 'diagnosis_code', 'template_form_id'],
  healthSections: {}, vitalRanges: null, noteFreezeDays: null, templatesNeedApproval: false, requireNoteTimes: true, logNoteTimes: true, skipNoteStartScreen: false, riskTaskLevel: null, cosignStaff: {},
  draftVersionMinutes: 5, carePlanReviewMonths: 6, carePlanReminderDays: [30, 7], reviewers: [], reviewChecklists: {}, traineesOn: null, traineeDisclosure: '',
  carePlanLevels: { need: { label: 'Need', shown: true }, goal: { label: 'Goal', shown: true }, objective: { label: 'Objective', shown: true }, action: { label: 'Action', shown: true } }, carePlanRequiresAssessment: true, consentReminderDays: 30,
  housingConsentRequired: true, transitionFollowUpDays: 7, transitionAckHours: 24, transitionTasks: {}, referralStaleDays: 31, referralFollowUpDays: 14, screeningDesignated: false, reassessmentMonths: null, crisisProtocol: '', crisisPhone: null, flagTaskRoles: {}, under21AssessmentReminderDays: null, assessmentFormDeciderId: null, riskFormula: null,
  consentChecklist: ['privacy_notice', 'services', 'telehealth_video', 'telehealth_audio'], consentRules: [], housingCounties: [],
};

/** Where each default comes from. "confirmed: false" means the agency must set it; it is not a rule from a source. */
export const clinicalSettingInfo: Record<keyof ClinicalSettings, { label: string; confirmed: boolean; source: string }> = {
  noteLateEntryHours: { label: 'Hours after a service before a note counts as a late entry', confirmed: false, source: 'Agency policy. Not confirmed.' },
  signWithoutPlan: { label: 'Signing a service note without an active care plan', confirmed: false, source: 'Agency policy. SupportSync warns but never blocks saving.' },
  cosignDays: { label: 'Days a note may wait for a co-signature', confirmed: false, source: 'Agency policy. No standard was found.' },
  noteSignDueHours: { label: 'Hours after a service by which the note should be signed', confirmed: false, source: 'Agency policy. Not confirmed.' },
  noteFreezeDays: { label: 'Days after a service before an unsigned note is frozen', confirmed: false, source: 'Agency policy. Not confirmed. Freezing is never a signature.' },
  healthSections: { label: 'Parts of the health record by program', confirmed: false, source: 'Agency policy.' },
  vitalRanges: { label: 'Normal ranges of vital signs', confirmed: false, source: 'MedlinePlus (adults) and PALS 2015 (children to 15 years). A clinician of the agency confirms them.' },
  templatesNeedApproval: { label: 'Note templates need an administrator’s approval before staff use them', confirmed: false, source: 'Agency policy.' },
  requireNoteTimes: { label: 'Start and end time are required to sign', confirmed: false, source: 'Research default for units of time. Not confirmed with the plan.' },
  logNoteTimes: { label: 'Start and end time are logged', confirmed: false, source: 'Agency policy.' },
  skipNoteStartScreen: { label: 'Skip the start screen when the note type is known', confirmed: false, source: 'Agency policy.' },
  riskTaskLevel: { label: 'Risk level that opens an urgent task', confirmed: false, source: 'Agency policy. No level is set by the product.' },
  cosignStaff: { label: 'Co-signature by staff member', confirmed: false, source: 'Agency policy.' },
  cosignRoles: { label: 'Roles whose notes need a co-signature', confirmed: true, source: 'Every trainee note needs a co-signature. Your agency chooses for other roles.' },
  cosignNoteTypes: { label: 'Note types that always need a co-signature', confirmed: false, source: 'Agency policy.' },
  copyForwardFields: { label: 'What is carried over when a note is copied forward', confirmed: false, source: 'Agency policy. Narrative text is never carried over unless the agency adds it here.' },
  draftVersionMinutes: { label: 'Minutes between saved draft versions', confirmed: true, source: 'Product setting.' },
  carePlanReviewMonths: { label: 'Months between care plan reviews', confirmed: false, source: 'Agency policy. CenCal asks for the care plan again with each reauthorization; no fixed review interval is published.' },
  carePlanReminderDays: { label: 'Days before a care plan review on which staff are reminded', confirmed: false, source: 'Agency policy.' },
  carePlanLevels: { label: 'Names of the levels of a care plan', confirmed: true, source: 'The agency’s own words. A goal and its actions are always used.' },
  reviewers: { label: 'Who reviews what', confirmed: false, source: 'Agency policy. Unless set otherwise, the author’s supervisor reviews.' },
  reviewChecklists: { label: 'What a reviewer checks before approving', confirmed: false, source: 'Agency policy.' },
  traineesOn: { label: 'The Trainee role is in use', confirmed: false, source: 'Agency choice. Off until an administrator turns it on.' },
  traineeDisclosure: { label: 'What members are told about a trainee', confirmed: false, source: 'The agency’s lawyer. SupportSync ships no wording.' },
  carePlanRequiresAssessment: { label: 'A care plan needs a signed assessment before approval', confirmed: true, source: 'Product scope CM-070.' },
  consentReminderDays: { label: 'Days before a consent ends to remind staff', confirmed: true, source: '30 days before the one-year expiry or the 18th birthday.' },
  housingConsentRequired: { label: 'Housing information needs the member’s permission', confirmed: false, source: 'Depends on the local Continuum of Care privacy notice. On until verified.' },
  transitionFollowUpDays: { label: 'Days after discharge by which a follow-up contact is due', confirmed: false, source: 'Common quality measure window (7 days). Agency setting; no plan rule on file.' },
  transitionAckHours: { label: 'Hours to acknowledge a transition before it is escalated', confirmed: false, source: 'Agency setting. Not a plan or state deadline.' },
  transitionTasks: { label: 'Follow-up tasks made for each kind of transition', confirmed: false, source: 'The agency’s own template. A transition type with no tasks of its own uses the built-in list.' },
  referralStaleDays: { label: 'Days without an update before a referral is flagged', confirmed: true, source: '31 days.' },
  referralFollowUpDays: { label: 'Default days until the first follow-up on a referral', confirmed: false, source: 'Agency policy.' },
  screeningDesignated: { label: 'The plan designated the agency in writing to use the DHCS screening tools', confirmed: false, source: 'APL 25-010 requires “designated MCP staff”. Until the designation is recorded, screening runs in practice mode, marked NOT FOR REFERRAL.' },
  crisisProtocol: { label: 'The agency’s crisis protocol, shown when a screening stops for an emergency', confirmed: false, source: 'The agency’s own protocol. DHCS 8765: handle according to existing emergency or crisis protocols.' },
  crisisPhone: { label: 'The agency’s own crisis line', confirmed: false, source: 'Agency choice. Shown to a member who may be in danger, beside 911 and 988.' },
  flagTaskRoles: { label: 'Role that gets the urgent task for a flagged answer, by tool', confirmed: false, source: 'Agency choice. Without one, the tool’s own assignment is used.' },
  under21AssessmentReminderDays: { label: 'Reminder after the authorization decision for a member under 21 (days)', confirmed: false, source: 'Agency choice. The plan has published no due date; this is never shown as a deadline.' },
  assessmentFormDeciderId: { label: 'Who decides the assessment form when a member turns 21', confirmed: false, source: 'Agency choice. If none is set, the supervisor is asked.' },
  riskFormula: { label: 'The formula for the risk level', confirmed: false, source: 'The agency’s own. SupportSync ships none and computes nothing until one is written.' },
  consentChecklist: { label: 'Consents and notices collected from every member', confirmed: false, source: 'Agency policy. A declined optional item is recorded and blocks nothing.' },
  consentRules: { label: 'Consents asked for by program, health plan or county', confirmed: false, source: 'Agency policy and the plan’s contract. Without a line, every member gets the same list.' },
  housingCounties: { label: 'Housing information, county by county', confirmed: false, source: 'The local Continuum of Care privacy notice. A county without a line needs the member’s permission, unless the general answer says otherwise.' },
  reassessmentMonths: { label: 'Months until a reassessment reminder (empty for none)', confirmed: false, source: 'ECM doesn’t require an annual reassessment. Your agency chooses reminders.' },
};

export function resolveClinicalSettings(agencySettings: Record<string, unknown> | null | undefined): ClinicalSettings {
  const stored = (agencySettings?.clinical ?? {}) as Partial<ClinicalSettings>;
  const out = { ...defaultClinicalSettings } as Record<string, unknown>;
  for (const key of Object.keys(defaultClinicalSettings)) {
    const value = (stored as Record<string, unknown>)[key];
    if (value !== undefined) out[key] = value;
  }
  return out as unknown as ClinicalSettings;
}

// ---------------------------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------------------------

export const isDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.slice(0, 10)) && !Number.isNaN(Date.parse(`${value.slice(0, 10)}T00:00:00Z`));
/** Database dates may arrive as Date objects; this gives YYYY-MM-DD either way. */
export function toDay(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  const text = String(value).slice(0, 10);
  return isDay(text) ? text : null;
}
export function addDays(day: string, days: number): string {
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
/** Adds months, keeping the day where the month has it (31 Jan + 1 month = 28 or 29 Feb). */
export function addMonths(day: string, months: number): string {
  const y = Number(day.slice(0, 4)); const m = Number(day.slice(5, 7)) - 1 + months; const d = Number(day.slice(8, 10));
  const year = y + Math.floor(m / 12); const month = ((m % 12) + 12) % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
export const addYears = (day: string, years: number) => addMonths(day, years * 12);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
export function ageOn(dob: string, on: string): number {
  let years = Number(on.slice(0, 4)) - Number(dob.slice(0, 4));
  if (on.slice(5, 10) < dob.slice(5, 10)) years--;
  return years;
}
/** Today's date in a time zone. */
export { dayIn } from '../../lib/agency-date.js';
/** The moment (UTC) of a local date and time in a time zone. */
export function zonedTime(day: string, time: string, timezone: string): Date {
  const [h = 0, m = 0] = time.split(':').map(Number);
  const guess = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), h, m);
  const offsetAt = (ms: number) => {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms));
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - ms;
  };
  const first = guess - offsetAt(guess);
  return new Date(guess - offsetAt(first));
}

// ---------------------------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------------------------

export interface NoteTiming { service_date: string; start_time?: string | null; end_time?: string | null }

/** When the service ended (or started, or the end of the service day when no time was recorded). */
export function serviceMoment(note: NoteTiming, timezone: string): Date {
  const time = (note.end_time ?? note.start_time ?? '23:59').slice(0, 5);
  return zonedTime(note.service_date.slice(0, 10), time, timezone);
}

/** A note is a late entry when it was entered more than the agency's number of hours after the service. */
export function lateEntry(note: NoteTiming, enteredAt: Date, timezone: string, thresholdHours: number): { late: boolean; hoursAfter: number } {
  const hoursAfter = (enteredAt.getTime() - serviceMoment(note, timezone).getTime()) / 3_600_000;
  return { late: hoursAfter > thresholdHours, hoursAfter: Math.round(hoursAfter * 10) / 10 };
}

export function signDueAt(note: NoteTiming, timezone: string, dueHours: number): Date {
  return new Date(serviceMoment(note, timezone).getTime() + dueHours * 3_600_000);
}

export type AgingBucket = 'not_due' | 'due_soon' | 'overdue' | 'overdue_7_days' | 'overdue_30_days';
/** Where an unsigned note stands against its signing deadline. */
export function noteAging(dueAt: Date, at: Date): { bucket: AgingBucket; hoursLeft: number; daysOverdue: number } {
  const hoursLeft = (dueAt.getTime() - at.getTime()) / 3_600_000;
  const daysOverdue = hoursLeft < 0 ? Math.floor(-hoursLeft / 24) : 0;
  const bucket: AgingBucket = hoursLeft > 24 ? 'not_due' : hoursLeft >= 0 ? 'due_soon' : daysOverdue >= 30 ? 'overdue_30_days' : daysOverdue >= 7 ? 'overdue_7_days' : 'overdue';
  return { bucket, hoursLeft: Math.round(hoursLeft * 10) / 10, daysOverdue };
}

/** The parts of a note that the signature covers. */
export const signedNoteFields = [
  'member_id', 'episode_id', 'program_id', 'type', 'service_date', 'start_time', 'end_time', 'duration_minutes', 'contact_method', 'place_of_service',
  'site_id', 'participants', 'core_services', 'narrative', 'member_response', 'plan', 'billable', 'service_code', 'modifiers', 'units', 'diagnosis_code',
  'encounter_status', 'template_form_id', 'template_version', 'content', 'shared_section', 'goal_links', 'group_session_id', 'copied_from_note_id', 'next_steps', 'attached', 'interventions', 'responses', 'funding_source_id', 'mobile_team',
] as const;
/** Added later: left out of the hash while they are empty, so that notes signed before keep their hash. */
const LATER = new Set<string>(['next_steps', 'attached', 'interventions', 'responses', 'funding_source_id', 'mobile_team']);

function canonical(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value as object).sort().map((k) => [k, canonical((value as Record<string, unknown>)[k])]));
  if (value === undefined || value === '') return null;
  return value;
}
/** Stable SHA-256 of any content: the same content always gives the same hash, whatever the key order. */
export const hashOf = (content: unknown): string => createHash('sha256').update(JSON.stringify(canonical(content))).digest('hex');

/** Hash of exactly what was signed. If the stored note ever differs from this, it was changed after signing. */
export function noteContentHash(note: Record<string, unknown>): string {
  const content: Record<string, unknown> = {};
  for (const key of signedNoteFields) {
    let value = note[key]; if (LATER.has(key) && (value === null || value === undefined || value === '' || value === false || (Array.isArray(value) && !value.length))) continue;
    if (key === 'service_date') value = toDay(value);
    if ((key === 'start_time' || key === 'end_time') && typeof value === 'string') value = value.slice(0, 5);
    if ((key === 'duration_minutes' || key === 'units' || key === 'template_version') && value !== null && value !== undefined && value !== '') value = Number(value);
    content[key] = value ?? null;
  }
  return hashOf(content);
}

export interface CosignDecision { required: boolean; reason: string | null }
/** Whether a note must wait for a supervisor's co-signature. */
export function cosignRequirement(input: { roleKey: string; /** The standard role it was made from. */ roleKind?: string | null; noteType: string | null; personFlag?: boolean; requested?: boolean }, settings: Pick<ClinicalSettings, 'cosignRoles' | 'cosignNoteTypes'>): CosignDecision {
  // A trainee's note always waits, whatever the agency set for other roles.
  if (input.roleKey === 'trainee' || input.roleKind === 'trainee' || settings.cosignRoles.includes(input.roleKey)) return { required: true, reason: 'Notes written in this role need a supervisor’s co-signature.' };
  if (input.personFlag) return { required: true, reason: 'This person’s notes need a supervisor’s co-signature.' };
  if (input.noteType && settings.cosignNoteTypes.includes(input.noteType)) return { required: true, reason: 'This type of note needs a co-signature.' };
  if (input.requested) return { required: true, reason: 'The author asked for a co-signature.' };
  return { required: false, reason: null };
}

export const noteIsLocked = (status: unknown) => ['pending_cosign', 'signed', 'amended'].includes(String(status));

/** Three asterisks in a text phrase are a place the writer still has to fill in. */
export const BLANK = '***';
const blanksIn = (texts: unknown[]): boolean => texts.some((t) => typeof t === 'string' && t.includes(BLANK));

/** What must be true before a note can be signed. Returns plain-language problems; empty means ready. */
export function signingProblems(note: Record<string, unknown>, options: { requireNarrative?: boolean; billableAttempt?: boolean } = {}): string[] {
  const problems: string[] = [];
  if (note.status && note.status !== 'draft') problems.push('This note is already signed.');
  if (!note.member_id) problems.push('Choose the member.');
  if (!note.type) problems.push('Choose the type of note.');
  if (!toDay(note.service_date)) problems.push('Enter the date of service.');
  if (!note.contact_method) problems.push('Contact method is required.');
  if (blanksIn([note.narrative, note.member_response, note.plan, note.shared_section, ...Object.values((note.content ?? {}) as object)])) problems.push('Fill in or delete every *** in the text.');
  const hasText = [note.narrative, note.shared_section].some((v) => typeof v === 'string' && v.trim() !== '') || (note.content && typeof note.content === 'object' && Object.values(note.content as object).some((v) => v !== null && v !== '' && !(Array.isArray(v) && !v.length)));
  if (options.requireNarrative !== false && !hasText) problems.push('Write what happened before signing.');
  // Place of service 02 and 10 mean telehealth (outside or in the member's home); they cannot describe an in-person contact.
  if (note.contact_method === 'in_person' && ['02', '10'].includes(String(note.place_of_service ?? ''))) problems.push('The contact was in person, but the place of service is telehealth (02 or 10). Change one of them.');
  const status = String(note.encounter_status ?? 'completed');
  // A contact that took place took time. The end is after the start, and a service that is billed says how long it was.
  const start = String(note.start_time ?? '').slice(0, 5); const end = String(note.end_time ?? '').slice(0, 5); const minutes = Number(note.duration_minutes ?? 0);
  if (status === 'completed' && start && end && start === end) problems.push('The start and end time are the same. Enter when the contact ended.');
  else if (status === 'completed' && note.duration_minutes !== null && note.duration_minutes !== undefined && note.duration_minutes !== '' && minutes <= 0) problems.push('The contact has 0 minutes. Enter the start and end time, or the minutes.');
  else if (status === 'completed' && note.billable === true && !(minutes > 0) && !(start && end)) problems.push('A billable service needs a time. Enter start and end times, or minutes.');
  // An outreach attempt that reached no one is still a billable service (DHCS pays for ECM outreach attempts, successful or not).
  const attemptOk = status === 'attempted' && (options.billableAttempt ?? note.type === 'outreach');
  if (status !== 'completed' && note.billable === true && !attemptOk) problems.push(status === 'attempted' ? 'A contact attempt that reached no one is billable only as an outreach attempt. Use an outreach note, or clear “Billable”.' : 'A visit that did not happen cannot be billed. Clear “Billable” or change the outcome.');
  return problems;
}

export interface Amendment { id: string; kind: 'amendment' | 'addendum'; at: string; by: string; by_name: string; credentials: string | null; reason: string; text: string; hash: string }
/** Builds the amendment that is appended to a signed note. The signed text itself is never changed. */
export function buildAmendment(note: Record<string, unknown>, input: { kind?: 'amendment' | 'addendum'; reason: string; text: string }, by: { id: string; name: string; credentials: string | null }, at: Date, id: string): Amendment[] {
  if (!['signed', 'amended'].includes(String(note.status))) throw new Error(note.status === 'pending_cosign' ? 'This note is waiting for a co-signature. It can be amended after it is co-signed or returned.' : 'Only a signed note can be amended. Edit the draft instead.');
  const reason = input.reason.trim(); const text = input.text.trim();
  if (reason.length < 3) throw new Error('Give the reason for the amendment.');
  if (text.length < 1) throw new Error('Write the amendment.');
  const existing = Array.isArray(note.amendments) ? (note.amendments as Amendment[]) : [];
  const entry = { id, kind: input.kind ?? 'amendment', at: at.toISOString(), by: by.id, by_name: by.name, credentials: by.credentials, reason, text };
  return [...existing, { ...entry, hash: hashOf({ ...entry, previous: existing.at(-1)?.hash ?? note.content_hash ?? null }) }];
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
export interface TimeBlock { id?: string; service_date: string; start_time?: string | null; end_time?: string | null; duration_minutes?: number | null }
/** True when two services on the same day overlap in time. Blocks without a start time cannot be compared. */
export function timesOverlap(a: TimeBlock, b: TimeBlock): boolean {
  if (toDay(a.service_date) !== toDay(b.service_date) || !a.start_time || !b.start_time) return false;
  const range = (x: TimeBlock) => { const start = minutesOf(x.start_time!); const end = x.end_time ? minutesOf(x.end_time) : start + Number(x.duration_minutes ?? 0); return [start, end] as const; };
  const [s1, e1] = range(a); const [s2, e2] = range(b);
  if (e1 <= s1 || e2 <= s2) return false;
  return s1 < e2 && s2 < e1;
}

/** Values for a new note copied forward from an earlier one, and the list of what was copied (shown on the note). */
export function copyForward(previous: Record<string, unknown>, fields: string[]): { values: Record<string, unknown>; copied: string[] } {
  const never = new Set(['status', 'signed_at', 'signed_by', 'signer_name', 'signature_credentials', 'content_hash', 'cosigner_id', 'cosigned_at', 'amendments', 'service_date', 'start_time', 'end_time', 'duration_minutes', 'service_line_id', 'entered_late_at', 'number', 'id']);
  const values: Record<string, unknown> = {}; const copied: string[] = [];
  for (const field of fields) {
    if (never.has(field)) continue;
    const value = previous[field];
    if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) continue;
    values[field] = value; copied.push(field);
  }
  return { values, copied };
}

// ---------------------------------------------------------------------------------------------
// Consent (ASCMI and the agency's own consents)
// ---------------------------------------------------------------------------------------------

export const ascmiForms = {
  ascmi_ab133: { number: 'DHCS 0303', edition: 'Revised 08/2025, Version 2.0', permissions: ['SUD_PART2', 'HOUSING'] },
  ascmi_non_ab133: { number: 'DHCS 0309', edition: 'New 08/2025, Version 2.0', permissions: ['SUD_PART2', 'HOUSING', 'MENTAL_HEALTH', 'IDD', 'HIV', 'GENETIC'] },
} as const;
export const ascmiRevocationForm = { number: 'DHCS 0310', edition: 'New 08/2025' } as const;
/** From this day the state's form is the release that is offered first (DHCS). */
export const ASCMI_DEFAULT_FROM = '2027-01-01';
export type AscmiType = keyof typeof ascmiForms;
export const isAscmi = (type: unknown): type is AscmiType => type === 'ascmi_ab133' || type === 'ascmi_non_ab133';

/** The "Your Consent" sentences exactly as printed on the forms. */
export const ascmiPermissionText: Record<string, string> = {
  SUD_PART2: 'I give permission for my substance use disorder treatment providers to share my past, present, and future substance use disorder information, including information that is protected by Part 2.',
  HOUSING: 'I give my permission for my local housing provider to share personal information about me related to housing including my housing status, history, and supports with its Homeless Management Information System and other Care Partners, such as my health care provider.',
  MENTAL_HEALTH: 'I give permission for my Care Partners to share my mental health information.',
  IDD: 'I give permission for my Care Partners to share my intellectual and developmental disability information.',
  HIV: 'I give permission for my Care Partners to share my HIV test results.',
  GENETIC: 'I give permission for my Care Partners to share my genetic test results.',
};
export const ascmiAnswers = ['Yes', 'No / Does not apply to me'] as const;
export const ascmiContactChoices = ['Text and phone call', 'Text only', 'Phone call only', 'No'] as const;

/** Which ASCMI form applies. Staff must answer all three questions; nothing is inferred. */
export function ascmiFormFor(criteria: { managed_care?: unknown; bh_services?: unknown; ji_prerelease?: unknown }): AscmiType {
  const values = [criteria.managed_care, criteria.bh_services, criteria.ji_prerelease];
  if (values.some((v) => typeof v !== 'boolean')) throw new Error('Answer all three questions (Yes or No) before choosing the form.');
  return values.some(Boolean) ? 'ascmi_ab133' : 'ascmi_non_ab133';
}

export interface ConsentFacts {
  id?: string; type: string; signed_on?: string | null; expires_on?: string | null; declined?: boolean | null;
  choices?: Record<string, string> | null; signers?: string[] | null;
  revocation_signed_on?: string | null; revocation_received_on?: string | null;
  superseded_on?: string | null; ended_on?: string | null; ended_reason?: string | null;
  recipient_name?: string | null; recipient_organization_id?: string | null; categories?: string[] | null;
  /** Why its permission for substance use information is not in force (minor-rules.ts). */ sud_hold?: SudHold | null;
}

/**
 * When a consent ends. ASCMI: one year from the date signed (29 Feb gives 28 Feb), and earlier if the member
 * turns 18 or guardianship changes. Other consents: the date given, or none.
 */
export function consentExpiry(input: { type: string; signed_on: string; date_of_birth?: string | null; guardianship_changed_on?: string | null; expires_on?: string | null }): string | null {
  if (!isAscmi(input.type)) return input.expires_on ?? null;
  let expiry = addYears(input.signed_on, 1);
  if (input.date_of_birth && ageOn(input.date_of_birth, input.signed_on) < minorRules.adultAge) {
    const eighteenth = addYears(input.date_of_birth, minorRules.adultAge);
    if (eighteenth < expiry) expiry = eighteenth;
  }
  if (input.guardianship_changed_on && input.guardianship_changed_on >= input.signed_on && input.guardianship_changed_on < expiry) expiry = input.guardianship_changed_on;
  return expiry;
}

/** A revocation applies from the later of the date it was signed and the date the agency received it. */
export function revocationEffective(signedOn?: string | null, receivedOn?: string | null): string | null {
  if (!signedOn || !receivedOn) return null;
  return signedOn > receivedOn ? signedOn : receivedOn;
}

export type ConsentStatus = 'not_signed' | 'declined' | 'active' | 'expiring' | 'expired' | 'revoked' | 'superseded' | 'ended';
/** Status on a given day. Sharing is refused on and after the expiry date. */
export function consentStatus(consent: ConsentFacts, today: string, expiringDays = 30): ConsentStatus {
  if (consent.declined) return 'declined';
  if (!consent.signed_on || consent.signed_on > today) return 'not_signed';
  if (consent.superseded_on && consent.superseded_on <= today) return 'superseded';
  const revoked = revocationEffective(consent.revocation_signed_on, consent.revocation_received_on);
  if (revoked && revoked <= today) return 'revoked';
  if (consent.ended_on && consent.ended_on <= today) return 'ended';
  if (consent.expires_on && consent.expires_on <= today) return 'expired';
  if (consent.expires_on && daysBetween(today, consent.expires_on) <= expiringDays) return 'expiring';
  return 'active';
}
export const consentInEffect = (consent: ConsentFacts, on: string) => ['active', 'expiring'].includes(consentStatus(consent, on));

export interface AscmiInput {
  type: string; choices: Record<string, string>; contact_choice: string; contact_phone?: string | null;
  signers: string[]; determined_by?: string | null; method: string; signed_on: string; date_of_birth?: string | null;
  /** A child under the age of own consent gets substance use treatment (staff’s answer). */ sud_treatment?: boolean | null; minor_consent?: boolean;
  legal_rep_authority?: boolean; criteria?: { managed_care?: unknown; bh_services?: unknown; ji_prerelease?: unknown };
}
/** Checks an ASCMI record against the form's own rules. Returns plain-language problems; empty means it can be saved. */
export function ascmiProblems(input: AscmiInput, /** Whether the member's health plan takes a recorded verbal consent (consents/verbal.ts). */ plan: { verbalConsentAccepted: boolean }): string[] {
  const problems: string[] = [];
  if (!isAscmi(input.type)) return ['Choose the AB 133 or the Non-AB 133 form.'];
  if (input.criteria) {
    try { if (ascmiFormFor(input.criteria) !== input.type) problems.push(input.type === 'ascmi_non_ab133' ? 'This member meets an AB 133 condition, so the AB 133 form (DHCS 0303) is the one to use.' : 'This member meets none of the AB 133 conditions, so the Non-AB 133 form (DHCS 0309) is the one to use.'); }
    catch (error) { problems.push((error as Error).message); }
  }
  const wanted: readonly string[] = ascmiForms[input.type].permissions;
  const given = Object.keys(input.choices ?? {});
  for (const permission of wanted) {
    const answer = input.choices?.[permission];
    if (answer === undefined) problems.push(`Record the member’s answer for each permission on the form (missing: ${permission}).`);
    else if (!(ascmiAnswers as readonly string[]).includes(answer)) problems.push(`Each permission is answered “Yes” or “No / Does not apply to me” (check ${permission}).`);
  }
  for (const permission of given) if (!wanted.includes(permission)) problems.push(`${permission} is not on this form.`);
  if (!(ascmiContactChoices as readonly string[]).includes(input.contact_choice)) problems.push('Record the member’s choice about text and phone contact.');
  else if (input.contact_choice !== 'No' && !String(input.contact_phone ?? '').replace(/\D/g, '')) problems.push('“Yes” to text or phone contact needs a phone number.');
  const signers = input.signers ?? [];
  if (!signers.length || signers.some((s) => !['member', 'representative'].includes(s))) problems.push('Record who signed: the member, the parent, guardian or legal representative, or both.');
  if (!input.determined_by) problems.push('Record the staff member who determined who signs.');
  if (!isDay(input.signed_on)) problems.push('Enter the date signed.');
  if (input.date_of_birth && isDay(input.signed_on)) {
    const age = ageOn(input.date_of_birth, input.signed_on);
    if (age >= minorRules.adultAge && !signers.includes('member') && !input.legal_rep_authority) problems.push('An adult signs for themself unless a legal representative’s authority is on file.');
    // A young child signs only beside the parent, and only when in substance use treatment (minor-rules.ts).
    if (underOwnAge(age) && !input.minor_consent) {
      if (!signers.includes('representative')) problems.push('The parent or guardian signs for a child this young.');
      else if (input.sud_treatment === false && signers.includes('member')) problems.push('A child this young does not sign. The parent or guardian signs.');
    }
  }
  if (!['written', 'electronic', 'verbal'].includes(input.method)) problems.push('Choose how the form was signed.');
  if (input.method === 'verbal') {
    if (!plan.verbalConsentAccepted) problems.push('A recorded verbal consent can be used only when the member’s health plan has recorded that it accepts it.');
    if (input.choices?.SUD_PART2 === 'Yes') problems.push('Permission to share Part 2 substance use information must be in writing.');
  }
  return [...new Set(problems)];
}

export const disclosureCategories = ['general_medical', 'health_insurance', 'mental_health', 'sud_part2', 'sud_other', 'housing', 'idd', 'hiv', 'genetic', 'criminal_legal', 'minor_consent_service', 'reproductive_health', 'gender_affirming_care'] as const;
export type DisclosureCategory = (typeof disclosureCategories)[number];
const ascmiPermissionFor: Partial<Record<DisclosureCategory, string>> = { sud_part2: 'SUD_PART2', housing: 'HOUSING', mental_health: 'MENTAL_HEALTH', idd: 'IDD', hiv: 'HIV', genetic: 'GENETIC' };
const carePurposes = ['treatment', 'payment', 'operations', 'care_coordination'];

export interface ShareDecision {
  allowed: boolean;
  /** Plain-language reason shown to staff and stored in the disclosure log. */
  reason: string;
  basis: 'ascmi_permission' | 'ab133' | 'treatment_payment_operations' | 'release_of_information' | 'none';
  consent_id: string | null;
  /** What staff can do next when the answer is no. */
  next: 'offer_consent' | 'privacy_review' | 'limited' | null;
  /** The member’s own limit that decides or that is set aside for an emergency (modules/compliance/limits.ts). */
  limit_id?: string;
}

/**
 * May this category of a member's information be shared with this recipient on this date?
 * Only the sharing date counts, not when the information was collected.
 */
export function mayShare(consents: ConsentFacts[], request: {
  category: DisclosureCategory; on: string; purpose?: string; recipient_organization_id?: string | null; recipient_name?: string | null;
  out_of_state?: boolean; housing_consent_required?: boolean;
}): ShareDecision {
  const { category, on } = request;
  const no = (reason: string, next: ShareDecision['next'] = 'offer_consent'): ShareDecision => ({ allowed: false, reason, basis: 'none', consent_id: null, next });

  // A release of information signed for this recipient and this kind of information.
  const release = consents.find((c) => c.type === 'release_of_information' && consentInEffect(c, on) && (c.categories ?? []).includes(category) && !(category === 'sud_part2' && c.sud_hold)
    && ((c.recipient_organization_id && c.recipient_organization_id === request.recipient_organization_id)
      || (c.recipient_name && request.recipient_name && c.recipient_name.trim().toLowerCase() === request.recipient_name.trim().toLowerCase())));
  const heldBack = category === 'sud_part2' ? consents.find((c) => c.type === 'release_of_information' && c.sud_hold && consentInEffect(c, on) && (c.categories ?? []).includes(category)) : undefined;
  if (release) return { allowed: true, reason: 'A signed release of information covers this recipient and this kind of information.', basis: 'release_of_information', consent_id: release.id ?? null, next: null };

  if (category === 'minor_consent_service') return no('The minor consented to this service on their own, so it can be shared only with the minor’s signed release. Ask the privacy officer.', 'privacy_review');
  if (category === 'reproductive_health' || category === 'gender_affirming_care') {
    return no(request.out_of_state ? 'This record can’t be sent outside California without the member’s signed release. Ask the privacy officer.' : 'This kind of record needs the member’s own signed release for this recipient.', 'privacy_review');
  }

  const permission = ascmiPermissionFor[category];
  const needsPermission = permission !== undefined && !(category === 'housing' && request.housing_consent_required === false);
  if (!needsPermission) {
    if (request.purpose && !carePurposes.includes(request.purpose)) return no('Sharing for this purpose needs a signed release of information for this recipient.');
    return { allowed: true, reason: 'This kind of information may be shared for treatment, payment, health care operations and care coordination without a separate consent.', basis: 'treatment_payment_operations', consent_id: null, next: null };
  }

  const ascmi = consents.filter((c) => isAscmi(c.type) && c.signed_on && c.signed_on <= on && !c.declined).sort((a, b) => (a.signed_on! < b.signed_on! ? 1 : -1))[0];
  // Substance use information of a member who permits it on a paper of their own: that paper decides, unless a later form that
  // counts for it (signed as an adult) has replaced it. The parent's form decides the rest (minor-rules.ts).
  const own = category === 'sud_part2' ? consents.filter((c) => c.type === OWN_SUD_CONSENT && c.signed_on && c.signed_on <= on && !c.declined).sort((a, b) => (a.signed_on! < b.signed_on! ? 1 : -1))[0] : undefined;
  if (own && (!ascmi || ascmi.sud_hold || own.signed_on! >= ascmi.signed_on!)) {
    if (!consentInEffect(own, on)) return no(consentStatus(own, on, 0) === 'revoked' ? 'The member took back their own permission.' : 'The member’s permission has ended. A new one is needed.');
    if (own.choices?.SUD_PART2 !== 'Yes') return no('The member answered “No / Does not apply to me” for this kind of information.');
    if (request.purpose && !carePurposes.includes(request.purpose)) return no('Sharing for this purpose needs a signed release of information for this recipient.');
    return { allowed: true, reason: `The member gave their own permission, signed ${usDays(own.signed_on ?? '')}.`, basis: 'ascmi_permission', consent_id: own.id ?? null, next: null };
  }
  if (!ascmi) return no(heldBack ? SUD_HOLD_WORDS[heldBack.sud_hold!] : 'No signed consent (ASCMI form) is on file.', heldBack ? 'privacy_review' : 'offer_consent');
  const status = consentStatus(ascmi, on, 0);
  if (status === 'superseded') return no('The consent on file was replaced. Check the newer form.');
  if (status === 'revoked') return no(`The member took back consent. It stopped applying on ${usDays(String(revocationEffective(ascmi.revocation_signed_on, ascmi.revocation_received_on)))}.`);
  if (status === 'ended') return no(`The consent ended on ${usDays(ascmi.ended_on ?? '')}${ascmi.ended_reason ? ` (${ascmi.ended_reason})` : ''}. A new form is needed.`);
  if (status === 'expired') return no(`The consent expired on ${usDays(ascmi.expires_on ?? '')}. A new form is needed.`);
  const type = ascmi.type as AscmiType;
  const onForm = (ascmiForms[type].permissions as readonly string[]).includes(permission);
  if (!onForm) {
    // The AB 133 form lists only Part 2 and housing: the other kinds are covered for care coordination among Medi-Cal partners without extra consent.
    if (request.purpose && !carePurposes.includes(request.purpose)) return no('Sharing for this purpose needs a signed release of information for this recipient.');
    return { allowed: true, reason: 'The member is covered by the AB 133 form, which allows this kind of information to be shared with Care Partners for care coordination without extra consent.', basis: 'ab133', consent_id: ascmi.id ?? null, next: null };
  }
  // The form lets partners share for care. A lawyer, an employer or a court needs a release of their own.
  if (request.purpose && !carePurposes.includes(request.purpose)) return no('Sharing for this purpose needs a signed release of information for this recipient.');
  const answer = ascmi.choices?.[permission];
  if (answer !== 'Yes') return no(answer ? 'The member answered “No / Does not apply to me” for this kind of information.' : 'The form on file has no answer for this kind of information.');
  if (permission === 'SUD_PART2' && ascmi.sud_hold) return no(SUD_HOLD_WORDS[ascmi.sud_hold], 'privacy_review');
  return { allowed: true, reason: `The member gave permission on the ${ascmiForms[type].number} form signed ${usDays(ascmi.signed_on ?? '')}.`, basis: 'ascmi_permission', consent_id: ascmi.id ?? null, next: null };
}

// ---------------------------------------------------------------------------------------------
// Closed-loop referrals (DHCS statuses) and referral aging
// ---------------------------------------------------------------------------------------------

export const loopStatuses = ['pending', 'accepted', 'declined', 'outreach_initiated', 'loop_closed'] as const;
export type LoopStatus = (typeof loopStatuses)[number];
export const loopClosureReasons: Record<string, string> = {
  '1': 'Services Received', '2': 'Service Provider Declined', '3': 'Unable to Reach Member', '4': 'Member No Longer Eligible for Services',
  '5': 'Member No Longer Needs Services or Declines Services', '6': 'Other', '7': 'Authorization Denied',
};
export interface LoopEntry { status: LoopStatus; on: string; by: string; by_name: string; closure_reason?: string | null; note?: string | null; recorded_at: string }

/** Checks a new status entry. `problems` stop the save; `warnings` are shown and the save goes ahead. */
export function loopEntryProblems(history: LoopEntry[], entry: { status: string; on: string; closure_reason?: string | null }, facts: { today: string; plan_authorized: boolean; authorization_decision_on?: string | null; plan_denied?: boolean }): { problems: string[]; warnings: string[] } {
  const problems: string[] = []; const warnings: string[] = [];
  if (!(loopStatuses as readonly string[]).includes(entry.status)) problems.push('Choose one of the five referral statuses.');
  if (!isDay(entry.on)) problems.push('Enter the date of the status.');
  else {
    if (entry.on > facts.today) problems.push('The status date cannot be in the future.');
    const last = history.at(-1);
    if (last && entry.on < last.on) problems.push(`The status date cannot be earlier than the previous entry (${usDays(last.on)}).`);
  }
  if (history.some((h) => h.status === 'loop_closed')) problems.push('This referral loop is closed. Record a new linked referral for a new need.');
  if (facts.plan_authorized && !facts.authorization_decision_on) problems.push('This service needs the plan’s authorization. Record the plan’s decision before recording a referral status.');
  if (entry.status === 'loop_closed') {
    if (!entry.closure_reason || !(entry.closure_reason in loopClosureReasons)) problems.push('Choose the reason the referral loop closed.');
    else if (entry.closure_reason === '7' && !facts.plan_denied) problems.push('“Authorization Denied” can be used only when the plan’s denial is recorded.');
  } else if (entry.status === 'declined' && !entry.closure_reason) warnings.push('No reason was given for “Declined”. The state’s guidance asks for one.');
  return { problems, warnings };
}

export type ReferralAge = 'under_30' | '30_to_59' | '60_to_89' | '90_plus';
export function referralAging(sentOn: string, lastStatusOn: string | null, today: string, staleDays = 31): { ageDays: number; bucket: ReferralAge; stale: boolean; daysSinceUpdate: number } {
  const ageDays = Math.max(0, daysBetween(sentOn, today));
  const daysSinceUpdate = Math.max(0, daysBetween(lastStatusOn ?? sentOn, today));
  const bucket: ReferralAge = ageDays >= 90 ? '90_plus' : ageDays >= 60 ? '60_to_89' : ageDays >= 30 ? '30_to_59' : 'under_30';
  return { ageDays, bucket, stale: daysSinceUpdate > staleDays, daysSinceUpdate };
}

// ---------------------------------------------------------------------------------------------
// Health record
// ---------------------------------------------------------------------------------------------

/** Body mass index from pounds and inches, one decimal place. */
export function bmi(weightLb: number | null | undefined, heightIn: number | null | undefined): number | null {
  if (!weightLb || !heightIn || weightLb <= 0 || heightIn <= 0) return null;
  return Math.round((weightLb / (heightIn * heightIn)) * 703 * 10) / 10;
}
/** Adult categories (age 20 and older). Children use growth charts, which are not built in. */
export function bmiCategory(value: number | null, age?: number | null): string | null {
  if (value === null) return null;
  if (age !== null && age !== undefined && age < 20) return 'Use a growth chart for this age';
  return value < 18.5 ? 'Underweight' : value < 25 ? 'Healthy weight' : value < 30 ? 'Overweight' : 'Obesity';
}

export type FollowUpStatus = 'not_discharged' | 'done_in_time' | 'done_late' | 'due' | 'overdue';
/** Follow-up after a discharge: due within the agency's number of days (default 7). */
export function transitionFollowUp(event: { discharge_date?: string | null; follow_up_done_on?: string | null }, today: string, days = 7): { due_on: string | null; status: FollowUpStatus; days_left: number | null } {
  if (!event.discharge_date) return { due_on: null, status: 'not_discharged', days_left: null };
  const due = addDays(event.discharge_date, days);
  if (event.follow_up_done_on) return { due_on: due, status: event.follow_up_done_on <= due ? 'done_in_time' : 'done_late', days_left: null };
  return { due_on: due, status: today > due ? 'overdue' : 'due', days_left: daysBetween(today, due) };
}

// ---------------------------------------------------------------------------------------------
// Care plans
// ---------------------------------------------------------------------------------------------

/** DHCS care plan domains (scope CM-070): each has an entry or a recorded "no need identified". */
/** Areas that the state's list holds under another name: a goal about daily living is one for long-term services and supports. */
const HELD_BY: Record<string, string> = { functional: 'ltss', cognitive: 'dementia', income_benefits: 'community_social', food: 'community_social', transportation: 'community_social', legal: 'community_social', social_supports: 'community_social', caregiver: 'community_social', medications: 'physical_developmental', safety: 'mental_health' };
export const planArea = (domain: unknown): string => HELD_BY[String(domain)] ?? String(domain);
export const carePlanDomains = [
  ['physical_developmental', 'Physical and developmental health'], ['mental_health', 'Mental health'], ['dementia', 'Dementia'],
  ['substance_use', 'Substance use disorder'], ['ltss', 'Long-term services and supports'], ['oral_health', 'Oral health'],
  ['palliative', 'Palliative care'], ['community_social', 'Community-based and social services'], ['housing', 'Housing'],
] as const;

export interface PlanItem { lineage_id: string; [key: string]: unknown }
export interface PlanSnapshot { plan: Record<string, unknown>; goals: PlanItem[]; interventions: PlanItem[]; team?: PlanItem[] }
export interface PlanDiff {
  plan: Array<{ field: string; from: unknown; to: unknown }>;
  goals: { added: PlanItem[]; removed: PlanItem[]; changed: Array<{ lineage_id: string; title: string; changes: Array<{ field: string; from: unknown; to: unknown }> }> };
  interventions: { added: PlanItem[]; removed: PlanItem[]; changed: Array<{ lineage_id: string; title: string; changes: Array<{ field: string; from: unknown; to: unknown }> }> };
  unchanged: boolean;
}
const planFields = ['preferences', 'culture', 'graduation', 'strengths', 'barriers', 'member_words', 'summary', 'domains', 'review_cycle_months', 'start_date', 'participation_method', 'participants'];
const goalFields = ['domain', 'problem', 'goal', 'member_words', 'specific', 'measurable', 'achievable', 'relevant', 'time_bound', 'target_date', 'status', 'progress_pct', 'priority', 'strengths', 'barriers', 'objectives', 'core_services', 'owner_id', 'need_status', 'barrier_plans'];
const interventionFields = ['goal_lineage_id', 'description', 'responsible_type', 'responsible_user_id', 'responsible_name', 'service_type', 'frequency', 'duration', 'start_date', 'due_date', 'status'];
/** Nothing chosen is one thing, however it is stored. */
const filled = (v: unknown) => (v === '' || (Array.isArray(v) && !v.length) ? null : v);
const same = (x: unknown, y: unknown, a = filled(x), b = filled(y)) => JSON.stringify(canonical(a instanceof Date ? toDay(a) : a) ?? null) === JSON.stringify(canonical(b instanceof Date ? toDay(b) : b) ?? null);

function diffItems(before: PlanItem[], after: PlanItem[], fields: string[], titleField: string) {
  const old = new Map(before.map((i) => [i.lineage_id, i]));
  const fresh = new Map(after.map((i) => [i.lineage_id, i]));
  return {
    added: after.filter((i) => !old.has(i.lineage_id)),
    removed: before.filter((i) => !fresh.has(i.lineage_id)),
    changed: after.flatMap((item) => {
      const prior = old.get(item.lineage_id);
      if (!prior) return [];
      const changes = fields.filter((f) => !same(prior[f], item[f])).map((f) => ({ field: f, from: prior[f] ?? null, to: item[f] ?? null }));
      return changes.length ? [{ lineage_id: item.lineage_id, title: String(item[titleField] ?? ''), changes }] : [];
    }),
  };
}
/** What changed between two versions of a care plan. Goals and actions are matched by their lineage id, which is kept from version to version. */
export function diffCarePlans(before: PlanSnapshot, after: PlanSnapshot): PlanDiff {
  const plan = planFields.filter((f) => !same(before.plan[f], after.plan[f])).map((f) => ({ field: f, from: before.plan[f] ?? null, to: after.plan[f] ?? null }));
  const goals = diffItems(before.goals, after.goals, goalFields, 'goal');
  const interventions = diffItems(before.interventions, after.interventions, interventionFields, 'description');
  const unchanged = !plan.length && [goals, interventions].every((d) => !d.added.length && !d.removed.length && !d.changed.length);
  return { plan, goals, interventions, unchanged };
}

/** What must be true before a care plan is sent for approval. */
/** `areas`: the program asks for every one of the state's areas (ECM); a plan of another program has goals only. */
/** Words that say an area has no need. That is an answer about the area, never a goal. "No longer needs a walker" is a goal. */
export const saysNoNeed = (text: unknown): boolean => /^(there (is|are) )?(no|none)( (known|current|identified|unmet|additional|new)| [\p{L}-]+( [\p{L}-]+){0,3}?)? needs?( (was|were|is|are|has been|have been))?( (identified|found|reported|noted|known))?( (at this time|now|currently|today))?[.\s]*$|^(none|n\/a|not applicable|no goals?|no_need)[.\s]*$/iu.test(String(text ?? '').trim());
/** The mark on an area with a need that the member puts off: it stays on the plan without a goal, so that it is not lost. */
export const NOT_NOW = 'later';
/** A goal named in a sentence: cut after a whole word. The page finds the goal again by this name. */
export const shortGoal = (goal: unknown): string => { const g = String(goal ?? '').trim(); return g.length <= 60 ? g : `${g.slice(0, 60).replace(/\s+\S*$/, '')}…`; };
export function carePlanProblems(snapshot: PlanSnapshot, areas = true): string[] {
  const problems: string[] = [];
  if (!snapshot.goals.length) problems.push('Add at least one goal.');
  for (const goal of snapshot.goals) {
    const name = shortGoal(goal.goal) || 'A goal';
    if (!String(goal.goal ?? '').trim()) problems.push('Every goal needs a goal statement.');
    if (areas && !(Array.isArray(goal.core_services) && goal.core_services.length) && !['met', 'discontinued'].includes(String(goal.status))) problems.push(`“${name}”: choose at least one ECM core service.`);
    if (goal.target_date && snapshot.plan.start_date && !['met', 'discontinued'].includes(String(goal.status)) && toDay(goal.target_date)! < toDay(snapshot.plan.start_date)!) problems.push(`“${name}”: its target date is before the plan starts.`);
    if (!goal.domain) problems.push(`“${name}”: choose the area of need.`);
    if (!snapshot.interventions.some((i) => i.goal_lineage_id === goal.lineage_id) && !['met', 'discontinued'].includes(String(goal.status))) problems.push(`“${name}”: add at least one action.`);
  }
  const domains = (snapshot.plan.domains ?? {}) as Record<string, string>;
  const covered = new Set(snapshot.goals.map((g) => planArea(g.domain)));
  const missing = carePlanDomains.filter(([key]) => !covered.has(key) && domains[key] !== 'no_need' && domains[key] !== NOT_NOW).map(([, label]) => label);
  if (areas && missing.length) problems.push(`For each area, add a goal or record “No need identified”: ${missing.join(', ')}.`);
  return [...new Set(problems)];
}

const PLAIN = new Set(['a', 'an', 'the', 'and', 'or', 'to', 'of', 'in', 'on', 'at', 'for', 'with', 'by', 'from', 'be', 'is', 'are', 'their', 'his', 'her', 'its', 'that', 'this', 'have', 'has']);
const goalWords = (s: string): Set<string> => new Set((s.toLowerCase().replace(/[’']/g, '').match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !PLAIN.has(w)).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w)));
/** Two wordings of one goal: only small words, punctuation or plurals differ. Any other word may change what the goal is. */
export const sameGoal = (a: string, b: string): boolean => { const x = goalWords(a); const y = goalWords(b); return x.size === y.size && [...x].every((w) => y.has(w)); };
export const sharedWords = (a: string, b: string): number => { const x = goalWords(a); const y = goalWords(b); return x.size ? [...x].filter((w) => y.has(w)).length / x.size : 0; };

export const clampPercent = (value: unknown): number => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
