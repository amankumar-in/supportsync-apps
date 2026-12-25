// A workflow or a rule told in words, part by part. The comparison of two versions, the setup history and the test of a draft
// read it, so that an old and a new value are what the screen said and not what is stored (PROG-029).
import { An, an, usDays } from '../../lib/words.js';
import { getObject } from '../../platform/registry.js';
import { registerSetupItem, sameState } from '../../platform/setup-history.js';
import { conditionWords, fieldName, lengthWords, signableForms, typeName, valueName, workflowName } from './words.js';
import { query } from '../../db/client.js';
import { onFailOf, type Action, type Anchor, type AssigneeRule, type Branch, type ClockDef, type ResponsibilityDef, type SourceLabel, type StepDef, type WorkflowBody } from './types.js';

for (const [kind, label, permission] of [['workflow', 'Workflow', 'setup.customize'], ['automation', 'Automation rule', 'automation.build'], ['approval', 'Approval', 'setup.customize']] as const) registerSetupItem({ kind, label, permission });

export type Said = Record<string, string>;
export interface Told { agencyId: string; object: string; body?: WorkflowBody }

const NAMED: Record<string, string> = { referral_received: 'the referral is received', assignment: 'a care manager is assigned', enrollment: 'enrollment', authorization_decision: 'the authorization decision' };
export const SOURCE_WORDS: Record<SourceLabel, string> = { LAW: 'Law', PLAN: 'Health plan', SS: 'Product design', TV: 'To verify', AGENCY: 'Agency' };
const KIND: Record<StepDef['kind'], string> = { action: 'Action', decision: 'Decision', document: 'Document', timer: 'Wait for a date', milestone: 'Milestone' };
const relatedOf = (body?: WorkflowBody) => Object.fromEntries((body?.context ?? []).map((c) => [c.alias, c.object]));
const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]!}` : items[0] ?? '');

export async function anchorWords(t: Told, anchor: Anchor | null | undefined): Promise<string> {
  if (!anchor) return 'a start that is not chosen';
  switch (anchor.type) {
    case 'workflow_started': return 'the workflow starts';
    case 'step_available': return 'the step is ready';
    case 'previous_step_done': return 'the step before is done';
    case 'step_done': return `“${t.body?.steps.find((s) => s.key === anchor.step)?.title ?? 'a removed step'}” is done`;
    case 'named': return NAMED[anchor.name] ?? (t.body?.anchors[anchor.name] ? fieldName(t.agencyId, t.object, t.body.anchors[anchor.name]!, relatedOf(t.body)) : 'a date that is not chosen');
    case 'date_field': return fieldName(t.agencyId, t.object, anchor.path, relatedOf(t.body));
    case 'clock': return `the deadline “${t.body?.clocks.find((c) => c.key === anchor.clock)?.name ?? 'removed'}”`;
  }
}

export async function clockLength(t: Told, clock: Pick<ClockDef, 'amount' | 'unit' | 'direction' | 'anchor'>): Promise<string> {
  return clock.amount === null ? 'No length set' : `${lengthWords(clock.amount, clock.unit)} ${clock.direction} ${await anchorWords(t, clock.anchor)}`;
}

export async function clockWords(t: Told, clock: ClockDef): Promise<Said> {
  return clean({
    Name: clock.name, Length: await clockLength(t, clock), Source: SOURCE_WORDS[clock.label], 'Source text': clock.text, Confirmed: clock.confirmed ? 'Yes' : 'No', 'Where it was confirmed': clock.confirmationNote ?? '',
    'Who it binds': { agency: 'The agency', plan: 'The health plan', state: 'The state' }[clock.party ?? 'agency'], Reminders: (clock.leadTimes ?? []).map((d) => lengthWords(d, 'calendar_days')).join(', '),
    'On a day the agency is closed': { none: '', next_business_day: 'Moves to the next business day', previous_business_day: 'Moves to the business day before' }[clock.roll ?? 'none'],
  });
}

async function poolWords(agencyId: string, pool: { teamId?: string; roleKey?: string; userIds?: string[]; queueId?: string }): Promise<string> {
  const parts: string[] = [];
  if (pool.roleKey) parts.push(`people with the role ${await roleName(agencyId, pool.roleKey)}`);
  if (pool.teamId) parts.push(`the team ${(await query<{ name: string }>(`select name from team where agency_id = $1 and id::text = $2`, [agencyId, pool.teamId]))[0]?.name ?? 'that no longer exists'}`);
  if (pool.queueId) parts.push(`the queue ${await queueName(agencyId, pool.queueId)}`);
  if (pool.userIds?.length) parts.push(await peopleNames(agencyId, pool.userIds));
  return parts.join(', ') || 'all staff';
}
const roleName = async (agencyId: string, key: string) => (await query<{ name: string }>(`select name from role where agency_id = $1 and key = $2`, [agencyId, key]))[0]?.name ?? 'that no longer exists';
const queueName = async (agencyId: string, id: string) => (await query<{ name: string }>(`select name from o_task_queue where agency_id = $1 and id::text = $2`, [agencyId, id]))[0]?.name ?? 'that no longer exists';
async function peopleNames(agencyId: string, ids: string[]): Promise<string> {
  const rows = await query<{ name: string }>(`select u.name from "user" u join membership m on m.user_id = u.id where m.agency_id = $1 and u.id = any($2::text[]) order by u.name`, [agencyId, ids]);
  return list(rows.map((r) => r.name)) || 'people who left';
}

export async function assigneeWords(t: Told, rule: AssigneeRule | undefined): Promise<string> {
  if (!rule) return 'the record’s owner';
  switch (rule.type) {
    case 'user': return peopleNames(t.agencyId, [rule.userId]);
    case 'record_owner': return 'the record’s owner';
    case 'record_field': return `the person in “${await fieldName(t.agencyId, t.object, rule.field, relatedOf(t.body))}”`;
    case 'responsibility': return t.body?.responsibilities.find((r) => r.key === rule.role)?.label ?? 'a responsibility that was removed';
    case 'triggering_user': return 'the person who made the change';
    case 'supervisor_of': return `the supervisor of ${await assigneeWords(t, rule.of)}`;
    case 'round_robin': return `the next in turn of ${await poolWords(t.agencyId, rule.pool)}`;
    case 'least_loaded': return `whoever has the fewest open tasks of ${await poolWords(t.agencyId, rule.pool)}`;
    case 'match': return `the person with the same ${rule.on} of ${await poolWords(t.agencyId, rule.pool)}`;
  }
}

async function valuesWords(t: Told, object: string, values: Record<string, unknown>): Promise<string> {
  return list(await Promise.all(Object.entries(values).map(async ([key, value]) => `${await fieldName(t.agencyId, object, key)} to ${await valueName(t.agencyId, object, key, value)}`))) || 'nothing yet';
}

export async function actionWords(t: Told, a: Action): Promise<string> {
  const said = await (async () => {
    switch (a.type) {
      case 'create_task': return `Create the task “${plain(a.subject)}” for ${await assigneeWords(t, a.assignTo)}${a.dueIn ? `, due in ${lengthWords(a.dueIn.amount, a.dueIn.unit)}` : ''}`;
      case 'update_fields': return `Set ${await valuesWords(t, targetOf(t, a.target), a.values)}`;
      case 'change_stage': return stageWords(t, a);
      case 'assign_owner': return `Assign to ${await assigneeWords(t, a.rule)}`;
      case 'assign_queue': return `Put in the queue ${await queueName(t.agencyId, a.queueId)}`;
      case 'notify': return `Notify ${await assigneeWords(t, a.to)}: “${plain(a.title)}”`;
      case 'queue_message': return `Send ${a.channel === 'email' ? 'an email' : 'a text'} with the template “${a.templateId ? (await query<{ name: string }>(`select name from o_message_template where agency_id = $1 and id = $2`, [t.agencyId, a.templateId]))[0]?.name ?? a.templateName ?? 'that no longer exists' : a.templateName ?? 'not chosen'}”`;
      case 'create_record': return `Create ${an((await typeName(t.agencyId, a.object)).toLowerCase())} and set ${await valuesWords(t, a.object, a.values)}`;
      case 'start_workflow': return `Start the workflow “${(await workflowName(t.agencyId, a.definitionKey)) ?? 'that no longer exists'}”`;
      case 'generate_document': return `Make the document “${(a.templateId && (await query<{ name: string }>(`select name from o_document_template where agency_id = $1 and id = $2`, [t.agencyId, a.templateId]))[0]?.name) || 'not chosen'}”`;
      case 'webhook': return `Call ${a.destinationId ? `“${await nameOf(t, 'auto_destination', a.destinationId)}”` : a.url ?? 'a destination that is not chosen'}`;
      case 'delete_record': return `Delete the ${(await typeName(t.agencyId, t.object)).toLowerCase()}`;
      case 'start_approval': return `Ask for the approval “${(await query<{ name: string }>(`select name from approval_process where agency_id = $1 and (key = $2 or id::text = $2)`, [t.agencyId, a.processKey]))[0]?.name ?? 'that no longer exists'}”`;
      case 'request_signature': return `Send “${await nameOf(t, 'o_document_template', a.templateId)}” to the member to sign`;
      case 'run_rule': return `Run the rule “${await nameOf(t, 'auto_rule', a.ruleId)}”`;
      case 'add_subtasks': return `Add the subtasks ${list(a.subjects.map((s) => `“${plain(s)}”`))}`;
      case 'add_comment': return `Comment “${plain(a.body)}”`;
      case 'add_follower': return `Add ${await assigneeWords(t, a.who)} as a follower`;
      case 'set_due_date': return `Set the due date to ${lengthWords(a.dueIn.amount, a.dueIn.unit)} after ${a.from === 'due_date' ? 'the due date it has' : 'this moment'}`;
      case 'move_section': return `Move the task to ${{ recent: 'Recently assigned', today: 'Today', upcoming: 'Upcoming', later: 'Later' }[a.section]}`;
      case 'wait': return `Wait ${lengthWords(a.duration.amount, a.duration.unit)}`;
      default: return 'An action from an older version that has to be chosen again';
    }
  })();
  const only = a.type !== 'wait' && a.onlyIf?.conditions.length ? ` (only if ${await conditionWords(t.agencyId, t.object, a.onlyIf, relatedOf(t.body))})` : '';
  const fail = onFailOf(a); const then = fail.do === 'stop' ? '. If it fails, nothing after it runs' : fail.do === 'actions' ? `. If it fails: ${(await Promise.all((fail.actions ?? []).map((x) => actionWords(t, x)))).join('; ')}; nothing after it runs` : '';
  return `${said}${only}${then}`;
}
const nameOf = async (t: Told, table: 'auto_destination' | 'o_document_template' | 'auto_rule', id: string) => (await query<{ name: string }>(`select name from ${table} where agency_id = $1 and id = $2 and deleted_at is null`, [t.agencyId, id]))[0]?.name ?? 'no longer there';
const targetOf = (t: Told, alias?: string): string => (!alias || alias === 'record' || alias === 'subject' ? t.object : relatedOf(t.body)[alias] ?? alias);
async function stageWords(t: Told, a: Extract<Action, { type: 'change_stage' }>): Promise<string> {
  const object = targetOf(t, a.target); const field = getObject(object)?.stageField;
  return `Change the stage to ${field ? await valueName(t.agencyId, object, field, a.stage) : 'one that no longer exists'}`;
}
/** Text with fields in it: the fields are shown as blanks to fill, never as codes. */
const plain = (text: string) => text.replace(/\{\{[^}]+\}\}/g, '…');
const actionsWords = async (t: Told, actions: Action[] | undefined) => (await Promise.all((actions ?? []).map((a) => actionWords(t, a)))).join('. ');

async function finishedWhen(t: Told, step: StepDef): Promise<string> {
  const c = step.completion; const later = c.proof ? await conditionWords(t.agencyId, t.object, c.proof.when, relatedOf(t.body)) : ''; const by = `${c.allowManual && c.mode !== 'manual' ? ', or someone checks it off' : ''}${later ? `, or a later record proves it: ${later}` : ''}`;
  switch (c.mode) {
    case 'manual': return `Someone checks it off${by}`;
    case 'auto': return 'Automatically, right away';
    case 'timer': return 'The date arrives';
    case 'form_signed': return `“${(await signableForms(t.agencyId)).find((f) => f.key === c.form)?.name ?? 'A form that no longer exists'}” is signed${by}`;
    case 'field_value': return `${(await conditionWords(t.agencyId, t.object, c.field, relatedOf(t.body))) || 'A field that is not chosen'}${by}`;
    case 'record_event': {
      if (!c.event) return 'A record that is not chosen';
      const on = await conditionWords(t.agencyId, c.event.object, c.event.conditions);
      return `${An((await typeName(t.agencyId, c.event.object)).toLowerCase())} is ${c.event.on === 'created' ? 'added' : 'saved'}${on ? ` and ${on}` : ''}${by}`;
    }
  }
}

const branchWords = async (t: Told, b: Branch) => {
  const when = await conditionWords(t.agencyId, t.object, b.when, relatedOf(t.body)); const to = t.body?.steps.find((s) => s.key === b.to)?.title ?? 'a removed step';
  return `${b.label ? `${b.label}: ` : ''}${b.kind === 'loop_back' ? 'back to ' : b.kind === 'reference' ? 'see also ' : ''}“${to}”${when ? ` if ${when}` : ''}${b.default ? ' (otherwise)' : ''}`;
};

export async function stepWords(t: Told, step: StepDef): Promise<Said> {
  const body = t.body; const clockName = (key?: string) => body?.clocks.find((c) => c.key === key)?.name ?? 'a removed deadline'; const d = step.deadline;
  const role = (key?: string) => (key ? body?.responsibilities.find((r) => r.key === key)?.label ?? 'a removed responsibility' : '');
  const variants = await Promise.all((d?.variants ?? []).map(async (v) => `${clockName(v.clock)} if ${await conditionWords(t.agencyId, t.object, v.when, relatedOf(body))}`));
  return clean({
    Title: step.title, Instructions: step.description, Phase: body?.phases.find((p) => p.key === step.phase)?.title ?? '', Kind: KIND[step.kind], 'Done by': body?.lanes.find((l) => l.key === step.lane)?.name ?? '', Responsible: role(step.role),
    'Shown for information only': step.informational ? 'Yes' : '', 'Part of a standing routine': step.routine ? 'Yes' : '', 'Starts only when': await conditionWords(t.agencyId, t.object, step.entryConditions, relatedOf(body)), 'Needed only when': step.needed ? await conditionWords(t.agencyId, t.object, step.needed.when, relatedOf(body)) : '',
    'Finished when': await finishedWhen(t, step), 'Required to finish': (step.evidence ?? []).map((e) => `${e.label}${e.required ? '' : ' (optional)'}`).join('; '),
    Deadline: d ? [d.clock ? clockName(d.clock) : d.amount !== undefined ? await clockLength(t, { amount: d.amount, unit: d.unit ?? 'calendar_days', direction: d.direction ?? 'after', anchor: d.anchor ?? { type: 'step_available' } }) : '', ...variants].filter(Boolean).join('; ') : '',
    Reminders: (step.reminders ?? []).map((n) => lengthWords(n, 'calendar_days')).join(', '), 'When it is late': step.escalation ? `Tell ${role(step.escalation.to)} after ${lengthWords(step.escalation.afterDays, 'calendar_days')}` : '',
    'Next steps': (await Promise.all(step.next.map((b) => branchWords(t, b)))).join('; '), 'When it opens': await actionsWords(t, step.onEnter), 'When it is done': await actionsWords(t, step.onComplete),
    Task: step.task?.create === false ? 'No task is made' : step.task?.subject ? plain(step.task.subject) : '', 'Signed by a person': step.source.humanSignature ? 'Yes' : '', Ends: step.ends === 'instance' ? 'The workflow' : step.ends === 'phase' ? 'The phase' : '',
    Source: list(step.source.labels.map((l) => SOURCE_WORDS[l])), 'How it is done is confirmed': step.source.confirmed ? 'Yes' : 'No',
  });
}

async function roleWords(t: Told, r: ResponsibilityDef): Promise<Said> {
  const other = (key: string) => t.body?.responsibilities.find((x) => x.key === key)?.label ?? 'a removed responsibility';
  const who = await Promise.all(r.resolve.map(async (x) => {
    switch (x.type) {
      case 'field': return fieldName(t.agencyId, t.object, x.path, relatedOf(t.body));
      case 'agency_role': return `The role ${await roleName(t.agencyId, x.roleKey)}`;
      case 'team': return poolWords(t.agencyId, { teamId: x.teamId });
      case 'users': return peopleNames(t.agencyId, x.userIds);
      case 'supervisor_of': return `The supervisor of ${other(x.role)}`;
      case 'team_lead_of': return `The team lead of ${other(x.role)}`;
      case 'responsibility': return other(x.role);
    }
  }));
  return clean({ Name: r.label, Description: r.description ?? '', 'Who it is, in this order': who.join('; ') });
}

const clean = (said: Said): Said => Object.fromEntries(Object.entries(said).filter(([, v]) => v).map(([k, v]) => [k, usDays(v)]));

export interface PartChange { part: 'step' | 'deadline' | 'responsibility' | 'phase' | 'starting point'; key: string; name: string; kind: 'added' | 'removed' | 'changed'; fields: Array<{ label: string; before: string | null; after: string | null }> }

/** Everything that differs between two versions, with the old and the new value of each part. */
export async function compareInWords(agencyId: string, object: string, from: WorkflowBody, to: WorkflowBody): Promise<PartChange[]> {
  const a: Told = { agencyId, object, body: from }; const b: Told = { agencyId, object, body: to }; const out: PartChange[] = [];
  async function parts<T extends { key: string }>(part: PartChange['part'], before: T[], after: T[], nameOf: (x: T) => string, say: (t: Told, x: T) => Promise<Said>) {
    const old = new Map(before.map((x) => [x.key, x])); const fresh = new Map(after.map((x) => [x.key, x]));
    for (const key of new Set([...old.keys(), ...fresh.keys()])) {
      const [x, y] = [old.get(key), fresh.get(key)];
      // Most parts of a long workflow are the same object word for word; only those that differ are put in words.
      if (x && y && sameState(x, y)) continue;
      const [was, is] = [x ? await say(a, x) : {}, y ? await say(b, y) : {}] as [Said, Said];
      const fields = [...new Set([...Object.keys(was), ...Object.keys(is)])].filter((k) => was[k] !== is[k]).map((k) => ({ label: k, before: was[k] ?? null, after: is[k] ?? null }));
      if (fields.length) out.push({ part, key, name: nameOf((y ?? x)!), kind: !x ? 'added' : !y ? 'removed' : 'changed', fields });
    }
  }
  await parts('step', from.steps, to.steps, (s) => s.title, stepWords);
  await parts('deadline', from.clocks, to.clocks, (c) => c.name, clockWords);
  await parts('responsibility', from.responsibilities, to.responsibilities, (r) => r.label, roleWords);
  await parts('phase', from.phases, to.phases, (p) => p.title, async (t, p) => clean({ Title: p.title, Summary: p.summary ?? '', Runs: { once: 'Once', ongoing: 'All the time', repeatable: 'Again when needed' }[p.mode], 'Starts with': list(p.entry.map((k) => `“${t.body?.steps.find((s) => s.key === k)?.title ?? 'a removed step'}”`)) }));
  const starts = (body: WorkflowBody) => body.start.map((r, i) => ({ ...r, key: String(i + 1) }));
  await parts('starting point', starts(from), starts(to), (r) => `Rule ${r.key}`, async (t, r) => clean({
    When: (await conditionWords(agencyId, object, r.when, relatedOf(t.body))) || 'In every other case', 'Begins at': r.skip ? 'Does not start' : `“${t.body?.steps.find((s) => s.key === r.step)?.title ?? 'a removed step'}”`, Note: r.note ?? '',
  }));
  return out;
}

/** The same comparison as one old and one new state, for the setup history. */
export function asStates(changes: PartChange[], from: number | null, to: number): { before: Record<string, unknown>; after: Record<string, unknown> } {
  const before: Record<string, unknown> = { Version: from }; const after: Record<string, unknown> = { Version: to };
  for (const c of changes) {
    const name = `${c.part[0]!.toUpperCase()}${c.part.slice(1)}: ${c.name}`;
    if (c.kind !== 'added') before[name] = Object.fromEntries(c.fields.map((f) => [f.label, f.before])); if (c.kind !== 'removed') after[name] = Object.fromEntries(c.fields.map((f) => [f.label, f.after]));
  }
  return { before, after };
}
