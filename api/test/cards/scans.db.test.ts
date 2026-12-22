// From the photo to the coverage: nothing is saved until a person accepts it, and only what they accepted.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('card scans', () => {
  const slug = `zztest-cards-${Date.now()}`;
  let app: FastifyInstance; let agencyId = ''; let admin = ''; let aide = ''; let member = ''; let payer = ''; let other = '';
  let card: Buffer; let ctx: Ctx;
  const call = (cookie: string, method: 'GET' | 'POST', path: string, payload?: unknown) => app.inject({ method, url: path, headers: { cookie, 'x-agency-id': agencyId, ...(payload ? { 'content-type': 'application/json' } : {}) }, ...(payload ? { payload: JSON.stringify(payload) } : {}) });
  const act = (name: string, input: unknown, cookie = admin) => call(cookie, 'POST', `/api/actions/${name}`, input);
  const upload = async (fields: Record<string, string>, file = card, name = 'front.jpg', cookie = admin) => {
    const b = 'zzbound'; const parts: Buffer[] = Object.entries(fields).map(([k, v]) => Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
    parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="front"; filename="${name}"\r\nContent-Type: image/jpeg\r\n\r\n`), file, Buffer.from(`\r\n--${b}--\r\n`));
    return app.inject({ method: 'POST', url: '/api/cards/scans', headers: { cookie, 'x-agency-id': agencyId, 'content-type': `multipart/form-data; boundary=${b}` }, payload: Buffer.concat(parts) });
  };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    app = await (await import('../../src/app.js')).buildApp();
    await (await import('../../src/db/migrate.js')).runMigrations();
    await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const agency = await createAgency({ name: 'ZZTEST Cards', slug }); agencyId = agency.id;
    const signIn = async (role: string, who: string) => {
      const email = `${who}@${slug}.test`; await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `ZZTEST ${who}`, email, password: 'violet-Harbor-lamp-1!' });
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ email, password: 'violet-Harbor-lamp-1!' }) });
      return ([r.headers['set-cookie']].flat() as string[]).map((c) => c.split(';')[0]).join('; ');
    };
    admin = await signIn('agency_admin', 'ada'); aide = await signIn('outreach_marketing', 'omar');
    ctx = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
    const { createRecord } = await import('../../src/platform/engine.js');
    const make = async (o: string, v: Record<string, unknown>) => String((await createRecord(ctx, o, v, { system: true })).id);
    payer = await make('payer', { name: 'ZZTEST Coast Health Plan', type: 'medi_cal_mcp' });
    member = await make('member', { first_name: 'ZZTEST Alma', last_name: 'Rivera', date_of_birth: '1962-03-01', status: 'active' });
    other = await make('member', { first_name: 'ZZTEST Omar', last_name: 'Vega', date_of_birth: '1970-01-01', status: 'active' });
    const sharp = (await import('sharp')).default;
    card = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1012" height="638"><rect width="100%" height="100%" fill="#fff"/>${['ZZTEST Coast Health Plan', 'Member Name: ALMA RIVERA', 'Member ID: 90000123A', 'Group: SB0042', 'Effective Date: 01/01/2026'].map((t, i) => `<text x="50" y="${90 + i * 90}" font-family="Helvetica, Arial" font-size="40">${t}</text>`).join('')}</svg>`)).jpeg().toBuffer();
  }, 90_000);
  afterAll(async () => { await (await import('../../src/modules/cards/ocr.js')).closeReader(); await app?.close(); });

  it('reads a card, saves only the accepted values and files the photo on the coverage', async () => {
    const up = await upload({ kind: 'insurance', member_id: member });
    expect(up.statusCode).toBe(200);
    const scan_id = up.json().scan_id as string;
    const view = (await act('read_card', { scan_id })).json();
    expect(view.values.find((v: { field: string }) => v.field === 'member_number_text')).toMatchObject({ read: '90000123A', current: null });
    expect(view.values.find((v: { field: string }) => v.field === 'payer_id')).toMatchObject({ read: payer, read_label: 'ZZTEST Coast Health Plan' });
    const { query } = await import('../../src/db/client.js');
    expect(await query(`select 1 from o_coverage where member_id = $1`, [member])).toHaveLength(0);

    const missing = await act('save_insurance_card', { scan_id, coverage_id: null, values: { member_number_text: '90000123A' } });
    expect(missing.statusCode).toBe(400); expect(missing.json().fields).toEqual([{ path: 'payer_id', message: 'Payer is required.' }]);

    const saved = await act('save_insurance_card', { scan_id, coverage_id: null, values: { payer_id: payer, member_number_text: '90000123A' } });
    expect(saved.statusCode).toBe(200);
    const coverage = saved.json().coverage;
    expect(coverage).toMatchObject({ member_id: member, member_number_text: '90000123A', rank: 1 }); expect(coverage.group_number ?? null).toBeNull();
    const docs = await query<{ category: string; member_id: string }>(`select d.category, d.member_id from o_document d join doc_link l on l.document_id = d.id where l.object = 'coverage' and l.record_id = $1`, [coverage.id]);
    expect(docs).toEqual([{ category: 'insurance', member_id: member }]);
    expect((await call(admin, 'GET', `/api/cards/coverage/${coverage.id}/front`)).headers['content-type']).toBe('image/jpeg');
    expect((await call(admin, 'GET', `/api/cards/members/${member}`)).json().cards).toHaveLength(1);
    expect((await act('save_insurance_card', { scan_id, values: { payer_id: payer } })).statusCode).toBe(409);

    // A later photo of the same card proposes the same coverage, and warns when the name is someone else's.
    const again = (await act('read_card', { scan_id: (await upload({ kind: 'insurance', member_id: member })).json().scan_id })).json();
    expect(again.coverage_id).toBe(coverage.id); expect(again.warnings).toEqual([]);
    const wrong = (await act('read_card', { scan_id: (await upload({ kind: 'insurance', member_id: other })).json().scan_id })).json();
    expect(wrong.warnings[0]).toContain('The name on the card is Alma Rivera');
    expect((await act('save_insurance_card', { scan_id: wrong.id, coverage_id: coverage.id, values: {} })).json().fields[0].path).toBe('coverage_id');
  }, 60_000);

  it('takes a photo sent in the member app as a task, and closes the task with the decision', async () => {
    const { sendCard } = await import('../../src/modules/portal/coverage.js'); const { keepBuffer } = await import('../../src/modules/documents/storage.js'); const { query } = await import('../../src/db/client.js');
    const front = { ...(await keepBuffer(agencyId, card, 'image/jpeg')), mime: 'image/jpeg' };
    const { agency } = ctx;
    const view = { agency, member: { id: member, first_name: 'ZZTEST Alma', last_name: 'Rivera', date_of_birth: '1962-03-01', safety_hold: false, is_minor_consent: false, care_manager_id: null, backup_care_manager_id: null }, viewer: { kind: 'member', memberId: member }, self: true, preview: false, actorName: 'Alma', account: null, today: '2026-12-22', ip: null } as never;
    await sendCard(view, { front, back: null }, 'New plan this month');
    const list = (await act('list_card_scans', { member_id: member })).json().scans.filter((s: { source: string }) => s.source === 'member_app');
    expect(list).toHaveLength(1);
    const task = () => query<{ status: string }>(`select status from o_task where agency_id = $1 and source_key = $2`, [agencyId, `card_scan:${list[0].id}:review`]);
    expect((await task())[0]!.status).toBe('open');
    expect((await act('discard_card_scan', { scan_id: list[0].id })).statusCode).toBe(200);
    expect((await task())[0]!.status).toBe('done');
  });

  it('refuses people without the permission, other file types and unknown members', async () => {
    expect((await upload({ kind: 'insurance', member_id: member }, card, 'front.jpg', aide)).statusCode).toBeGreaterThanOrEqual(403);
    expect((await act('list_card_scans', { member_id: member }, aide)).statusCode).toBe(403);
    expect((await upload({ kind: 'insurance', member_id: member }, Buffer.from('%PDF-1.4 fictional'), 'card.pdf')).json().message).toContain('JPG or PNG');
    expect((await upload({ kind: 'insurance', member_id: '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(404);
  });

  it('files an ID on a member and lists every action with a full input schema', async () => {
    const scan_id = (await upload({ kind: 'id' })).json().scan_id as string;
    expect((await act('save_id_card', { scan_id, values: {} })).json().fields[0].path).toBe('member_id');
    const saved = await act('save_id_card', { scan_id, member_id: other, values: { city: 'Santa Maria', zip: '93454' }, expires_on: '2030-01-01' });
    expect(saved.json().member).toMatchObject({ city: 'Santa Maria', zip: '93454', first_name: 'ZZTEST Omar' });
    const { actions } = (await call(admin, 'GET', '/api/actions')).json() as { actions: Array<{ name: string; effect: string; input: { properties: Record<string, { description?: string }> } }> };
    expect(actions.map((a) => a.name)).toEqual(expect.arrayContaining(['read_card', 'save_insurance_card', 'save_id_card', 'discard_card_scan']));
    for (const a of actions) for (const [key, p] of Object.entries(a.input.properties)) expect(p.description, `${a.name}.${key}`).toBeTruthy();
  });
});
