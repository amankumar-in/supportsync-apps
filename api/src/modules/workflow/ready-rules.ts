// Ready-made rules (CUST-118). Each is installed as a draft that is off: the agency reads it, changes what it wants and turns it on. A number of days in them is a proposal to the agency, never a plan's rule.
import { query } from '../../db/client.js';
import { agencyObjects } from '../../platform/engine.js';
import type { Ctx } from '../../lib/context.js';
import { saveRule, starterRules, type SeedRule } from './automation.js';
import type { Action } from './types.js';

const READY: Array<Omit<SeedRule, 'enabled'>> = [
  { seedKey: 'authorization_ending', name: 'Authorization ends in 30 days: renewal task', object: 'authorization', category: 'automation', description: 'Thirty days before an authorization ends, its owner gets a task to decide about a renewal.',
    body: { trigger: { type: 'date_reached', field: 'end_date', offset: { amount: 30, unit: 'calendar_days', direction: 'before' } }, conditions: { match: 'all', conditions: [{ field: 'status', op: 'in', value: ['approved', 'partial'] }] }, actions: [{ type: 'create_task', subject: 'Authorization {{number}} ends on {{end_date}}', description: 'Decide whether a new authorization is needed.', assignTo: { type: 'record_owner' }, dueIn: { amount: 5, unit: 'business_days' }, priority: 'high', taskType: 'authorization' }] } },
  { seedKey: 'no_contact_30_days', name: 'No contact in 30 days: check-in task', object: 'episode', category: 'automation', description: 'When the last contact with the member of an open case was 30 days ago, the case’s owner gets a task to reach them.',
    body: { trigger: { type: 'date_reached', field: 'last_contact_on', offset: { amount: 30, unit: 'calendar_days', direction: 'after' } }, conditions: { match: 'all', conditions: [{ field: 'stage', op: 'in', value: ['outreach', 'enrolled'] }] }, actions: [{ type: 'create_task', subject: 'Contact the member of case {{number}}', description: 'The last contact was 30 days ago.', assignTo: { type: 'record_owner' }, dueIn: { amount: 2, unit: 'business_days' }, priority: 'high', taskType: 'follow_up' }] } },
  { seedKey: 'welcome_packet', name: 'Enrollment confirmed: welcome packet', object: 'episode', category: 'automation', description: 'When an enrollment is confirmed, the case’s owner gets a task to give the member the welcome packet. If your agency has a document template with “welcome” in its name, the document is made too.',
    body: { trigger: { type: 'platform_event', event: 'enrollment_confirmed' }, settings: { entry: 'once' }, actions: [{ type: 'create_task', subject: 'Give the member of case {{number}} the welcome packet', assignTo: { type: 'record_owner' }, dueIn: { amount: 3, unit: 'business_days' }, taskType: 'follow_up' }] } },
  { seedKey: 'appointment_missed', name: 'Missed appointment: follow-up task', object: 'calendar_event', category: 'automation', description: 'When an appointment with a member is marked as a no-show, its owner gets a task to call the next business day and find a new time.',
    body: { trigger: { type: 'platform_event', event: 'appointment_missed' }, conditions: { match: 'all', conditions: [{ field: 'member_id', op: 'is_not_empty' }] }, actions: [{ type: 'create_task', subject: 'Follow up on a missed appointment', description: 'Ask what happened and offer a new time.', assignTo: { type: 'record_owner' }, dueIn: { amount: 1, unit: 'business_days' }, priority: 'high', taskType: 'call' }] } },
  { seedKey: 'referral_stage_task', name: 'Referral status changes: next step and notice', object: 'referral', category: 'automation', description: 'When a referral’s status changes, its owner gets a task for the next step and their supervisor a notification.',
    body: { trigger: { type: 'stage_changed' }, actions: [{ type: 'create_task', subject: 'Next step for referral {{number}}', description: 'The status of this referral changed. Check what is needed next.', assignTo: { type: 'record_owner' }, dueIn: { amount: 1, unit: 'business_days' }, priority: 'normal', taskType: 'follow_up' }, { type: 'notify', to: { type: 'supervisor_of', of: { type: 'record_owner' } }, title: 'Referral {{number}} changed status' }] } },
  { seedKey: 'task_overdue_supervisor', name: 'Task overdue by a day: tell the supervisor', object: 'task', category: 'escalation', description: 'One day after the due date of a task that is still open, the supervisor of the person who has it gets a notification.',
    body: { trigger: { type: 'date_reached', field: 'due_date', offset: { amount: 1, unit: 'calendar_days', direction: 'after' } }, conditions: { match: 'all', conditions: [{ field: 'status', op: 'not_in', value: ['done', 'cancelled'] }] }, actions: [{ type: 'notify', to: { type: 'supervisor_of', of: { type: 'record_field', field: 'assignee_id' }, fallback: { type: 'least_loaded', pool: { roleKey: 'supervisor' } } }, title: 'A task is overdue', body: 'Open it to reassign it or change the date.' }] } },
  { seedKey: 'episode_quiet', name: 'Case without changes for 30 days: check-in task', object: 'episode', category: 'automation', description: 'When nothing on an open case has changed for 30 days, its owner gets a task to check on it.',
    body: { trigger: { type: 'inactivity', days: 30 }, conditions: { match: 'all', conditions: [{ field: 'stage', op: 'not_in', value: ['closed'] }] }, actions: [{ type: 'create_task', subject: 'Check on case {{number}}', description: 'Nothing has changed on this case for 30 days.', assignTo: { type: 'record_owner' }, dueIn: { amount: 3, unit: 'business_days' }, taskType: 'follow_up' }] } },
  { seedKey: 'lead_followup', name: 'New lead: follow-up in 2 business days', object: 'lead', category: 'automation', description: 'Every new lead gets a follow-up task for its owner, due in two business days.',
    body: { trigger: { type: 'record_created' }, actions: [{ type: 'create_task', subject: 'Follow up with lead {{number}}', assignTo: { type: 'record_owner' }, dueIn: { amount: 2, unit: 'business_days' }, taskType: 'follow_up' }] } },
];
const ALL = [...READY, ...starterRules];

