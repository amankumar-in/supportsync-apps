// Claim status requests over a payer's own connection: sent as a file or uploaded, answered at once or later, and never made up. Everything is fictional; no request leaves the test.
import { counted } from './samples.js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { billingAgency } from './agency.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('claim status over a connection', () => {
  let t: Awaited<ReturnType<typeof billingAgency>>; let status: typeof import('../../src/modules/billing/status-inquiry.js'); let inbound: typeof import('../../src/modules/billing/inbound.js'); let ctx: any; let payerId = ''; let connection: any; const sent: Array<{ path: string; text: string }> = [];
  const engine = () => import('../../src/platform/engine.js');
  const sentClaim = async () => { const { claim } = await t.approvedClaim(); const batch = await t.claims.createBatch(t.approver, { claimIds: [claim.id], transport: 'download' }); await t.claims.transmitBatch(t.approver, batch.id); return await t.read('claim', claim.id) as any; };
  const answer = (number: string, stc: string, usage = 'P', trace = `${Math.random()}`.slice(2, 11)) => counted(`ISA*00*          *00*          *ZZ*953865941      *ZZ*ZZSUBMITTER01  *261224*1200*^*00501*${trace.padStart(9, '0')}*0*${usage}*:~GS*HN*953865941*ZZSUBMITTER01*20261224*1200*1*X*005010X212~ST*277*0001*005010X212~BHT*0010*08*1*20261224*1200*DG~HL*1**20*1~NM1*PR*2*ZZTEST PLAN*****PI*95386~HL*2*1*21*1~NM1*41*2*ZZTEST*****46*ZZ~HL*3*2*19*1~NM1*1P*2*ZZTEST*****XX*1234567893~HL*4*3*22*0~NM1*IL*1*ZZTEST*ONE****MI*9~TRN*2*${number}~${stc}~SE*0*0001~GE*1*1~IEA*1*${trace.padStart(9, '0')}~`);
  beforeAll(async () => {
    t = await billingAgency(url!); status = await import('../../src/modules/billing/status-inquiry.js'); inbound = await import('../../src/modules/billing/inbound.js'); process.env.EXCHANGE_SFTP_ZZSTATUS = 'fictional-secret'; const claim = await sentClaim(); payerId = String(claim.payer_id);
    (await import('../../src/modules/exchange/sftp.js')).setSftpConnector(async () => ({ list: async () => sent.map((s) => ({ name: s.path.split('/').pop()!, size: s.text.length, modifiedAt: 1 })), get: async () => Buffer.from(''), put: async (d, path) => { sent.push({ path, text: d.toString() }); }, exists: async () => false, close: async () => undefined }));
    await (await import('../sending.js')).allowSending(t.ctx.agency.id); const [agency] = await t.sql('select * from agency where id = $1', [t.ctx.agency.id]); ctx = { ...t.approver, agency };
    connection = await (await engine()).createRecord(ctx, 'exchange_connection', { name: 'ZZTEST plan', payer_id: payerId, route: 'ftps', transactions: ['276'], submitter_id: 'ZZSUBMITTER01', receiver_id: '953865941', usage: 'P', agreement_signed_on: '2026-01-05', ids_confirmed_on: '2026-01-05', ids_confirmed_by: 'ZZTEST', host: 'ftp.zztest.example', username: 'zz', auth: 'password', secret_name: 'EXCHANGE_SFTP_ZZSTATUS', outbound_folder: '/in', inbound_folder: '/out', certified: ['276'], element_separator: 'pipe' }, { system: true });
  }, 180_000);
  afterEach(() => { vi.unstubAllGlobals(); }); afterAll(async () => { (await import('../../src/modules/exchange/sftp.js')).setSftpConnector(null); await t?.end(); });

  it('sends no production request without an approved route', async () => {
    const claim = await sentClaim(); await t.sql(`update o_billing_route set status = 'draft' where payer_id = $1`, [payerId]); await expect(status.inquireStatus(ctx, [claim.id])).rejects.toThrow('no approved route'); await t.sql(`update o_billing_route set status = 'approved' where payer_id = $1`, [payerId]); expect(sent).toHaveLength(0); expect((await t.read('claim', claim.id)).last_status ?? null).toBeNull();
    await (await engine()).updateRecord(ctx, 'exchange_connection', connection.id, { usage: 'T' }, { system: true }); expect((await (await engine()).getRecord(ctx, 'exchange_connection', connection.id)).port).toBe(21);
  });
  it('sends one file, waits, and puts the answer on the request', async () => {
    const claim = await sentClaim(); const { results: [r] } = await status.inquireStatus(ctx, [claim.id]); expect(r).toMatchObject({ tone: 'waiting', summary: expect.stringContaining('has not answered yet') }); expect(sent).toHaveLength(1); expect(sent[0]!.text).toMatch(/^ISA\|/); expect(sent[0]!.text).toContain('ST|276|'); expect(sent[0]!.text).toContain(`TRN|1|${claim.number}~`);
    expect((await t.read('claim', claim.id)).last_status ?? null).toBeNull();
    // A test connection's answer is kept with the request and changes nothing on the claim.
    await inbound.importEdi(ctx, answer(claim.number, 'STC*F2:85*20261224**75*0*20261224', 'T')); const [q] = await t.sql('select * from o_claim_status_inquiry where claim_id = $1', [claim.id]); expect(q).toMatchObject({ id: r!.inquiry.id, tone: 'denied', category: 'F2' }); expect(q!.answered_at).not.toBeNull(); expect(await t.read('claim', claim.id)).toMatchObject({ status: 'submitted', last_status: null });
  });
  it('reads a claim status answer as one, and not as the acknowledgment of the claim', async () => {
    const claim = await sentClaim(); const { kind, summary } = await inbound.importEdi(ctx, answer(claim.number, 'STC*F2:85*20261224**75*0*20261224')); expect(kind).toBe('277'); expect(summary.results).toHaveLength(1);
    expect(await t.read('claim', claim.id)).toMatchObject({ status: 'submitted', last_status: expect.stringContaining('Denied'), last_status_source: '277' }); expect((await t.sql('select status from o_claim_submission where claim_id = $1', [claim.id]))[0]!.status).toBe('transmitted');
    const stranger = await inbound.importEdi(ctx, answer('ZZ-NOBODY', 'STC*A2:20*20261224**75')); expect(stranger.summary.exceptions[0]).toContain('does not match a claim'); expect(stranger.file.exception_count).toBe(1);
  });
  it('takes the answer of a clearinghouse at once, and makes none up when it fails', async () => {
    await (await engine()).updateRecord(ctx, 'exchange_connection', connection.id, { route: 'stedi' }, { system: true }); vi.stubEnv('STEDI_API_KEY', 'zztest'); const claim = await sentClaim(); const asked: string[] = [];
    vi.stubGlobal('fetch', async (u: string, init: { body: string }) => { asked.push(u); expect(JSON.parse(init.body).x12).toContain('276'); return new Response(JSON.stringify({ x12: answer(claim.number, 'STC*P1:20*20261224**75', 'T') })); });
    expect((await status.inquireStatus(ctx, [claim.id])).results[0]).toMatchObject({ tone: 'waiting', summary: expect.stringContaining('Pending') }); expect(asked).toEqual([status.STEDI_STATUS_URL]);
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ message: 'ZZTEST payer is down' }), { status: 503 })); await expect(status.inquireStatus(ctx, [claim.id])).rejects.toThrow('ZZTEST payer is down');
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ x12: 'ISA*00~GS*FA~ST*999*0001~' }))); await expect(status.inquireStatus(ctx, [claim.id])).rejects.toThrow('could not read the request'); expect(await t.sql('select id from o_claim_status_inquiry where claim_id = $1', [claim.id])).toHaveLength(1); vi.unstubAllEnvs();
  });
  it('uploads over HTTPS with the sign-in, and follows no redirect', async () => {
    await expect((await engine()).updateRecord(ctx, 'exchange_connection', connection.id, { route: 'https', endpoint_url: 'http://up.zztest.example/files' })).rejects.toThrow('starting with https://');
    await (await engine()).updateRecord(ctx, 'exchange_connection', connection.id, { route: 'https', endpoint_url: 'https://up.zztest.example/files' }, { system: true }); const calls: Array<{ url: string; init: any }> = []; const reply = (r: Response) => vi.stubGlobal('fetch', async (u: URL, init: any) => { calls.push({ url: String(u), init }); return r; });
    const claim = await sentClaim(); reply(new Response('{"confirmation_number":"ZZ-12345"}')); expect((await status.inquireStatus(ctx, [claim.id])).results[0]!.tone).toBe('waiting');
    expect(calls[0]!.url).toMatch(/^https:\/\/up\.zztest\.example\/files\/276_/); expect(calls[0]!.init).toMatchObject({ method: 'PUT', redirect: 'manual', headers: { Authorization: `Basic ${Buffer.from('zz:fictional-secret').toString('base64')}` } }); expect((await t.sql(`select reference, ok from edi_transfer where agency_id = $1 and route = 'https'`, [ctx.agency.id]))[0]).toEqual({ reference: 'ZZ-12345', ok: true });
    reply(new Response(null, { status: 302, headers: { location: 'https://elsewhere.example' } })); await expect(status.inquireStatus(ctx, [claim.id])).rejects.toThrow('sends uploads to another address'); reply(new Response('', { status: 401 })); await expect(status.inquireStatus(ctx, [claim.id])).rejects.toThrow('refused the user name');
    await (await engine()).updateRecord(ctx, 'exchange_connection', connection.id, { upload_way: 'form', upload_field: 'upload' }, { system: true }); reply(new Response('ok')); await status.inquireStatus(ctx, [claim.id]); expect(calls.at(-1)!.init.method).toBe('POST'); expect((calls.at(-1)!.init.body as FormData).get('upload')).toBeInstanceOf(Blob);
  });
});
