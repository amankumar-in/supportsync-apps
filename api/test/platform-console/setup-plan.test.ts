// The plan of the guided setup, without a database: the same answers always give the same plan, every line says why, nothing is asked twice, and what nobody confirmed is never called a rule.
import { describe, expect, it, vi } from 'vitest';
// Nothing connects: the files only want to see an address when they load.
vi.hoisted(() => { for (const [k, v] of Object.entries({ DATABASE_URL: 'postgres://nobody@localhost:1/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test' })) process.env[k] ??= v; });
import { DEFAULT_TEMPLATE } from '../../src/modules/platform-console/onboarding/template.js';
import { forecast, splitDays } from '../../src/modules/platform-console/work/setup-clock.js';
import { answersShape, buildPlan, dueOn, EXTRA_STEPS, openQuestions, packageFor, slugFrom, type PlanSources } from '../../src/modules/platform-console/work/setup-plan.js';

const today = '2026-03-02'; const ALL = ['clinical', 'scheduling', 'documents', 'workflow', 'messaging', 'reports', 'workforce', 'eligibility', 'exchange', 'billing', 'foster', 'crm'];
const starters = ['starter_ecm', 'starter_community_supports', 'starter_foster', 'starter_bh', 'starter_crm'].map((key) => ({ key, packId: `id-${key}`, name: `${key} pack`, version: 3 }));
const src = (x: Partial<PlanSources> = {}): PlanSources => ({ today, packages: [{ key: 'full', name: 'Full platform', modules: [...ALL, 'portal', 'assistant'], active: true }, { key: 'care', name: 'Care', modules: ALL.filter((m) => m !== 'foster'), active: true }, { key: 'old', name: 'Old', modules: ALL.slice(0, 7), active: false }], sets: null, starters, profiles: null, template: DEFAULT_TEMPLATE, ...x });
const say = (x: object = {}) => answersShape.parse({ name: 'ZZTEST Care', real: 'real', kinds: ['care_management'], counties: ['kern'], programs: ['ecm'], plans: ['P01'], billing: 'agency', staff: '11 to 25', members: 80, records: 'system', adminName: 'Zed Admin', adminEmail: 'zed@x.test', startOn: '2026-06-01', orderReference: 'ORD-1', ...x });
const keys = (p: ReturnType<typeof buildPlan>) => p.lines.map((l) => l.key);

