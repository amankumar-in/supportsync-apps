// The screens' questions about clearance, and the agency's rules for it (clearance.ts).
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { createRecord, onRecordEvent } from '../../platform/engine.js';
import { agencyToday } from '../../lib/agency-date.js';
import { closeTask, createTask } from '../clinical/common.js';
import { agencyClearance, clearanceFor, clearanceRules, CLEARANCE_ITEMS, forViewer } from './clearance.js';
import { hrFor } from './hr.js';
import { saveWorkforceSettings, workforceSettings } from './settings.js';

// A duty is a task for its owner until it is marked done; a repeating one then moves to its next date (WORK-331).
onRecordEvent(async ({ type, ctx, object, record }) => {
  if (object !== 'contract_duty') return;
  const due = record.due_date instanceof Date ? record.due_date.toISOString().slice(0, 10) : String(record.due_date ?? '').slice(0, 10);
  const key = `contract_duty:${record.id}:${due}`;
  if (type !== 'deleted' && !record.done_on) {
    await createTask(ctx, { subject: `Complete the contract duty: ${String(record.title)}`.slice(0, 240), assignee_id: String(record.owner_id), due_date: due, source: 'Contracts', source_key: key });
    return;
  }
  await closeTask(ctx, key);
  if (type !== 'deleted' && Number(record.repeats_months) > 0 && due) {
    const { addMonths } = await import('./logic.js'); const { updateRecord } = await import('../../platform/engine.js');
    await updateRecord(ctx, 'contract_duty', record.id, { due_date: addMonths(due, Number(record.repeats_months)), done_on: null }, { system: true });
  }
});

// A new or changed staff profile (hire, role, site) brings the person's training assignments up to date (WORK-079).
onRecordEvent(async ({ type, ctx, object, record }) => {
  if (object !== 'staff_profile' || type === 'deleted' || !record.user_id) return;
  const { syncAssignments } = await import('./service.js'); await syncAssignments(ctx, String(record.user_id));
});

// A possible match on an exclusion list becomes work for a person; nothing else changes by itself (WORK-043).
onRecordEvent(async ({ type, ctx, object, record }) => {
  if (object !== 'exclusion_screening' || type === 'deleted') return;
  const key = `exclusion:${record.id}:review`;
  if (record.result !== 'possible_match') return closeTask(ctx, key);
  const who = await hrFor(ctx.agency.id, String(record.user_id));
  if (who) await createTask(ctx, { subject: `Review a possible exclusion list match, screening ${String(record.number)}`, assignee_id: who, due_date: agencyToday(ctx), priority: 'high', source: 'system', source_key: key });
});

// Somebody who needs clearance and lacks it opens no member, so whoever can clear them is told, and the task closes by itself once nothing is missing.
export async function tellIfNotCleared(agencyId: string, userId: string): Promise<void> {
  const c = (await clearanceFor(agencyId, [userId])).get(userId);
  const ctx = await (await import('../workflow/store.js')).systemCtx(agencyId); const key = `clearance:${userId}:clear`;
  if (!c || !c.enforced || c.cleared) return closeTask(ctx, key);
  const [person] = await query<{ name: string }>(`select u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [agencyId, userId]);
  if (!person) return closeTask(ctx, key);
  const who = await hrFor(agencyId, userId);
  if (who) await createTask(ctx, { subject: `Clear ${person.name} to work with members`, assignee_id: who, due_date: agencyToday(ctx), priority: 'high', source: 'system', source_key: key,
    lines: [{ open: 'Open the staff file', to: `/workforce/staff/${userId}?tab=file` }] });
}
onRecordEvent(async ({ object, record }) => {
  if (!['staff_profile', 'staff_credential', 'exclusion_screening', 'training_completion', 'clearance_override'].includes(object) || !record.user_id) return;
  await tellIfNotCleared(String(record.agency_id), String(record.user_id));
});

// What a worker added to their file and HR verified, or that was deleted, is no work any more (staff-file-actions.ts).
onRecordEvent(async ({ type, ctx, object, record }) => {
  if (!['staff_credential', 'staff_document'].includes(object)) return; const kind = object === 'staff_credential' ? 'credential' : 'document';
  if (type === 'deleted' || record.verification_status === 'verified' || record.status === 'accepted') await (await import('./staff-file-actions.js')).settleFileTask(ctx, kind, String(record.id));
});

const manages = (ctx: Ctx) => ctx.can('credentialing.manage') || ctx.can('workforce.manage') || ctx.can('workforce.hr');
/** Who may read one person's clearance: the person, their supervisor, and who manages staff or credentials. */
async function mayRead(ctx: Ctx, userId: string): Promise<boolean> {
  if (userId === ctx.user.id || manages(ctx)) return true;
  return (await query(`select 1 from o_staff_profile where agency_id = $1 and user_id = $2 and supervisor_id = $3 and deleted_at is null`, [ctx.agency.id, userId, ctx.user.id])).length > 0;
}

defineAction({
  name: 'get_staff_clearance', title: 'Read whether a staff member is cleared to work with members', effect: 'read', permission: [],
  description: 'Yes or no, and what is still missing, from the person’s credentials, exclusion checks and training.',
  input: z.object({ user_id: z.string().min(1, 'Choose a staff member.').describe('The staff member.') }),
  run: async (ctx, i) => {
    if (!await mayRead(ctx, i.user_id)) throw forbidden('You can see your own clearance and that of the people you supervise.');
    const c = (await clearanceFor(ctx.agency.id, [i.user_id])).get(i.user_id);
    if (!c) throw badRequest('That person does not work here.');
    // Who records what is missing, so that the person knows whom to ask.
    const recorder = await hrFor(ctx.agency.id, i.user_id);
    const [named] = recorder ? await query<{ name: string }>(`select u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agency.id, recorder]) : [];
    // Only a course that is assigned can be taken: without one the page would say that there is nothing to do.
    const course = await query(`select 1 from o_training_assignment a join o_training_course c on c.id = a.course_id and c.agency_id = a.agency_id
      where a.agency_id = $1 and a.user_id = $2 and c.category = 'hipaa_privacy_and_security' and a.status in ('assigned', 'in_progress') and a.deleted_at is null limit 1`, [ctx.agency.id, i.user_id]);
    return { recordedBy: named?.name ?? null, canTake: course.length > 0, ...forViewer(c, i.user_id === ctx.user.id || ctx.can('workforce.hr')), mayOverride: ctx.can('credentialing.manage') && i.user_id !== ctx.user.id };
  },
});

