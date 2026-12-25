// Conditions, branches, trigger matching, loop protection and fair assignment. No database.
import { describe, expect, it } from 'vitest';
import { chooseBranches, evaluate, leastLoaded, loopCheck, matchesTrigger, MAX_CHAIN_DEPTH, nextInRotation, render, renderValues, type Scope } from '../../src/modules/workflow/conditions.js';
import { templates } from '../../src/modules/workflow/templates/index.js';
import { ruleBodySchema, validateBody, workflowBodySchema, type Branch, type ConditionGroup } from '../../src/modules/workflow/types.js';

const all = (...conditions: ConditionGroup['conditions']): ConditionGroup => ({ match: 'all', conditions });
const any = (...conditions: ConditionGroup['conditions']): ConditionGroup => ({ match: 'any', conditions });
const scope: Scope = {
  record: { stage: 'enrolled', populations: ['homeless_adult', 'smi_sud_adult'], outreach_attempts: 3, enrolled_on: '2026-11-03', owner_id: 'u1', custom: { c_region: 'north' }, summary: null },
  related: { referral: { origin: 'plan_assignment_file', urgency: 'routine', received_at: new Date('2026-10-28T17:00:00Z') }, authorization: { status: 'approved', decision_on: '2026-11-01' }, member: null },
  changes: { stage: { from: 'outreach', to: 'enrolled' } },
};

describe('conditions', () => {
  it('reads fields on the record, related records and custom fields', () => {
    expect(evaluate(all({ field: 'stage', op: 'eq', value: 'enrolled' }, { field: 'referral.origin', op: 'eq', value: 'plan_assignment_file' }, { field: 'c_region', op: 'eq', value: 'north' }), scope)).toBe(true);
    expect(evaluate(all({ field: 'subject.stage', op: 'in', value: ['closing', 'closed'] }), scope)).toBe(false);
    expect(evaluate(all({ field: 'member.date_of_birth', op: 'is_not_empty' }), scope)).toBe(false);
    expect(evaluate(all({ field: 'unknown.field', op: 'is_empty' }), scope)).toBe(true);
  });

  it('supports and/or groups, nested', () => {
    expect(evaluate(any({ field: 'stage', op: 'eq', value: 'closed' }, all({ field: 'outreach_attempts', op: 'gte', value: 3 }, { field: 'authorization.status', op: 'in', value: ['approved', 'partial'] })), scope)).toBe(true);
    expect(evaluate(all({ field: 'stage', op: 'eq', value: 'enrolled' }, any({ field: 'outreach_attempts', op: 'gt', value: 3 }, { field: 'summary', op: 'is_not_empty' })), scope)).toBe(false);
    expect(evaluate(undefined, scope)).toBe(true);
    expect(evaluate(all(), scope)).toBe(true);
  });

  it('compares numbers, dates and lists the way list filters do', () => {
    expect(evaluate(all({ field: 'populations', op: 'contains', value: 'smi_sud_adult' }, { field: 'populations', op: 'in', value: ['ltc_risk', 'homeless_adult'] }, { field: 'populations', op: 'not_in', value: ['birth_equity'] }), scope)).toBe(true);
    expect(evaluate(all({ field: 'enrolled_on', op: 'between', value: ['2026-11-01', '2026-11-30'] }, { field: 'enrolled_on', op: 'lt', value: '2026-12-01' }, { field: 'referral.received_at', op: 'gte', value: '2026-10-28' }), scope)).toBe(true);
    expect(evaluate(all({ field: 'enrolled_on', op: 'lte', value: '$today' }), scope, { today: '2026-12-20' })).toBe(true);
    expect(evaluate(all({ field: 'enrolled_on', op: 'relative', value: 'last_month' }), scope, { relativeRange: () => ['2026-11-01', '2026-11-30'] })).toBe(true);
    expect(evaluate(all({ field: 'stage', op: 'changed_to', value: 'enrolled' }, { field: 'stage', op: 'changed_from', value: 'outreach' }), scope)).toBe(true);
    expect(evaluate(all({ field: 'owner_id', op: 'changed' }), scope)).toBe(false);
    expect(evaluate(all({ field: 'owner_id', op: 'eq', value: '$me' }), scope, { me: 'u1' })).toBe(true);
  });

  it('fills merge fields, with US dates, and keeps types when a value is one whole field', () => {
    expect(render('Enrolled {{enrolled_on}} ({{authorization.status}}); today {{today}}; {{missing.thing}}.', scope, { today: '2026-12-20' })).toBe('Enrolled 11/03/2026 (approved); today 12/20/2026; .');
    expect(renderValues({ assigned_on: '{{today}}', due: '{{authorization.decision_on}}', note: 'Stage {{stage}}', n: 5, who: '$me', blank: '{{member.first_name}}' }, scope, { today: '2026-12-20', me: 'u9' })).toEqual({ assigned_on: '2026-12-20', due: '2026-11-01', note: 'Stage enrolled', n: 5, who: 'u9', blank: null });
  });
});

