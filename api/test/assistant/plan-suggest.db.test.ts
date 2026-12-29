// What the first trial with the real model showed (care plan suggestions), with recorded answers in its place: neither wording nor one line that cannot be checked costs a goal, and no diagnosis goes missing without a word. Every person is fictional.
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
  const goal = (over: object = {}) => ({ field: 'new_goal', value: 'Get to clinic visits without missing them', domain: 'physical_developmental', months: 3, why: 'He misses the bus.', steps: ['He has a ride for each visit'], actions: [{ what: 'Book his rides', who: 'staff', days: 7, step: 1 }], covers: [], sources: [{ source: 'R1', quote: 'Misses the bus to the clinic' }], ...over });
  /** What the record names with no diagnosis, and which goal deals with the one need here. */
  const NAMED = '{"matters": []}'; const matched = (goal: number) => JSON.stringify({ needs: [{ item: 'N1', goal }] });
  const said_ = (...suggestions: object[]) => JSON.stringify({ suggestions });

  it('keeps a goal that only says he or his, marks one whose quote is nowhere, and names the diagnosis that got no goal', async () => {
    const { plan } = await draft('Trial');
    // The first answer, then what was asked to be worded again (the stand-in says “he” again), then the need that was passed over.
    answers = [NAMED, said_(goal(), goal({ value: 'Sleep through the night', why: 'Poor sleep.', steps: ['Sleeps six hours'], actions: [], sources: [{ source: 'R1', quote: 'awake all night long' }] }), goal({ value: '' })), said_(goal()), matched(0), JSON.stringify({ suggestions: [], open: [] }), matched(0)];
    const r = await act('ana', 'suggest_for_plan', { plan_id: plan.id }); expect(r.s).toBe(200);
    expect(r.b.suggestions).toHaveLength(2); const [kept, doubted] = [...r.b.suggestions].sort((a: any) => (a.value === 'Sleep through the night' ? 1 : -1));
    expect(doubted.doubts.map((d: any) => d.why)).toEqual(['Nothing on file is quoted for this.', 'No action gets this step done yet.']); expect(kept.doubts).toEqual([]);
    expect(kept.value).toBe('Get to clinic visits without missing them'); expect(JSON.stringify([kept.why, kept.goal])).not.toMatch(/\b(he|his|him)\b/i); expect(kept.why).toContain('ZZTEST');
    expect(kept.goal.actions.map((a: any) => a.step)).toEqual([1]);
    expect(sent).toHaveLength(6); expect(JSON.stringify(sent[4].messages)).toContain('which have no goal yet');
    const list = (await act('ana', 'list_plan_suggestions', { plan_id: plan.id })).b; expect(list.open).toEqual([{ label: expect.stringMatching(/^Heart failure (came up in|is on file)/), why: 'No goal covers it yet.' }]); expect(list.left).toBe(1);
    const [log] = await db.query<{ error: string }>(`select error from assistant_run where agency_id = $1 and kind = 'draft_plan_part' and error is not null order by started_at desc limit 1`, [agencyId]);
    expect(log!.error).toContain('no_content'); expect(log!.error).not.toMatch(/sleep|night|clinic/i);
  });

  it('asks again for the need passed over, and it is no longer open once a goal deals with it', async () => {
    const { plan } = await draft('Second');
    const heart = goal({ value: 'Breathe easier and know when to call', why: 'Heart failure is on file.', steps: ['Knows which signs mean a call'], actions: [{ what: 'Go over the signs with them', who: 'staff', days: 5, step: 1 }], covers: ['N1'], sources: [{ source: 'R2', quote: 'Heart failure' }] });
    // A goal with nothing in it is asked about once and, still empty, not offered.
    const empty = said_(goal({ why: 'Misses the bus.', steps: [], actions: [] }));
    answers = [NAMED, empty, empty, said_(heart), matched(1)];
    const r = await act('ana', 'suggest_for_plan', { plan_id: plan.id }); expect(r.b.suggestions.map((s: any) => s.value)).toContain('Breathe easier and know when to call');
    expect((await act('ana', 'list_plan_suggestions', { plan_id: plan.id })).b.open).toEqual([]);
    // Dismissed, it is open again.
    await act('ana', 'decide_plan_suggestion', { id: r.b.suggestions.find((s: any) => /Breathe/.test(s.value)).id, used: false });
    expect((await act('ana', 'list_plan_suggestions', { plan_id: plan.id })).b.open).toEqual([{ label: 'Heart failure is on file', why: 'The suggestion for it was dismissed.' }]);
  });

  it('never loses a goal for one line: it is marked, the emergency number is nobody\u2019s fact, and each action comes inside its step', async () => {
    const { plan } = await draft('Lines'); const pauses = provider.PAUSES.patient; provider.PAUSES.patient = [1, 1, 1];
    const falls = goal({ value: 'Stay safe from falls', why: 'Two falls.', actions: [], steps: [
      { what: 'You know when to call 911 after a fall', days: 7, actions: [{ what: 'Go over when to call 911', who: 'staff', days: 5 }] },
      { what: 'You check your blood pressure daily', days: 30, actions: [{ what: 'Call 97 times about rails', who: 'staff', days: 20 }] }] });
    // The service answers with an error twice first; the pause is waited out.
    const real = model; let broken = 2; provider.setProviderFetch((async (u: string, init: { body: string }) => (broken-- > 0 ? new Response('down', { status: 500 }) : (real as any)(u, init))) as unknown as typeof fetch);
    answers = [NAMED, said_(falls), said_(falls), matched(1), said_(), matched(1)];
    const r = await act('ana', 'suggest_for_plan', { plan_id: plan.id }); provider.setProviderFetch(model); provider.PAUSES.patient = pauses;
    expect(r.s).toBe(200); expect(r.b.suggestions).toHaveLength(1); const [kept] = r.b.suggestions;
    expect(kept.goal.actions.map((a: any) => [a.what, a.step])).toEqual([['Go over when to call 911', 1], ['Call 97 times about rails', 2]]);
    expect(kept.doubts).toEqual([{ line: 'Call 97 times about rails', why: '97 is not on file.' }, { line: 'You check your blood pressure daily', why: 'How often and at which reading is for the doctor to say. Nothing on file says it.' }].sort((a, b) => kept.doubts.findIndex((d: any) => d.line === a.line) - kept.doubts.findIndex((d: any) => d.line === b.line)));
    const { unordered } = await import('../../src/modules/ai/plan-suggest.js');
    expect(unordered('Check your weight every morning', 'Weigh yourself each day. Order of the doctor.')).toBe(false); expect(unordered('Check your weight every morning', 'Takes a water pill each day. Gained weight.')).toBe(true);
    expect(unordered('Ask your doctor how often to check your blood sugar each week', '')).toBe(false); expect(unordered('Check your pill organizer each week', '')).toBe(false);
  });

  it('saves with each action the step it gets done, also on a step that gets its id only now', async () => {
    const { plan } = await draft('Third'); const [row] = await db.query<{ episode_id: string }>(`select episode_id from o_care_plan where id = $1`, [plan.id]); const episode_id = row!.episode_id;
    const r = await act('ana', 'start_care_plan', { episode_id, care_plan_id: plan.id, goals: [{ domain: 'transportation', text: 'Get to the clinic', objectives: [{ text: 'A ride is set up.' }, { text: 'The first visit is kept.' }], interventions: [{ description: 'Go along to the first visit', responsible_type: 'staff', step: 2 }, { description: 'Say which days work', responsible_type: 'member' }] }] }); expect(r.s).toBe(200);
    const [goal_] = await db.query<{ id: string }>(`select id from o_care_plan_goal where care_plan_id = $1`, [plan.id]); const [steps] = [(await (await import('../../src/platform/engine.js')).getRecord(sys, 'care_plan_goal', goal_!.id)).objectives as Array<{ id: string; text: string }>];
    const actions = await Promise.all((await db.query<{ id: string }>(`select id from o_care_plan_intervention where goal_id = $1 order by position`, [goal_!.id])).map(async (a) => (await import('../../src/platform/engine.js')).getRecord(sys, 'care_plan_intervention', a.id)));
    expect(steps!.every((o) => o.id)).toBe(true); expect(actions.map((a) => a.step_id || null)).toEqual([steps![1]!.id, null]);
  });
});
