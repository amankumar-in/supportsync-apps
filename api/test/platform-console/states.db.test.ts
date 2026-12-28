// New states, on a real database: what is there from the start and how sure it is, who may see and change it, the gates with a second person, what an edit survives, the lookout, and Today.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FACTORS, GATES, METHOD, STEPS, STOPS } from '../../src/modules/platform-console/work/states-method.js';
import { SEED_BASE, SEED_LOOKOUT, SEED_STATES } from '../../src/modules/platform-console/work/states-seed.js';
import { consoleArea, plus, type Area } from './console-area-c.js';

const url = process.env.TEST_DATABASE_URL; const ROOT = '/api/console/states';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('states', () => {
  let t: Area; let today: string; const sql = <T extends object = any>(q: string, v: any[] = []) => t.db.query<T>(q, v) as Promise<T[]>;
  const wipe = async () => { await sql(`delete from pc_state`); await sql(`delete from pc_change_event where change_id in (select id from pc_change where kind = 'opportunity')`); await sql(`delete from pc_change where kind = 'opportunity'`); await sql(`delete from pc_watch where purpose = 'opportunity'`); await sql(`delete from pc_approval where kind = 'state_gate'`); };
  const list = async (as = 'one') => (await t.call(as, 'GET', ROOT)).body; const page = async (code: string, as = 'one') => (await t.call(as, 'GET', `${ROOT}/${code}`)).body; const items = async (as = 'one') => (await t.call(as, 'GET', '/api/console/today')).body.items;
  const put = (code: string, path: string, body: any, as = 'one') => t.call(as, 'PUT', `${ROOT}/${code}/${path}`, body); const post = (code: string, path: string, body: any = {}, as = 'one') => t.call(as, 'POST', `${ROOT}/${code}/${path}`, body); const good = (r: { status: number; said: string }) => { expect([200, 201], r.said).toContain(r.status); return r as any; };
  const step = async (code: string, ...keys: string[]) => { for (const k of keys) good(await put(code, `steps/${k}`, { done: true, note: 'ZZTEST confirmed' })); }; const clear = async (code: string, ...keys: string[]) => { for (const k of keys) good(await put(code, `stops/${k}`, { answer: 'clear', note: 'ZZTEST letter' })); };
  const pass = async (code: string) => { const a = good(await post(code, 'ask')); good(await t.approve('two', a.body.id)); }; const add = async (code: string) => good(await t.call('one', 'POST', ROOT, { code }));
  const FACT = { program: 'ZZTEST program', label: 'Who pays', value: 'Health plans', certainty: 'read', source_title: 'ZZTEST manual', source_link: 'https://state.example/manual', source_dated: 'Jan 2026' };
  const find = async (over: any = {}) => good(await t.call('one', 'POST', `${ROOT}/findings`, { title: 'ZZTEST opening', what: 'A new program was announced.', publisher: 'ZZTEST State', source_title: 'ZZTEST notice', source_link: 'https://state.example/notice', certainty: 'excerpt', us_state: 'TX', ...over })).body.id as string;
  beforeAll(async () => { t = await consoleArea(url!, 'States', '10.8.7'); today = (await import('../../src/lib/agency-date.js')).dayIn('America/Los_Angeles'); }, 180_000);
  beforeEach(wipe, 30_000);
  afterAll(async () => { await wipe(); await t.end(); }, 60_000);

  it('starts with the researched states, their scores and the lookout, and never adds them twice', async () => {
    const [a] = await Promise.all([t.call('one', 'GET', ROOT), t.call('two', 'GET', ROOT)]); expect(a.status, a.said).toBe(200); const of = (c: string) => a.body.states.find((s: any) => s.code === c);
    expect(a.body.states.map((s: any) => s.code)).toEqual(['NC', 'NY', 'WA', 'HI', 'NV', 'AZ', 'IL', 'OR', 'PA', 'CA']); expect(of('NC')).toMatchObject({ stage: 'researching', score: { points: 8, of: 14, unknown: 1, first: true } }); expect(of('WA').score).toMatchObject({ points: 6, unknown: 1 }); expect(of('NY').score).toMatchObject({ points: 6, unknown: 1 }); expect(of('HI').score).toMatchObject({ points: 5, unknown: 1 }); expect(of('NV').score).toMatchObject({ points: 4, unknown: 3 });
    for (const c of ['OR', 'AZ', 'PA', 'IL']) expect(of(c)).toMatchObject({ stage: 'watching', score: null }); expect(of('CA')).toMatchObject({ stage: 'open', base: true, score: null });
    const counts = async () => (await sql(`select (select count(*) from pc_state)::int s, (select count(*) from pc_state_fact)::int f, (select count(*) from pc_state_score)::int c, (select count(*) from pc_state_gap)::int g, (select count(*) from pc_state_question)::int q, (select count(*) from pc_watch where purpose = 'opportunity')::int w`))[0]; const first = await counts();
    expect(first).toMatchObject({ s: 10, f: SEED_STATES.flatMap((s) => s.facts).length, c: 5 * FACTORS.length, w: SEED_LOOKOUT.length }); await list(); await list('two'); const { ensureStates } = await import('../../src/modules/platform-console/work/states-store.js'); await Promise.all([ensureStates(), ensureStates()]); expect(await counts()).toEqual(first);
  }, 60_000);

  it('keeps the certainty of the research: nothing unknown has a value, no amounts, no invented source', async () => {
    const facts = SEED_STATES.flatMap((s) => s.facts.map((f) => ({ ...f, code: s.code }))); for (const f of facts) { expect(f.certainty === 'unconfirmed', `${f.code} ${f.label}`).toBe(f.value === null); if (f.source) expect(f.source.link).toMatch(/^https:\/\//); }
    expect(JSON.stringify([SEED_STATES, SEED_BASE, SEED_LOOKOUT])).not.toMatch(/\$\s?\d|\u2014/); expect(facts.filter((f) => f.certainty === 'read' && !f.source).map((f) => `${f.code} ${f.label}`)).toEqual(['NC Certification', 'NV Number of plans']);
    for (const s of SEED_STATES) for (const key of Object.keys(s.gaps ?? {})) expect(SEED_BASE.some((g) => g.key === key), key).toBe(true); for (const [key, [points, reason]] of SEED_STATES.flatMap((s) => Object.entries(s.scores ?? {}))) { expect(FACTORS.some((f) => f.key === key)).toBe(true); expect(reason.length).toBeGreaterThan(5); expect([null, 0, 1, 2]).toContain(points); }
    const nc = await page('nc'); expect(nc).toMatchObject({ code: 'NC', name: 'North Carolina' }); expect(nc.facts.find((f: any) => f.label === 'Rate for fiscal 2027')).toMatchObject({ value: null, certainty: 'unconfirmed' }); expect(nc.facts.find((f: any) => f.label === 'Rate').value).toContain('Rate published'); expect(nc.sources.length).toBe(4); expect(nc.stops.every((s: any) => s.answer === null)).toBe(true); expect(nc.method.every((m: any) => !m.done)).toBe(true);
    expect(nc.gaps).toHaveLength(SEED_BASE.length); expect(nc.gaps.filter((g: any) => g.own === 'changed')).toHaveLength(4);
  }, 40_000);

  it('refuses an Operator of one agency everywhere, and changes without the permission', async () => {
    await list(); const x = '00000000-0000-4000-8000-000000000001';
    const changes: Array<[string, string]> = [['POST', ''], ['PUT', '/NC'], ['POST', '/NC/stage'], ['POST', '/NC/ask'], ['PUT', '/NC/scores/fit'], ['PUT', '/NC/steps/scan'], ['PUT', '/NC/stops/vendor'], ...['facts', 'gaps', 'questions'].flatMap((p) => [['POST', `/NC/${p}`], ['PUT', `/NC/${p}/${x}`], ['DELETE', `/NC/${p}/${x}`]] as Array<[string, string]>), ['POST', '/findings'], ['POST', `/findings/${x}/use`], ['POST', `/findings/${x}/not-for-us`]];
    for (const [as, why] of [['limited', 'limited to one agency'], ['none', 'does not have this permission']] as const) for (const [method, path] of changes) { const r = await t.call(as, method, `${ROOT}${path}`, method === 'DELETE' ? undefined : {}); expect(r.status, `${as} ${method} ${path}`).toBe(403); expect(r.said).toContain(why); }
    for (const path of ['', '/NC']) { expect((await t.call('limited', 'GET', `${ROOT}${path}`)).status).toBe(403); expect((await t.call('none', 'GET', `${ROOT}${path}`)).status).toBe(200); expect((await t.app.inject({ method: 'GET', url: `${ROOT}${path}` })).statusCode).toBe(401); }
    expect((await items('limited')).filter((i: any) => i.key.startsWith('state:'))).toEqual([]); for (const c of ['ZZ', 'constructor', 'TX']) expect((await t.call('one', 'GET', `${ROOT}/${c}`)).status, c).toBe(404); expect((await put('NC', 'stops/constructor', { answer: 'clear', note: 'x' })).status).toBe(404);
  }, 60_000);

  it('keeps what an Operator changed or removed when the shipped states are looked at again', async () => {
    let nc = await page('NC'); const [f, g] = nc.facts; good(await put('NC', `facts/${f.id}`, FACT)); good(await t.call('one', 'DELETE', `${ROOT}/NC/facts/${g.id}`)); good(await put('NC', 'scores/software', { points: 2, reason: 'ZZTEST letter of the state' })); good(await t.call('one', 'PUT', `${ROOT}/NC`, { owner_id: t.who.two!.id, next_step: 'ZZTEST call', look_again_on: null }));
    const w = (await list()).watches[0]; good(await t.call('one', 'DELETE', `/api/console/rule-changes/sources/${w.id}`)); const { ensureStates } = await import('../../src/modules/platform-console/work/states-store.js'); await ensureStates(); nc = await page('NC');
    expect(nc.facts[0]).toMatchObject({ value: 'Health plans', by: 'Ona One', checkedOn: today }); expect(nc.facts.some((x: any) => x.id === g.id)).toBe(false); expect(nc).toMatchObject({ nextStep: 'ZZTEST call', owner: 'Tao Two', score: { points: 10, unknown: 0, first: true } }); expect(nc.factors.find((x: any) => x.key === 'software')).toMatchObject({ points: 2, first: false }); expect((await list()).watches).toHaveLength(SEED_LOOKOUT.length - 1);
    const [log] = await sql(`select count(*)::int n from pc_audit where action = 'state.fact' and target = 'NC'`); expect(log.n).toBeGreaterThanOrEqual(2); expect(nc.events.length).toBe(4);
  }, 40_000);

  it('asks for the source of what was read, gives no value to what is not confirmed, and takes no amounts', async () => {
    await list(); const said = async (over: any) => t.call('one', 'POST', `${ROOT}/NC/facts`, { ...FACT, ...over });
    for (const over of [{ source_title: '' }, { source_link: '' }, { source_link: 'javascript:alert(1)' }, { value: '' }, { certainty: 'unconfirmed' }, { value: 'It pays $300 a month' }, { value: '300 dollars' }, { checked_on: plus(today, 1) }, { certainty: 'sure' }]) expect((await said(over)).status, JSON.stringify(over)).toBe(400);
    good(await said({})); good(await said({ certainty: 'unconfirmed', value: null, source_title: null, source_link: null })); good(await said({ certainty: 'excerpt', source_title: null, source_link: null }));
  }, 40_000);

  it('compares with California: a line can differ, go back, or be the state’s own', async () => {
    const line = (d: any, title: string) => d.gaps.find((g: any) => g.title === title); const base = line(await page('TX').then(() => page('OR')), 'Billing checks'); expect(base).toMatchObject({ own: null, kind: 'rebuild' });
    good(await put('OR', `gaps/${base.id}`, { kind: 'setting', title: 'Another title', note: 'ZZTEST' })); expect(line(await page('OR'), 'Billing checks')).toMatchObject({ own: 'changed', kind: 'setting', note: 'ZZTEST' }); expect(line(await page('PA'), 'Billing checks')).toMatchObject({ own: null, kind: 'rebuild' }); expect(line(await page('CA'), 'Billing checks').kind).toBe('rebuild');
    good(await t.call('one', 'DELETE', `${ROOT}/OR/gaps/${base.id}`)); expect(line(await page('OR'), 'Billing checks')).toMatchObject({ own: null }); expect((await t.call('one', 'DELETE', `${ROOT}/OR/gaps/${base.id}`)).status).toBe(409); good(await put('OR', `gaps/${base.id}`, { kind: 'carries', title: 'x', note: null })); expect(line(await page('OR'), 'Billing checks')).toMatchObject({ own: 'changed', kind: 'carries' });
    good(await post('OR', 'gaps', { kind: 'rebuild', title: 'ZZTEST own' })); const own = line(await page('OR'), 'ZZTEST own'); expect(own.own).toBe('added'); expect((await put('PA', `gaps/${own.id}`, { kind: 'rebuild', title: 'x' })).status).toBe(404); expect(line(await page('CA'), 'ZZTEST own')).toBeUndefined();
    good(await post('OR', 'questions', { whom: 'state', question: 'ZZTEST when?' })); const [q] = (await page('OR')).questions; good(await put('OR', `questions/${q.id}`, { whom: 'state', question: 'ZZTEST when?', answer: 'In May' })); expect((await page('OR')).questions[0]).toMatchObject({ answer: 'In May', answeredBy: 'Ona One' }); expect((await put('PA', `questions/${q.id}`, { whom: 'state', question: 'x' })).status).toBe(404);
  }, 40_000);

  it('refuses a gate while a step or a condition is open, and says which', async () => {
    await list(); let r = await post('NC', 'ask'); expect(r.status).toBe(409); expect(r.said).toContain('Step not done: Find the programs'); expect(r.said).toContain('Not answered: The program’s authority ends'); expect((await page('NC')).gate).toMatchObject({ key: 'a', missing: [{ kind: 'step' }, { kind: 'stop' }] });
    await step('NC', 'scan'); r = await post('NC', 'ask'); expect(r.status).toBe(409); expect(r.said).not.toContain('Step not done'); good(await put('NC', 'stops/authority', { answer: 'stop', note: 'ZZTEST it ends' })); r = await post('NC', 'ask'); expect(r.status).toBe(409); expect(r.said).toContain('This stops it'); expect((await sql(`select 1 from pc_approval where kind = 'state_gate'`))).toHaveLength(0);
    expect((await put('NC', 'steps/door', { done: true, note: 'x' })).said).toContain('Gate A'); expect((await put('NC', 'steps/scan', { done: true })).status).toBe(400); expect((await post('NC', 'stage', { to: 'decision' })).said).toContain('Gate A is not passed'); for (const to of ['building', 'pilot', 'open', 'practice']) expect((await post('NC', 'stage', { to })).status, to).toBe(409);
  }, 40_000);

  it('passes a gate only with a second Operator, once, and only on the facts that were asked about', async () => {
    await list(); await step('NC', 'scan'); await clear('NC', 'authority'); expect((await items()).find((i: any) => i.key === 'state:ready:NC:a')).toMatchObject({ group: 'now' });
    const asks = await Promise.all([post('NC', 'ask'), post('NC', 'ask', {}, 'two')]); expect(asks.map((a) => a.status).sort()).toEqual([200, 409]); const by = asks[0]!.status === 200 ? 'one' : 'two'; const other = by === 'one' ? 'two' : 'one'; const id = asks.find((a) => a.status === 200)!.body.id; expect((await t.approve(by, id)).status).toBe(403); expect((await page('NC')).waiting).toMatchObject({ gate: 'a' });
    const waits = (await items(other)).filter((i: any) => i.key === `approval:${id}`); expect(waits).toHaveLength(1); expect((await items()).some((i: any) => i.key === 'state:ready:NC:a')).toBe(false);
    for (const [m, p, b] of [['PUT', 'scores/fit', { points: 0, reason: 'x' }], ['PUT', 'steps/scan', { done: false }], ['PUT', 'stops/authority', { answer: 'stop', note: 'x' }], ['POST', 'stage', { to: 'watching', reason: 'x' }], ['POST', 'stage', { to: 'not_now', reason: 'x', look_again_on: plus(today, 9) }]] as const) expect((await t.call('one', m, `${ROOT}/NC/${p}`, b)).status, p).toBe(409);
    // A fact may be corrected at any time. The request about the old facts is then no longer good.
    good(await post('NC', 'facts', FACT)); const stale = await t.approve(other, id); expect(stale.status).toBe(409); expect((await page('NC')).method.find((m: any) => m.key === 'a').done).toBeNull();
    good(await t.call(by, 'POST', `/api/console/approvals/${id}/withdraw`, {})); await pass('NC'); const nc = await page('NC'); expect(nc.stage).toBe('researching'); expect(nc.method.find((m: any) => m.key === 'a').done).toMatchObject({ by: 'Tao Two', askedBy: 'Ona One' }); expect(nc.gate.key).toBe('b');
  }, 60_000);

  it('goes the whole way from watching to open, and takes decisions back when it goes back', async () => {
    await add('TX'); expect((await t.call('two', 'POST', ROOT, { code: 'TX' })).status).toBe(400); expect((await post('TX', 'ask')).status).toBe(409); good(await post('TX', 'stage', { to: 'researching' }));
    await step('TX', 'scan'); await clear('TX', 'authority'); await pass('TX'); await step('TX', 'door'); await clear('TX', 'vendor'); await pass('TX'); good(await post('TX', 'stage', { to: 'decision' })); await step('TX', 'rules', 'money', 'files', 'law', 'clinical', 'talk'); expect((await post('TX', 'ask')).said).toContain('no official source'); await clear('TX', 'source'); await pass('TX'); expect((await page('TX')).stage).toBe('building');
    expect((await post('TX', 'stage', { to: 'practice' })).status).toBe(409); await step('TX', 'build'); good(await post('TX', 'stage', { to: 'practice' })); await step('TX', 'practice'); expect((await post('TX', 'ask')).said).toContain('Legal review'); await clear('TX', 'legal'); await pass('TX'); expect((await page('TX')).stage).toBe('pilot'); expect((await post('TX', 'stage', { to: 'open' })).status).toBe(409); await step('TX', 'pilot'); good(await post('TX', 'stage', { to: 'open' })); expect((await page('TX')).stage).toBe('open');
    const passed = async () => (await page('TX')).method.filter((m: any) => m.kind === 'gate' && m.done).map((m: any) => m.key); expect(await passed()).toEqual(['a', 'b', 'c', 'd']); expect((await post('TX', 'stage', { to: 'pilot' })).status).toBe(400); for (const [to, left] of [['pilot', 'abcd'], ['practice', 'abc'], ['building', 'abc'], ['researching', 'ab'], ['watching', '']] as const) { good(await post('TX', 'stage', { to, reason: 'ZZTEST' })); expect((await passed()).join(''), to).toBe(left); }
    expect((await post('CA', 'stage', { to: 'pilot', reason: 'x' })).status).toBe(409); expect((await put('CA', 'scores/fit', { points: 1, reason: 'x' })).status).toBe(409);
  }, 90_000);

  it('puts a state away with a reason and a day, and shows that day on Today', async () => {
    await list(); const not = (b: any) => post('HI', 'stage', { to: 'not_now', ...b }); expect((await not({ look_again_on: plus(today, 3) })).status).toBe(400); expect((await not({ reason: 'Small' })).status).toBe(400); expect((await not({ reason: 'Small', look_again_on: today })).status).toBe(400); good(await not({ reason: 'Small market', look_again_on: plus(today, 3) }));
    const item = async () => (await items()).find((i: any) => i.key === 'state:again:HI'); expect(await item()).toMatchObject({ group: 'week', why: 'Not now: Small market' }); await sql(`update pc_state set look_again_on = $1 where code = 'HI'`, [plus(today, -1)]); expect(await item()).toMatchObject({ group: 'now', tone: 'warn' }); await sql(`update pc_state set look_again_on = $1 where code = 'HI'`, [plus(today, 30)]); expect(await item()).toBeUndefined();
    expect((await t.call('one', 'PUT', `${ROOT}/HI`, {})).status).toBe(400); good(await post('HI', 'stage', { to: 'researching' })); expect(await page('HI')).toMatchObject({ stage: 'researching', notNow: null, again: null });
  }, 40_000);

  it('keeps the lookout apart from the rules, and shows late looks and openings on Today', async () => {
    const d = await list(); const rules = (await t.call('one', 'GET', '/api/console/rule-changes')).body; expect(rules.watches.some((w: any) => d.watches.some((x: any) => x.id === w.id))).toBe(false); const id = await find({ watch_id: d.watches[0].id }); expect((await t.call('one', 'GET', '/api/console/rule-changes')).body.changes.some((c: any) => c.id === id)).toBe(false);
    for (const [m, p] of [['GET', ''], ['POST', '/ask'], ['POST', '/checked'], ['POST', '/told']]) expect((await t.call('one', m!, `/api/console/rule-changes/${id}${p}`, m === 'GET' ? undefined : { source_title: 'x', effective_note: 'x' })).status, p).toBe(404);
    expect((await list()).watches.find((w: any) => w.id === d.watches[0].id)).toMatchObject({ lastOn: today, lastResult: 'change' }); expect((await items()).find((i: any) => i.key === 'state:findings')).toMatchObject({ title: '1 opening to sort' });
    await sql(`update pc_watch set created_on = $1, last_looked_on = null where purpose = 'opportunity'`, [plus(today, -3)]); expect((await items()).find((i: any) => i.key === 'state:look:nobody')).toMatchObject({ title: `${SEED_LOOKOUT.length} pages to look at for openings`, due: plus(today, -3) }); const w = d.watches[1]; good(await t.call('one', 'POST', `/api/console/rule-changes/sources/${w.id}/nothing`, {})); expect((await list()).watches.find((x: any) => x.id === w.id)).toMatchObject({ late: false, lastResult: 'nothing' });
    good(await t.call('one', 'PUT', `/api/console/rule-changes/sources/${w.id}`, { publisher: 'ZZTEST', title: 'ZZTEST', link: w.link, every_days: 5 })); expect((await list()).watches.find((x: any) => x.id === w.id)).toMatchObject({ title: 'ZZTEST', usState: w.usState });
  }, 40_000);

  it('makes one state of an opening, also when two people do it at once, and leaves an excerpt an excerpt', async () => {
    await list(); const id = await find(); const use = (as: string, b: any, f = id) => t.call(as, 'POST', `${ROOT}/findings/${f}/use`, b); const both = await Promise.all([use('one', { as: 'state', code: 'TX' }), use('two', { as: 'state', code: 'TX' })]); expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await sql(`select code from pc_state where code = 'TX'`)).toHaveLength(1); const tx = await page('TX'); expect(tx.facts).toHaveLength(1); expect(tx).toMatchObject({ stage: 'watching', score: null }); expect(tx.facts[0]).toMatchObject({ certainty: 'excerpt', value: 'A new program was announced.' }); expect((await list()).findings).toEqual([]);
    const two = await Promise.all([find({ us_state: 'OH' }), find({ us_state: 'OH' })]); const same = await Promise.all(two.map((f, i) => use(i ? 'two' : 'one', { as: 'state', code: 'OH' }, f))); expect(same.map((r) => r.status).sort()).toEqual([200, 400]); expect((await page('OH')).facts).toHaveLength(1); const left = (await list()).findings[0].id; good(await use('one', { as: 'fact', code: 'OH', program: 'ZZTEST', label: 'News' }, left)); expect((await page('OH')).facts).toHaveLength(2);
    const no = await find(); expect((await use('one', { as: 'fact', code: 'ME', program: 'x', label: 'x' }, no)).status).toBe(400); expect((await t.call('one', 'POST', `${ROOT}/findings/${no}/not-for-us`, {})).status).toBe(400); good(await t.call('one', 'POST', `${ROOT}/findings/${no}/not-for-us`, { reason: 'Not ours' })); expect((await use('one', { as: 'state', code: 'ME' }, no)).status).toBe(409);
  }, 40_000);

  it('has one method behind the checklist and the playbook', async () => {
    const { SHIPPED_PLAYBOOKS } = await import('../../src/modules/platform-console/work/playbooks-shipped.js'); const p = SHIPPED_PLAYBOOKS.find((x) => x.key === 'new_state')!; expect(p.steps).toHaveLength(METHOD.length); expect(GATES.map((g) => g.gate)).toEqual(['a', 'b', 'c', 'd']); expect(STEPS).toHaveLength(11); expect(GATES[3]!.stops).toEqual(Object.keys(STOPS)); expect(p.steps.map((s) => s.day)).toEqual([...p.steps.map((s) => s.day)].sort((a, b) => a - b));
  });
});
