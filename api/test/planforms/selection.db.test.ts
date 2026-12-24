// Which form a plan asks for, and what the assistant or another record may do to a form: rules from research speak only where nothing is real, a due date counts from the decision on file, and a
// suggestion is never on the form before a person uses it. Every person and plan record here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('selection rules and suggestions', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let rules: typeof import('../../src/modules/planforms/selection.js');
  let facts: typeof import('../../src/modules/planforms/facts.js'); let forms: typeof import('../../src/modules/planforms/forms.js'); let internal: typeof import('../../src/modules/planforms/internal.js'); let scope: typeof import('../../src/modules/assistant/scope.js');
  let ctx: Ctx; let real: Ctx; let payer: { id: string }; let member: { id: string }; let episode: { id: string }; let formId: string;
  const operator = { user: { id: 'op', name: 'ZZTEST Operator' }, role: 'owner', keys: new Set(['forms.map', 'forms.approve']), scopeAgencyId: null, ip: '127.0.0.1', userAgent: 'test' } as never;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); rules = await import('../../src/modules/planforms/selection.js'); facts = await import('../../src/modules/planforms/facts.js');
    forms = await import('../../src/modules/planforms/forms.js'); internal = await import('../../src/modules/planforms/internal.js'); scope = await import('../../src/modules/assistant/scope.js');
    const { runMigrations } = await import('../../src/db/migrate.js'); const { syncObjectTables } = await import('../../src/platform/ddl.js'); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); await runMigrations(); await syncObjectTables();
    const { syncBuiltIn, freshLibrary } = await import('../../src/modules/planforms/library/store.js'); await syncBuiltIn(); await freshLibrary(true); await db.query('delete from pf_rule'); await rules.syncRules(); clock.setClockOffset(new Date('2027-01-12T18:00:00Z').getTime() - Date.now());
    const slug = `zztest-sel-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Selection Agency', slug, timezone: 'America/Los_Angeles' }); const [row] = await db.query<Ctx['agency']>('select * from agency where id = $1', [agency.id]);
    const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.supervisor!, name: 'Sam Supervisor', email: `sam@${slug}.test`, password: 'violet-Harbor-lamp-1!' }); const [m] = await db.query<{ id: string }>('select id from membership where agency_id = $1', [agency.id]);
    ctx = { user: { id, name: 'Sam Supervisor', email: `sam@${slug}.test` }, agency: row!, membership: { id: m!.id, role_id: agency.roles.supervisor!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.supervisor!, key: 'supervisor', name: 'Supervisor', record_access: 'all' }, permissions: new Set<string>(), can: () => true, ip: '127.0.0.1', userAgent: 'test' } as unknown as Ctx;
    real = { ...ctx, agency: { ...ctx.agency, settings: { ...(ctx.agency as unknown as { settings?: object }).settings, platform: { kind: 'production', baaReference: 'ZZTEST-1', baaSignedOn: '2026-12-01' } } } } as unknown as Ctx;
    const program = await engine.createRecord(ctx, 'program', { name: 'ZZTEST ECM', type: 'ecm' }, { system: true }); payer = await engine.createRecord(ctx, 'payer', { name: 'CenCal Health', payer_id: '95386', type: 'medi_cal_mcp' }, { system: true });
    member = await engine.createRecord(ctx, 'member', { first_name: 'Nora', last_name: 'Zztestvega', date_of_birth: '1975-04-04', cin: '90000001A', phone: '8055550170' }, { system: true });
    await engine.createRecord(ctx, 'coverage', { member_id: member.id, payer_id: payer.id, status: 'active', priority: 'primary', subscriber_phone: '8055550199' }, { system: true }).catch(async () => engine.createRecord(ctx, 'coverage', { member_id: member.id, payer_id: payer.id, subscriber_phone: '8055550199' }, { system: true }));
    episode = await engine.createRecord(ctx, 'episode', { member_id: member.id, program_id: program.id, payer_id: payer.id, status: 'open', care_manager_id: id, opened_on: '2027-01-02' }, { system: true });
    await engine.createRecord(ctx, 'eligibility_check', { member_id: member.id, payer_id: payer.id, service_date: '2027-01-11', status: 'active', active: true, run_at: '2027-01-11T18:00:00Z', method: 'manual' }, { system: true });
  });
  afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end(); });
  const subject = () => facts.loadSubject(ctx, { memberId: member.id, episodeId: episode.id });

  it('keeps a proposed rule away from an agency that works for real, until a named person approves it', async () => {
    const s = await subject(); const here = await rules.rulesFor(ctx, s); expect(here.map((r) => r.code)).toContain('CC-ECM-ASM-C'); expect(here.every((r) => r.proposed)).toBe(true); expect(here.map((r) => r.code)).not.toContain('CC-ECM-ASM-H');
    expect(await rules.rulesFor(real, s)).toEqual([]);
    const [c] = await db.query<{ id: string }>(`select id from pf_rule where code = 'CC-ECM-ASM-C'`); await rules.approveRule(operator, c!.id); expect((await rules.rulesFor(real, s)).map((r) => [r.code, r.proposed])).toEqual([['CC-ECM-ASM-C', false]]);
    // A changed rule is proposed again: the approval was for other words.
    const [r] = await db.query<Record<string, unknown>>('select * from pf_rule where id = $1', [c!.id]); await rules.saveRule(operator, c!.id, rules.RuleInput.parse({ ...r, due_days: 45 })); expect(await rules.rulesFor(real, s)).toEqual([]); await rules.saveRule(operator, c!.id, rules.RuleInput.parse({ ...r, due_days: 30 }));
  });
  it('counts a due date only from a decision on file', async () => {
    const due = async () => (await rules.rulesFor(ctx, await subject())).find((r) => r.code === 'CC-ECM-ASM-C')!; expect(await due()).toMatchObject({ due: null, dueWords: 'Within 30 days of the initial service authorization decision' });
    await engine.createRecord(ctx, 'authorization', { member_id: member.id, payer_id: payer.id, episode_id: episode.id, status: 'approved', decision_on: '2027-01-08', start_date: '2027-01-08', end_date: '2027-07-07', number: 'ZZ-1' }, { system: true }); expect((await due()).due).toBe('2027-02-07');
    const o = await forms.options(ctx, { memberId: member.id, episodeId: episode.id }); expect(o.forms.find((f) => f.id === 'FORM-C-EN')).toMatchObject({ rule: 'CC-ECM-ASM-C', due: '2027-02-07' });
  });
  it('lets a person use what the assistant offers, and puts none of it on the form before', async () => {
    const { formDef } = await import('../../src/modules/planforms/maps.js'); const def = formDef('cencal_ecm', 'FORM-D-EN')!; const box = def.controls.find((c) => c.type === 'text' && c.fill === 'staff' && !c.date && !c.options)!;
    formId = String((await engine.createRecord(ctx, 'plan_form', internal.internal({ form_set: 'cencal_ecm', form_id: 'FORM-D-EN', form_title: def.title, form_number: def.number, form_kind: def.kind, member_id: member.id, episode_id: episode.id, payer_id: payer.id, status: 'draft', version: 1, blank_sha256: def.sha256 }), { system: true })).id);
    await scope.asAssistant({ runId: 'zztest' }, () => forms.save(ctx, formId, { text: { [box.name]: 'Fictional goal' } })); let v = await forms.view(ctx, formId); const s = v.suggestions.find((x) => x.from === 'the assistant')!;
    expect(v.controls.find((c) => c.name === box.name)!.text).toBe(''); expect(s.value).toBe('Fictional goal'); expect(v.enteredBy).toEqual({});
    v = await forms.answerSuggestion(ctx, formId, s.id, true); expect(v.controls.find((c) => c.name === box.name)!.text).toBe('Fictional goal'); expect(v.enteredBy[box.name]!.name).toBe('Sam Supervisor'); expect(v.suggestions.some((x) => x.from === 'the assistant')).toBe(false);
  });
  it('shows another record’s phone number beside the box and changes the member’s record only by hand', async () => {
    const s = (await subject()).suggestions.find((x) => x.path === 'member.phone')!; expect(s).toMatchObject({ value: expect.stringMatching(/555\D*0199/), from: 'the coverage', take: true });
    const v = await forms.view(ctx, formId); const offered = v.suggestions.find((x) => x.label === 'Phone'); if (offered) { await forms.answerSuggestion(ctx, formId, offered.id, true); expect((await engine.getRecord(ctx, 'member', member.id)).phone).toMatch(/0199/); }
  });
  it('makes one task for each group of people and closes it when their boxes are complete', async () => {
    const v = await forms.view(ctx, formId); if (!v.todo.length) return; const { tasks } = await forms.assignBlanks(ctx, formId); const open = () => db.query<{ source_key: string }>(`select source_key from o_task where agency_id = $1 and source_key like $2 and status not in ('done', 'completed', 'cancelled')`, [ctx.agency.id, `plan_form:${formId}:blanks:%`]);
    expect((await open()).length).toBe(tasks); await forms.assignBlanks(ctx, formId); expect((await open()).length).toBe(tasks); await forms.cancel(ctx, formId, 'Fictional'); expect(await open()).toEqual([]);
  });
});
