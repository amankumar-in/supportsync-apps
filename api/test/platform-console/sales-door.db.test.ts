// One sales engine, two homes: our own sales opens only to an Operator who holds the permission for it, shows no member, and is no agency anywhere. Every name is fictional.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { plus } from './console-area-c.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('the door to our own sales', () => {
  let a: Awaited<ReturnType<typeof import('./console-area-c.js').consoleArea>>; let company = '';
  const keys = async (who: string, k: string[], more: { scope?: string | null; ends?: string | null } = {}) => { await a.db.query(`update pc_operator set keys = $2, scope_agency_id = $3, ends_on = $4 where user_id = $1`, [a.who[who]!.id, k, more.scope ?? null, more.ends ?? null]); };
  const as = async (who: string, method: string, path: string, agency: string | null, payload?: any) => { const r = await a.app.inject({ method: method as any, url: path, headers: { cookie: a.who[who]!.cookie, ...(agency ? { 'x-agency-id': agency } : {}) }, ...(payload === undefined ? {} : { payload }) }); return { status: r.statusCode as number, body: String(r.headers['content-type']).includes('json') ? r.json() as any : null }; };

  beforeAll(async () => {
    const { consoleArea } = await import('./console-area-c.js'); a = await consoleArea(url!, 'Door', '10.71.4');
    for (const [key, name, k] of [['seller', 'Sol Seller', ['sales.work']], ['manager', 'Mae Manager', ['sales.work', 'sales.settings']], ['blank', 'Bly Blank', []]] as const) {
      const id = await a.person(key, name); await a.db.query(`insert into platform_admin (user_id, role) values ($1, 'operator')`, [id]); await a.db.query(`insert into pc_operator (user_id, keys) values ($1, $2)`, [id, k]);
    }
    await a.person('outsider', 'Oda Outsider');
    const { ensureCompanyWorkspace, joinCompany } = await import('../../src/modules/platform-console/sales/company.js');
    company = (await ensureCompanyWorkspace({ user: { id: a.who.manager!.id, name: 'Mae Manager', email: '' }, role: 'operator', title: null, keys: new Set(['sales.work', 'sales.settings']), scopeAgencyId: null, ip: '', userAgent: '', can: () => true } as any)).id;
    // Everybody stands on the staff list, even with the strongest role of an agency: it must not matter.
    for (const w of ['seller', 'manager', 'blank', 'outsider', 'one', 'limited']) await joinCompany(company, a.who[w]!.id, 'agency_admin');
    await a.db.query(`update membership set role_id = (select id from role where agency_id = $1 and key = 'agency_admin') where agency_id = $1`, [company]);
  }, 180_000);
  afterAll(async () => { process.env.OPERATOR_TWO_STEP = 'off'; delete process.env.CONSOLE_HOST; await a?.end(); });

  it('opens to a sales permission, and to nothing else', async () => {
    for (const [who, status] of [['seller', 200], ['manager', 200], ['blank', 403], ['outsider', 403], ['one', 403], ['limited', 403]] as const) expect((await as(who, 'GET', '/api/meta', company)).status, who).toBe(status);
    // The address may name the agency too, as a download does.
    expect((await as('outsider', 'GET', `/api/meta?agency=${company}`, null)).status).toBe(403);
    expect((await as('outsider', 'POST', '/api/o/lead/query', company, {})).status).toBe(403); expect((await as('seller', 'POST', '/api/o/lead/query', company, {})).status).toBe(200);
  });
  it('gives what the permission says, whatever role stands on the list', async () => {
    const s = (await as('seller', 'GET', '/api/meta', company)).body; const m = (await as('manager', 'GET', '/api/meta', company)).body;
    expect(s.role.name).toBe('SupportSync sales'); expect(m.role.name).toBe('SupportSync sales manager');
    for (const p of ['lead.edit', 'opportunity.edit', 'organization.create', 'calendar_event.create']) expect(s.permissions, p).toContain(p);
    for (const p of ['data.export', 'data.import', 'setup.customize', 'lead.delete']) { expect(s.permissions, p).not.toContain(p); expect(m.permissions, p).toContain(p); }
    for (const list of [s.permissions, m.permissions] as string[][]) expect(list.filter((p) => /^(member|episode|referral|note|care_plan|coverage|claim|phi|billing|compliance|privacy|workforce|meds|foster|placement|staff_profile|audit)[._]|^setup\.(users|roles|agency|integrations)$|^automation\.activate$|^module\.(clinical|billing)$/.test(p))).toEqual([]);
    // Only who works in sales is offered as an owner.
    const names = (s.people as Array<{ id: string }>).map((p) => p.id); expect(names).toContain(a.who.manager!.id); for (const w of ['outsider', 'blank', 'one', 'limited']) expect(names, w).not.toContain(a.who[w]!.id);
  });
  it('refuses the settings of people, roles and connections even to a manager', async () => {
    for (const path of ['/api/setup/users', '/api/workforce/staff', '/api/compliance/reviewers', '/api/audit/query', '/api/admin/users', '/api/exchange/overview', '/api/foster/homes', '/api/clinical/forms', '/api/billing/lists', '/api/package', '/api/readiness', '/api/onboarding']) expect((await as('manager', 'GET', path, company)).status, path).toBeGreaterThanOrEqual(400);
    for (const object of ['member', 'episode', 'referral', 'note', 'claim', 'staff_profile', 'foster_home']) expect((await as('manager', 'POST', `/api/o/${object}/query`, company, {})).status, object).toBeGreaterThanOrEqual(400);
    // The lists of roles that shared views and settings read are empty: no role of ours gives anybody anything.
    expect((await as('manager', 'GET', '/api/setup/roles', company)).body.roles).toEqual([]); expect((await as('manager', 'GET', '/api/meta', company)).body.roles).toEqual([]);
    // A form of the address that a wall could miss.
    for (const path of ['/api//setup/users', '/api/setup/../setup/users', '/api/%73etup/users', '/api/setup/users/']) expect((await as('manager', 'GET', path, company)).status, path).toBeGreaterThanOrEqual(400);
  });
  it('closes at once when the permission, the account or its reach ends', async () => {
    const open = async () => (await as('seller', 'GET', '/api/meta', company)).status; expect(await open()).toBe(200);
    await keys('seller', []); expect(await open()).toBe(403);
    await keys('seller', ['sales.work'], { ends: plus(new Date().toISOString().slice(0, 10), -3) }); expect(await open()).toBe(403);
    await keys('seller', ['sales.work'], { scope: a.home.id }); expect(await open()).toBe(403);
    await keys('seller', ['sales.settings']); expect(await open()).toBe(403);
    await keys('seller', ['sales.work']); expect(await open()).toBe(200);
  });
  it('asks for the second step of the console, and answers only at the address of the console', async () => {
    try {
      delete process.env.OPERATOR_TWO_STEP; expect((await as('seller', 'GET', '/api/meta', company)).status).toBe(403); expect((await as('seller', 'POST', '/api/o/lead/query', company, {})).body.code).toBe('console_step'); process.env.OPERATOR_TWO_STEP = 'off';
      process.env.CONSOLE_HOST = 'console.example.test'; expect((await as('seller', 'GET', '/api/meta', company)).status).toBe(404);
    } finally { process.env.OPERATOR_TWO_STEP = 'off'; delete process.env.CONSOLE_HOST; }
    expect((await as('seller', 'GET', '/api/meta', company)).status).toBe(200);
  });
  it('is no agency: not in the choice of agencies, not where a person lands, not in the console', async () => {
    const at = (await as('seller', 'GET', '/api/meta', null)).body; expect(at.agency.id).toBe(a.home.id); expect(at.agencies.map((x: any) => x.id)).toEqual([a.home.id]);
    await a.db.query(`update pc_operator set keys = '{tenants.manage,readiness.manage,operations.manage,entitlements.edit,support.request,flags.change}' where user_id = $1`, [a.who.one!.id]);
    const list = (await as('one', 'GET', '/api/console/agencies', null)).body.agencies; expect(list.some((x: any) => x.id === a.home.id)).toBe(true); expect(list.some((x: any) => x.id === company)).toBe(false);
    for (const [method, path, body] of [['GET', `/api/console/agencies/${company}`], ['PATCH', `/api/console/agencies/${company}`, { status: 'suspended', reason: 'ZZTEST reason' }], ['GET', `/api/console/agencies/${company}/health`], ['GET', `/api/console/agencies/${company.toUpperCase()}/signals`], ['POST', '/api/console/support-access', { agencyId: company, agency_id: company, scope: 'agency', reason: 'ZZTEST reason here', reference: 'T-1', minutes: 30 }]] as const) expect((await as('one', method, path, null, body)).status, `${method} ${path}`).toBe(404);
  });
  it('keeps the rest of the console from somebody whose only work is sales', async () => {
    for (const path of ['/api/console/agencies', `/api/console/agencies/${a.home.id}`, `/api/console/agencies/${a.home.id}/health`, `/api/console/agencies/${a.home.id}/onboarding`, '/api/console/onboarding', '/api/console/options', '/api/console/controls', '/api/console/controls/holdings', '/api/console/ai', '/api/console/search?q=zz', '/api/console/approvals', '/api/console/signals', '/api/console/playbooks', '/api/console/plan-profiles', '/api/console/rule-changes', '/api/console/state-rules', '/api/console/guidance', '/api/console/release-notes', '/api/console/support-access', '/api/console/operators', '/api/console/audit', '/api/console/team']) for (const who of ['seller', 'blank']) expect((await as(who, 'GET', path, null)).status, `${who} ${path}`).toBe(403);
    expect((await as('seller', 'GET', '/api/console/me', null)).status).toBe(200); expect((await as('seller', 'GET', '/api/console/today', null)).status).toBe(200); expect((await as('seller', 'GET', '/api/console/demos', null)).status).toBe(200); expect((await as('blank', 'GET', '/api/console/demos', null)).status).toBe(403);
    await keys('blank', ['console.view']); expect((await as('blank', 'GET', '/api/console/agencies', null)).status).toBe(200); expect((await as('blank', 'PATCH', `/api/console/agencies/${a.home.id}`, null, { name: 'ZZTEST' })).status).toBe(403); await keys('blank', []);
  });
  it('shows no member in our sales, even to a query that asks for one', async () => {
    const { across, enterAgency, enterSupport } = await import('../../src/db/scope.js'); const seen = await across('test' as any, async () => { enterAgency(company, a.who.seller!.id); enterSupport([]); return a.db.query(`select id from o_member limit 1`); });
    expect(seen).toEqual([]);
  });
  it('notes the first opening of a day, once, and only for who may open it', async () => {
    const n = async () => (await a.db.query<{ n: number }>(`select count(*)::int as n from pc_audit where action = 'sales.open' and user_id = $1`, [a.who.seller!.id]))[0]!.n; const before = await n();
    for (let i = 0; i < 2; i++) expect((await as('seller', 'POST', '/api/console/sales/open', null, {})).body.id).toBe(company);
    expect(await n()).toBe(before + 1); for (const w of ['blank', 'one', 'outsider', 'limited']) expect((await as(w, 'POST', '/api/console/sales/open', null, {})).status, w).toBe(403);
  });
  it('makes an account for a new Operator, which opens nothing by itself', async () => {
    await a.db.query(`update platform_admin set role = 'admin' where user_id = $1`, [a.who.three!.id]); const email = `newop@door${a.tag}.test`;
    expect((await as('three', 'POST', '/api/console/operators', null, { email, role: 'operator', keys: ['sales.work'] })).status).toBe(400);
    const made = await as('three', 'POST', '/api/console/operators', null, { email, name: 'Nia Newop', role: 'operator', keys: ['support.request'] }); expect(made.status, JSON.stringify(made.body)).toBe(201); expect(made.body.invitation.url).toContain('/invite/');
    expect((await a.app.inject({ method: 'GET', url: `/api/invitations/${made.body.invitation.url.split('/invite/')[1]}` })).json()).toMatchObject({ console: true, first: false });
    const [p] = await a.db.query<{ id: string; status: string }>(`select u.id, m.status from "user" u join membership m on m.user_id = u.id where u.email = $1 and m.agency_id = $2`, [email, company]); expect(p!.status).toBe('invited');
    const { salesTeam } = await import('../../src/modules/platform-console/sales/door.js'); expect(await salesTeam()).not.toContain(p!.id);
    for (const t of ['pc_operator', 'platform_admin']) await a.db.query(`delete from ${t} where user_id = $1`, [p!.id]);
  });
});
