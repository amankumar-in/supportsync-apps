// One EDI adapter for every payer: the route and envelope IDs are setup on the payer's trading partner connection.
// A direct secure-file-transfer connection sends an 837P with the connection's IDs and never the same file twice;
// collecting from the payer's folder hands a 999 to billing and an 834 to enrollment; a 278 request is built from the
// authorization and the payer's answer updates it. The SFTP server is a fake that keeps files in memory.
import { counted } from '../billing/samples.js';
import { cinKey } from '../cin.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('EDI adapter', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let adapter: typeof import('../../src/modules/edi/adapter.js');
  let ctx: Ctx;
  let payerId = '';
  let connectionId = '';
  const remote = new Map<string, Buffer>();

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', EXCHANGE_SFTP_ZZTEST: 'fictional-secret' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    adapter = await import('../../src/modules/edi/adapter.js');
    const sftp = await import('../../src/modules/exchange/sftp.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await runMigrations();
    await syncObjectTables();
    sftp.setSftpConnector(async () => ({
      list: async (folder) => [...remote.keys()].filter((k) => k.startsWith(`${folder}/`)).map((k) => ({ name: k.slice(folder.length + 1), size: remote.get(k)!.length, modifiedAt: 1 })),
      get: async (p) => remote.get(p)!, put: async (data, p) => { remote.set(p, data); }, exists: async (p) => remote.has(p), close: async () => undefined,
    }));
    const slug = `zztest-edi-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST EDI Agency', slug, npi: '1234567893' });
    const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `avery@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
    ctx = { user: { id, name: 'Avery Admin', email: 'a@x.test' }, agency: row!, membership: { id: m!.id, role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Admin', record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'test', userAgent: 'test' };
    payerId = (await engine.createRecord(ctx, 'payer', { name: 'ZZTEST Health Plan', payer_id: '95386', type: 'medi_cal_mcp' }, { system: true })).id;
    connectionId = (await engine.createRecord(ctx, 'exchange_connection', {
      name: 'ZZTEST plan SFTP', payer_id: payerId, route: 'sftp', transactions: ['837p', 'ack', '835', '834', '278'], submitter_id: 'ZZSUBMITTER01', receiver_id: '953865941', usage: 'T',
      host: 'sftp.zztest.example', username: 'zzagency', auth: 'password', secret_name: 'EXCHANGE_SFTP_ZZTEST', inbound_folder: '/out', outbound_folder: '/in',
    }, { system: true })).id;
  });
  afterAll(async () => { await db?.pool.end(); });

  const isa = (sender: string, receiver: string, usage: 'T' | 'P') => `ISA*00*          *00*          *ZZ*${sender.padEnd(15)}*ZZ*${receiver.padEnd(15)}*261221*1200*^*00501*000000001*0*${usage}*:~`;

  it('names what is missing for a transaction, and refuses a file whose envelope does not match the connection', async () => {
    // Eligibility is not on this connection, so the adapter says so instead of guessing a route.
    expect(adapter.readiness(await adapter.partnerFor(ctx, payerId, '270'), '270')[0]).toMatch(/No trading partner connection/);
    expect(adapter.readiness(await adapter.partnerFor(ctx, payerId, '837p'), '837p')).toEqual([]);
    const partner = (await adapter.partnerFor(ctx, payerId, '837p'))!;
    expect(partner.envelope).toMatchObject({ senderId: 'ZZSUBMITTER01', receiverId: '953865941', usage: 'T' });
    const wrong = await adapter.sendFile(ctx, payerId, '837p', { name: 'wrong.x12', text: `${isa('SOMEONEELSE', '953865941', 'T')}\nGS*HC~` });
    expect(wrong.ok).toBe(false);
    expect(wrong.message).toMatch(/ISA06 is SOMEONEELSE/);
    // Production files need the agreement date and certification first: until then the connection sends test files.
    await expect(engine.updateRecord(ctx, 'exchange_connection', connectionId, { usage: 'P' })).rejects.toThrow(/Agreement signed date is required/);
    await expect(engine.updateRecord(ctx, 'exchange_connection', connectionId, { usage: 'P', agreement_signed_on: '2026-01-05' })).rejects.toThrow(/EDI team confirmed/);
  });

  it('places an 837P in the payer’s folder once, and never sends the same file twice', async () => {
    const text = `${isa('ZZSUBMITTER01', '953865941', 'T')}\nGS*HC*ZZSUBMITTER01*953865941*20261221*1200*1*X*005010X222A1~`;
    // Without the owner's go-ahead nothing leaves, and the file may still be sent later.
    const held = await adapter.sendFile(ctx, payerId, '837p', { name: 'claims_1.x12', text }); expect(held).toMatchObject({ ok: false, message: expect.stringContaining('Simulated') }); expect(remote.size).toBe(0); await (await import('../sending.js')).allowSending(ctx.agency.id);
    const sent = await adapter.sendFile(ctx, payerId, '837p', { name: 'claims_1.x12', text });
    expect(sent).toMatchObject({ ok: true, route: 'sftp' });
    expect(remote.get('/in/claims_1.x12')!.toString()).toBe(text);
    const again = await adapter.sendFile(ctx, payerId, '837p', { name: 'claims_1_again.x12', text });
    expect(again.ok).toBe(false);
    expect(again.message).toMatch(/already sent/);
  });

  it('collects the payer’s 834 from its folder and opens, updates or ends members and coverage', async () => {
    const e834 = [
      isa('953865941', 'ZZSUBMITTER01', 'T'), 'GS*BE*953865941*ZZSUBMITTER01*20261221*1200*7*X*005010X220A1~', 'ST*834*0001*005010X220A1~', 'BGN*00*ZZ1*20261221*1200****2~',
      'N1*P5*ZZTEST AGENCY*FI*123456789~', 'N1*IN*ZZTEST HEALTH PLAN*FI*953865941~',
      'INS*Y*18*021*28*A***FT~', 'REF*0F*91234567Q~', 'NM1*IL*1*ZZTESTQUINTERO*LUZ****34*91234567Q~', 'PER*IP**TE*8055550188~', 'N3*12 FICTIONAL ST~', 'N4*SANTA MARIA*CA*93454~', 'DMG*D8*19800202*F~', 'HD*021**HLT*ECM~', 'DTP*348*D8*20261201~',
      'INS*Y*18*024*28*A***FT~', 'REF*0F*99999999Z~', 'NM1*IL*1*ZZTESTNOBODY*ANA****34*99999999Z~', 'HD*024**HLT*ECM~', 'DTP*349*D8*20261130~',
      'SE*19*0001~', 'GE*1*7~', 'IEA*1*000000001~',
    ].join('\n');
    remote.set('/out/enroll_20261221.834', Buffer.from(e834));
    const result = await adapter.collect(ctx, connectionId);
    expect(result.find((r) => r.name === 'enroll_20261221.834')).toMatchObject({ kind: '834' });
    const [member] = await db.query<{ id: string; first_name: string; date_of_birth: string; zip: string | null }>(`select id, first_name, to_char(date_of_birth, 'YYYY-MM-DD') as date_of_birth, zip from o_member where agency_id = $1 and cin__match = '${await cinKey(ctx.agency.id, '91234567Q')}'`, [ctx.agency.id]);
    expect(member).toMatchObject({ first_name: 'LUZ', date_of_birth: '1980-02-02' });
    const [coverage] = await db.query<{ effective_date: string }>(`select to_char(effective_date, 'YYYY-MM-DD') as effective_date from o_coverage where member_id = $1 and payer_id = $2`, [member!.id, payerId]);
    expect(coverage!.effective_date).toBe('2026-12-01');
    // Someone the plan ended who was never on file is not created.
    expect(await db.query(`select 1 from o_member where agency_id = $1 and cin__match = '${await cinKey(ctx.agency.id, '99999999Z')}'`, [ctx.agency.id])).toEqual([]);
    // A second collection does not read the same file again.
    expect((await adapter.collect(ctx, connectionId)).some((r) => r.name === 'enroll_20261221.834')).toBe(false);
  });

  it('sends a 278 authorization request through the payer’s folder, and the plan’s answer from the folder approves it', async () => {
    const [member] = await db.query<{ id: string }>(`select id from o_member where agency_id = $1 and cin__match = '${await cinKey(ctx.agency.id, '91234567Q')}'`, [ctx.agency.id]);
    await engine.createRecord(ctx, 'billing_provider', { legal_name: 'ZZTEST EDI Agency', npi: '1234567893', tax_id: '123456789', street: '1 Test St', city: 'Santa Maria', state: 'CA', zip: '93454-1234', is_default: true }, { system: true });
    const auth = await engine.createRecord(ctx, 'authorization', { member_id: member!.id, payer_id: payerId, type: 'initial', status: 'draft', service_code: 'G9008', modifiers: 'U1', diagnosis_code: 'Z59.00' }, { system: true });
    const { requestAuthorization } = await import('../../src/modules/billing/auth-request.js');
    const sent = await requestAuthorization(ctx, { authorizationId: auth.id, units: 12, startDate: '2026-12-22', endDate: '2027-12-21' });
    expect(sent.summary).toMatch(/Sent to ZZTEST Health Plan \(sftp\)/);
    const file = [...remote.entries()].find(([k]) => k.startsWith('/in/278_'))!;
    const text = file[1].toString();
    expect(text).toMatch(/ST\*278\*\d+\*005010X217~/);
    expect(text).toMatch(/ISA\*00\*          \*00\*          \*ZZ\*ZZSUBMITTER01  \*ZZ\*953865941      /);
    const trace = /BHT\*0007\*13\*([^*]+)\*/.exec(text)![1]!;
    const answer = counted([isa('953865941', 'ZZSUBMITTER01', 'T'), 'GS*HI*953865941*ZZSUBMITTER01*20261223*0900*9*X*005010X217~', 'ST*278*0001*005010X217~', `BHT*0007*11*${trace}*20261223*0900~`,
      'HL*1**20*1~', 'NM1*X3*2*ZZTEST HEALTH PLAN*****PI*95386~', 'HL*2*1*21*1~', 'NM1*1P*2*ZZTEST EDI AGENCY*****XX*1234567893~', 'HL*3*2*22*1~', 'NM1*IL*1*ZZTESTQUINTERO*LUZ****MI*91234567Q~', 'HL*4*3*EV*1~',
      `TRN*2*${trace}*1953865941~`, 'HCR*A1*W00012345~', 'DTP*AAH*RD8*20261222-20271221~', 'HL*5*4*SS*0~', 'SV1*HC:G9008:U1*0*UN*12~', 'HCR*A1*W00012345~', 'SE*17*0001~', 'GE*1*9~', 'IEA*1*000000001~'].join('\n'));
    remote.set('/out/answer_278.x12', Buffer.from(answer));
    const collected = await adapter.collect(ctx, connectionId);
    expect(collected.find((r) => r.name === 'answer_278.x12')).toMatchObject({ kind: '278' });
    expect(await engine.getRecord(ctx, 'authorization', auth.id)).toMatchObject({ status: 'approved', plan_reference: 'W00012345' });
  });
});
