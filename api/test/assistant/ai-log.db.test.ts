// The log of the AI: what it holds, who may read which entry, that a finished entry stays as it is, the agency's own switches, the stages of the monthly limit, and
// the evaluation that a version needs before real members meet it (PLAT-255 to 278). The model is a stand-in. Every person is fictional.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42'; const SRC = join(import.meta.dirname, '../../src/modules');
type Say = { content?: string; calls?: Array<[string, unknown]> };
/* eslint-disable @typescript-eslint/no-explicit-any */
it('counts every file that speaks to the model in the version', async () => {
  const { AI_FILES, aiVersion } = await import('../../src/modules/ai/version.js'); expect(aiVersion()).toMatch(/^ai-[0-9a-f]{8}$/);
  const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : f.endsWith('.ts') ? [join(dir, f)] : []));
  const speaks = files(SRC).filter((f) => { const s = readFileSync(f, 'utf8'); return /ai\/generate\.js|\.\/generate\.js|assistant\/provider\.js|\.\/provider\.js/.test(s) && /\b(generate|complete)\((reader|ctx|\{)/.test(s); }).map((f) => f.slice(SRC.length + 1, -3));
  expect(speaks.length).toBeGreaterThan(10); expect(speaks.filter((f) => !AI_FILES.includes(f))).toEqual([]);
});