describe('branch evaluation', () => {
  const decision = (next: Branch[]) => ({ kind: 'decision', next });
  const yesNo: Branch[] = [{ to: 'rec', label: 'Yes', kind: 'flow', when: all({ field: 'authorization.status', op: 'in', value: ['approved', 'partial'] }) }, { to: 'den', label: 'No', kind: 'flow', when: all({ field: 'authorization.status', op: 'eq', value: 'denied' }) }];

  it('takes the outcome a person chose, whatever the conditions say', () => {
    expect(chooseBranches(decision(yesNo), scope, 'no').followed.map((b) => b.to)).toEqual(['den']);
    expect(chooseBranches(decision(yesNo), scope, 'Maybe')).toMatchObject({ waiting: true, followed: [] });
  });

  it('reads the outcome from the records when it can, and waits when it cannot', () => {
    expect(chooseBranches(decision(yesNo), scope).followed.map((b) => b.to)).toEqual(['rec']);
    const pending: Scope = { ...scope, related: { ...scope.related, authorization: { status: 'submitted' } } };
    expect(chooseBranches(decision(yesNo), pending)).toMatchObject({ waiting: true });
    expect(chooseBranches(decision([{ to: 'a', label: 'Yes', kind: 'flow' }, { to: 'b', label: 'No', kind: 'flow' }]), scope)).toMatchObject({ waiting: true });
  });

  it('falls back to the default outcome only when every other outcome has a condition and none holds', () => {
    const withDefault: Branch[] = [{ to: 'assess', label: 'Yes', kind: 'flow', when: all({ field: 'member.date_of_birth', op: 'is_not_empty' }) }, { to: 'hold', label: 'No', kind: 'flow', default: true }];
    expect(chooseBranches(decision(withDefault), scope).followed.map((b) => b.to)).toEqual(['hold']);
    expect(chooseBranches(decision(withDefault), { ...scope, related: { member: { date_of_birth: '1961-03-14' } } }).followed.map((b) => b.to)).toEqual(['assess']);
  });

  it('follows every open path from a step that is not a decision, and never a reference arrow', () => {
    const next: Branch[] = [{ to: 'upload', kind: 'flow' }, { to: 'clock', kind: 'flow', label: 'starts' }, { to: 'standard', kind: 'reference' }, { to: 'extra', kind: 'flow', when: all({ field: 'stage', op: 'eq', value: 'closed' }) }, { to: 'again', kind: 'loop_back' }];
    expect(chooseBranches({ kind: 'action', next }, scope).followed.map((b) => b.to)).toEqual(['upload', 'clock', 'again']);
  });

  it('treats a step marked "one outcome only" like a decision', () => {
    const next: Branch[] = [{ to: 'end', label: 'unresolved', kind: 'flow' }, { to: 'check', label: 'Resolved: check again', kind: 'loop_back' }];
    expect(chooseBranches({ kind: 'action', exclusive: true, next }, scope)).toMatchObject({ waiting: true });
    expect(chooseBranches({ kind: 'action', exclusive: true, next }, scope, 'resolved: check again').followed[0]?.kind).toBe('loop_back');
  });
});

