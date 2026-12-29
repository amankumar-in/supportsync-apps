// Who gets into our own sales and the console, and what ends with it: invitations, an Operator of one agency, the bridge, and what runs in the background. Every name is fictional.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('the ways into our own sales', () => {
  let a: Awaited<ReturnType<typeof import('./console-area-c.js').consoleArea>>; let company = ''; let theirs: any; const PASS = 'violet-Harbor-lamp-9!'; const made: string[] = [];
  const as = async (who: string | null, method: string, path: string, agency: string | null = null, payload?: any) => { const r = await a.app.inject({ method: method as any, url: path, headers: { ...(who ? { cookie: a.who[who]!.cookie } : {}), ...(agency ? { 'x-agency-id': agency } : {}) }, ...(payload === undefined ? {} : { payload }) }); return { status: r.statusCode as number, text: r.body as string, body: String(r.headers['content-type']).includes('json') ? r.json() as any : null }; };
  const keys = (who: string, k: string[], scope: string | null = null, ends: string | null = null) => a.db.query(`update pc_operator set keys = $2, scope_agency_id = $3, ends_on = $4 where user_id = $1`, [a.who[who]!.id, k, scope, ends]);
  const operator = async (word: string, more: object = {}) => { const email = `${word}${a.tag}@ways.test`; const r = await as('three', 'POST', '/api/console/operators', null, { email, name: 'Zz Newcomer', role: 'operator', keys: ['sales.work', 'tenants.manage'], ...more }); const [u] = await a.db.query<{ id: string }>(`select id from "user" where email = $1`, [email]); if (u) made.push(u.id); return { ...r, email, id: u?.id ?? '' }; };
  const token = (invitation: any) => String(invitation.url).split('/').at(-1)!.split('?')[0]!;
  const accept = (t: string, code: string | null) => as(null, 'POST', `/api/invitations/${t}/accept`, null, { password: PASS, ...(code ? { code } : {}) });
  const invite = (email: string) => as('boss', 'POST', '/api/setup/invitations', theirs.id, { email, name: 'Zz Newcomer', roleId: theirs.roles.agency_admin });

  beforeAll(async () => {
    const { consoleArea } = await import('./console-area-c.js'); a = await consoleArea(url!, 'Ways', '10.71.8');
    for (const [key, k] of [['seller', ['sales.work']], ['manager', ['sales.work', 'sales.settings']]] as const) { const id = await a.person(key, `Zz ${key}`); await a.db.query(`insert into platform_admin (user_id, role) values ($1, 'operator')`, [id]); await a.db.query(`insert into pc_operator (user_id, keys) values ($1, $2)`, [id, k]); }
    const { ensureCompanyWorkspace, joinCompany } = await import('../../src/modules/platform-console/sales/company.js');
    company = (await ensureCompanyWorkspace({ user: { id: a.who.manager!.id, name: 'Zz manager', email: '' }, role: 'operator', title: null, keys: new Set(['sales.settings']), scopeAgencyId: null, ip: '', userAgent: '', can: () => true } as any)).id;
    for (const w of ['seller', 'manager']) await joinCompany(company, a.who[w]!.id);
    theirs = await a.agency('Theirs'); await a.person('boss', 'Bo Boss', theirs); /* Nobody gives out what they do not hold. */ await keys('three', ['operators.manage', 'sales.work', 'tenants.manage', 'audit.view']);
  }, 180_000);
  afterAll(async () => { for (const t of ['pc_operator', 'platform_admin']) await a.db.query(`delete from ${t} where user_id = any($1::text[])`, [made]); await a?.end(); });

  it('lets a new Operator set their first password with our own invitation only', async () => {
    const o = await operator('first'); expect(o.status, o.text).toBe(201); const i = await invite(o.email); expect(i.status, i.text).toBeLessThan(300);
    expect((await accept(i.body.token, i.body.code)).status).toBe(403); expect(await a.db.query(`select 1 from account where user_id = $1`, [o.id])).toEqual([]);
    // Our own link still works, with the newest code we give.
    const again = await as('three', 'POST', `/api/console/operators/${o.id}/invitation`, null, {}); expect(again.status, again.text).toBe(200); const ours = await accept(token(again.body), again.body.code); expect(ours.status, ours.text).toBe(200);
  });
  it('gives somebody an agency invited before, who never joined, our own invitation', async () => {
    const email = `early${a.tag}@ways.test`; const i = await invite(email); expect(i.status, i.text).toBeLessThan(300);
    const o = await operator('early'); expect(o.status, o.text).toBe(201); expect(o.body.invitation).toMatchObject({ url: expect.any(String), code: expect.any(String) });
    expect((await accept(i.body.token, i.body.code)).status).toBe(403); expect((await accept(token(o.body.invitation), o.body.invitation.code)).status).toBe(200);
  });
  it('opens an invitation once, in time, with its code, and to nobody who was taken off', async () => {
    const o = await operator('once'); const t = token(o.body.invitation); const code = o.body.invitation.code as string; const wrong = code.replace(/\d/, (d) => String((Number(d) + 1) % 10));
    expect((await accept(t, null)).status).toBe(400); expect((await accept(t, wrong)).status).toBe(400); expect((await accept(t, code)).status).toBe(200); expect((await accept(t, code)).status).toBe(404);
    const late = await operator('late'); await a.db.query(`update invitation set expires_at = now() - interval '1 minute' where token = $1`, [token(late.body.invitation)]); expect((await accept(token(late.body.invitation), late.body.invitation.code)).status).toBe(404);
    const guess = await operator('guess'); const right = guess.body.invitation.code as string; const other = right.replace(/\d/, (d) => String((Number(d) + 1) % 10)); for (let n = 0; n < 5; n++) expect((await accept(token(guess.body.invitation), other)).status).toBe(400); expect((await accept(token(guess.body.invitation), right)).status).toBe(400);
    const gone = await operator('gone'); expect((await as('three', 'DELETE', `/api/console/operators/${gone.id}`)).status).toBeLessThan(300); expect((await accept(token(gone.body.invitation), gone.body.invitation.code)).status).toBeGreaterThanOrEqual(400);
  });
  it('lets an Operator of one agency, or past their last day, manage no Operators', async () => {
    const day = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10); const two = `/api/console/operators/${a.who.two!.id}`;
    for (const [scope, ends] of [[a.home.id, null], [null, day]] as const) {
      await keys('limited', ['operators.manage', 'sales.work', 'sales.settings'], scope, ends);
      for (const [m, p, b] of [['GET', '/api/console/operators'], ['POST', '/api/console/operators', { email: `never${a.tag}@ways.test`, name: 'Zz Never', role: 'operator', keys: ['sales.work'] }], ['PATCH', two, { role: 'operator', keys: ['sales.work'] }], ['POST', `${two}/invitation`, {}], ['DELETE', two]] as Array<[string, string, any?]>) expect((await as('limited', m, p, null, b)).status, `${m} ${p}`).toBe(403);
      expect((await as('limited', 'GET', '/api/meta', company)).status).toBe(403);
    }
    expect(await a.db.query(`select 1 from "user" where email = $1`, [`never${a.tag}@ways.test`])).toEqual([]);
  });
  it('knows our own sales by any way of writing its id, and lists it with no agency', async () => {
    await a.db.query(`update platform_admin set role = 'admin' where user_id = $1`, [a.who.one!.id]); const flat = company.replaceAll('-', '');
    for (const id of [company, company.toUpperCase(), flat, `{${company}}`, `{${flat}}`]) for (const page of ['', '/questionnaire', '/legal', '/setup', '/onboarding']) expect((await as('one', 'GET', `/api/console/agencies/${encodeURIComponent(id)}${page}`)).status, `${id}${page}`).toBe(404);
    for (const page of ['/api/console/packs', '/api/console/starter-sets', '/api/console/agencies']) { const r = await as('one', 'GET', page); expect(r.status, page).toBe(200); expect(r.text, page).not.toContain(company); }
    await a.db.query(`update platform_admin set role = 'operator' where user_id = $1`, [a.who.one!.id]);
  });
  it('decides how people sign in from the console, never from sales', async () => {
    for (const action of ['save_identity_provider', 'require_single_sign_on', 'add_sign_on_domain', 'decide_support_access']) expect((await as('manager', 'POST', `/api/actions/${action}`, company, {})).status, action).toBe(404);
    expect((await as('manager', 'POST', '/api/actions/get_forecast', company, {})).status).toBe(200);
  });
  it('ends notices, calendar links, demos and background work with the permission', async () => {
    const { notify } = await import('../../src/modules/messaging/notify.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const { inAgency } = await import('../../src/db/scope.js'); const id = a.who.seller!.id; const feed = 'A'.repeat(30) + a.tag;
    await a.db.query(`insert into o_calendar (agency_id, name, staff_id, feed_token, created_at, updated_at) values ($1, 'ZZTEST mine', $2, $3, now(), now())`, [company, id, feed]);
    const tell = () => inAgency(company, () => notify(company, id, { event: 'task_assigned', title: 'ZZTEST notice' } as any)); const count = async () => (await a.db.query<{ n: number }>(`select count(*)::int as n from notification where user_id = $1 and agency_id = $2`, [id, company]))[0]!.n; const link = () => as(null, 'GET', `/api/public/calendar/feed/${feed}.ics`);
    await tell(); const before = await count(); expect(before).toBeGreaterThan(0); expect((await link()).status).toBe(200); expect(await inAgency(company, () => ctxForUser(company, id))).not.toBeNull();
    // The day the permission ends by itself, and the day somebody takes it away.
    await keys('seller', ['sales.work'], null, '2020-01-01'); await tell(); expect(await count()).toBe(before); expect((await link()).status).toBe(404); expect(await inAgency(company, () => ctxForUser(company, id))).toBeNull();
    await keys('seller', ['sales.work']); expect((await link()).status).toBe(200); expect((await as('three', 'PATCH', `/api/console/operators/${id}`, null, { role: 'operator', keys: ['audit.view'] })).status).toBe(200);
    expect((await a.db.query<{ feed_token: string | null }>(`select feed_token from o_calendar where agency_id = $1 and staff_id = $2 and name = 'ZZTEST mine'`, [company, id]))[0]!.feed_token).not.toBe(feed);
  });
  it('leads from an email of our own sales to the console, and from an agency’s to the agency', async () => {
    const { notify, sendDigests } = await import('../../src/modules/messaging/notify.js'); const { inAgency } = await import('../../src/db/scope.js'); await keys('seller', ['sales.work']);
    const mails = async (agency: string, who: string) => (await a.db.query<{ body: string }>(`select body from outbox_message where agency_id = $1 and user_id = $2 and channel = 'email' order by created_at`, [agency, a.who[who]!.id])).map((m) => m.body);
    for (const [agency, who] of [[company, 'seller'], [theirs.id, 'boss']] as const) {
      await a.db.query(`insert into msg_user_setting (agency_id, user_id, notify, updated_at) values ($1, $2, $3, now()) on conflict (agency_id, user_id) do update set notify = excluded.notify`, [agency, a.who[who]!.id, JSON.stringify({ events: { 'chat.direct': { in_app: true, email: 'instant', push: false, text: 'off' } } })]);
      await inAgency(agency, () => notify(agency, a.who[who]!.id, { event: 'chat.direct', title: 'ZZTEST notice', link: '/tasks' } as any)); const [mail] = (await mails(agency, who)).slice(-1); expect(mail, who).toMatch(/\/tasks/);
      expect([...mail!.matchAll(/https?:\/\/[^/\s]+(\/[^\s)]*)/g)].map((m) => m[1]!.startsWith('/console/sales/')), who).toEqual(expect.arrayContaining([agency === company])); expect(mail!.includes('/console/'), who).toBe(agency === company);
    }
    // A summary goes to nobody whose permission for our sales has ended.
    await keys('seller', ['audit.view']); const had = (await mails(company, 'seller')).length; await a.db.query(`update msg_user_setting set notify = '{"digestHour":0,"events":{"chat.direct":{"in_app":true,"email":"daily"}}}', digest_sent_at = null where agency_id = $1 and user_id = $2`, [company, a.who.seller!.id]);
    await sendDigests(); expect(await mails(company, 'seller')).toHaveLength(had); await keys('seller', ['sales.work']); await sendDigests(); const all = await mails(company, 'seller'); expect(all).toHaveLength(had + 1); expect(all.at(-1)).toContain('/console/sales/notifications');
  });
  it('leaves an agency its own sales screens, apart from ours', async () => {
    for (const object of ['lead', 'opportunity', 'organization', 'contact']) { const r = await as('boss', 'POST', `/api/o/${object}/query`, theirs.id, {}); expect(r.status, object).toBe(200); }
    const org = await as('boss', 'POST', '/api/o/organization', theirs.id, { name: `ZZTEST Clinic ${a.tag}` }); expect(org.status, org.text).toBeLessThan(300);
    expect((await as('boss', 'POST', '/api/o/organization/query', theirs.id, {})).text).toContain(`ZZTEST Clinic ${a.tag}`); await keys('seller', ['sales.work']); expect((await as('seller', 'POST', '/api/o/organization/query', company, {})).text).not.toContain(`ZZTEST Clinic ${a.tag}`);
    expect((await as('seller', 'POST', '/api/o/organization/query', theirs.id, {})).status).toBe(403); expect((await as('boss', 'POST', '/api/o/organization/query', company, {})).status).toBe(403);
  });
});
