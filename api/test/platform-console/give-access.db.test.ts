// Nobody gives out access they do not have themselves: by adding, changing, widening, lengthening, or by a link that opens somebody else's account. Every name is fictional.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { plus } from './console-area-c.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('giving access in the console', () => {
  let a: Awaited<ReturnType<typeof import('./console-area-c.js').consoleArea>>; const today = new Date().toISOString().slice(0, 10); const made: string[] = [];
  const as = async (who: string, method: string, path: string, payload?: any) => { const r = await a.app.inject({ method: method as any, url: path, headers: { cookie: a.who[who]!.cookie }, ...(payload === undefined ? {} : { payload }) }); return { status: r.statusCode as number, said: r.body as string, body: String(r.headers['content-type']).includes('json') ? r.json() as any : null }; };
  const set = (who: string, role: string, keys: string[], scope: string | null = null, ends: string | null = null) => a.db.query(`with p as (insert into platform_admin (user_id, role) values ($1, $2) on conflict (user_id) do update set role = excluded.role) insert into pc_operator (user_id, keys, scope_agency_id, ends_on) values ($1, $3, $4, $5) on conflict (user_id) do update set keys = excluded.keys, scope_agency_id = excluded.scope_agency_id, ends_on = excluded.ends_on`, [a.who[who]!.id, role, keys, scope, ends]);
  const holds = async (who: string) => (await a.db.query<{ role: string; keys: string[]; scope: string | null; ends: string | null }>(`select p.role, o.keys, o.scope_agency_id as scope, o.ends_on::text as ends from platform_admin p join pc_operator o on o.user_id = p.user_id where p.user_id = $1`, [a.who[who]!.id]))[0]!;
  const change = (by: string, who: string, body: any) => as(by, 'PATCH', `/api/console/operators/${a.who[who]!.id}`, { role: 'operator', keys: [], ...body });
  const REFUSED = 'only give permissions that you have yourself';

  beforeAll(async () => {
    const { consoleArea } = await import('./console-area-c.js'); a = await consoleArea(url!, 'Give', '10.72.4');
    for (const [k, n] of [['boss', 'Bea Boss'], ['lead', 'Lee Lead'], ['target', 'Tam Target'], ['fresh', 'Fay Fresh']] as const) await a.person(k, n);
    await set('boss', 'admin', []); await set('lead', 'operator', ['operators.manage', 'sales.work', 'tenants.manage']); await set('target', 'operator', ['sales.work']);
    const { ensureCompanyWorkspace } = await import('../../src/modules/platform-console/sales/company.js');
    await ensureCompanyWorkspace({ user: { id: a.who.boss!.id, name: 'Bea Boss', email: '' }, role: 'admin', title: null, keys: new Set(), scopeAgencyId: null, ip: '', userAgent: '', can: () => true } as any);
  }, 180_000);
  afterAll(async () => { for (const t of ['pc_operator', 'platform_admin']) await a?.db.query(`delete from ${t} where user_id = any($1::text[])`, [made]); await a?.end(); });

  it('refuses a permission the person does not have, when adding and when changing, and saves nothing', async () => {
    const email = `nobody-yet@give${a.tag}.test`; const no = await as('lead', 'POST', '/api/console/operators', { email, name: 'Nan None', role: 'operator', keys: ['sales.work', 'production.switch'] });
    expect(no.status).toBe(403); expect(no.said).toContain(REFUSED); expect(no.said).toContain('Switch production on'); expect(no.said).not.toContain('Manage the sales pipeline'); expect(await a.db.query(`select 1 from "user" where email = $1`, [email])).toEqual([]);
    const [fresh] = await a.db.query<{ email: string }>(`select email from "user" where id = $1`, [a.who.fresh!.id]);
    expect((await as('lead', 'POST', '/api/console/operators', { email: fresh!.email, role: 'operator', keys: ['audit.view'] })).status).toBe(403); expect(await a.db.query(`select 1 from platform_admin where user_id = $1`, [a.who.fresh!.id])).toEqual([]);
    const up = await change('lead', 'target', { keys: ['sales.work', 'golive.approve'] }); expect(up.status).toBe(403); expect(up.said).toContain(REFUSED); expect((await holds('target')).keys).toEqual(['sales.work']);
    expect((await change('lead', 'target', { role: 'admin' })).status).toBe(403); expect((await holds('target')).role).toBe('operator');
  });
  it('lets somebody give what they have, and an administrator give anything', async () => {
    expect((await change('lead', 'target', { keys: ['sales.work', 'tenants.manage'] })).status).toBe(200); expect((await holds('target')).keys).toEqual(['sales.work', 'tenants.manage']);
    expect((await change('boss', 'target', { keys: ['sales.work', 'production.switch'] })).status).toBe(200); expect((await as('lead', 'GET', '/api/console/operators')).body.mayGive.sort()).toEqual(['operators.manage', 'sales.work', 'tenants.manage']);
  });
  it('leaves what an administrator gave, lets it be taken away, and not be given back', async () => {
    expect((await change('lead', 'target', { title: 'ZZTEST title', keys: ['sales.work', 'production.switch'] })).status).toBe(200); expect((await holds('target')).keys).toContain('production.switch');
    expect((await change('lead', 'target', { keys: ['sales.work'] })).status).toBe(200); expect((await change('lead', 'target', { keys: ['sales.work', 'production.switch'] })).status).toBe(403);
  });
  it('counts more agencies or a later end as giving it all again', async () => {
    const other = await a.agency('Other'); const keys = ['production.switch']; const end = plus(today, 5);
    await set('target', 'operator', keys, a.home.id); for (const scope_agency_id of [null, other.id]) expect((await change('lead', 'target', { keys, scope_agency_id })).status).toBe(403); expect((await holds('target')).scope).toBe(a.home.id);
    expect((await change('lead', 'target', { keys, scope_agency_id: a.home.id })).status).toBe(200);
    await set('target', 'operator', keys, null, end); for (const ends_on of [null, plus(today, 90)]) expect((await change('lead', 'target', { keys, ends_on })).status).toBe(403); expect((await holds('target')).ends).toBe(end);
    expect((await change('lead', 'target', { keys, ends_on: plus(today, 1) })).status).toBe(200); expect((await change('boss', 'target', { keys })).status).toBe(200);
  });
  it('hands no link that opens an account with more access', async () => {
    const email = `invited@give${a.tag}.test`; expect((await as('boss', 'POST', '/api/console/operators', { email, name: 'Ivy Invited', role: 'operator', keys: ['production.switch'] })).status).toBe(201);
    const id = (await a.db.query<{ id: string }>(`select id from "user" where email = $1`, [email]))[0]!.id; made.push(id); const again = (by: string) => as(by, 'POST', `/api/console/operators/${id}/invitation`, {});
    const no = await again('lead'); expect(no.status).toBe(403); expect(no.said).not.toContain('/invite/'); expect((await again('boss')).status).toBe(200);
    await a.db.query(`update pc_operator set keys = '{sales.work}' where user_id = $1`, [id]); expect((await again('lead')).status).toBe(200);
    // The same by way of an agency the person also works in.
    await set('target', 'operator', ['production.switch']); expect((await as('lead', 'POST', `/api/console/agencies/${a.home.id}/password-links/${a.who.target!.id}`, {})).status).toBe(403);
  });
});
