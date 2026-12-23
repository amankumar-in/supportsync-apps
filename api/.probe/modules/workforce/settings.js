// The agency's own workforce settings (kept in agency.settings.workforce). Every lead time and rule here is
// the agency's choice. Values proposed from research carry "confirmed: false" until a named person confirms
// them with the source they relied on; nothing here is presented as a legal requirement.
import { dayIn } from '../../lib/agency-date.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
export const DEFAULT_WORKFORCE_SETTINGS = {
    reminderDays: [90, 60, 30], credentialRules: {}, trainingReminderDays: [30, 14, 7, 1], pendingCertificateGraceDays: 14, trainingGateOn: false,
    caqhAttestationDays: null, recredentialMonths: 36, screeningEveryDays: 30, screeningLists: ['oig_leie', 'sam', 'medi_cal_suspended'],
    supervisionCategories: ['individual_supervision', 'group_supervision'], minSupervisionHoursPerWeek: null, maxWorkHoursPerWeek: null, timeOffNeedsApproval: true, confirmations: {},
};
/** Settings whose values came from research or are proposals: each shows "not confirmed" until confirmed. */
export const CONFIRMABLE = {
    reminderDays: 'Credential reminder lead times', trainingReminderDays: 'Training reminder lead times', pendingCertificateGraceDays: 'Days a certificate waiting for verification keeps access open',
    caqhAttestationDays: 'Days between CAQH attestations', recredentialMonths: 'Months between recredentialing reviews', screeningEveryDays: 'Days between exclusion checks',
    supervisionHours: 'Weekly supervision figures', credentialRules: 'What an expired credential blocks',
};
export function workforceSettings(agency) {
    const saved = (agency.settings ?? {}).workforce;
    return { ...DEFAULT_WORKFORCE_SETTINGS, ...(saved ?? {}), confirmations: { ...(saved?.confirmations ?? {}) } };
}
export async function loadWorkforceSettings(agencyId) {
    const [row] = await query(`select settings, timezone from agency where id = $1`, [agencyId]);
    return { ...workforceSettings({ settings: row?.settings ?? {} }), timezone: row?.timezone ?? 'America/Los_Angeles' };
}
export async function saveWorkforceSettings(agencyId, patch) {
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{workforce}', coalesce(settings->'workforce', '{}'::jsonb) || $2::jsonb), updated_at = $3 where id = $1`, [agencyId, JSON.stringify(patch), now()]);
}
export const todayIn = dayIn;
