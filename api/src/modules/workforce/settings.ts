// The agency's own workforce settings (kept in agency.settings.workforce). Every lead time and rule here is
// the agency's choice. Values proposed from research carry "confirmed: false" until a named person confirms
// them with the source they relied on; nothing here is presented as a legal requirement.
import { dayIn } from '../../lib/agency-date.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import type { CredentialRule } from './logic.js';

export const SUPERVISOR_SEES = ['training', 'credentials', 'time_off', 'personal_contact', 'emergency_contacts'] as const;
export type SupervisorSees = (typeof SUPERVISOR_SEES)[number];
/** The profile fields an agency can require for clinical or non-clinical staff. */
export const REQUIRABLE = ['legal_name', 'job_title', 'department', 'site_id', 'supervisor_id', 'employment_type', 'start_date', 'credential_suffix', 'npi', 'taxonomy_code', 'languages', 'specialties', 'populations', 'work_phone', 'work_email', 'caseload_capacity'] as const;

export interface Confirmation { by: string; byName: string; at: string; source: string }

export interface WorkforceSettings {
  /** Days before a credential expires when reminders go out. Research default, not confirmed. */
  reminderDays: number[];
  /** What an expired essential credential does, per credential type. Anything not listed only warns. */
  credentialRules: Record<string, CredentialRule>;
  /** Days before a training is due when the learner is reminded. Research default, not confirmed. */
  trainingReminderDays: number[];
  /** Days before a trainee's placement ends when the trainee, supervisor and agency admins are warned. Research default, not confirmed. */
  placementReminderDays: number[];
  /** Days an uploaded certificate that waits for verification keeps access open. Research default, not confirmed. */
  pendingCertificateGraceDays: number;
  /** Days between CAQH profile attestations. No value is assumed until the agency enters one. */
  caqhAttestationDays: number | null;
  /** Months between recredentialing reviews. */
  recredentialMonths: number | null;
  /** Days between exclusion checks, and which lists the agency checks. */
  screeningEveryDays: number;
  screeningLists: string[];
  /** Which hour categories count as supervision, and the agency's own weekly figures (informational). */
  supervisionCategories: string[];
  minSupervisionHoursPerWeek: number | null;
  maxWorkHoursPerWeek: number | null;
  /** Weekly figures for one supervisee type, where they differ from the agency's own. */
  supervisionRules: Record<string, { min: number | null; max: number | null }>;
  /** Whether the licensing law counts the agency as an exempt setting. Unknown until somebody says so. */
  supervisionSetting: 'exempt' | 'non_exempt' | null;
  /** Which procedure codes a license level may deliver. A level that is not listed has no limit. */
  scope: Record<string, string[]>;
  timeOffNeedsApproval: boolean;
  /** Fields of the staff profile that must be filled, per staff classification. */
  requiredByType: Record<string, string[]>;
  /** What a supervisor reads about the people they supervise, beside name, title and work contact. */
  supervisorSees: SupervisorSees[];
  /** Clearance to work with members (clearance.ts): whether it is enforced, which roles need it, and what each missing item does. */
  clearance?: { on?: boolean; roles?: string[]; modes?: Record<string, 'block' | 'warn' | 'off'> };
  /** Which settings a named person has confirmed, and against what source. */
  confirmations: Record<string, Confirmation>;
}

export const DEFAULT_WORKFORCE_SETTINGS: WorkforceSettings = {
  reminderDays: [90, 60, 30, 7], credentialRules: {}, trainingReminderDays: [30, 14, 7, 1], placementReminderDays: [30, 14, 3], pendingCertificateGraceDays: 14,
  caqhAttestationDays: null, recredentialMonths: 36, screeningEveryDays: 30, screeningLists: ['oig_leie', 'sam', 'medi_cal_suspended'],
  supervisionCategories: ['individual_supervision', 'group_supervision'], minSupervisionHoursPerWeek: null, maxWorkHoursPerWeek: null, supervisionRules: {}, supervisionSetting: null, scope: {}, timeOffNeedsApproval: true, requiredByType: {}, supervisorSees: ['training', 'credentials', 'time_off'], confirmations: {},
};

/** Settings whose values came from research or are proposals: each shows "not confirmed" until confirmed. */
export const CONFIRMABLE: Record<string, string> = {
  reminderDays: 'Credential reminder lead times', trainingReminderDays: 'Training reminder lead times', placementReminderDays: 'Placement end warning lead times', pendingCertificateGraceDays: 'Days a certificate waiting for verification keeps access open',
  caqhAttestationDays: 'Days between CAQH attestations', recredentialMonths: 'Months between recredentialing reviews', screeningEveryDays: 'Days between exclusion checks',
  supervisionHours: 'Weekly supervision figures', credentialRules: 'What an expired credential blocks',
};

export function workforceSettings(agency: Pick<AgencyRow, 'settings'>): WorkforceSettings {
  const saved = ((agency.settings ?? {}) as Record<string, unknown>).workforce as Partial<WorkforceSettings> | undefined;
  return { ...DEFAULT_WORKFORCE_SETTINGS, ...(saved ?? {}), confirmations: { ...(saved?.confirmations ?? {}) } };
}

/** Whether supervisors of this agency read one part of their staff's record. */
export const supervisorReads = (agency: Pick<AgencyRow, 'settings'>, part: SupervisorSees): boolean => workforceSettings(agency).supervisorSees.includes(part);

export async function loadWorkforceSettings(agencyId: string): Promise<WorkforceSettings & { timezone: string }> {
  const [row] = await query<{ settings: Record<string, unknown>; timezone: string }>(`select settings, timezone from agency where id = $1`, [agencyId]);
  return { ...workforceSettings({ settings: row?.settings ?? {} }), timezone: row?.timezone ?? 'America/Los_Angeles' };
}

export async function saveWorkforceSettings(agencyId: string, patch: Partial<WorkforceSettings>): Promise<void> {
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{workforce}', coalesce(settings->'workforce', '{}'::jsonb) || $2::jsonb), updated_at = $3 where id = $1`, [agencyId, JSON.stringify(patch), now()]);
}

export const todayIn = dayIn;
