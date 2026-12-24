// An unapproved route holds a real agency's sends, a file sent in parts reaches the part of the app it was meant for, and benefit limits follow dated numbers.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { billingAgency } from '../billing/agency.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('route approval and held uploads', () => {
  let t: Awaited<ReturnType<typeof billingAgency>>;
  beforeAll(async () => { t = await billingAgency(url!); }, 180_000);
  afterAll(async () => { await t?.end(); });

  it('sends nothing over a route without written approval at a real agency', async () => {
    const { sendingRoute } = await import('../../src/modules/billing/route-register.js');
    await t.sql('update o_billing_route set confirmation_reference = null, confirmed_on = null where payer_id = $1', [t.payer.id]);
    const real = { ...t.ctx, agency: { ...t.ctx.agency, settings: { platform: { kind: 'production', baaReference: 'ZZTEST agreement' } } } };
    expect(await sendingRoute(t.ctx, t.payer.id, 'claims_out')).toBeTruthy();
    expect(await sendingRoute(real, t.payer.id, 'claims_out')).toBeNull();
    await t.sql(`update o_billing_route set confirmation_reference = 'ZZTEST letter', confirmed_on = '2026-12-01' where payer_id = $1`, [t.payer.id]);
    expect(await sendingRoute(real, t.payer.id, 'claims_out')).toBeTruthy();
  });

  it('hands a file sent in parts to another part of the app, once', async () => {
    const up = await import('../../src/modules/documents/uploads.js'); const data = Buffer.from('a,b\n1,2\n');
    const { id } = await up.startUpload(t.ctx, 'ZZTEST.csv', data.length, { purpose: 'transfer', mime: 'text/csv' });
    const request = { isMultipart: () => false, body: { upload_id: id, note: 'ZZTEST' } } as never;
    await up.addPart(t.ctx, id, 0, data.subarray(0, 4));
    await expect(up.incomingFile(t.ctx, request, 1000)).rejects.toThrow('not complete');
    await up.addPart(t.ctx, id, 4, data.subarray(4));
    await expect(up.finishUpload(t.ctx, id, undefined)).rejects.toThrow('not meant for the documents');
    const file = (await up.incomingFile(t.ctx, request, 1000))!;
    expect(file).toMatchObject({ filename: 'ZZTEST.csv', mimetype: 'text/csv', fields: { note: { value: 'ZZTEST' } }, file: { truncated: false } });
    expect((await file.toBuffer()).toString()).toBe(data.toString());
    await expect(up.incomingFile(t.ctx, request, 1000)).rejects.toThrow();
  });
});
