// Who confirms a clinical setting, and who did. A value without a confirmed source says "Not confirmed" until the named person confirms it with the
// source they read; a changed value is unconfirmed again (CLIN-286). What differs by health plan is confirmed on the program's Rules tab instead.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { agencyToday } from '../../lib/agency-date.js';
import { closeTask, createTask, settingsOf } from './common.js';
import { clinicalSettingInfo, defaultClinicalSettings, type ClinicalSettings } from './rules.js';

type Key = keyof ClinicalSettings;
interface Mark { by: string; by_name: string; on: string; source: string }
interface Marks { confirmed?: Record<string, Mark>; who?: Record<string, string> }
const marksOf = (ctx: Ctx): Marks => (ctx.agency.settings.clinical_marks ?? {}) as Marks;
const save = (ctx: Ctx, marks: Marks) => query(`update agency set settings = jsonb_set(settings, '{clinical_marks}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(marks), now()]);
/** Settings that are the agency's own choice of words or people have nothing to confirm. */
const FREE = new Set<Key>(['reviewers', 'reviewChecklists', 'cosignStaff', 'healthSections', 'carePlanLevels', 'flagTaskRoles', 'transitionTasks', 'copyForwardFields', 'draftVersionMinutes', 'skipNoteStartScreen', 'templatesNeedApproval', 'traineesOn', 'cosignRoles', 'cosignNoteTypes']);
export const KEYS = (Object.keys(clinicalSettingInfo) as Key[]).filter((k) => !FREE.has(k));

const UNIT: Partial<Record<Key, string>> = { noteLateEntryHours: 'hour', noteSignDueHours: 'hour', cosignDays: 'day', noteFreezeDays: 'day', carePlanReviewMonths: 'month', consentReminderDays: 'day', transitionFollowUpDays: 'day', transitionAckHours: 'hour', referralStaleDays: 'day', referralFollowUpDays: 'day', reassessmentMonths: 'month', under21AssessmentReminderDays: 'day' };
const WORD: Record<string, string> = { warn: 'Warn', block: 'Not allowed', off: 'Allowed' };
function valueWords(key: Key, v: unknown, names: Map<string, string>): string {
  if (key === 'vitalRanges') return Array.isArray(v) ? `${count(v.length, 'range')} of your own` : 'Published values'; if (key === 'riskFormula') return v ? 'Written' : 'Not set'; if (key === 'assessmentFormDeciderId') return v ? names.get(String(v)) ?? 'Somebody who left' : 'Not set';
  if (v === null || v === undefined || v === '') return 'Not set'; if (typeof v === 'boolean') return v ? 'Yes' : 'No'; if (typeof v === 'number') return UNIT[key] ? count(v, UNIT[key]!) : String(v);
  if (Array.isArray(v)) return key === 'carePlanReminderDays' ? `${v.join(', ')} days before` : count(v.length, 'item'); const text = String(v); return WORD[text] ?? (text.length > 80 ? 'Written' : text.charAt(0).toUpperCase() + text.slice(1));
}

/** Called when settings are saved: a value that changed has to be confirmed again. */
export async function forgetConfirmed(ctx: Ctx, before: ClinicalSettings, body: Record<string, unknown>): Promise<void> {
  const marks = marksOf(ctx); const confirmed = { ...(marks.confirmed ?? {}) }; let changed = false;
  for (const k of Object.keys(body)) if (confirmed[k] && JSON.stringify(before[k as Key] ?? null) !== JSON.stringify(body[k] ?? null)) { delete confirmed[k]; changed = true; }
  if (changed) await save(ctx, { ...marks, confirmed });
}

defineAction({
  name: 'list_clinical_settings', title: 'List clinical settings and who confirmed them', effect: 'read', permission: [], description: 'Every clinical setting with its value, where it comes from, who must confirm it, and who confirmed it when.', input: z.object({}),
  run: async (ctx) => {
    const marks = marksOf(ctx); const values = settingsOf(ctx); const people = new Map((await query<{ id: string; name: string }>(`select u.id, u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1`, [ctx.agency.id])).map((p) => [p.id, p.name]));
    // Somebody who does not manage settings sees the ones that wait for them.
    return { settings: KEYS.filter((k) => ctx.can('setup.customize') || marks.who?.[k] === ctx.user.id).map((key) => {
      const info = clinicalSettingInfo[key]; const own = marks.confirmed?.[key] ?? null; const shipped = info.confirmed && JSON.stringify(values[key]) === JSON.stringify(defaultClinicalSettings[key]);
      return { key, label: info.label, value: valueWords(key, values[key], people), source: own?.source ?? info.source, state: own ? 'confirmed' : shipped ? 'product' : 'open', confirmed: own && { by: own.by_name, on: own.on }, who_id: marks.who?.[key] ?? null, who: people.get(marks.who?.[key] ?? '') ?? null };
    }) };
  },
});
defineAction({
  name: 'set_setting_confirmer', title: 'Name who confirms clinical settings', effect: 'change', permission: ['setup.customize'], description: 'Names the person who must confirm one or more clinical settings. They get one task.',
  input: z.object({ keys: z.array(z.string().max(60)).min(1, 'Choose at least one setting.').max(60).describe('The settings.'), user_id: z.string().min(1, 'Person is required.').max(80).describe('Who confirms them.') }),
  run: async (ctx, i) => {
    if (i.keys.some((k) => !KEYS.includes(k as Key))) throw fieldError('keys', 'Choose settings from the list.'); if (!(await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agency.id, i.user_id])).length) throw fieldError('user_id', 'This person does not work here any more.');
    const marks = marksOf(ctx); await save(ctx, { ...marks, who: { ...(marks.who ?? {}), ...Object.fromEntries(i.keys.map((k) => [k, i.user_id])) } });
    await createTask(ctx, { subject: 'Confirm the clinical settings named for you', short: 'Confirm your clinical settings', assignee_id: i.user_id, due_date: null, source: 'Clinical settings', source_key: `clinical_settings:${i.user_id}:confirm`, description: i.keys.map((k) => clinicalSettingInfo[k as Key].label).join('\n') });
    return { ok: true };
  },
});
defineAction({
  name: 'confirm_clinical_setting', title: 'Confirm a clinical setting', effect: 'change', permission: [], description: 'The named person confirms that the value of one clinical setting is right, and names the document or decision it comes from.',
  input: z.object({ key: z.string().max(60).describe('The setting.'), source: z.string().trim().min(3, 'Source is required.').max(300).describe('The document, page or decision that says so.') }),
  run: async (ctx, i) => {
    const key = i.key as Key; if (!KEYS.includes(key)) throw badRequest('This setting is not on the list.'); const marks = marksOf(ctx); const who = marks.who?.[key];
    if (who ? who !== ctx.user.id : !ctx.can('setup.customize')) throw forbidden('Only the person named for this setting can confirm it.');
    await save(ctx, { ...marks, confirmed: { ...(marks.confirmed ?? {}), [key]: { by: ctx.user.id, by_name: ctx.user.name, on: agencyToday(ctx), source: i.source } } });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Confirmed the clinical setting “${clinicalSettingInfo[key].label}”`, reason: i.source, ip: ctx.ip });
    const left = Object.entries(marks.who ?? {}).some(([k, u]) => u === ctx.user.id && k !== key && !marks.confirmed?.[k]); if (!left) await closeTask(ctx, `clinical_settings:${ctx.user.id}:confirm`);
    return { ok: true };
  },
});
