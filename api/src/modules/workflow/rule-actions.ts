// What a person does with automation rules beyond saving one: who would enter now, running a failed run again, copies, a planned start, the key of an incoming call, buttons on records and ready-made rules.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { env } from '../../env.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { recordSetupChange } from '../../platform/setup-history.js';
import { activateAt, callRule, cancelWaiting, dropNext, getRule, pressRule, rerun, saveRule, waitingRuns, wouldEnter, type RuleRow } from './automation.js';
import { installReady, readyKeys, readyRules } from './ready-rules.js';
import './destinations.js';
import './rule-access.js';

const ruleId = z.uuid().describe('The automation rule');
const BUILD = ['automation.build']; const ACTIVATE = ['automation.activate'];

defineAction({ name: 'preview_rule_entries', title: 'Show which records a rule would take in now', description: 'The records that meet a rule’s conditions now, with how many there are. Nothing is changed.', effect: 'read', permission: BUILD,
  input: z.object({ object: z.string().max(60).describe('Record type'), body: z.unknown().describe('Trigger, conditions, actions and settings of the rule'), rule_id: z.uuid().optional().describe('The saved rule, so that records that went through it once are left out') }), run: (ctx: Ctx, input) => wouldEnter(ctx, input.object, input.body, input.rule_id) });
defineAction({ name: 'rerun_failed_run', title: 'Run a failed run again', description: 'Runs an automation run that failed again on its record, from the action that failed. What was done before is not done twice.', effect: 'final', permission: ACTIVATE, input: z.object({ run_id: z.uuid().describe('The run that failed') }),
  run: async (ctx: Ctx, input) => { const out = await rerun(ctx, input.run_id); return { run_id: out.runId, status: out.status, error: out.error ?? null }; } });
defineAction({ name: 'count_waiting_runs', title: 'Count the waiting runs of a rule', description: 'How many runs of an automation rule wait for a time or for another try.', effect: 'read', permission: BUILD, input: z.object({ rule_id: ruleId }), run: async (ctx: Ctx, input) => { await getRule(ctx.agency.id, input.rule_id); return { waiting: await waitingRuns(input.rule_id) }; } });
defineAction({ name: 'cancel_waiting_runs', title: 'Cancel the waiting runs of a rule', description: 'Cancels every run of an automation rule that waits. What those runs already did stays.', effect: 'final', permission: ACTIVATE, input: z.object({ rule_id: ruleId }), run: async (ctx: Ctx, input) => ({ cancelled: await cancelWaiting(ctx, input.rule_id) }) });
defineAction({ name: 'plan_rule_start', title: 'Plan when a rule is turned on', description: 'Turns a rule, or its waiting version, on at a date and time.', effect: 'final', permission: ACTIVATE, input: z.object({ rule_id: ruleId, at: z.string().describe('Date and time') }),
  run: async (ctx: Ctx, input) => { const at = new Date(input.at); if (Number.isNaN(at.getTime())) throw badRequest('Date and time is required.'); const rule = await activateAt(ctx, input.rule_id, at); await recordSetupChange(ctx, { kind: 'automation', item: rule.id, label: rule.name, before: { On: rule.enabled ? 'Yes' : 'No' }, after: { On: 'At a planned time' } }); return { activate_at: rule.activate_at }; } });
defineAction({ name: 'drop_waiting_version', title: 'Take back the waiting version of a rule', description: 'Takes back a planned start or a version that waits. The rule stays as it is now.', effect: 'change', permission: BUILD, input: z.object({ rule_id: ruleId }), run: async (ctx: Ctx, input) => { await dropNext(ctx, input.rule_id); return { ok: true }; } });
defineAction({ name: 'copy_automation_rule', title: 'Copy a rule', description: 'Makes a copy of an automation rule that is off.', effect: 'draft', permission: BUILD, input: z.object({ rule_id: ruleId }),
  run: async (ctx: Ctx, input) => { const r = await getRule(ctx.agency.id, input.rule_id); return { id: (await saveRule(ctx, null, { name: `Copy of ${r.name}`.slice(0, 160), description: r.description, object: r.object, category: r.category, enabled: false, body: r.body })).id }; } });
