// The shape of a workflow definition, an automation rule and an approval process. Everything here is
// data an agency can change in the visual builder; nothing about a particular plan or program is
// written into the engine.
import { z } from 'zod';
// ---------- Conditions (shared by workflows, automation and approvals) ----------
export const conditionOps = ['eq', 'ne', 'contains', 'not_contains', 'starts_with', 'in', 'not_in', 'gt', 'gte', 'lt', 'lte', 'between', 'is_empty', 'is_not_empty', 'relative', 'changed', 'changed_to', 'changed_from'];
const conditionSchema = z.object({ field: z.string().min(1).max(120), op: z.enum(conditionOps), value: z.unknown().optional() });
export const conditionGroupSchema = z.lazy(() => z.object({ match: z.enum(['all', 'any']), conditions: z.array(z.union([conditionSchema, conditionGroupSchema])).max(50) }));
// ---------- Sources and clocks ----------
/** LAW, PLAN, SS and TV come from the research dataset; AGENCY marks a value the agency set itself. */
export const sourceLabels = ['LAW', 'PLAN', 'SS', 'TV', 'AGENCY'];
export const labelDefinitions = {
    LAW: 'A statute, regulation, All Plan Letter or DHCS policy document is the source. Counsel should review.',
    PLAN: 'A health plan public document is the source. To be confirmed against the agency’s executed contract.',
    SS: 'A SupportSync design choice.',
    TV: 'To verify: not confirmed. The software does not present it as a rule.',
    AGENCY: 'Set by the agency.',
};
export const clockUnits = ['calendar_days', 'business_days', 'working_days', 'hours', 'weeks', 'months', 'attempts'];
const anchorSchema = z.union([
    z.object({ type: z.literal('workflow_started') }), z.object({ type: z.literal('step_available') }), z.object({ type: z.literal('previous_step_done') }),
    z.object({ type: z.literal('step_done'), step: z.string() }), z.object({ type: z.literal('named'), name: z.string() }),
    z.object({ type: z.literal('date_field'), path: z.string() }), z.object({ type: z.literal('clock'), clock: z.string() }),
]);
export const clockSchema = z.object({
    key: z.string().regex(/^[a-z][a-z0-9_]*$/), name: z.string().min(1).max(160), amount: z.number().min(0).max(10000).nullable(), unit: z.enum(clockUnits),
    direction: z.enum(['after', 'before']), anchor: anchorSchema.nullable(), label: z.enum(sourceLabels), text: z.string().max(2000), sources: z.array(z.string()).optional(),
    confirmed: z.boolean(), confirmationNote: z.string().max(500).optional(), party: z.enum(['agency', 'plan', 'state']).optional(), step: z.string().optional(),
    leadTimes: z.array(z.number().int().min(0).max(365)).max(10).optional(), roll: z.enum(['none', 'next_business_day', 'previous_business_day']).optional(),
});
const deadlineSchema = z.object({
    clock: z.string().optional(), amount: z.number().min(0).max(10000).optional(), unit: z.enum(clockUnits).optional(), direction: z.enum(['after', 'before']).optional(),
    anchor: anchorSchema.optional(), label: z.enum(sourceLabels).optional(), text: z.string().max(1000).optional(), confirmed: z.boolean().optional(),
    variants: z.array(z.object({ when: conditionGroupSchema, clock: z.string() })).max(10).optional(),
});
const pickSchema = z.enum(['least_loaded', 'round_robin', 'first']).optional();
const resolverSchema = z.union([
    z.object({ type: z.literal('field'), path: z.string() }), z.object({ type: z.literal('agency_role'), roleKey: z.string(), pick: pickSchema }),
    z.object({ type: z.literal('team'), teamId: z.string(), pick: pickSchema }), z.object({ type: z.literal('users'), userIds: z.array(z.string()).max(200), pick: pickSchema }),
    z.object({ type: z.literal('supervisor_of'), role: z.string() }), z.object({ type: z.literal('responsibility'), role: z.string() }), z.object({ type: z.literal('team_lead_of'), role: z.string() }),
]);
const poolSchema = z.object({ teamId: z.string().optional(), roleKey: z.string().optional(), userIds: z.array(z.string()).max(200).optional(), queueId: z.string().uuid().optional(), openLimit: z.number().int().min(1).max(10000).optional() });
export const assigneeRuleSchema = z.lazy(() => z.union([
    z.object({ type: z.literal('user'), userId: z.string() }), z.object({ type: z.literal('record_owner') }), z.object({ type: z.literal('record_field'), field: z.string() }),
    z.object({ type: z.literal('responsibility'), role: z.string() }), z.object({ type: z.literal('triggering_user') }), z.object({ type: z.literal('supervisor_of'), of: assigneeRuleSchema, fallback: assigneeRuleSchema.optional() }),
    z.object({ type: z.literal('round_robin'), pool: poolSchema }), z.object({ type: z.literal('least_loaded'), pool: poolSchema }),
    z.object({ type: z.literal('match'), pool: poolSchema, on: z.enum(['language', 'county', 'territory']), recordField: z.string(), then: z.enum(['round_robin', 'least_loaded']).optional(), fallback: assigneeRuleSchema.optional() }),
]));
const durationSchema = z.object({ amount: z.number().min(0).max(100000), unit: z.enum(['minutes', 'hours', 'calendar_days', 'business_days', 'weeks']) });
const onlyIf = { onlyIf: conditionGroupSchema.optional() };
const text = (max) => z.string().min(1).max(max);
/** What is still missing in the messages among these actions. A saved draft may have gaps; a rule or a published workflow may not. */
export function messageProblems(actions) {
    return (actions ?? []).flatMap((a) => (a.type !== 'queue_message' ? [] : a.to === 'owner' ? ['Use “Send notification” to tell a colleague. Messages go to people outside the staff.'] : a.templateId || a.templateName ? [] : ['Choose a message template for each message.']));
}
export const actionSchema = z.union([
    z.object({ type: z.literal('create_task'), subject: text(255), description: z.string().max(5000).optional(), assignTo: assigneeRuleSchema.optional(), dueIn: durationSchema.optional(), priority: z.string().max(40).optional(), taskType: z.string().max(40).optional(), ...onlyIf }),
    z.object({ type: z.literal('update_fields'), target: z.string().max(60).optional(), values: z.record(z.string(), z.unknown()), ...onlyIf }),
    z.object({ type: z.literal('change_stage'), stage: text(80), target: z.string().max(60).optional(), ...onlyIf }),
    z.object({ type: z.literal('assign_owner'), field: z.string().max(60).optional(), rule: assigneeRuleSchema, ...onlyIf }),
    z.object({ type: z.literal('assign_queue'), queueId: z.string().uuid(), ...onlyIf }),
    z.object({ type: z.literal('notify'), to: assigneeRuleSchema, title: text(200), body: z.string().max(2000).optional(), ...onlyIf }),
    z.object({ type: z.literal('queue_message'), channel: z.enum(['email', 'sms']), to: text(200), templateId: z.uuid().optional(), templateName: z.string().max(120).optional(), ...onlyIf }),
    z.object({ type: z.literal('create_record'), object: text(60), values: z.record(z.string(), z.unknown()), ...onlyIf }),
    z.object({ type: z.literal('start_workflow'), definitionKey: text(120), ...onlyIf }),
    z.object({ type: z.literal('generate_document'), templateKey: text(120), title: z.string().max(200).optional(), ...onlyIf }),
    z.object({ type: z.literal('webhook'), url: z.string().url().max(500), event: z.string().max(80).optional(), ...onlyIf }),
    z.object({ type: z.literal('wait'), duration: durationSchema }),
]);
// ---------- Workflow definition ----------
export const stepKinds = ['action', 'decision', 'document', 'timer', 'milestone'];
export const stepStatuses = ['not_started', 'available', 'in_progress', 'done', 'skipped', 'blocked'];
const eventMatchSchema = z.object({ object: text(60), on: z.enum(['created', 'updated', 'any']), link: z.string().max(60).optional(), conditions: conditionGroupSchema.optional() });
const sourceLabelSchema = z.enum(sourceLabels);
const branchSchema = z.object({ to: z.string(), label: z.string().max(120).optional(), kind: z.enum(['flow', 'loop_back', 'reference']), when: conditionGroupSchema.optional(), default: z.boolean().optional() });
const completionSchema = z.object({ mode: z.enum(['manual', 'auto', 'record_event', 'field_value', 'form_signed', 'timer']), allowManual: z.boolean().optional(), note: z.string().max(400).optional(), event: eventMatchSchema.optional(), field: conditionGroupSchema.optional(), form: z.string().max(120).optional(), approval: z.string().max(120).optional() });
const keySchema = z.string().regex(/^[a-z][a-z0-9_]*$/, 'Use lowercase letters, numbers and underscores.').max(80);
export const stepSchema = z.object({
    key: keySchema, phase: z.string(), title: text(300), description: z.string().max(5000).default(''), kind: z.enum(stepKinds), lane: z.string(),
    role: z.string().optional(), alsoInvolves: z.array(z.string()).optional(), roleLabel: z.string().max(200).optional(), informational: z.boolean().optional(), routine: z.boolean().optional(),
    entryConditions: conditionGroupSchema.optional(), completion: completionSchema,
    evidence: z.array(z.object({ key: keySchema, label: text(200), type: z.enum(['text', 'date', 'attachment', 'record', 'checkbox', 'yes_no', 'choices']), picklist: z.string().max(60).optional(), required: z.boolean(), saveTo: z.string().max(60).regex(/^[a-z][a-z0-9_]*$/).optional(), help: text(500).optional() })).max(20).optional(),
    deadline: deadlineSchema.optional(), reminders: z.array(z.number().int().min(0).max(365)).max(10).optional(), escalation: z.object({ afterDays: z.number().min(0).max(365), to: z.string() }).optional(),
    source: z.object({ labels: z.array(sourceLabelSchema), confirmed: z.boolean(), citations: z.array(z.object({ label: sourceLabelSchema, by: z.string().optional(), text: z.string() })), sources: z.array(z.string()), bestPractice: z.string().optional(), humanSignature: z.boolean().optional(), openItems: z.array(z.string()).optional() }),
    next: z.array(branchSchema).max(20), onEnter: z.array(actionSchema).max(20).optional(), onComplete: z.array(actionSchema).max(20).optional(),
    task: z.object({ create: z.boolean(), subject: z.string().max(255).optional(), taskType: z.string().max(40).optional(), priority: z.string().max(40).optional() }).optional(),
    exclusive: z.boolean().optional(), passable: z.boolean().optional(), ends: z.enum(['instance', 'phase']).optional(), clock: z.string().optional(), guidance: z.record(z.string(), z.unknown()).optional(), layout: z.object({ col: z.number().optional(), row: z.number().optional() }).optional(),
});
export const workflowBodySchema = z.object({
    lanes: z.array(z.object({ key: keySchema, name: text(120), description: z.string().max(500).optional(), type: z.enum(['agency', 'system', 'payer', 'regulator', 'member', 'partner']) })).min(1).max(30),
    responsibilities: z.array(z.object({ key: keySchema, label: text(120), description: z.string().max(1000).optional(), resolve: z.array(resolverSchema).max(10), needsSetup: z.boolean().optional() })).max(60),
    phases: z.array(z.object({
        key: keySchema, n: z.number().int().min(1), title: text(200), summary: z.string().max(3000).optional(), mode: z.enum(['once', 'ongoing', 'repeatable']), entry: z.array(z.string()).max(10), startsWith: z.string().optional(),
        startTriggers: z.array(z.object({ type: z.enum(['record_event', 'date_field']), event: eventMatchSchema.optional(), path: z.string().optional(), clock: z.string().optional(), offsetDays: z.number().optional(), conditions: conditionGroupSchema.optional() })).max(10).optional(),
        lifecycleItems: z.array(z.string()).optional(), leadsTo: z.array(z.string()).optional(),
    })).min(1).max(60),
    steps: z.array(stepSchema).min(1).max(1000),
    clocks: z.array(clockSchema).max(300),
    anchors: z.record(z.string(), z.string()),
    context: z.array(z.object({ alias: keySchema, object: z.string(), linkField: z.string().optional(), sort: z.object({ field: z.string(), dir: z.enum(['asc', 'desc']) }).optional(), filters: z.array(conditionSchema).optional() })).max(30),
    start: z.array(z.object({ when: conditionGroupSchema.optional(), step: z.string().optional(), skip: z.boolean().optional(), note: z.string().optional() })).max(30),
    sources: z.record(z.string(), z.object({ publisher: z.string(), title: z.string(), url: z.string(), checked: z.string().optional() })).optional(),
    labelDefinitions: z.record(z.string(), z.string()).optional(), notes: z.array(z.string()).optional(), meta: z.record(z.string(), z.unknown()).optional(),
});
/** Checks that every reference inside a definition points at something that exists. Returns plain-language problems. */
export function validateBody(body) {
    const problems = [];
    const phases = new Set(body.phases.map((p) => p.key));
    const steps = new Map(body.steps.map((s) => [s.key, s]));
    const clocks = new Set(body.clocks.map((c) => c.key));
    const roles = new Set(body.responsibilities.map((r) => r.key));
    const lanes = new Set(body.lanes.map((l) => l.key));
    if (steps.size !== body.steps.length)
        problems.push('Two steps share the same key.');
    if (phases.size !== body.phases.length)
        problems.push('Two phases share the same key.');
    for (const phase of body.phases) {
        for (const entry of phase.entry)
            if (steps.get(entry)?.phase !== phase.key)
                problems.push(`Phase "${phase.title}" starts at a step that is not in it (${entry}).`);
        if (phase.startsWith && !phases.has(phase.startsWith))
            problems.push(`Phase "${phase.title}" starts with a phase that does not exist.`);
    }
    for (const step of body.steps) {
        const name = `Step "${step.title}"`;
        if (!phases.has(step.phase))
            problems.push(`${name} is in a phase that does not exist.`);
        if (!lanes.has(step.lane))
            problems.push(`${name} is in a lane that does not exist.`);
        if (step.role && !roles.has(step.role))
            problems.push(`${name} names a responsibility that does not exist (${step.role}).`);
        for (const branch of step.next)
            if (!steps.has(branch.to))
                problems.push(`${name} leads to a step that does not exist (${branch.to}).`);
        const clock = step.deadline?.clock ?? step.clock;
        if (clock && !clocks.has(clock))
            problems.push(`${name} uses a deadline that does not exist (${clock}).`);
        for (const variant of step.deadline?.variants ?? [])
            if (!clocks.has(variant.clock))
                problems.push(`${name} uses a deadline that does not exist (${variant.clock}).`);
        if ((step.kind === 'decision' || step.exclusive) && !step.informational && step.next.filter((b) => b.kind !== 'reference').length < 2)
            problems.push(`${name} is a decision with fewer than two outcomes.`);
        if (step.completion.mode === 'record_event' && !step.completion.event)
            problems.push(`${name} waits for a record event but none is chosen.`);
        if (step.completion.mode === 'field_value' && !step.completion.field)
            problems.push(`${name} waits for a field value but none is chosen.`);
        if (step.completion.mode === 'form_signed' && !step.completion.form)
            problems.push(`${name} waits for a signed form but none is chosen.`);
        if (step.escalation && !roles.has(step.escalation.to))
            problems.push(`${name} escalates to a responsibility that does not exist.`);
    }
    for (const rule of body.start)
        if (rule.step && !steps.has(rule.step))
            problems.push(`A starting point names a step that does not exist (${rule.step}).`);
    if (!body.start.some((r) => !r.when))
        problems.push('Add a default starting point (one with no condition).');
    return problems;
}
export const triggerSchema = z.union([
    z.object({ type: z.literal('record_created') }), z.object({ type: z.literal('record_updated') }),
    z.object({ type: z.literal('field_changed'), field: text(80), to: z.unknown().optional(), from: z.unknown().optional() }),
    z.object({ type: z.literal('stage_changed'), to: z.string().optional(), from: z.string().optional() }),
    z.object({ type: z.literal('date_reached'), field: text(80), offset: z.object({ amount: z.number().min(0).max(3650), unit: z.enum(['calendar_days', 'business_days', 'hours']), direction: z.enum(['before', 'after']) }).optional() }),
    z.object({ type: z.literal('schedule'), frequency: z.enum(['daily', 'weekly']), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a time such as 08:00.'), weekday: z.number().int().min(0).max(6).optional() }),
    z.object({ type: z.literal('inactivity'), days: z.number().int().min(1).max(3650) }),
]);
export const ruleBodySchema = z.object({ trigger: triggerSchema, conditions: conditionGroupSchema.optional(), actions: z.array(actionSchema).min(1).max(30) });
const approverSchema = z.union([
    z.object({ type: z.literal('agency_role'), roleKey: z.string() }), z.object({ type: z.literal('user'), userId: z.string() }), z.object({ type: z.literal('supervisor_of_submitter') }),
    z.object({ type: z.literal('supervisor_of_owner') }), z.object({ type: z.literal('record_field'), field: z.string() }), z.object({ type: z.literal('team_lead') }),
]);
export const approvalBodySchema = z.object({
    entry: conditionGroupSchema.optional(), steps: z.array(z.object({ label: text(120), approver: approverSchema, require: z.enum(['any', 'all']).optional() })).min(1).max(10),
    lockFields: z.array(z.string().max(80)).max(200), onSubmit: z.array(actionSchema).max(20).optional(), onApprove: z.array(actionSchema).max(20).optional(), onReject: z.array(actionSchema).max(20).optional(),
    noSelfApproval: z.boolean().optional(),
});