describe('the plan of the guided setup', () => {
  it('asks for what is missing, and for other things for a demo', () => {
    expect(openQuestions(answersShape.parse({}), today).map((x) => x.field)).toEqual(['name', 'real', 'kinds', 'counties', 'programs', 'billing', 'staff', 'records']); expect(openQuestions(say(), today)).toEqual([]);
    expect(openQuestions(say({ startOn: today, orderReference: ' ' }), today).map((x) => x.field)).toEqual(['startOn', 'orderReference']); expect(openQuestions(say({ real: 'demo', startOn: null, orderReference: null, adminName: null, adminEmail: null }), today).map((x) => x.field)).toEqual(['endsOn']);
    expect(() => say({ plans: ['P99'] })).toThrow(/not a health plan/); expect(() => say({ kinds: ['shop'] })).toThrow(); expect(() => say({ counties: ['nowhere'] })).toThrow();
  });
  it('takes the smallest package that holds everything, and says what none holds', () => {
    expect(packageFor(say(), src().packages)).toMatchObject({ key: 'care', missing: [] }); expect(packageFor(say({ programs: ['foster'] }), src().packages)).toMatchObject({ key: 'full', missing: [] });
    const p = buildPlan(say({ programs: ['foster'] }), src({ packages: src().packages.slice(1) })); expect(p.package.missing).toEqual(['Foster care']); expect(p.notes.join(' ')).toContain('Care lacks Foster care');
  });
  it('gives every line a reason, no line twice, and packs before plans before rules before steps', () => {
    const p = buildPlan(say({ kinds: ['care_management', 'behavioral_health', 'foster_family', 'hub'], programs: ['ecm', 'bh', 'foster'] }), src({ profiles: { P01: [{ ruleKey: 'a', programType: 'ecm', label: 'Rule A', value: '3', confirmed: true, source: 'Doc 1' }] } }));
    expect(new Set(keys(p)).size).toBe(keys(p).length); expect(new Set(p.lines.map((l) => l.title)).size).toBe(p.lines.length); for (const l of p.lines) expect(l.why.length, l.key).toBeGreaterThan(3);
    const order = p.lines.map((l) => ['package', 'sets', 'plans', 'rules', 'steps', 'answers'].indexOf(l.group)); expect(order).toEqual([...order].sort((a, b) => a - b)); expect(keys(p).filter((k) => k === 'step:x_county_contract')).toHaveLength(1);
    expect(p.lines.find((l) => l.key === 'step:x_county_contract')!.why).toContain('Foster'); expect(p.cells.map((c) => c.program).sort()).toEqual(['BH', 'ECM']);
    expect(p.roles.map((r) => r.role)).toEqual(['agency_admin', 'privacy_officer', 'supervisor', 'intake_coordinator', 'care_manager', 'clinician', 'billing_specialist']);
  });
  it('does not ask for a step that the standard plan already has', () => {
    const own = structuredClone(DEFAULT_TEMPLATE); own[0]!.tasks.push({ key: 'mine', title: 'enter the dates of the agency’s insurance ', side: 'client', day: 3 }, { key: 'x_backup_admin', title: 'Other words', side: 'client', day: 3 });
    expect(keys(buildPlan(say(), src()))).toContain('step:x_insurance'); const k = keys(buildPlan(say(), src({ template: own }))); expect(k).not.toContain('step:x_insurance'); expect(k).not.toContain('step:x_backup_admin');
    const std = DEFAULT_TEMPLATE.flatMap((s) => s.tasks); for (const x of EXTRA_STEPS) { expect(std.some((t) => t.key === x.beside), x.key).toBe(true); expect(std.some((t) => t.title === x.title), x.key).toBe(false); } expect(new Set(EXTRA_STEPS.map((x) => x.title)).size).toBe(EXTRA_STEPS.length);
  });
  it('uses a starter set, and a single pack only for what the set does not bring', () => {
    const set = { key: 'care', name: 'Care set', why: 'Care management', layers: [{ packId: 'id-starter_ecm', name: 'ECM', version: 3 }] }; const a = say({ programs: ['ecm', 'cs'] });
    expect(keys(buildPlan(a, src({ sets: [set] }))).filter((k) => /^(set|pack):/.test(k))).toEqual(['set:care', 'pack:starter_community_supports', 'pack:starter_crm']);
    const out = buildPlan(a, src({ sets: [set] }), ['set:care']); expect(out.lines.find((l) => l.key === 'set:care')!.out).toBe(true); expect(keys(out)).toContain('pack:starter_ecm');
  });
  it('never calls a rule confirmed that nobody confirmed, and leaves the plan of a removed health plan out', () => {
    const rules = [{ ruleKey: 'a', programType: 'ecm', label: 'Rule A', value: '3 attempts', confirmed: true, source: 'Doc 1' }, { ruleKey: 'b', programType: 'ecm', label: 'Rule B', value: '9', confirmed: false, source: null }, { ruleKey: 'c', programType: 'cs', label: 'Rule C', value: '1', confirmed: true, source: null }];
    const line = buildPlan(say(), src({ profiles: { P01: rules } })).lines.find((l) => l.key === 'rules:P01')!; expect(line).toMatchObject({ why: '1 confirmed, 1 not confirmed', parts: ['Rule A: 3 attempts (Doc 1)'], notConfirmed: ['Rule B'] });
    const gone = buildPlan(say(), src({ profiles: { P01: rules } }), ['cell:P01:ECM', 'agency']); expect(gone.cells).toEqual([]); expect(keys(gone)).not.toContain('rules:P01'); expect(gone.lines[0]!.out).toBe(false); expect(buildPlan(say(), src()).notes.join(' ')).toContain('Not confirmed');
  });
  it('counts the days back from the start date, and says when there is little time', () => {
    const p = buildPlan(say(), src()); for (const l of p.lines.filter((x) => x.due)) { expect(l.due! > today).toBe(true); expect(l.due! <= '2026-06-01').toBe(true); } expect(dueOn(DEFAULT_TEMPLATE, today, '2026-06-01', 30)).toBe('2026-06-01'); expect(p.notes.join(' ')).not.toContain('away');
    expect(buildPlan(say({ startOn: '2026-03-20' }), src()).notes.join(' ')).toContain('18 days away'); expect([...p.left.map((l) => l.due!)]).toEqual([...p.left.map((l) => l.due!)].sort()); expect(p.left.find((l) => l.title.includes('lawyer'))!.who).toBe('other');
  });
  it('asks a demo for no steps, and moves nothing where there is nothing to move', () => {
    const demo = buildPlan(say({ real: 'demo', endsOn: '2026-04-01' }), src()); expect(demo.lines.some((l) => l.group === 'steps' || l.group === 'answers')).toBe(false); expect(demo.notes.join(' ')).toContain('stays a demo');
    const none = buildPlan(say({ records: 'nothing' }), src()); expect(keys(none)).toContain('noimport'); expect(none.left.some((l) => l.title === 'Import a test file and review the results')).toBe(false);
  });
  it('makes a web address name out of any name', () => { expect(slugFrom('ZZTEST Señal & Co.')).toBe('zztest-senal-co'); expect(slugFrom('A')).toBe('agency-a'); expect(slugFrom('***')).toBe('agency-new'); expect(slugFrom('x'.repeat(90)).length).toBeLessThanOrEqual(60); });
});