describe('automation triggers', () => {
  const created = { type: 'created' as const, record: { id: 'r1', source: 'website_form', status: 'new', owner_id: null }, previous: null, changes: {} };
  const updated = { type: 'updated' as const, record: { id: 'r1', status: 'contacted', rating: 'high' }, previous: { status: 'new', rating: 'high' }, changes: { status: { from: 'new', to: 'contacted' } } };

  it('matches created and updated records', () => {
    expect(matchesTrigger({ type: 'record_created' }, created)).toBe(true);
    expect(matchesTrigger({ type: 'record_created' }, updated)).toBe(false);
    expect(matchesTrigger({ type: 'record_updated' }, updated)).toBe(true);
    expect(matchesTrigger({ type: 'record_updated' }, { ...updated, changes: {} })).toBe(false);
    expect(matchesTrigger({ type: 'record_updated' }, { ...updated, type: 'deleted' })).toBe(false);
  });

  it('matches a field changing, optionally to or from a value', () => {
    expect(matchesTrigger({ type: 'field_changed', field: 'status' }, updated)).toBe(true);
    expect(matchesTrigger({ type: 'field_changed', field: 'status', to: 'contacted' }, updated)).toBe(true);
    expect(matchesTrigger({ type: 'field_changed', field: 'status', to: 'qualified' }, updated)).toBe(false);
    expect(matchesTrigger({ type: 'field_changed', field: 'status', from: 'new', to: 'contacted' }, updated)).toBe(true);
    expect(matchesTrigger({ type: 'field_changed', field: 'rating' }, updated)).toBe(false);
    // A value present when the record is created counts as changing to it.
    expect(matchesTrigger({ type: 'field_changed', field: 'source', to: 'website_form' }, created)).toBe(true);
    expect(matchesTrigger({ type: 'field_changed', field: 'owner_id' }, created)).toBe(false);
  });

  it('matches a stage change only on the record type’s stage field', () => {
    expect(matchesTrigger({ type: 'stage_changed', to: 'contacted' }, updated, 'status')).toBe(true);
    expect(matchesTrigger({ type: 'stage_changed' }, updated, 'status')).toBe(true);
    expect(matchesTrigger({ type: 'stage_changed', to: 'converted' }, updated, 'status')).toBe(false);
    expect(matchesTrigger({ type: 'stage_changed' }, updated, undefined)).toBe(false);
    expect(matchesTrigger({ type: 'stage_changed' }, created, 'status')).toBe(false);
  });

  it('leaves time-based triggers to the scheduler', () => {
    expect(matchesTrigger({ type: 'date_reached', field: 'received_at' }, updated)).toBe(false);
    expect(matchesTrigger({ type: 'schedule', frequency: 'daily', time: '08:00' }, created)).toBe(false);
    expect(matchesTrigger({ type: 'inactivity', days: 7 }, updated)).toBe(false);
  });

  it('rejects a rule that is not well formed', () => {
    expect(ruleBodySchema.safeParse({ trigger: { type: 'record_created' }, actions: [] }).success).toBe(false);
    expect(ruleBodySchema.safeParse({ trigger: { type: 'schedule', frequency: 'daily', time: '8am' }, actions: [{ type: 'notify', to: { type: 'record_owner' }, title: 'Hello' }] }).success).toBe(false);
    expect(ruleBodySchema.safeParse({ trigger: { type: 'record_created' }, conditions: all({ field: 'source', op: 'eq', value: 'website_form' }), actions: [{ type: 'assign_owner', rule: { type: 'round_robin', pool: { roleKey: 'intake_coordinator' } } }, { type: 'wait', duration: { amount: 1, unit: 'business_days' } }] }).success).toBe(true);
  });
});

