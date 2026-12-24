// What automation rules may write, send and reach, whose access they use, and how they stop. Every person and organization is fictional.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('automation rules stay inside their limits', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let auto: typeof import('../../src/modules/workflow/automation.js'); let app: import('fastify').FastifyInstance; let act: (name: string, input: unknown, who?: any) => Promise<any>;
  let ctx: any; let builder: any; let agencyId: string; const id: Record<string, string> = {}; const net = vi.fn();
  const make = (object: string, data: Record<string, unknown>, who = ctx): Promise<any> => engine.createRecord(who, object, data, { system: true, incomplete: true } as any);
  const rule = (name: string, object: string, body: unknown, who = ctx, enabled = true) => auto.saveRule(who, null, { name: `ZZTEST ${name}`, object, enabled, body });
  const runs = (ruleId: string) => db.query<any>(`select * from auto_run where rule_id = $1 order by started_at, id`, [ruleId]);
  const off = async (ruleId: string) => { await db.query(`update auto_rule set enabled = false where id = $1`, [ruleId]); auto.forgetRules(agencyId); };
  const task = { type: 'create_task', subject: 'Look at this', assignTo: { type: 'record_owner' } };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp(); await app.ready(); engine = await import('../../src/platform/engine.js'); auto = await import('../../src/modules/workflow/automation.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const { runAction } = await import('../../src/platform/actions.js'); act = (name, input, who = ctx) => runAction(who, name, input) as Promise<any>;
    const slug = `zztest-auto-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Automation', slug, timezone: 'America/Los_Angeles' } as any); agencyId = agency.id;
    await (await import('../../src/modules/platform-console/tenant-info.js')).patchPlatformInfo(agencyId, { kind: 'production', baaReference: 'ZZTEST BAA' } as any);
    const person = async (role: string, name: string) => ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' }));
    ctx = await person('agency_admin', 'Ada ZZTEST'); const b: any = await person('intake_coordinator', 'Bea ZZTEST'); const can = b.can.bind(b); builder = Object.assign(Object.create(Object.getPrototypeOf(b)), b, { can: (p: string) => p === 'automation.build' || can(p) });
    vi.stubGlobal('fetch', net);
  }, 180_000);
  afterAll(async () => { vi.unstubAllGlobals(); await app?.close(); await db?.pool.end(); });

  it('refuses to sign, attest, approve, release or submit, whichever action would do it', async () => {
    const no = (object: string, action: unknown) => { try { auto.checkRule(object, { trigger: { type: 'record_created' }, actions: [action] }); return null; } catch (e) { return (e as Error).message; } };
    expect(no('note', { type: 'update_fields', values: { status: 'signed' } })).toMatch(/person does that/);
    expect(no('claim', { type: 'change_stage', stage: 'submitted' })).toMatch(/person does that/);
    expect(no('authorization', { type: 'update_fields', values: { status: 'approved' } })).toMatch(/person does that/);
    expect(no('lead', { type: 'create_record', object: 'note', values: { status: 'signed' } })).toMatch(/person does that/);
    expect(no('note', { type: 'update_fields', values: { status: '{{type}}' } })).toMatch(/person does that/);
    expect(no('member', { type: 'delete_record' })).toMatch(/kept/); expect(no('lead', { type: 'add_comment', body: 'x' })).toMatch(/tasks only/);
    expect(no('referral', { type: 'update_fields', values: { status: 'in_review' } })).toBeNull();
    // The failure path is no way around it.
    expect(no('note', { ...task, onFail: { do: 'actions', actions: [{ type: 'update_fields', values: { status: 'signed' } }] } })).toMatch(/person does that/);
  });
  it('keeps names and health out of notifications and out of the run log', async () => {
    const save = (title: string) => rule('notice', 'referral', { trigger: { type: 'record_created' }, actions: [{ type: 'notify', to: { type: 'record_owner' }, title }] }, ctx, false);
    await expect(save('New referral for {{person_first_name}}')).rejects.toThrow(/cannot include/); await expect(save('{{member.last_name}} arrived')).rejects.toThrow(/cannot include/); await expect(save('Referral {{number}} arrived')).resolves.toBeTruthy();
    const r = await rule('log', 'lead', { trigger: { type: 'record_created' }, conditions: { match: 'all', conditions: [{ field: 'last_name', op: 'eq', value: 'Log' }] }, actions: [{ type: 'create_task', subject: 'Call {{first_name}}', assignTo: { type: 'record_owner' } }, { type: 'update_fields', values: { source_detail: 'Secret words' } }] });
    await make('lead', { first_name: 'Quillon', last_name: 'Log', source: 'phone_call' }); const [run] = await runs(r.id); expect(run.status).toBe('success'); expect(JSON.stringify(run.steps)).not.toMatch(/Quillon|Secret words/); await off(r.id);
  });
  it('calls only registered destinations, and about members only with a current agreement', async () => {
    const org = await make('organization', { name: 'ZZTEST Data partner', type: 'other' }); const { destination } = await act('save_rule_destination', { name: 'ZZTEST hook', url: 'https://hooks.example.test/a', organization_id: org.id });
    await expect(act('save_rule_destination', { name: 'x', url: 'http://hooks.example.test' })).rejects.toThrow(); await expect(act('save_rule_destination', { name: 'x', url: 'https://192.168.1.4/x' })).rejects.toThrow();
    const { destinationFor } = await import('../../src/modules/workflow/destinations.js'); const to = (action: any, object: string) => destinationFor(ctx, action, object);
    expect(await to({ url: 'https://other.example.test/' }, 'organization')).toMatchObject({ why: expect.stringMatching(/not a registered/) }); expect(await to({ destinationId: destination.id }, 'organization')).toHaveProperty('to');
    expect(await to({ destinationId: destination.id }, 'referral')).toMatchObject({ why: expect.stringMatching(/business associate agreement/) });
    const baa = await make('partner_agreement', { organization_id: org.id, type: 'mou', starts_on: '2020-01-01', status: 'active' }); expect(await to({ destinationId: destination.id }, 'referral')).toHaveProperty('why');
    await db.query(`update o_partner_agreement set type = 'baa' where id = $1`, [baa.id]); expect(await to({ destinationId: destination.id }, 'referral')).toHaveProperty('to');
    await db.query(`update o_partner_agreement set expires_on = '2021-01-01' where id = $1`, [baa.id]); expect(await to({ destinationId: destination.id }, 'referral')).toHaveProperty('why'); id.destination = destination.id;
  });
  it('tries an outside call again, then runs the failure path and tells the owner', async () => {

    const { executeActions } = await import('../../src/modules/workflow/actions.js'); const { agencySetup } = await import('../../src/modules/workflow/store.js'); net.mockResolvedValue({ ok: false, status: 503 });
    const env = async (attempt: number) => ({ ctx, object: 'organization', record: { id: '00000000-0000-4000-8000-000000000002' }, scope: {} as any, options: {} as any, calendar: (await agencySetup(agencyId)).calendar, timezone: 'America/Los_Angeles', source: { kind: 'automation' as const, key: 'zz', label: 'ZZTEST' }, tries: 2, attempt });
    const actions: any = [{ type: 'webhook', destinationId: id.destination, onFail: { do: 'actions', actions: [{ type: 'notify', to: { type: 'user', userId: ctx.user.id }, title: 'The call failed' }] } }, { ...task, assignTo: { type: 'user', userId: ctx.user.id } }];
    const first = await executeActions(actions, await env(1));
    expect(first.waiting).toMatchObject({ nextIndex: 0, attempt: 2 }); expect(first.failed).toBe(false); const last = await executeActions(actions, await env(2)); expect(last.waiting).toBeUndefined(); expect(last.results.map((r) => `${r.type}:${r.status}`)).toEqual(['webhook:failed', 'notify:done']);
  });
  it('lets a named access write only its record types and fields', async () => {
    const { access } = await act('save_rule_access', { name: 'ZZTEST Leads', types: [{ object: 'lead', create: false, change: true, delete: false, fields: ['source_detail'] }] });
    const r = await rule('access', 'lead', { trigger: { type: 'button', label: 'Go' }, actions: [{ type: 'update_fields', values: { source_detail: 'A' } }, { type: 'update_fields', values: { best_time: 'B' } }, task], settings: { runAs: { type: 'access', id: access.id } } }); const lead = await make('lead', { first_name: 'ZZTEST', last_name: 'Access', source: 'phone_call', owner_id: ctx.user.id });
    await act('press_rule_button', { rule_id: r.id, record_id: lead.id }); const [run] = await runs(r.id); expect(run.steps.map((s: any) => s.status)).toEqual(['done', 'failed', 'failed']); expect(run.steps[1].detail).toMatch(/does not let this rule set/); const now = await engine.getRecord(ctx, 'lead', lead.id); expect([now.source_detail, now.best_time ?? null]).toEqual(['A', null]);
    await expect(act('delete_rule_access', { id: access.id })).rejects.toThrow(/used by/); await off(r.id); id.lead = lead.id;
    await expect(act('press_rule_button', { rule_id: r.id, record_id: lead.id })).rejects.toThrow();
  });
  it('separates building from turning on', async () => {
    const body = { trigger: { type: 'record_updated' }, conditions: { match: 'all', conditions: [{ field: 'last_name', op: 'eq', value: 'Never' }] }, actions: [task] };
    await expect(rule('b', 'lead', body, builder, true)).rejects.toThrow(/not turn them on/); const r = await rule('b', 'lead', body, builder, false); await expect(auto.switchRule(builder, r.id, true)).rejects.toThrow(/not turn them on/); await auto.switchRule(ctx, r.id, true);
    const next = await auto.saveRule(builder, r.id, { name: r.name, object: 'lead', body: { ...body, actions: [{ ...task, subject: 'Another' }] }, note: 'New words' }); expect([next.version, next.next_version, next.body.actions[0]]).toEqual([1, 2, expect.objectContaining({ subject: 'Look at this' })]);
    const on = await auto.switchRule(ctx, r.id, true); expect([on.version, on.next_version, (on.body.actions[0] as any).subject]).toEqual([2, null, 'Another']); await auto.saveRule(ctx, r.id, { name: r.name, object: 'lead', body: { ...body, actions: [{ ...task, subject: 'Later' }] }, activateAt: new Date(Date.now() + 3600_000) });
    expect((await auto.getRule(agencyId, r.id)).version).toBe(2); await db.query(`update auto_rule set activate_at = now() - interval '1 minute' where id = $1`, [r.id]); await auto.tickAutomation(agencyId); expect((await auto.getRule(agencyId, r.id)).version).toBe(3); await off(r.id);
  });
  it('starts when conditions become true, once per record when asked, and asks about waiting runs', async () => {
    const r = await rule('true', 'lead', { trigger: { type: 'conditions_met' }, conditions: { match: 'all', conditions: [{ field: 'best_time', op: 'eq', value: 'Morning' }] }, actions: [{ type: 'wait', duration: { amount: 1, unit: 'hours' } }, task], settings: { entry: 'once' } });
    const set = (v: Record<string, unknown>) => engine.updateRecord(ctx, 'lead', id.lead!, v, { system: true }); await set({ best_time: 'Morning' }); await set({ source_detail: 'C' }); await set({ best_time: 'Evening' }); await set({ best_time: 'Morning' }); expect((await runs(r.id)).map((x) => x.status)).toEqual(['waiting']);
    await expect(auto.switchRule(ctx, r.id, false)).rejects.toThrow(/waiting/); await expect(auto.deleteRule(ctx, r.id)).rejects.toThrow(/first/); await auto.switchRule(ctx, r.id, false, 'pause'); await db.query(`update auto_run set resume_at = now() - interval '1 minute' where rule_id = $1`, [r.id]); await auto.tickAutomation(agencyId); expect((await runs(r.id))[0].status).toBe('paused');
    await auto.switchRule(ctx, r.id, true); await auto.tickAutomation(agencyId); expect((await runs(r.id))[0].status).toBe('success'); await off(r.id);
  });
  it('stops at its limit and tells the person who answers for it; a failed run goes on where it failed', async () => {
    const r = await rule('limit', 'lead', { trigger: { type: 'button', label: 'Go' }, actions: [{ type: 'update_fields', values: { source_detail: 'D' } }, { type: 'assign_queue', queueId: '00000000-0000-4000-8000-000000000009' }], settings: { runsPerHour: 1 } }); await act('press_rule_button', { rule_id: r.id, record_id: id.lead }); const [one] = await runs(r.id); expect(one.status).toBe('partial');
    expect(await db.query(`select 1 from notification where agency_id = $1 and user_id = $2 and link like $3`, [agencyId, ctx.user.id, `%${r.id}%`])).toHaveLength(1); await expect(act('press_rule_button', { rule_id: r.id, record_id: id.lead })).rejects.toThrow(/limit/); expect((await runs(r.id)).at(-1).status).toBe('stopped_limit');
    const queue = await make('task_queue', { name: 'ZZTEST Queue' }); await auto.saveRule(ctx, r.id, { name: r.name, object: 'lead', body: { ...r.body, actions: [r.body.actions[0], { type: 'assign_queue', queueId: queue.id }], settings: {} } }); const again = await act('rerun_failed_run', { run_id: one.id }); expect(again.status).toBe('success');
    const [last] = (await runs(r.id)).slice(-1); expect(last.steps.map((s: any) => s.type)).toEqual(['assign_queue']); await expect(act('rerun_failed_run', { run_id: one.id })).rejects.toThrow(/already/); await off(r.id);
  });
  it('takes an incoming call only with its key, and answers a wrong one the same way whatever is wrong', async () => {
    const r = await rule('call', 'lead', { trigger: { type: 'incoming_call' }, actions: [{ type: 'update_fields', values: { source_detail: 'Called' } }] }); const { key } = await act('make_rule_call_key', { rule_id: r.id }); const call = (rid: string, k: string | null, record: unknown) => app.inject({ method: 'POST', url: `/api/public/hooks/${rid}`, headers: k ? { authorization: `Bearer ${k}` } : {}, payload: { record } });
    const [wrong, none, missing] = [await call(r.id, 'x'.repeat(43), id.lead), await call(r.id, null, id.lead), await call('00000000-0000-4000-8000-000000000001', key, id.lead)]; expect([wrong.statusCode, none.statusCode, missing.statusCode]).toEqual([401, 401, 401]); expect(new Set([wrong.body, none.body, missing.body]).size).toBe(1);
    const [good, unknown] = [await call(r.id, key, id.lead), await call(r.id, key, 'LEAD-0')]; expect([good.json(), unknown.json()]).toEqual([{ ok: true }, { ok: true }]); expect((await engine.getRecord(ctx, 'lead', id.lead!)).source_detail).toBe('Called'); expect((await runs(r.id)).map((x) => x.status).sort()).toEqual(['failed', 'success']);
    const view = await db.query<any>(`select call_key_hash from auto_rule where id = $1`, [r.id]); expect(view[0].call_key_hash).not.toContain(key); await off(r.id); expect((await call(r.id, key, id.lead)).statusCode).toBe(401);
  });
  it('shows who would enter, hears a comment and works on a task', async () => {
    const seen = await act('preview_rule_entries', { object: 'lead', body: { trigger: { type: 'record_updated' }, conditions: { match: 'all', conditions: [{ field: 'last_name', op: 'eq', value: 'Access' }] }, actions: [task] } }); expect(seen).toMatchObject({ total: 1, hidden: 0 }); expect(seen.records[0].id).toBe(id.lead);
    const r = await rule('task', 'task', { trigger: { type: 'comment_added' }, actions: [{ type: 'add_subtasks', subjects: ['One', 'Two'] }, { type: 'add_follower', who: { type: 'user', userId: builder.user.id } }, { type: 'set_due_date', dueIn: { amount: 2, unit: 'calendar_days' } }, { type: 'move_section', section: 'today' }, { type: 'add_comment', body: 'Done' }] });
    const t = await make('task', { subject: 'ZZTEST parent', assignee_id: ctx.user.id, owner_id: ctx.user.id, status: 'open' }); await (await import('../../src/modules/tasks/service.js')).addComment(ctx, t.id, 'Please look', {}); auto.resetTimedChecks(); await auto.tickAutomation(agencyId); auto.resetTimedChecks(); await auto.tickAutomation(agencyId);
    const all = await runs(r.id); expect(all.map((x) => x.status), JSON.stringify(all[0]?.steps)).toEqual(['success']); expect(all[0].steps.map((s: any) => s.status)).toEqual(['done', 'done', 'done', 'done', 'done']); const now = await engine.getRecord(ctx, 'task', t.id); expect(now.watcher_ids).toContain(builder.user.id); expect(now.due_date).toBeTruthy(); await off(r.id);
  });
  it('starts from any of its starts, and does the other branch for a record that does not meet the conditions', async () => {
    const conditions = { match: 'all', conditions: [{ field: 'last_name', op: 'eq', value: 'Yes' }] }; const other = { type: 'create_task', subject: 'The other way', assignTo: { type: 'record_owner' } }; const base = { trigger: { type: 'record_created' }, conditions, actions: [task], otherwise: [{ type: 'wait', duration: { amount: 1, unit: 'hours' } }, other] };
    const no = (more: Record<string, unknown>) => { try { auto.checkRule('lead', { ...base, ...more } as any); return null; } catch (e) { return (e as Error).message; } };
    expect(no({ more: [{ type: 'button', label: 'Go' }] })).toMatch(/several starts/); expect(no({ conditions: undefined })).toMatch(/needs conditions/); expect(no({ otherwise: [{ type: 'delete_record' }] })).toBeTruthy(); expect(no({})).toBeNull();
    const r = await rule('branches', 'lead', { ...base, more: [{ type: 'field_changed', field: 'source_detail' }] }); const steps = async () => (await runs(r.id)).map((x) => [x.branch, x.status, x.steps.map((s: any) => s.type).join()]);
    const yes = await make('lead', { first_name: 'Zztest', last_name: 'Yes', source: 'phone_call' }); expect(await steps()).toEqual([[null, 'success', 'create_task']]);
    await engine.updateRecord(ctx, 'lead', yes.id, { source_detail: 'E' }, { system: true }); expect(await steps()).toHaveLength(2); await engine.updateRecord(ctx, 'lead', yes.id, { best_time: 'Noon' }, { system: true }); expect(await steps()).toHaveLength(2);
    // The other branch waits, and goes on as the other branch.
    await make('lead', { first_name: 'Zztest', last_name: 'Other', source: 'phone_call' }); expect((await steps()).at(-1)![0]).toBe('otherwise'); expect((await steps()).at(-1)![1]).toBe('waiting');
    await db.query(`update auto_run set resume_at = now() - interval '1 minute' where rule_id = $1 and status = 'waiting'`, [r.id]); await auto.tickAutomation(agencyId); expect((await steps()).at(-1)).toEqual(['otherwise', 'success', 'wait,create_task']); await off(r.id);
  });
  it('adds each ready-made rule as a draft that is off', async () => {
    const { rules } = await act('list_ready_rules', {}); expect(rules.length).toBeGreaterThan(8);
    for (const r of rules.filter((x: any) => !x.rule_id)) { const made = await act('add_ready_rule', { key: r.key }); const row = await auto.getRule(agencyId, made.id); expect([r.key, row.enabled]).toEqual([r.key, false]); }
  });
});