/** The ready-made rules for record types this agency has, and the rule that came from each. */
export async function readyRules(agencyId: string) {
  const [has, objects] = await Promise.all([query<{ id: string; seed_key: string; enabled: boolean }>(`select id, seed_key, enabled from auto_rule where agency_id = $1 and seed_key is not null and deleted_at is null`, [agencyId]), agencyObjects(agencyId)]);
  return ALL.flatMap((r) => { const def = objects.find((o) => o.key === r.object); if (!def) return []; const mine = has.find((h) => h.seed_key === r.seedKey); return [{ key: r.seedKey, name: r.name, description: r.description, object: r.object, object_label: def.plural, rule_id: mine?.id ?? null, enabled: mine?.enabled ?? false }]; });
}
export async function installReady(ctx: Ctx, key: string): Promise<string> {
  const ready = (await readyRules(ctx.agency.id)).find((r) => r.key === key); if (!ready) throw new Error('No such ready-made rule'); if (ready.rule_id) return ready.rule_id;
  const rule = ALL.find((r) => r.seedKey === key)!; const actions: Action[] = [...rule.body.actions];
  if (key === 'welcome_packet') { const [t] = await query<{ id: string }>(`select id from o_document_template where agency_id = $1 and deleted_at is null and name ilike '%welcome%' and coalesce(kind, '') <> 'pdf_form' and coalesce(status, '') <> 'retired' order by name limit 1`, [ctx.agency.id]); if (t) actions.unshift({ type: 'generate_document', templateId: t.id }); }
  return (await saveRule(ctx, null, { name: rule.name, description: rule.description, object: rule.object, category: rule.category, enabled: false, body: { ...rule.body, actions }, seedKey: key })).id;
}
export const readyKeys = ALL.map((r) => r.seedKey) as [string, ...string[]];
