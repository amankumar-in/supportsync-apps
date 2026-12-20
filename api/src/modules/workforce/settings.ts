// The agency's own workforce settings (kept in agency.settings.workforce). Every lead time and rule here is
// the agency's choice. Values proposed from research carry "confirmed: false" until a named person confirms
// them with the source they relied on; nothing here is presented as a legal requirement.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import type { CredentialRule } from './logic.js';

export interface Confirmation { by: string; byName: string; at: string; source: string }

export interface WorkforceSettings {
  /** Days before a credential expires when reminders go out. Research default, not confirmed. */
  reminderDays: number[];
  /** What an expired essential credential does, per credential type. Anything not listed only warns. */
  credentialRules: Record<string, CredentialRule>;
  /** Days before a training is due when the learner is reminded. Research default, not confirmed. */
  trainingReminderDays: number[];
  /** Days an uploaded certificate that waits for verification keeps access open. Research default, not confirmed. */
  pendingCertificateGraceDays: number;
  /** When on, other modules are told to refuse member work until gate-blocking trainings are complete. */
  trainingGateOn: boolean;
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
  timeOffNeedsApproval: boolean;
  /** Which settings a named person has confirmed, and against what source. */
  confirmations: Record<string, Confirmation>;
}

export const DEFAULT_WORKFORCE_SETTINGS: WorkforceSettings = {
  reminderDays: [90, 60, 30], credentialRules: {}, trainingReminderDays: [30, 14, 7, 1], pendingCertificateGraceDays: 14, trainingGateOn: false,
  caqhAttestationDays: null, recredentialMonths: 36, screeningEveryDays: 30, screeningLists: ['oig_leie', 'sam', 'medi_cal_suspended'],
  supervisionCategories: ['individual_supervision', 'group_supervision'], minSupervisionHoursPerWeek: null, maxWorkHoursPerWeek: null, timeOffNeedsApproval: true, confirmations: {},
};

/** Settings whose values came from research or are proposals: each shows "not confirmed" until confirmed. */
export const CONFIRMABLE: Record<string, string> = {
  reminderDays: 'Credential reminder lead times', trainingReminderDays: 'Training reminder lead times', pendingCertificateGraceDays: 'Days a certificate waiting for verification keeps access open',
  caqhAttestationDays: 'Days between CAQH attestations', recredentialMonths: 'Months between recredentialing reviews', screeningEveryDays: 'Days between exclusion checks',
  supervisionHours: 'Weekly supervision figures', credentialRules: 'What an expired credential blocks',
};

export function workforceSettings(agency: Pick<AgencyRow, 'settings'>): WorkforceSettings {
  const saved = ((agency.settings ?? {}) as Record<string, unknown>).workforce as Partial<WorkforceSettings> | undefined;
  return { ...DEFAULT_WORKFORCE_SETTINGS, ...(saved ?? {}), confirmations: { ...(saved?.confirmations ?? {}) } };
}

export async function loadWorkforceSettings(agencyId: string): Promise<WorkforceSettings & { timezone: string }> {
  const [row] = await query<{ settings: Record<string, unknown>; timezone: string }>(`select settings, timezone from agency where id = $1`, [agencyId]);
  return { ...workforceSettings({ settings: row?.settings ?? {} }), timezone: row?.timezone ?? 'America/Los_Angeles' };
}

export async function saveWorkforceSettings(agencyId: string, patch: Partial<WorkforceSettings>): Promise<void> {
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{workforce}', coalesce(settings->'workforce', '{}'::jsonb) || $2::jsonb), updated_at = $3 where id = $1`, [agencyId, JSON.stringify(patch), now()]);
}

export function todayIn(timezone: string, at: Date = now()): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at); } catch { return at.toISOString().slice(0, 10); }
}