describe('loop protection', () => {
  it('lets a rule run once per record in a chain of changes', () => {
    expect(loopCheck([], 'rule-a', 'rec-1')).toEqual({ allowed: true });
    expect(loopCheck([{ ruleId: 'rule-a', recordId: 'rec-1' }], 'rule-a', 'rec-1').allowed).toBe(false);
    expect(loopCheck([{ ruleId: 'rule-a', recordId: 'rec-1' }], 'rule-a', 'rec-2').allowed).toBe(true);
    expect(loopCheck([{ ruleId: 'rule-a', recordId: 'rec-1' }], 'rule-b', 'rec-1').allowed).toBe(true);
  });

  it('stops two rules that keep setting each other off', () => {
    // A changes the record → B fires → B changes it → A would fire again on the same record.
    const chain = [{ ruleId: 'rule-a', recordId: 'rec-1' }, { ruleId: 'rule-b', recordId: 'rec-1' }];
    expect(loopCheck(chain, 'rule-a', 'rec-1')).toMatchObject({ allowed: false });
    expect(loopCheck(chain, 'rule-b', 'rec-1')).toMatchObject({ allowed: false });
  });

  it('stops a chain that runs too deep even when every rule is different', () => {
    const chain = Array.from({ length: MAX_CHAIN_DEPTH }, (_x, i) => ({ ruleId: `rule-${i}`, recordId: `rec-${i}` }));
    expect(loopCheck(chain.slice(0, MAX_CHAIN_DEPTH - 1), 'rule-new', 'rec-new').allowed).toBe(true);
    expect(loopCheck(chain, 'rule-new', 'rec-new')).toMatchObject({ allowed: false });
  });
});

describe('fair assignment', () => {
  it('goes round a group in turn and wraps', () => {
    const pool = ['u3', 'u1', 'u2'];
    const picks: string[] = [];
    let last: string | null = null;
    for (let i = 0; i < 9; i++) { last = nextInRotation(pool, last); picks.push(last!); }
    expect(picks).toEqual(['u1', 'u2', 'u3', 'u1', 'u2', 'u3', 'u1', 'u2', 'u3']);
  });

  it('shares work evenly whatever order the group is listed in', () => {
    const counts: Record<string, number> = {};
    let last: string | null = null;
    for (let i = 0; i < 100; i++) {
      const pool = i % 2 ? ['b', 'a', 'd', 'c'] : ['d', 'c', 'b', 'a'];
      last = nextInRotation(pool, last);
      counts[last!] = (counts[last!] ?? 0) + 1;
    }
    expect(counts).toEqual({ a: 25, b: 25, c: 25, d: 25 });
  });

  it('carries on fairly when someone leaves or joins the group', () => {
    expect(nextInRotation(['u1', 'u3'], 'u2')).toBe('u3'); // u2 got the last one and has since left
    expect(nextInRotation(['u1', 'u2'], 'u3')).toBe('u1');
    expect(nextInRotation(['u1', 'u2', 'u2b', 'u3'], 'u2')).toBe('u2b');
    expect(nextInRotation([], 'u1')).toBeNull();
    expect(nextInRotation(['only'], 'only')).toBe('only');
  });

  it('gives work to whoever has least, taking turns between people who are level', () => {
    expect(leastLoaded(['u1', 'u2', 'u3'], { u1: 4, u2: 1, u3: 2 })).toBe('u2');
    expect(leastLoaded(['u1', 'u2', 'u3'], { u1: 2, u3: 2 }, null)).toBe('u2'); // no open tasks counts as zero
    const load: Record<string, number> = { u1: 0, u2: 0, u3: 0 };
    let last: string | null = null;
    for (let i = 0; i < 30; i++) { last = leastLoaded(['u1', 'u2', 'u3'], load, last); load[last!]! += 1; }
    expect(load).toEqual({ u1: 10, u2: 10, u3: 10 });
  });
});

