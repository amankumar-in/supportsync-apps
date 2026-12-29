// What the first trial with the real model showed (care plan suggestions), with recorded answers in its place: wording never costs a goal, only what is not on file does, and no diagnosis goes missing without a word. Every person is fictional.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('Care plan suggestions, with recorded answers', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let provider: typeof import('../../src/modules/assistant/provider.js'); let sys: import('../../src/lib/context.js').Ctx;
  let agencyId: string; const people: Record<string, { id: string; cookie: string }> = {}; let answers: string[] = []; let sent: any[] = [];
  const model = (async (_u: string, init: { body: string }) => { sent.push(JSON.parse(init.body)); const content = answers.shift() ?? '{}'; return new Response(`data: ${JSON.stringify({ model: 'stand-in', choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`); }) as unknown as typeof fetch;
  const request = async (who: string, method: string, path: string, payload?: unknown) => { const r = await app.inject({ method: method as 'GET', url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId }, ...(payload === undefined ? {} : { payload: payload as object }) }); let b: any = null; try { b = r.json(); } catch { b = r.body; } return { s: r.statusCode, b }; };
  const act = (who: string, name: string, input: unknown = {}) => request(who, 'POST', `/api/actions/${name}`, input);
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(sys, object, data, { system: true });
  const said = () => JSON.stringify(sent.map((x) => x.messages));
  const member = (last: string, more: Record<string, unknown> = {}) => make('member', { first_name: 'ZZTEST', last_name: last, date_of_birth: '1980-01-01', status: 'active', pronouns: 'they_them', care_manager_id: people.ana!.id, ...more });
  const noteOf = (m: string, more: Record<string, unknown> = {}) => make('note', { member_id: m, type: 'care_coordination', service_date: '2026-11-04', status: 'draft', author_id: people.ana!.id, owner_id: people.ana!.id, ...more });

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', DEEPSEEK_API_KEY: 'stand-in-key' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); provider = await import('../../src/modules/assistant/provider.js'); provider.setProviderFetch(model);
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-plan-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Plan Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    for (const [key, name, role] of [['admin', 'Avery Quill', 'agency_admin'], ['ana', 'Ana Ortiz', 'care_manager'], ['sam', 'Sam Vale', 'supervisor'], ['rel', 'Rel Moss', 'outreach_marketing']] as const) { const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email, password: PASS }); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email, password: PASS } }); people[key] = { id, cookie: r.cookies.map((c) => `${c.name}=${c.value}`).join('; ') }; }
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
  }, 120_000);
  beforeEach(() => { clock.setClockOffset(0); answers = []; sent = []; });
  afterAll(async () => { clock?.setClockOffset(0); provider?.setProviderFetch(null); await app?.close(); await db?.pool.end().catch(() => undefined); });

  const draft = async (last: string) => {
    const m = await member(last, { pronouns: null }); const program = await make('program', { name: `ZZTEST ECM ${last}`, type: 'ecm' }); const episode = await make('episode', { member_id: m.id, program_id: program.id, stage: 'outreach' }); const plan = await make('care_plan', { member_id: m.id, episode_id: episode.id, status: 'draft' });
    await make('diagnosis', { member_id: m.id, code: 'I50.9', description: 'Heart failure', status: 'active' }); const n = await noteOf(m.id, { narrative: 'Walks to the store with difficulty. Misses the bus to the clinic.' }); await db.query(`update o_note set status = 'signed', signed_at = now() where id = $1`, [n.id]);
    return { m, plan };
  };
  const goal = (over: object = {}) => ({ field: 'new_goal', value: 'Get to clinic visits without missing them', domain: 'physical_developmental', months: 3, why: 'He misses the bus.', steps: ['He has a ride for each visit'], actions: [{ what: 'Book his rides', who: 'staff', days: 7 }], covers: [], sources: [{ source: 'R1', quote: 'Misses the bus to the clinic' }], ...over });
  /** What the record names with no diagnosis, and which goal deals with the one need here. */
  const NAMED = '{"matters": []}'; const matched = (goal: number) => JSON.stringify({ needs: [{ item: 'N1', goal }] });
  const said_ = (...suggestions: object[]) => JSON.stringify({ suggestions });

  it('keeps a goal that only says he or his, drops one whose quote is nowhere, and names the diagnosis that got no goal', async () => {
    const { plan } = await draft('Trial');
    // The first answer, then what was asked to be worded again (the stand-in says “he” again), then the need that was passed over.
    answers = [NAMED, said_(goal(), goal({ value: 'Sleep through the night', why: 'Poor sleep.', steps: ['Sleeps six hours'], actions: [], sources: [{ source: 'R1', quote: 'awake all night long' }] })), said_(goal()), matched(0), JSON.stringify({ suggestions: [], open: [] }), matched(0)];
    const r = await act('ana', 'suggest_for_plan', { plan_id: plan.id }); expect(r.s).toBe(200);
    expect(r.b.suggestions).toHaveLength(1); const [kept] = r.b.suggestions;
    expect(kept.value).toBe('Get to clinic visits without missing them'); expect(JSON.stringify([kept.why, kept.goal])).not.toMatch(/\b(he|his|him)\b/i); expect(kept.why).toContain('ZZTEST');
    expect(sent).toHaveLength(6); expect(JSON.stringify(sent[4].messages)).toContain('which have no goal yet');
    const list = (await act('ana', 'list_plan_suggestions', { plan_id: plan.id })).b; expect(list.open).toEqual([{ label: 'Heart failure', why: 'No suggestion covers it.' }]); expect(list.left).toBe(1);
    const [log] = await db.query<{ error: string }>(`select error from assistant_run where agency_id = $1 and kind = 'draft_plan_part' and error is not null order by started_at desc limit 1`, [agencyId]);
    expect(log!.error).toContain('no_source_on_file'); expect(log!.error).not.toMatch(/sleep|night|clinic/i);
  });

  it('asks again for the need passed over, and it is no longer open once a goal deals with it', async () => {
    const { plan } = await draft('Second');
    const heart = goal({ value: 'Breathe easier and know when to call', why: 'Heart failure is on file.', steps: ['Knows which signs mean a call'], actions: [], covers: ['N1'], sources: [{ source: 'R2', quote: 'Heart failure' }] });
    answers = [NAMED, said_(goal({ why: 'Misses the bus.', steps: [], actions: [] })), matched(0), said_(heart), matched(2)];
    const r = await act('ana', 'suggest_for_plan', { plan_id: plan.id }); expect(r.b.suggestions.map((s: any) => s.value)).toContain('Breathe easier and know when to call');
    expect((await act('ana', 'list_plan_suggestions', { plan_id: plan.id })).b.open).toEqual([]);
    // Dismissed, it is open again.
    await act('ana', 'decide_plan_suggestion', { id: r.b.suggestions.find((s: any) => /Breathe/.test(s.value)).id, used: false });
    expect((await act('ana', 'list_plan_suggestions', { plan_id: plan.id })).b.open).toEqual([{ label: 'Heart failure', why: 'The suggestion for it was dismissed.' }]);
  });
});