describe('the onboarding clock', () => {
  it('gives each day to one side, and the days add up', () => {
    const s = splitDays([{ party: 'supportsync', title: 'A', from: '2026-03-02', to: '2026-03-05' }, { party: 'agency', title: 'B', from: '2026-03-05', to: '2026-03-05' }, { party: 'other', title: 'C', from: '2026-03-05', to: '2026-03-07' }, { party: 'hold', title: null, from: '2026-03-07', to: null }], '2026-03-10');
    expect(s).toEqual({ agency: 0, supportsync: 3, other: 2, hold: 3, counted: 8, from: '2026-03-02' }); expect(splitDays([], today)).toMatchObject({ counted: 0, from: null });
  });
  it('moves the start date by the latest step and says which', () => {
    const t = (title: string, due_on: string | null, more: object = {}) => ({ title, status: 'not_started' as const, due_on, required: true, auto_key: null, completed_on: null, ...more }); const p = { status: 'active', target_on: '2026-03-20' };
    expect(forecast(p, [t('A', '2026-03-05')], today)).toMatchObject({ on: '2026-03-20', risk: false }); expect(forecast(p, [t('A', '2026-02-26'), t('B', '2026-02-28'), t('C', '2026-02-01', { required: false })], today)).toMatchObject({ on: '2026-03-24', late: 4, risk: true, why: '“A” is 4 days late, and 1 more step.' });
    expect(forecast({ status: 'on_hold', target_on: '2026-03-20' }, [], today)).toMatchObject({ on: null, risk: true }); expect(forecast(p, [t('Live', null, { status: 'done', auto_key: 'production_on', completed_on: '2026-02-27' })], today)).toMatchObject({ on: '2026-02-27', risk: false }); expect(forecast({ status: 'active', target_on: '2026-02-20' }, [t('A', null)], today)).toMatchObject({ on: null, risk: true });
  });
});
