// The request packet leaves the agency by hand, so what it may hold is checked here (ELIG-180). Every name is fictional.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('authorization request packet', () => {
  let db: typeof import('../../src/db/client.js');

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), 'ss-packet-')) });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
  }, 120_000);
  afterAll(async () => { if (db) await db.pool.end(); });

  it('takes only this member’s files, and only from somebody who works on authorizations', async () => {
    const { createAgency } = await import('../../src/lib/agencies.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js'); const engine = await import('../../src/platform/engine.js'); const { inAgency } = await import('../../src/db/scope.js');
    const files = await import('../../src/modules/documents/files.js'); const { requestPacket } = await import('../../src/modules/casework/auth-packet.js'); const { textToPdf } = await import('../../src/modules/documents/pdf.js');
    const agency = await createAgency({ name: 'ZZTEST Packet Agency', slug: `zztest-packet-${Date.now()}`, npi: '1234567893' });
    await inAgency(agency.id, async () => {
      const ctx = await systemCtx(agency.id); const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, data, { system: true });
      const member = async (first: string) => make('member', { first_name: first, last_name: 'Zztest', date_of_birth: '1980-01-15', status: 'active' });
      const mine = await member('Alex'); const other = await member('Sam');
      const payer = await make('payer', { name: 'ZZTEST Plan', short_name: 'ZZPlan', type: 'medi_cal_mcp', status: 'active' });
      const auth = await make('authorization', { member_id: mine.id, payer_id: payer.id, status: 'draft', type: 'initial' });
      const file = async (memberId: string, name: string) => files.createDocumentFromBuffer(ctx, Buffer.from(await textToPdf({ title: name, body: 'ZZTEST', agencyName: 'ZZTEST' })), { name: `${name}.pdf`, mime: 'application/pdf', memberId });
      const ours = await file(mine.id, 'plan'); const theirs = await file(other.id, 'other');

      const made = await requestPacket(ctx, auth.id, [ours.id]);
      expect(made.zip.includes(Buffer.from('Request details.pdf'))).toBe(true);
      expect(made.zip.includes(Buffer.from('plan.pdf'))).toBe(true);
      await expect(requestPacket(ctx, auth.id, [theirs.id])).rejects.toThrow('only documents of this member');
      await expect(requestPacket({ ...ctx, can: (p: string) => p !== 'authorization.edit' && ctx.can(p) }, auth.id, [ours.id])).rejects.toThrow('cannot prepare');
    });
  }, 60_000);
});
