// The agency's own eligibility rules, saved by an administrator.
import { assertOurs } from '../../platform/ours.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { invalidateAgencySetup } from '../../platform/engine.js';
import { ALWAYS } from './reviews.js';
import { EVERY } from './schedules.js';
import { eligibilitySettings } from './service.js';

defineAction({
  name: 'save_eligibility_settings', title: 'Save eligibility settings', effect: 'change', permission: ['setup.agency'], description: 'Sets how long a check counts, which checks run by themselves, what is asked, and who gets the follow-up task.',
  input: z.object({
    recheck_days: z.number({ error: 'Days are required.' }).int().min(1).max(365).optional().describe('Coverage not checked within this many days counts as not verified.'), monthly_recheck: z.boolean().optional().describe('Check every active member at the start of each month.'),
    answer_hours: z.number().int().min(1).max(240).optional().describe('Hours a batch file may wait for its answer before billing is told.'), appointment_days: z.number().int().min(1).max(14).nullable().optional().describe('Check members this many days before an appointment, every morning. Null: never.'), service_types: z.array(z.string().regex(/^[A-Z0-9]{1,2}$/)).min(1, 'Choose at least one service type.').max(10).optional().describe('Service type codes asked about when nobody chooses, for example 30.'),
    fallback_assignee_id: z.string().max(80).nullable().optional().describe('Who gets the follow-up task when a member has no care manager. Null: the person who ran the check.'),
    quiet_kinds: z.array(z.string().max(40)).max(20).optional().describe('Kinds of coverage change that should not ask anyone for a decision. Loss of coverage and a change of plan always do.'), aging_days: z.number().int().min(1).max(30).optional().describe('Days a coverage change may stay open before the backup and the supervisor are told.'),
    duplicate_minutes: z.number().int().min(0).max(240).optional().describe('The same question within this many minutes shows the answer that is there. 0: never.'), timeout_seconds: z.number().int().min(5).max(60).optional().describe('Seconds to wait for a payer.'),
    monthly_day: z.number().int().min(1).max(28).optional().describe('Day of the month of the monthly run.'), run_hour: z.number().int().min(0).max(23).optional().describe('Hour at which automatic runs start, in the agency’s time zone.'), fresh_days: z.number().int().min(1).max(31).optional().describe('A run skips a member who was answered for the same month within this many days.'),
    per_minute: z.number().int().min(1).max(600).optional().describe('Most checks sent to one payer per minute.'), ask_from: z.number().int().min(0).max(23).nullable().optional().describe('First hour in which a run may ask payers. Null: any hour.'), ask_to: z.number().int().min(1).max(24).nullable().optional().describe('Hour at which a run stops asking payers. Null: any hour.'),
    recheck_rules: z.array(z.object({
      id: z.string().max(60).describe('Identifier of the rule.'), payer_id: z.string({ error: 'Payer is required.' }).uuid('Choose a payer.').describe('Payer the rule is for.'), program_id: z.string().uuid().nullable().optional().describe('Program, or empty for every member of the payer.'),
      every: z.enum(EVERY, { error: 'How often is required.' }).describe('How often members are asked about. "none" sets only how long a check counts.'), day: z.number().int().min(0).max(28).nullable().optional().describe('Weekly: 0 is Sunday. Monthly: day of the month.'),
      days_before: z.number().int().min(1).max(14).nullable().optional().describe('Business days before a visit.'), hour: z.number().int().min(0).max(23).describe('Hour it starts, in the agency’s time zone.'), interval_days: z.number().int().min(1).max(365).nullable().optional().describe('Days a check counts for these members.'), on: z.boolean().describe('Off keeps the rule without running it.'),
    })).max(50).optional().describe('Re-check rules per payer and program.'),
    not_eligible_report: z.string().max(500).nullable().optional().describe('What must be reported to the plan when a referral is closed because the member is not eligible. Empty: not confirmed.'),
    medicare_number_lookup: z.boolean().optional().describe('Permitted staff may look up a Medicare number by name, date of birth and Social Security number.'),
    notify_ids: z.array(z.string().max(80)).max(20).optional().describe('People who also hear of a loss of coverage or a change of plan.'),
  }),
  run: async (ctx, i) => {
    if (i.quiet_kinds?.some((k) => ALWAYS.includes(k))) throw fieldError('quiet_kinds', 'Lost coverage, plan changes, and conflicting payer responses always require review.');
    if (i.fallback_assignee_id && !(await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agency.id, i.fallback_assignee_id])).length) throw fieldError('fallback_assignee_id', 'Choose a staff member.');
    for (const [field, kind, ids] of [['notify_ids', 'user', i.notify_ids], ['recheck_rules', 'payer', i.recheck_rules?.map((r) => r.payer_id)], ['recheck_rules', 'program', i.recheck_rules?.map((r) => r.program_id)]] as const) await assertOurs(ctx.agency.id, field, kind, ids);
    const before = ((ctx.agency.settings ?? {}) as Record<string, any>).eligibility ?? {};
    const keys: Record<string, string> = { recheck_days: 'recheckDays', answer_hours: 'answerHours', medicare_number_lookup: 'medicareNumberLookup', monthly_recheck: 'monthlyRecheck', appointment_days: 'appointmentDays', service_types: 'defaultServiceTypes', fallback_assignee_id: 'fallbackAssigneeId', quiet_kinds: 'quietKinds', aging_days: 'agingDays', duplicate_minutes: 'duplicateMinutes', timeout_seconds: 'timeoutSeconds', monthly_day: 'monthlyDay', run_hour: 'runHour', fresh_days: 'freshDays', per_minute: 'perMinute', ask_from: 'askFrom', ask_to: 'askTo', not_eligible_report: 'notEligibleReport', notify_ids: 'notifyIds' };
    const rules = i.recheck_rules?.map((r) => ({ id: r.id, payerId: r.payer_id, programId: r.program_id ?? null, every: r.every, day: r.day ?? null, daysBefore: r.days_before ?? null, hour: r.hour, intervalDays: r.interval_days ?? null, on: r.on }));
    const next = { ...before, ...(rules ? { recheckRules: rules } : {}), ...Object.fromEntries(Object.entries(i).filter(([k, v]) => v !== undefined && k !== 'recheck_rules').map(([k, v]) => [keys[k]!, v])),
      // Who turned the automatic runs on or changed them: a scheduled check names this person.
      ...(i.monthly_recheck !== undefined || i.appointment_days !== undefined || i.run_hour !== undefined || i.monthly_day !== undefined || (rules && JSON.stringify(rules) !== JSON.stringify(before.recheckRules ?? [])) ? { scheduleApprovedBy: ctx.user.name } : {}) };
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{eligibility}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]);
    ctx.agency.settings = { ...ctx.agency.settings, eligibility: next }; invalidateAgencySetup(ctx.agency.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: 'Changed eligibility settings', changes: { eligibility: { from: before, to: next } }, ip: ctx.ip });
    return { settings: eligibilitySettings(ctx) };
  },
});