defineAction({ name: 'list_ready_rules', title: 'List ready-made rules', description: 'Ready-made automation rules, and which of them the agency already has.', effect: 'read', permission: BUILD, input: z.object({}), run: async (ctx: Ctx) => ({ rules: await readyRules(ctx.agency.id) }) });
defineAction({ name: 'add_ready_rule', title: 'Add a ready-made rule', description: 'Adds a ready-made automation rule. It stays off until somebody turns it on.', effect: 'draft', permission: BUILD, input: z.object({ key: z.enum(readyKeys).describe('Which ready-made rule') }), run: async (ctx: Ctx, input) => ({ id: await installReady(ctx, input.key) }) });

// ---------- Incoming call ----------

const print = (key: string) => createHash('sha256').update(key).digest('hex');
export const callAddress = (id: string): string => `${env.BETTER_AUTH_URL.replace(/\/$/, '')}/api/public/hooks/${id}`;
defineAction({ name: 'make_rule_call_key', title: 'Make a key for incoming calls', description: 'Makes the key with which another system starts this rule. A key made before stops working. The key is shown once.', effect: 'final', permission: ['setup.integrations'], input: z.object({ rule_id: ruleId }),
  run: async (ctx: Ctx, input) => {
    const rule = await getRule(ctx.agency.id, input.rule_id); if (rule.body.trigger.type !== 'incoming_call') throw badRequest('This rule does not start from an incoming call.');
    const key = randomBytes(32).toString('base64url'); await query(`update auto_rule set call_key_hash = $3 where agency_id = $1 and id = $2`, [ctx.agency.id, rule.id, print(key)]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'automation_rule', recordId: rule.id, recordLabel: rule.name, summary: `Made a new key for incoming calls of the automation rule ${rule.name}`, ip: ctx.ip }); return { key, address: callAddress(rule.id) };
  } });
/** The rule a call may start, or null: the caller hears the same answer for a wrong address, a wrong key and a rule that is off. */
export function callAllowed(rule: RuleRow | undefined, key: string): boolean {
  const given = Buffer.from(print(key), 'hex'); const kept = Buffer.from(rule?.call_key_hash ?? print(randomBytes(8).toString('hex')), 'hex');
  return timingSafeEqual(given, kept) && Boolean(rule?.enabled && rule.body.trigger.type === 'incoming_call');
}
export { callRule };

// ---------- Buttons on records ----------

defineAction({ name: 'list_rule_buttons', title: 'List the buttons that rules add to a record', description: 'Buttons that automation rules put in the menu of a record type, for those who may change its records.', effect: 'read', permission: [], input: z.object({ object: z.string().max(60).describe('Record type') }),
  run: async (ctx: Ctx, input) => ({ buttons: ctx.can(`${input.object}.edit`) ? await query<{ rule_id: string; label: string }>(`select id as rule_id, body->'trigger'->>'label' as label from auto_rule where agency_id = $1 and object = $2 and enabled and deleted_at is null and body->'trigger'->>'type' = 'button' order by position, created_at`, [ctx.agency.id, input.object]) : [] }) });
defineAction({ name: 'press_rule_button', title: 'Run a rule on a record', description: 'Runs the automation rule behind a button on one record.', effect: 'final', permission: [], input: z.object({ rule_id: ruleId, record_id: z.uuid().describe('The record') }),
  run: async (ctx: Ctx, input) => {
    const out = await pressRule(ctx, input.rule_id, input.record_id); const [gone] = await query(`select 1 from auto_run r, jsonb_array_elements(r.steps) s where r.agency_id = $1 and r.id = $2 and s->>'type' = 'delete_record' and s->>'status' = 'done'`, [ctx.agency.id, out.runId]);
    return { status: out.status, problem: ['failed', 'partial'].includes(out.status) ? 'Not everything was done. The person who looks after this rule was told.' : null, deleted: Boolean(gone) };
  } });
