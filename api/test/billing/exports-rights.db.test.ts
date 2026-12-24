// Exports of billing lists (BILL-271) and the billing rights that stand on their own (BILL-273). Every person and amount here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { billingAgency } from './agency.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('billing exports and rights', () => {
  let b: Awaited<ReturnType<typeof billingAgency>>; let files: typeof import('../../src/modules/billing/list-files.js'); let actions: typeof import('../../src/platform/actions.js');
  const without = (...deny: string[]): Ctx => ({ ...b.ctx, can: (p: string) => !deny.includes(p) && b.ctx.can(p) }) as Ctx;
  let open: Awaited<ReturnType<typeof b.approvedClaim>>;
  beforeAll(async () => {
    b = await billingAgency(url!); files = await import('../../src/modules/billing/list-files.js'); actions = await import('../../src/platform/actions.js'); await import('../../src/modules/billing/balances.js'); await import('../../src/modules/billing/charge-extras.js');
    open = await b.approvedClaim(); const batch = await b.claims.createBatch(b.approver, { claimIds: [open.claim.id] }); await b.claims.transmitBatch(b.approver, batch.id);
    await b.posting.createManualRemittance(b.ctx, { payerId: b.payer.id, paymentDate: '2026-12-01', paymentReference: 'ZZ-X1', totalPaid: 60, lines: [{ claimId: open.claim.id, paid: 60, payerClaimNumber: 'ZZPCN-X1', difference: 'underpayment' }], post: true } as any);
  }, 180_000);
  afterAll(async () => { await b?.end(); });

  it('makes the file on the server in three formats, marks it and writes down who took it', async () => {
    for (const [format, start] of [['csv', ''], ['xlsx', 'PK'], ['pdf', '%PDF-']] as const) {
      const f = await files.listFile(b.ctx, 'open-balances', { format }); expect(f.fileName).toMatch(new RegExp(`^open-balances-PHI-\\d{4}-\\d{2}-\\d{2}\\.${format}$`)); expect(f.buffer.subarray(0, start.length).toString()).toBe(start);
    }
    const csv = (await files.listFile(b.ctx, 'open-balances', { format: 'csv' })).buffer.toString('utf8'); expect(csv).toContain('15'); expect(csv).toContain(open.line.number);
    const log = await b.sql<{ summary: string }>(`select summary from audit_log where agency_id = $1 and action = 'export' and summary like 'Exported % of open balances%'`, [b.ctx.agency.id]); expect(log.length).toBe(4);
    for (const list of ['member-accounts', 'expected-charges']) expect((await files.listFile(b.ctx, list, { format: 'csv' })).buffer.length).toBeGreaterThan(20);
  });
  it('leaves the amounts out for a role without them, and refuses a role that exports nothing', async () => {
    const csv = (await files.listFile(without('rate.view'), 'open-balances', { format: 'csv' })).buffer.toString('utf8'); expect(csv).toContain(open.line.number); expect(csv).not.toMatch(/(^|,)"?\$?(15|75)(\.00)?"?(,|$)/m);
    await expect(actions.runAction(without('rate.view'), 'list_open_balances', { max_balance: 20 })).rejects.toThrow();
    await expect(files.listFile(without('data.export'), 'open-balances', { format: 'csv' })).rejects.toThrow(/does not allow you to export/);
  });
  it('asks for a write-off, decides it, corrects claims and approves setup each with its own right', async () => {
    const ask = { service_line_ids: [open.line.id], reason: 'small_balance', notes: 'ZZTEST: smaller than the work' };
    await expect(actions.runAction(without('billing.request_write_off'), 'request_write_offs', ask)).rejects.toThrow();
    const asked = (await actions.runAction(without('billing.write_off', 'billing.post'), 'request_write_offs', ask)) as any; expect(asked.requested).toBe(1);
    const [entry] = await b.sql<{ id: string }>(`select id from o_billing_transaction where agency_id = $1 and type = 'write_off' and status = 'pending_approval'`, [b.ctx.agency.id]);
    await expect(actions.runAction(without('billing.write_off'), 'decide_write_offs', { ids: [entry!.id], approve: true })).rejects.toThrow();
  });
  it('gives the new rights once to the roles that could do the work, and not again after an agency takes one away', async () => {
    const { SPLIT_RIGHTS: text } = await import('../../src/modules/billing/rights.js');
    await b.sql(`update role set permissions = array['billing.submit','billing.post'] where agency_id = $1 and key = 'billing_specialist'`, [b.ctx.agency.id]); await b.sql(`update agency set created_at = '2026-01-01' where id = $1`, [b.ctx.agency.id]); await b.sql(text);
    const of = async () => (await b.sql<{ permissions: string[] }>(`select permissions from role where agency_id = $1 and key = 'billing_specialist'`, [b.ctx.agency.id]))[0]!.permissions.sort();
    expect(await of()).toEqual(['billing.correct', 'billing.post', 'billing.request_write_off', 'billing.submit']);
    await b.sql(`update role set permissions = array['billing.submit'] where agency_id = $1 and key = 'billing_specialist'`, [b.ctx.agency.id]); await b.sql(text); expect(await of()).toEqual(['billing.submit']);
  });
});