describe('template library', () => {
  it('holds the full CenCal ECM lifecycle: 14 phases and 186 steps, with nothing pointing nowhere', () => {
    const ecm = templates.find((t) => t.key === 'cencal_ecm')!;
    expect(ecm.body.phases).toHaveLength(14);
    expect(ecm.body.steps).toHaveLength(186);
    expect(workflowBodySchema.safeParse(ecm.body).success).toBe(true);
    expect(validateBody(ecm.body)).toEqual([]);
    const kinds = ecm.body.steps.reduce<Record<string, number>>((acc, s) => ({ ...acc, [s.kind]: (acc[s.kind] ?? 0) + 1 }), {});
    expect(kinds).toEqual({ action: 109, decision: 34, document: 18, timer: 16, milestone: 9 });
    const lanes = ecm.body.steps.reduce<Record<string, number>>((acc, s) => ({ ...acc, [s.lane]: (acc[s.lane] ?? 0) + 1 }), {});
    // The dataset's lane counts (101, 72, 23, 15, 6) include its 31 cross-phase connectors, which are arrows here, not steps.
    expect(lanes).toEqual({ agency: 79, system: 65, plan: 22, member: 14, dhcs: 6 });
  });

  it('never presents an unconfirmed deadline as a rule', () => {
    const ecm = templates.find((t) => t.key === 'cencal_ecm')!;
    for (const clock of ecm.body.clocks) if (clock.label === 'TV' || /proposed/i.test(clock.text)) expect(clock.confirmed, clock.key).toBe(false);
    expect(ecm.body.clocks.find((c) => c.key === 'assessment_due')).toMatchObject({ amount: 30, unit: 'calendar_days', label: 'PLAN', confirmed: true });
    expect(ecm.body.clocks.find((c) => c.key === 'care_plan_due')).toMatchObject({ amount: 60, label: 'PLAN', confirmed: true });
    // Confirmed from CenCal Health's public ECM FAQ: six-week outreach authorizations, three attempts (four if hard to reach), ten days' notice for renewals.
    expect(ecm.body.clocks.find((c) => c.key === 'outreach_period')).toMatchObject({ amount: 6, unit: 'weeks', label: 'PLAN', confirmed: true });
    expect(ecm.body.clocks.find((c) => c.key === 'outreach_attempts')).toMatchObject({ amount: 3, label: 'PLAN', confirmed: true });
    expect(ecm.body.clocks.find((c) => c.key === 'reauthorization_alert')).toMatchObject({ confirmed: false });
    expect(ecm.body.clocks.find((c) => c.key === 'reauthorization_lead')).toMatchObject({ amount: 10, direction: 'before', confirmed: true });
    expect(ecm.body.clocks.find((c) => c.key === 'closure_notice')).toMatchObject({ amount: 10, direction: 'before', label: 'PLAN' });
    // Steps flagged "to verify" in the dataset stay flagged.
    expect(ecm.body.steps.filter((s) => !s.source.confirmed)).toHaveLength(39);
  });

  it('shows how other programs are added: skeleton templates that validate and are marked unconfirmed', () => {
    for (const key of ['cs_housing_navigation', 'referral_to_enrollment']) {
      const template = templates.find((t) => t.key === key)!;
      expect(template.status).toBe('skeleton');
      expect(workflowBodySchema.safeParse(template.body).success, key).toBe(true);
      expect(validateBody(template.body), key).toEqual([]);
      expect(template.body.steps.every((s) => !s.source.confirmed && s.source.labels.includes('TV'))).toBe(true);
    }
  });
});

describe('workflow templates', () => {
  it.each(templates.map((t) => [t.name, t] as const))('%s: every step can be reached and every deadline has its own name', (_, t) => {
    const steps = new Map(t.body.steps.map((s) => [s.key, s])); const seen = new Set<string>(); const todo = [...t.body.phases.flatMap((p) => p.entry), ...t.body.start.flatMap((r) => (r.step ? [r.step] : []))];
    while (todo.length) { const key = todo.pop()!; if (seen.has(key)) continue; seen.add(key); for (const b of steps.get(key)!.next) if (b.kind !== 'reference') todo.push(b.to); }
    expect(t.body.steps.filter((s) => !s.informational && !seen.has(s.key)).map((s) => s.title)).toEqual([]);
    const names = t.body.clocks.map((c) => c.name); expect(names.filter((x, i) => names.indexOf(x) !== i)).toEqual([]);
  });
});
