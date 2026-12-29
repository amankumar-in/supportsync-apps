// The bridge between our own sales and the agencies we serve: an agency's administrator opens the agency's own signed papers, nobody else opens them, and nothing else crosses. Every name is fictional.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('the bridge between our sales and an agency', () => {
  let a: Awaited<ReturnType<typeof import('./console-area-c.js').consoleArea>>; let company = ''; let sold: { id: string; roles: Record<string, string> }; let other: { id: string }; let sale = ''; let otherSale = ''; let refusedBefore = '';
  const as = async (who: string, path: string, agency: string, method = 'GET', payload?: any) => { const r = await a.app.inject({ method: method as any, url: path, headers: { cookie: a.who[who]!.cookie, 'x-agency-id': agency }, ...(payload === undefined ? {} : { payload }) }); return { status: r.statusCode as number, text: r.body as string, headers: r.headers as Record<string, string>, body: String(r.headers['content-type']).includes('json') ? r.json() as any : null }; };
  const LIST = '/api/package/agreements'; const ORDER = `${LIST}/order_form`;
  const opportunity = async (name: string, custom: object = {}) => (await a.db.query<{ id: string }>(`insert into o_opportunity (agency_id, name, stage, pipeline, custom, created_at, updated_at) values ($1, $2, 'won', 'new_agency', $3, now(), now()) returning id`, [company, name, JSON.stringify(custom)]))[0]!.id;
  /** A paper of a sale, signed by the sides named. */
  const paper = async (opp: string, category: string, words: string, sides = ['staff', 'outside'], status = 'completed') => {
    const { keepBuffer } = await import('../../src/modules/documents/storage.js'); const { inAgency } = await import('../../src/db/scope.js'); const kept = await inAgency(company, () => keepBuffer(company, Buffer.from(`%PDF-1.4 ZZTEST ${words}`), 'application/pdf'));
    const [d] = await a.db.query<{ id: string }>(`insert into o_document (agency_id, name, kind, mime, sha256, category, created_at, updated_at) values ($1, $2, 'signed', 'application/pdf', $3, $4, now(), now()) returning id`, [company, `ZZTEST ${words}.pdf`, kept.sha256, category]);
    const [r] = await a.db.query<{ id: string }>(`insert into o_signature_request (agency_id, title, number, status, related_object, related_id, category, signed_document_id, completed_at, created_at, updated_at) values ($1, $2, $6, $7, 'opportunity', $3, $4, $5, now(), now(), now()) returning id`, [company, `ZZTEST ${words}`, opp, category, d!.id, `ZZ-${randomUUID().slice(0, 8)}`, status]);
    for (const kind of sides) await a.db.query(`insert into sig_signer (agency_id, request_id, kind, name, status, created_at) values ($1, $2, $3, 'Zztest Signer', 'signed', now())`, [company, r!.id, kind]); return r!.id;
  };
  const sell = async (agency: string, opp: string, kind = 'production') => {
    await a.db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{platform}', coalesce(settings->'platform', '{}'::jsonb) || $2::jsonb) where id = $1`, [agency, JSON.stringify({ kind, prospectId: opp })]);
    await a.db.query(`insert into pc_request (kind, status, opportunity_id, tenant_id, requested_at) values ('agency', 'done', $1, $2, now())`, [opp, agency]);
  };

  beforeAll(async () => {
    const { consoleArea } = await import('./console-area-c.js'); a = await consoleArea(url!, 'Bridge', '10.71.6');
    const { ensureCompanyWorkspace } = await import('../../src/modules/platform-console/sales/company.js');
    company = (await ensureCompanyWorkspace({ user: { id: a.who.three!.id, name: 'Thea Three', email: '' }, role: 'operator', title: null, keys: new Set(['sales.settings']), scopeAgencyId: null, ip: '', userAgent: '', can: () => true } as any)).id;
    sold = await a.agency('Sold'); other = await a.agency('Other'); await a.person('boss', 'Bo Boss', sold as any); await a.person('worker', 'Wes Worker', sold as any); await a.person('stranger', 'Sy Stranger', other as any);
    await a.db.query(`update membership set role_id = (select id from role where agency_id = $1 and key = 'care_manager') where agency_id = $1 and user_id = $2`, [sold.id, a.who.worker!.id]);
    sale = await opportunity('ZZTEST sale'); otherSale = await opportunity('ZZTEST other sale'); await paper(sale, 'order_form', 'order of the sold agency'); await paper(otherSale, 'order_form', 'order of the other agency'); await paper(otherSale, 'baa', 'baa of the other agency');
    await sell(sold.id, sale); await sell(other.id, otherSale);
    // A real agency and its console open to a sign-in with a passkey only.
    refusedBefore = (await as('boss', ORDER, sold.id)).body?.code; await a.db.query(`insert into session_fact (session_id, user_id, method, at) select id, user_id, 'passkey', now() from session where user_id = any($1) on conflict (session_id) do update set method = 'passkey'`, [Object.values(a.who).map((w) => w.id)]);
  }, 180_000);
  afterAll(async () => {
    // No real agency stays behind: the tests that follow on this database would need a second step for the console.
    for (const x of [sold, other]) if (x) await a.db.query(`update agency set settings = jsonb_set(settings, '{platform,kind}', '"demo"') where id = $1 and settings ? 'platform'`, [x.id]); await a?.end();
  });

  it('opens an agency’s own signed papers to its administrator, and says nothing else about the sale', async () => {
    const list = await as('boss', LIST, sold.id); expect(list.status, list.text).toBe(200); expect(list.body.agreements).toHaveLength(1);
    expect(Object.keys(list.body.agreements[0]).sort()).toEqual(['key', 'name', 'number', 'signed_at']); expect(list.text).not.toContain(sale); expect(list.text).not.toContain(company);
    const file = await as('boss', ORDER, sold.id); expect(file.status, file.text).toBe(200); expect(file.text).toContain('order of the sold agency'); expect(file.headers['cache-control']).toContain('no-store'); expect(file.headers['content-disposition']).toContain('attachment');
    expect((await as('stranger', ORDER, other.id)).text).toContain('order of the other agency'); expect(refusedBefore).toBe('two_step_required');
  });
  it('writes each opening down on both sides, and a refusal on neither as an opening', async () => {
    const ours = async () => (await a.db.query<{ n: number }>(`select count(*)::int as n from pc_audit where action = 'bridge.open' and agency_id = $1`, [sold.id]))[0]!.n; const theirs = async () => (await a.db.query<{ n: number }>(`select count(*)::int as n from audit_log where agency_id = $1 and summary like 'Opened the signed order form%'`, [sold.id]))[0]!.n;
    const [x, y] = [await ours(), await theirs()]; expect((await as('boss', ORDER, sold.id)).status).toBe(200); expect([await ours(), await theirs()]).toEqual([x + 1, y + 1]);
    expect((await as('worker', ORDER, sold.id)).status).toBe(403); expect((await as('boss', `${LIST}/baa`, sold.id)).status).toBe(404); expect([await ours(), await theirs()]).toEqual([x + 1, y + 1]);
  });
  it('refuses everybody else, and every other name', async () => {
    expect((await as('worker', LIST, sold.id)).status).toBe(403); expect((await as('stranger', LIST, sold.id)).status).toBeGreaterThanOrEqual(400); expect((await as('stranger', ORDER, sold.id)).text).not.toContain('order of');
    expect((await a.app.inject({ method: 'GET', url: ORDER })).statusCode).toBe(401);
    for (const name of ['sale_facts', 'msa', 'baa%27', '..%2Forder_form', sale, `order_form?agency=${other.id}`, `order_form?opportunity=${otherSale}`]) { const r = await as('boss', `${LIST}/${name}`, sold.id); expect(r.text, name).not.toContain('other agency'); }
    // Our own sales is no agency, so it has no agreements with itself.
    await a.db.query(`update pc_operator set keys = '{sales.work,sales.settings}' where user_id = $1`, [a.who.three!.id]); expect((await as('three', LIST, company)).status).toBeGreaterThanOrEqual(400);
  });
  it('lets an agency not choose its sale, and opens nothing where the two records disagree', async () => {
    await as('boss', '/api/setup/agency', sold.id, 'PATCH', { settings: { platform: { prospectId: otherSale, kind: 'production' } } }); expect((await as('boss', ORDER, sold.id)).text).toContain('order of the sold agency');
    // Even a wrong entry on the agency itself does not open the papers of another one: the request that made it has to say the same.
    const set = (opp: string, kind = 'production') => a.db.query(`update agency set settings = jsonb_set(settings, '{platform}', (settings->'platform') || $2::jsonb) where id = $1`, [sold.id, JSON.stringify({ prospectId: opp, kind })]);
    await set(otherSale); expect((await as('boss', LIST, sold.id)).body.agreements).toEqual([]); expect((await as('boss', ORDER, sold.id)).status).toBe(404);
    // A demo is not the agency that signed.
    await set(sale, 'demo'); expect((await as('boss', LIST, sold.id)).body.agreements).toEqual([]); await set(sale); expect((await as('boss', LIST, sold.id)).body.agreements).toHaveLength(1);
  });
  it('leaves in sales what is not signed by both sides', async () => {
    await paper(sale, 'baa', 'one side only', ['staff']); await paper(sale, 'baa', 'still waiting', ['staff', 'outside'], 'sent'); await paper(sale, 'proposal', 'another paper');
    expect((await as('boss', LIST, sold.id)).body.agreements.map((x: any) => x.key)).toEqual(['order_form']); expect((await as('boss', `${LIST}/baa`, sold.id)).status).toBe(404);
    const gone = await paper(sale, 'baa', 'signed by both'); expect((await as('boss', `${LIST}/baa`, sold.id)).text).toContain('signed by both');
    await a.db.query(`update o_signature_request set deleted_at = now() where id = $1`, [gone]); expect((await as('boss', `${LIST}/baa`, sold.id)).status).toBe(404);
  });
  it('stays shut to SupportSync’s support, and to an agency that was closed', async () => {
    // Support that was let in to look at the agency, and support that was let in to set it up.
    const [session] = await a.db.query<{ id: string }>(`select id from session where user_id = $1 order by created_at desc limit 1`, [a.who.two!.id]);
    for (const purpose of ['help', 'setup']) {
      const [s] = await a.db.query<{ id: string }>(`insert into pc_support_access (agency_id, operator_id, operator_name, scope, reason, reference, minutes, requested_at, approved, decided_at, session_id, opened_at, expires_at, purpose) values ($1, $2, 'ZZTEST', 'agency', 'x', 'x', 30, now(), true, now(), $3, now(), now() + interval '30 minutes', $4) returning id`, [sold.id, a.who.two!.id, session!.id, purpose]);
      expect((await as('two', '/api/meta', sold.id)).status, purpose).toBe(200); for (const path of [LIST, ORDER]) { const r = await as('two', path, sold.id); expect(r.status, `${purpose} ${path}`).toBe(403); expect(r.text).not.toContain('order of'); } await a.db.query(`update pc_support_access set ended_at = now() where id = $1`, [s!.id]);
    }
    await a.db.query(`update agency set status = 'closed' where id = $1`, [sold.id]); expect((await as('boss', ORDER, sold.id)).text).not.toContain('order of'); await a.db.query(`update agency set status = 'active' where id = $1`, [sold.id]); expect((await as('boss', ORDER, sold.id)).status).toBe(200);
  });
  it('is the only way: the same papers are not found by the ways of documents', async () => {
    const [d] = await a.db.query<{ id: string }>(`select signed_document_id as id from o_signature_request where agency_id = $1 and related_id = $2 and category = 'order_form'`, [company, sale]);
    for (const path of [`/api/documents/${d!.id}/content`, `/api/documents/${d!.id}`, `/api/o/opportunity/${sale}`, `/api/sales/papers?opportunity=${sale}`, `/api/sales/requests?opportunity=${sale}`]) { const r = await as('boss', path, sold.id); expect(r.text, path).not.toMatch(/ZZTEST (sale|order)|order of/); }
    const { CROSSES } = await import('../../src/modules/platform-console/sales/bridge.js'); expect(Object.keys(CROSSES)).toEqual(['order_form', 'baa', 'sale_facts']);
  });
  it('starts the guided setup with what the sale agreed, once for one sale', async () => {
    const opp = await opportunity('ZZTEST new sale', { c_programs: ['ecm', 'county_contract'], c_health_plans: ['p06'], c_staff_count: '11 to 25', c_counties: ['santa_barbara', 'no_such_place'] }); await paper(opp, 'order_form', 'new order');
    const [r] = await a.db.query<{ id: string }>(`insert into pc_request (kind, opportunity_id, requested_at) values ('agency', $1, now()) returning id`, [opp]); await a.db.query(`update pc_operator set keys = '{tenants.manage}' where user_id = $1`, [a.who.one!.id]);
    const made = await a.call('one', 'POST', '/api/console/guided-setup', { requestId: r!.id }); expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.answers).toMatchObject({ name: 'ZZTEST new sale', real: 'real', programs: ['ecm'], plans: ['P06'], staff: '11 to 25', orderReference: expect.stringMatching(/^ZZ-/), baaReference: null }); expect(made.body.answers.counties).toHaveLength(1);
    expect((await a.call('one', 'POST', '/api/console/guided-setup', { requestId: r!.id })).body.id).toBe(made.body.id); expect((await a.call('two', 'POST', '/api/console/guided-setup', { requestId: r!.id })).status).toBe(403);
    await a.db.query(`update pc_request set status = 'declined' where id = $1`, [r!.id]); await a.db.query(`update pc_setup_draft set state = 'dropped' where id = $1`, [made.body.id]); expect((await a.call('one', 'POST', '/api/console/guided-setup', { requestId: r!.id })).status).toBe(400);
  });
});