defineAction({
  name: 'override_staff_clearance', title: 'Allow a staff member to work with members while requirements are missing', effect: 'final', permission: ['credentialing.manage'],
  description: 'Records a temporary override, with one reason and end date, for every requirement the person still lacks.',
  input: z.object({
    user_id: z.string().min(1, 'Choose a staff member.').describe('The staff member.'),
    reason: z.string().trim().min(1, 'Reason is required.').max(1000).describe('Why the person may work before the requirements are on file.'),
    ends_on: z.string().min(1, 'End date is required.').describe('Last day of the override, as YYYY-MM-DD.'),
  }),
  run: async (ctx, i) => {
    const missing = (await clearanceFor(ctx.agency.id, [i.user_id])).get(i.user_id)?.missing ?? [];
    if (!missing.length) throw badRequest('Nothing is missing for that person.');
    for (const item of missing) await createRecord(ctx, 'clearance_override', { user_id: i.user_id, item: item.key, reason: i.reason, ends_on: i.ends_on });
    return { overridden: missing.length };
  },
});

defineAction({
  name: 'list_staff_clearance', title: 'List who is cleared to work with members', effect: 'read', permission: [],
  description: 'For each staff member the reader may see: whether they are cleared, and how many requirements are missing.',
  input: z.object({}),
  run: async (ctx) => {
    const staff = await query<{ user_id: string }>(manages(ctx) ? `select user_id from membership where agency_id = $1` : `select user_id from o_staff_profile where agency_id = $1 and supervisor_id = $2 and deleted_at is null`, manages(ctx) ? [ctx.agency.id] : [ctx.agency.id, ctx.user.id]);
    const all = await clearanceFor(ctx.agency.id, staff.map((s) => s.user_id));
    const enforced = clearanceRules(workforceSettings(ctx.agency)).on;
    // Until it is enforced, an administrator is told who it would stop.
    const blocked = !enforced && ctx.can('workforce.manage') ? (await agencyClearance(ctx.agency.id)).blocked.map((b) => b.name) : null;
    return { people: [...all].filter(([, c]) => c.needed).map(([user_id, c]) => ({ user_id, cleared: c.cleared, missing: c.missing.length })), enforced, blocked };
  },
});

defineAction({
  name: 'get_clearance_rules', title: 'Read the clearance rules', effect: 'read', permission: ['workforce.manage'],
  description: 'Whether clearance is enforced, which roles need it and what each missing requirement does.',
  input: z.object({}),
  run: async (ctx) => ({
    ...clearanceRules(workforceSettings(ctx.agency)), items: CLEARANCE_ITEMS.map((x) => ({ key: x.key, label: x.label, roles: x.roles ?? null })),
    roleChoices: await query<{ key: string; name: string }>(`select key, name from role where agency_id = $1 order by name`, [ctx.agency.id]),
  }),
});

defineAction({
  name: 'set_clearance_rules', title: 'Change the clearance rules', effect: 'final', permission: ['workforce.manage'],
  description: 'Turns enforcement on or off, chooses the roles that need clearance and whether each missing requirement blocks, warns or is not asked.',
  input: z.object({
    on: z.boolean().describe('Enforce: a person who is not cleared cannot be assigned members or open their records.'),
    roles: z.array(z.string()).describe('Keys of the roles that need clearance.'),
    modes: z.record(z.string(), z.enum(['block', 'warn', 'off'])).describe('For each requirement: block, warn or off.'),
  }),
  run: async (ctx, i) => {
    // Turning it on must not lock out the person who is doing it.
    if (i.on) {
      const before = ctx.agency.settings; ctx.agency.settings = { ...before, workforce: { ...(before?.workforce as object), clearance: { on: true, roles: i.roles, modes: i.modes } } };
      const mine = (await clearanceFor(ctx.agency.id, [ctx.user.id], ctx.agency)).get(ctx.user.id); ctx.agency.settings = before;
      if (mine && !mine.cleared) throw badRequest('Your own role would need clearance you do not have. Record your requirements first, or leave your role out.');
    }
    const value = { on: i.on, roles: i.roles, modes: i.modes };
    await saveWorkforceSettings(ctx.agency.id, { clearance: value });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'agency', recordId: ctx.agency.id, summary: `Clearance rules changed: ${i.on ? 'enforced' : 'not enforced'}`, changes: { clearance: { from: clearanceRules(workforceSettings(ctx.agency)), to: value } } });
    return { saved: true };
  },
});
