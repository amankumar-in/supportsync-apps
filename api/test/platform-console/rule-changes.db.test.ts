// Changes of outside rules, on a real database: what is there from the start, who may change it, the way from found to done with a second person, whom a change touches, and what stands on Today.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_CHANGES, SEED_WATCHES } from '../../src/modules/platform-console/work/rule-changes-seed.js';
import { consoleArea, plus, type Area } from './console-area-c.js';

const url = process.env.TEST_DATABASE_URL; const ROOT = '/api/console/rule-changes';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('rule changes', () => {
  let t: Area; let today: string; let ecm = ''; let id = ''; const NEW = { title: 'ZZTEST new report', what: 'A new report is due.', publisher: 'ZZTEST State', source_title: 'ZZTEST letter', source_link: 'https://state.example/letter', certainty: 'excerpt', programs: ['ECM'] };
  const wipe = async () => { for (const x of ['pc_change_task', 'pc_change_event', 'pc_change', 'pc_watch']) await t.db.query(`delete from ${x}`); await t.db.query(`delete from pc_approval where kind = 'rule_change_confirm'`); };
  const one = async (as = 'one') => (await t.call(as, 'GET', `${ROOT}/${id}`)).body; const post = (as: string, path: string, body: any = {}) => t.call(as, 'POST', `${ROOT}/${id}/${path}`, body); const items = async (as = 'one') => (await t.call(as, 'GET', '/api/console/today')).body.items.filter((i: any) => i.key.startsWith('rule-change'));
  beforeAll(async () => {
    t = await consoleArea(url!, 'Changes', '10.8.2'); await wipe(); today = (await import('../../src/lib/agency-date.js')).dayIn('America/Los_Angeles'); const a = await t.agency('Alder'); ecm = a.id; await t.db.query(`insert into o_program (agency_id, name, type, status) values ($1,'ZZTEST ECM','ecm','active')`, [ecm]);
  }, 180_000);
  afterAll(async () => { await wipe(); await t.end(); }, 60_000);

  it('starts with the known changes and sources once, none of them confirmed', async () => {
    const [a] = await Promise.all([t.call('one', 'GET', ROOT), t.call('two', 'GET', ROOT)]); expect(a.status, a.said).toBe(200); expect(a.body.changes).toHaveLength(SEED_CHANGES.length); expect(a.body.watches).toHaveLength(SEED_WATCHES.length); expect(a.body.changes.every((c: any) => c.state === 'found' && !c.confirmed)).toBe(true);
    expect((await t.db.query<{ n: number }>(`select count(*)::int as n from pc_change`))[0]!.n).toBe(SEED_CHANGES.length); expect(SEED_CHANGES.every((c) => c.link.startsWith('https://'))).toBe(true); expect(JSON.stringify(SEED_CHANGES)).not.toMatch(/\$\d/); expect(a.body.changes.filter((c: any) => c.certainty === 'excerpt').length).toBe(SEED_CHANGES.filter((c) => c.certainty === 'excerpt').length);
    const { openRuleChanges } = await import('../../src/modules/platform-console/work/rule-changes.js'); expect((await openRuleChanges())[0]).toMatchObject({ confirmed: false, to: expect.stringContaining('/console/rule-changes/') });
  }, 40_000);

  it('refuses changes without the permission and by an Operator of one agency, on every route', async () => {
    id = (await t.call('one', 'GET', ROOT)).body.changes[0].id; const w = (await t.call('one', 'GET', ROOT)).body.watches[0].id; const x = '00000000-0000-4000-8000-000000000001';
    const routes: Array<[string, string]> = [['POST', ''], ['PUT', `/${id}`], ...['people', 'checked', 'ask', 'told', 'done', 'not-for-us', 'reopen', 'tasks', `tasks/${x}/done`].map((p) => ['POST', `/${id}/${p}`] as [string, string]), ['PUT', `/${id}/tasks/${x}`], ['DELETE', `/${id}/tasks/${x}`], ['POST', '/sources'], ['PUT', `/sources/${w}`], ['POST', `/sources/${w}/nothing`], ['DELETE', `/sources/${w}`]];
    for (const [as, why] of [['limited', 'limited to one agency'], ['none', 'does not have this permission']] as const) for (const [method, path] of routes) { const r = await t.call(as, method, `${ROOT}${path}`, method === 'DELETE' ? undefined : {}); expect(r.status, `${as} ${method} ${path}`).toBe(403); expect(r.said).toContain(why); }
    expect((await t.app.inject({ method: 'GET', url: ROOT })).statusCode).toBe(401); expect(await items('limited')).toEqual([]); expect((await t.call('one', 'GET', `${ROOT}/nonsense`)).status).toBe(404);
  }, 60_000);

  it('goes from found to done only with a second person, its tasks done and the agencies told', async () => {
    expect((await t.call('one', 'POST', ROOT, { ...NEW, title: '' })).status).toBe(400); expect((await t.call('one', 'POST', ROOT, { ...NEW, programs: ['NOPE'] })).status).toBe(400); expect((await t.call('one', 'POST', ROOT, { ...NEW, source_link: 'javascript:alert(1)' })).status).toBe(400);
    const made = await t.call('one', 'POST', ROOT, { ...NEW, effective_on: plus(today, 30) }); expect(made.status, made.said).toBe(201); id = made.body.id; expect((await one()).touched.map((a: any) => a.id)).toContain(ecm); expect((await one()).touched.map((a: any) => a.id)).not.toContain(t.home.id); expect((await one('limited')).touched).toEqual([]); expect((await items()).find((i: any) => i.key === `rule-change:${id}`)).toMatchObject({ mine: true });
    expect((await post('one', 'ask')).status).toBe(409); expect((await post('one', 'told')).status).toBe(409); expect((await post('one', 'checked', { source_title: 'x' })).status).toBe(400); const read = await post('one', 'checked', { source_title: 'ZZTEST letter, page 2', effective_on: plus(today, 30) }); expect(read.status, read.said).toBe(200); expect(await one()).toMatchObject({ state: 'checking', certainty: 'document' });
    expect((await post('one', 'people', { owner_id: t.who.one!.id, reviewer_id: t.who.one!.id })).status).toBe(400); expect((await post('one', 'people', { owner_id: t.who.limited!.id })).status).toBe(400); expect((await post('one', 'people', { owner_id: t.who.one!.id, reviewer_id: t.who.three!.id })).status).toBe(200);
    const ask = await post('one', 'ask'); expect(ask.status, ask.said).toBe(200); expect((await post('one', 'ask')).status).toBe(409); expect((await t.call('one', 'PUT', `${ROOT}/${id}`, NEW)).status).toBe(409); const no = await t.approve('two', ask.body.id); expect(no.status).toBe(403); expect(no.said).toContain('Thea Three is the reviewer'); expect((await t.call('two', 'GET', `/api/console/approvals/${ask.body.id}`)).body).toMatchObject({ state: 'waiting', mayDecide: false, approvers: ['Thea Three'] }); const ok = await t.approve('three', ask.body.id); expect(ok.status, ok.said).toBe(200); expect(await one()).toMatchObject({ state: 'confirmed', confirmedBy: 'Thea Three' });
    expect((await post('one', 'tasks', { kind: 'form', title: 'ZZTEST change the form', owner_id: t.who.two!.id, due_on: plus(today, 10) })).status).toBe(201); const [task] = (await one()).tasks; expect((await post('one', 'told')).status).toBe(200); expect((await post('one', 'done')).said).toContain('still open'); expect((await post('two', `tasks/${task.id}/done`, { done: true })).status).toBe(200);
    const twice = await Promise.all([post('one', 'done'), post('two', 'done')]); expect(twice.map((r) => r.status).sort()).toEqual([200, 409]); expect((await one()).state).toBe('done'); expect((await items()).some((i: any) => i.key === `rule-change:${id}`)).toBe(false); expect((await post('one', 'tasks', { kind: 'form', title: 'x' })).status).toBe(409);
  }, 60_000);

  it('asks for a new confirmation after an edit, and closes with a reason', async () => {
    expect((await post('one', 'reopen')).status).toBe(200); await post('one', 'people', {}); await post('one', 'checked', { source_title: 'ZZTEST letter', effective_note: 'No date yet' }); const ask = await post('one', 'ask'); expect((await t.approve('two', ask.body.id)).status).toBe(200); expect((await one()).state).toBe('confirmed');
    expect((await t.call('one', 'PUT', `${ROOT}/${id}`, { ...NEW, what: 'Another text.' })).status).toBe(200); expect(await one()).toMatchObject({ state: 'checking', confirmedAt: null, checkedAt: null }); expect((await post('one', 'ask')).status).toBe(409);
    expect((await post('one', 'not-for-us', {})).status).toBe(400); expect((await post('one', 'not-for-us', { reason: 'Hospitals only' })).status).toBe(200); expect(await one()).toMatchObject({ state: 'not_for_us', closedReason: 'Hospitals only', open: false });
  }, 40_000);

  it('refuses the person who read the source, also when somebody else asked, and a reviewer who asks', async () => {
    id = (await t.call('one', 'POST', ROOT, { ...NEW, title: 'ZZTEST second pair of eyes' })).body.id; await post('two', 'checked', { source_title: 'ZZTEST letter', effective_on: plus(today, 90) }); const ask = await post('one', 'ask'); expect(ask.status, ask.said).toBe(200); const no = await t.approve('two', ask.body.id); expect(no.status).toBe(403); expect(no.said).toContain('You checked the source'); expect((await t.call('one', 'GET', `/api/console/approvals/${ask.body.id}`)).body.state).toBe('waiting');
    await t.call('one', 'POST', `/api/console/approvals/${ask.body.id}/withdraw`, {}); await post('one', 'people', { owner_id: t.who.two!.id, reviewer_id: t.who.three!.id }); const self = await post('three', 'ask'); expect(self.status).toBe(409); expect(self.said).toContain('You are the reviewer'); await post('one', 'not-for-us', { reason: 'ZZTEST' });
  }, 40_000);

  it('puts a change on Today by its day', async () => {
    const add = async (days: number, owned: boolean, found = 0) => { const r = await t.call('one', 'POST', ROOT, { ...NEW, title: `ZZTEST day ${days} ${owned}`, effective_on: plus(today, days) }); id = r.body.id; if (!owned) await post('one', 'people', {}); await t.db.query(`update pc_change set found_on = $2 where id = $1`, [id, plus(today, found)]); const [i] = (await items()).filter((x: any) => x.key === `rule-change:${id}`); await post('one', 'not-for-us', { reason: 'ZZTEST' }); return i; };
    expect((await add(0, true)).group).toBe('now'); expect((await add(5, true)).group).toBe('week'); expect((await add(20, true)).group).toBe('later'); expect((await add(20, false)).group).toBe('now'); expect((await add(45, false)).group).toBe('later'); expect(await add(80, true)).toBeUndefined();
    const before = await add(-10, true, 0); expect(before).toMatchObject({ group: 'now', title: expect.stringContaining('Check whether this is handled') }); expect(before.due ?? null).toBeNull(); expect(await add(-10, true, -30)).toMatchObject({ group: 'now', due: plus(today, -10), title: expect.stringContaining('date passed') });
  }, 60_000);

  it('works out the agencies from counties too, and says when the county is not known', async () => {
    id = (await t.call('one', 'POST', ROOT, { ...NEW, counties: ['yolo'] })).body.id; expect((await one()).touched.find((a: any) => a.id === ecm)).toMatchObject({ unsure: true }); await t.db.query(`insert into o_site (agency_id, name, county) values ($1,'ZZTEST Site','kern')`, [ecm]); expect((await one()).touched.some((a: any) => a.id === ecm)).toBe(false);
  }, 30_000);

  it('reminds of a source nobody looked at for 90 days, and takes both answers', async () => {
    const [w, v] = (await t.call('one', 'GET', ROOT)).body.watches; await t.db.query(`update pc_watch set created_on = $2 where id = any($1)`, [[w.id, v.id], plus(today, -90)]); expect((await items()).find((i: any) => i.key === 'rule-change:sources').title).toBe('2 sources were not looked at for 90 days');
    expect((await t.call('one', 'POST', `${ROOT}/sources/${w.id}/nothing`, {})).status).toBe(200); expect((await t.call('one', 'POST', ROOT, { ...NEW, title: 'ZZTEST found there', watch_id: v.id })).status).toBe(201); expect((await items()).some((i: any) => i.key === 'rule-change:sources')).toBe(false); const seen = (await t.call('one', 'GET', ROOT)).body.watches; expect(seen.find((x: any) => x.id === w.id)).toMatchObject({ lastOn: today, lastResult: 'nothing' }); expect(seen.find((x: any) => x.id === v.id).lastResult).toBe('change');
    const add = await t.call('one', 'POST', `${ROOT}/sources`, { publisher: 'ZZTEST', title: 'ZZTEST page', link: 'https://state.example', every_days: 30 }); expect(add.status).toBe(201); expect((await t.call('one', 'PUT', `${ROOT}/sources/${add.body.id}`, { publisher: 'ZZTEST', title: 'ZZTEST page 2', link: 'https://state.example', every_days: 7, owner_id: t.who.two!.id })).status).toBe(200); expect((await t.call('one', 'DELETE', `${ROOT}/sources/${add.body.id}`)).status).toBe(200); expect((await t.call('one', 'DELETE', `${ROOT}/sources/${add.body.id}`)).status).toBe(404);
  }, 40_000);
});