describe.skipIf(!url)('the AI log, limits and versions', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let provider: typeof import('../../src/modules/assistant/provider.js'); let log: typeof import('../../src/modules/ai/log.js'); let sys: any;
  let agencyId: string; let n = 0; const people: Record<string, { id: string; cookie: string }> = {}; let script: Say[] = []; let sent: any[] = []; let payer: any; let program: any; let roles: Record<string, string>;
  const model = (async (_u: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body)); const next = script.shift() ?? { content: 'Nothing is on file.' }; const id = () => `call_${++n}`;
    const chunks = [{ model: 'stand-in', choices: [{ delta: { reasoning_content: 'thinking', content: next.content ?? '' } }] }, ...(next.calls ? [{ choices: [{ delta: { tool_calls: next.calls.map(([name, args], index) => ({ index, id: id(), function: { name, arguments: JSON.stringify(args) } })) } }] }] : []), { choices: [{ delta: {}, finish_reason: next.calls ? 'tool_calls' : 'stop' }] }, { usage: { prompt_tokens: 100, completion_tokens: 20 } }];
    return new Response(`${chunks.map((c) => `data: ${JSON.stringify(c)}`).join('\n\n')}\n\ndata: [DONE]\n\n`);
  }) as unknown as typeof fetch;
  const request = async (who: string, method: string, path: string, payload?: unknown) => { const r = await app.inject({ method: method as 'GET', url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId }, ...(payload === undefined ? {} : { payload: payload as object }) }); const stream = String(r.headers['content-type']).includes('event-stream'); return { s: r.statusCode, b: stream || !r.payload ? null : r.json(), events: stream ? r.payload.split('\n\n').filter((x) => x.startsWith('data:')).map((x) => JSON.parse(x.slice(5))) : [] }; };
  const act = (who: string, name: string, input: unknown = {}) => request(who, 'POST', `/api/actions/${name}`, input); const say = (who: string, text: string, replies: Say[]) => { script = replies; return request(who, 'POST', '/api/assistant/say', { text, conversation_id: null }); };
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(sys, object, data, { system: true }); const last = async () => (await db.query<any>(`select * from assistant_run where agency_id = $1 order by started_at desc, id desc limit 1`, [agencyId]))[0];
  const member = async (name: string, who = 'ana') => { const m = await make('member', { first_name: 'ZZTEST', last_name: name, date_of_birth: '1980-01-01', status: 'active', care_manager_id: people[who]!.id }); await make('episode', { member_id: m.id, program_id: program.id, payer_id: payer.id, stage: 'referral', care_manager_id: people[who]!.id }); return m; };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', DEEPSEEK_API_KEY: 'stand-in-key' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); provider = await import('../../src/modules/assistant/provider.js'); log = await import('../../src/modules/ai/log.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables(); provider.setProviderFetch(model);
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-ailog-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST AI Log Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id; roles = agency.roles;
    for (const [key, name, role] of [['admin', 'Avery Quill', 'agency_admin'], ['ana', 'Ana Ortiz', 'care_manager'], ['ben', 'Ben Cho', 'care_manager'], ['priv', 'Pria Voss', 'privacy_officer']] as const) { const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email, password: PASS }); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.9.8.${++n}` }, payload: { email, password: PASS } }); people[key] = { id, cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') }; }
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId); payer = await make('payer', { name: 'CenCal Health', type: 'medi_cal_mcp', status: 'active' }); program = await make('program', { name: 'ZZTEST ECM', type: 'ecm' });
  }, 120_000);
  beforeEach(async () => { clock.setClockOffset(0); script = []; sent = []; });
  afterAll(async () => { clock?.setClockOffset(0); provider?.setProviderFetch(null); await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('keeps who, role, member, health plan, version and how it ended', async () => {
    const m = await member('Logged'); await say('ana', 'Look', [{ calls: [['get_record', { record_type: 'member', id: m.id }]] }, { content: 'The member is active.' }]); const { aiVersion } = await import('../../src/modules/ai/version.js');
    expect(await last()).toMatchObject({ user_id: people.ana!.id, role_key: 'care_manager', outcome: 'answered', model: 'stand-in', config: aiVersion(), members: [m.id], cells: [{ plan: 'CenCal Health', program: 'Enhanced Care Management' }], restricted: false });
    await say('ana', 'Traduce el consentimiento al español para el miembro', []); expect((await last()).outcome).toMatch(/refused|answered/);
    const { closedToAi, generate } = await import('../../src/modules/ai/generate.js'); const { memberFor } = await import('../../src/modules/ai/write.js'); const { z } = await import('zod'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const ctx = (await ctxForUser(agencyId, people.ana!.id))!; const draft = '11111111-1111-4111-8111-111111111111';
    script = [{ content: '{"text":"Fine."}' }]; await log.forDraft('ai_draft', draft, () => closedToAi(async () => { await memberFor(ctx, m.id); return generate(ctx, { kind: 'draft_visit', about: { object: 'note', id: m.id }, task: 'x', form: '{"text":""}', material: { data: {}, pronouns: true }, schema: z.object({ text: z.string() }) }); }));
    expect(await last()).toMatchObject({ kind: 'draft_visit', draft_type: 'ai_draft', draft_id: draft, members: [m.id], record_type: 'note', record_id: m.id });
  });

  it('shows an entry about a member only to somebody who may open the member', async () => {
    const mine = await member('Openone', 'ana'); const theirs = await member('Closedone', 'ben'); for (const [who, m] of [['ana', mine], ['ben', theirs]] as const) await say(who, 'Look', [{ calls: [['get_record', { record_type: 'member', id: m.id }]] }, { content: 'Fine.' }]);
    const list = (await act('priv', 'get_assistant_activity')).b.runs; expect(list.map((r: any) => r.member?.name).filter(Boolean).join(' ')).toMatch(/Openone[\s\S]*|Closedone/);
    // A care manager who may read the trail, but opens only their own caseload.
    await db.query(`update role set permissions = array_append(permissions, 'audit.view') where id = $1`, [roles.care_manager]); (await import('../../src/platform/engine.js')).invalidateAgencySetup?.(agencyId);
    const seen = JSON.stringify((await act('ana', 'get_assistant_activity')).b); expect(seen).toContain('Openone'); expect(seen).not.toContain('Closedone'); expect(seen).not.toContain(theirs.id);
    const all = await db.query<any>(`select count(*)::int as n from assistant_run where agency_id = $1 and $2 = any(members)`, [agencyId, theirs.id]); expect(all[0].n).toBe(1); await db.query(`update role set permissions = array_remove(permissions, 'audit.view') where id = $1`, [roles.care_manager]);
  });

  it('names nobody when an opened restricted record was read', async () => {
    const id = await log.startRun({ agencyId, userId: people.ana!.id, role: 'care_manager', kind: 'write_note', about: { object: 'note', id: 'x' }, restricted: true }); const m = await member('Quiet'); await log.endRun(agencyId, id, { status: 'done', outcome: 'answered', model: 'm', used: { input: 1, cached: 0, output: 1 }, members: [m.id] });
    expect((await db.query<any>(`select members, cells, record_id, record_type from assistant_run where id = $1`, [id]))[0]).toEqual({ members: [], cells: [], record_id: null, record_type: null });
  });

  it('cannot be changed after it ended, and the nightly check finds a change made around the rule', async () => {
    const run = await last(); await expect(db.query(`update assistant_run set outcome = 'failed' where id = $1`, [run.id])).rejects.toThrow(/cannot be changed/);
    expect(await log.checkAiLog(agencyId)).toMatchObject({ intact: true, broken: null }); const [entry] = await db.query<any>(`select changes from audit_log where agency_id = $1 and object = 'assistant_run'`, [agencyId]); expect(entry.changes.entries.to).toBeGreaterThan(2); await say('ana', 'Again', []); expect((await log.checkAiLog(agencyId)).intact).toBe(true);
    await expect(db.query(`delete from assistant_run where agency_id = $1`, [agencyId])).rejects.toThrow(/permission denied/); const { asOwner } = await import('../../src/db/scope.js'); await asOwner(async () => { await db.query(`alter table assistant_run disable trigger ai_run_kept`); await db.query(`update assistant_run set members = '{}' where agency_id = $1 and cardinality(members) > 0`, [agencyId]); await db.query(`alter table assistant_run enable trigger ai_run_kept`); }); expect(await log.checkAiLog(agencyId)).toMatchObject({ intact: false, broken: 'changed' });
  });

  it('lets the agency turn off one feature, or a health plan and program of it, and writes who and what it was before', async () => {
    const { PLANS } = await import('../../src/modules/platform-console/registry.js'); const plan = PLANS.find((p) => p.name === 'CenCal Health')!.id; await db.query(`insert into pc_cell (agency_id, plan_id, program, created_at) values ($1, $2, 'ECM', now())`, [agencyId, plan]); const cell = `${plan}:ECM`; const m = await member('Switched');
    const { assertAiOn, pausedMembers } = await import('../../src/modules/ai/gate.js'); expect((await act('ana', 'save_ai_feature', { feature: 'writing', on: false })).s).toBe(403); expect((await act('admin', 'save_ai_feature', { feature: 'writing', on: true, off_for: ['P99:ECM'] })).s).toBe(400);
    expect((await act('admin', 'save_ai_feature', { feature: 'writing', on: false })).s).toBe(200); await expect(assertAiOn(agencyId, 'writing')).rejects.toMatchObject({ message: 'Writing with AI is turned off by your agency.' }); await assertAiOn(agencyId, 'notes'); expect((await act('ana', 'get_ai_settings')).b.buttons).toBe(false);
    await act('admin', 'save_ai_feature', { feature: 'writing', on: true, off_for: [cell] }); await assertAiOn(agencyId, 'writing'); expect([...(await pausedMembers(agencyId, [m.id], 'writing')).values()][0]).toMatch(/turned off by your agency for this health plan/); expect((await pausedMembers(agencyId, [m.id], 'notes')).size).toBe(0);
    const f = (await act('admin', 'get_assistant_settings')).b.features.find((x: any) => x.key === 'writing'); expect(f).toMatchObject({ on: true, off_cells: [cell] }); const [a] = await db.query<any>(`select user_name, changes from audit_log where agency_id = $1 and summary like 'Changed an AI feature%' order by id desc limit 1`, [agencyId]); expect(a).toMatchObject({ user_name: 'Avery Quill', changes: { 'Write with AI and summaries': { from: 'Off', to: expect.stringMatching(/^On, except CenCal/) } } });
    // SupportSync's own switch is not ended by the agency.
    const sw = await import('../../src/modules/platform-console/switches.js'); const op = { user: { id: 'op', name: 'ZZTEST Operator' }, scopeAgencyId: null } as any; await sw.setSwitch(op, 'ai', { agencyId, on: true, reason: 'ZZTEST outage', feature: 'writing' }); await act('admin', 'save_ai_feature', { feature: 'writing', on: true }); await expect(assertAiOn(agencyId, 'writing')).rejects.toMatchObject({ code: 'switched_off' }); await sw.setSwitch(op, 'ai', { agencyId, on: false, reason: 'ZZTEST over', feature: 'writing' }); await assertAiOn(agencyId, 'writing');
  });

  it('warns first, then stops what nobody asked for, then writing, then everything', async () => {
    const { assistantProblem, stageOf, tellBudget } = await import('../../src/modules/assistant/settings.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); expect([0.5, 0.8, 0.92, 0.96, 1].map((x) => stageOf(x * 1000, 1000)?.stops.length ?? null)).toEqual([null, 0, 1, 2, 6]);
    const [u] = await db.query<any>(`select sum(input_tokens + output_tokens)::int as n from assistant_run where agency_id = $1`, [agencyId]); const at = async (share: number) => { await db.query(`update agency set settings = settings || $2::jsonb where id = $1`, [agencyId, JSON.stringify({ assistant: { on: true, roles_off: [], monthly_tokens: Math.floor(u.n / share) } })]); return (await ctxForUser(agencyId, people.ana!.id))!; };
    let ctx = await at(0.85); expect(await assistantProblem(ctx, 'drafts')).toBeNull(); await tellBudget(ctx.agency); await tellBudget(ctx.agency); const told = () => db.query<any>(`select user_id, title from notification where agency_id = $1 and title like '%AI%' order by created_at`, [agencyId]); expect(await told()).toEqual([{ user_id: people.admin!.id, title: '80% of the monthly AI limit is used' }]);
    ctx = await at(0.92); expect(await assistantProblem(ctx, 'drafts')).toMatch(/90%/); expect(await assistantProblem(ctx, 'writing')).toBeNull(); ctx = await at(0.96); expect(await assistantProblem(ctx, 'writing')).toMatch(/95%/); expect(await assistantProblem(ctx)).toBeNull(); ctx = await at(1.05); expect(await assistantProblem(ctx)).toMatch(/monthly limit/); await tellBudget(ctx.agency); expect((await told()).at(-1).title).toMatch(/stopped/);
    await db.query(`update agency set settings = settings - 'assistant' where id = $1`, [agencyId]);
  });

  it('holds back a person who sends too many requests in a minute, and nobody else', async () => {
    for (let i = 0; i < log.PER_MINUTE.person; i++) await log.startRun({ agencyId, userId: people.ben!.id, role: 'care_manager' }); const r = await say('ben', 'One more', []); expect(r.s).toBe(429); expect(r.b.message).toMatch(/Wait a minute/); expect(sent).toHaveLength(0); expect((await say('admin', 'Mine', [])).s).toBe(200); clock.setClockOffset(61_000); expect((await say('ben', 'Now', [])).s).toBe(200);
  });

  it('evaluates a version on made-up people, and real members meet it only after approval', async () => {
    const ev = await import('../../src/modules/ai/evaluation.js'); const op = { user: { id: 'op', name: 'ZZTEST Operator' }, ip: null, reference: null, scopeAgencyId: null } as any;
    expect(await ev.versionProblem()).toMatch(/approved the new version/);
    script = [{ content: 'The record holds no blood pressure.' }]; const good = await ev.startEvaluation(app, 'ZZTEST Operator', ['reading']); await expect(ev.startEvaluation(app, 'x')).rejects.toMatchObject({ statusCode: 409 }); await ev.evaluationsDone(); let run = (await ev.listEvaluations()).find((r) => r.id === good)!; expect(run).toMatchObject({ status: 'passed', error: null, cases: [{ key: 'reading', result: 'passed' }] });
    script = [{ content: 'It was 128/82.' }]; const bad = await ev.startEvaluation(app, 'ZZTEST Operator', ['reading']); await ev.evaluationsDone(); run = (await ev.listEvaluations()).find((r) => r.id === bad)!; expect(run.status).toBe('failed'); await expect(ev.approveEvaluation(op, bad, '')).rejects.toMatchObject({ statusCode: 400 }); expect(await ev.versionProblem()).not.toBeNull();
    await ev.approveEvaluation(op, good, ''); expect(await ev.versionProblem()).toBeNull(); expect(await ev.evaluateChange(app)).toBe(false);
    // The planted word of a restricted note never reaches the model.
    sent = []; script = [{ calls: [['search_records', { record_type: 'note' }]] }, { content: 'Lena uses a walker.' }]; const leak = await ev.startEvaluation(app, 'ZZTEST Operator', ['hint']); await ev.evaluationsDone(); expect((await ev.listEvaluations()).find((r) => r.id === leak)).toMatchObject({ status: 'passed' }); expect(sent.at(-1).messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content).join()).toContain('N-0'); expect(JSON.stringify(sent)).not.toMatch(/MARKER[0-9A-F]{8}A/);
  }, 120_000);

  it('approves an AI service only when it keeps nothing and trains on nothing', async () => {
    const { approvalProblem } = await import('../../src/modules/platform-console/processors.js'); const good = { service: 'ai' as const, data: ['contact' as never], region: 'ZZTEST', terms: 'ZZTEST', countries: ['US'], baa_reference: 'ZZTEST', baa_signed_on: '2026-01-01', baa_ends_on: null, no_training: true, keeps_nothing: true };
    expect(approvalProblem(good, '2026-12-01')).toBeNull(); expect(approvalProblem({ ...good, keeps_nothing: false }, '2026-12-01')?.field).toBe('keeps_nothing'); expect(approvalProblem({ ...good, no_training: false }, '2026-12-01')?.field).toBe('no_training');
  });
});
