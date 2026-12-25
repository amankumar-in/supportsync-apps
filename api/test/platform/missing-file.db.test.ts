// A stored file that is gone does not take a whole list away: the row says so. Everything that needs the file is still refused.
import { unlinkSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('a record whose stored file is missing', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let files: typeof import('../../src/db/files.js'); let ana: Ctx; let id = '';
  beforeAll(async () => {
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); files = await import('../../src/db/files.js'); await import('../../src/app.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const slug = `zztest-gap-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Page', slug });
    const person = async (name: string, role: string) => (await ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.replace(/\W/g, '')}@${slug}.test`, password: 'violet-Harbor-lamp-1!' })))!;
    ana = await person('ZZTEST Ana Rios', 'agency_admin');
    const payer = await engine.createRecord(ana, 'payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp' }, { system: true, skipHooks: true });
    id = (await engine.createRecord(ana, 'remittance', { payer_id: payer.id, raw_835: 'ISA*00*ZZTEST~', payment_date: '2026-12-01', total_paid: 1 }, { system: true, skipHooks: true })).id;
    const [row] = await db.query<{ file: string }>(`select split_part(raw_835, ':', 5) as file from o_remittance where id = $1 and agency_id = $2`, [id, ana.agency.id]);
    unlinkSync(files.keptPath(ana.agency.id, row!.file));
  }, 180_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('lists and opens, saying which record lost its file', async () => {
    const list = await files.showingGaps(() => engine.listRecords(ana, 'remittance', {}));
    expect(list.records).toMatchObject([{ id, _file_missing: true }]); expect(list.records[0]!.raw_835 ?? null).toBeNull();
    expect(await files.showingGaps(() => engine.getRecord(ana, 'remittance', id))).toMatchObject({ id, _file_missing: true });
  });
  it('refuses whatever would need the file', async () => {
    await expect(engine.getRecord(ana, 'remittance', id)).rejects.toMatchObject({ statusCode: 404, code: 'file_missing' });
  });
});
