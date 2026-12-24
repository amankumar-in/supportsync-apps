// A batch from its making to the answer: what it locks, cancelling it, sending it another way, a file that only partly left, a refused file,
// and finding every file again. Runs only against a throwaway database; everything is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { billingAgency } from './agency.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('claim batches', () => {
  let t: Awaited<ReturnType<typeof billingAgency>>; let work: typeof import('../../src/modules/billing/batch-work.js');
  beforeAll(async () => { t = await billingAgency(url!); work = await import('../../src/modules/billing/batch-work.js'); }, 180_000);
  afterAll(async () => { await t?.end(); });
  const again = { acknowledgeWarnings: true, reason: 'ZZTEST checked' };
  const make = async (n: number, transport?: 'download' | 'stedi') => { const list = []; for (let i = 0; i < n; i++) list.push((await t.approvedClaim()).claim); return { claims: list, batch: await t.claims.createBatch(t.approver, { claimIds: list.map((c) => c.id), transport }) }; };
  const state = async (id: string) => work.batchState(t.approver, await t.read('billing_batch', id));

  it('locks its claims until it is sent or canceled', async () => {
    const { claims: [claim], batch } = await make(1);
    for (const run of [
      () => t.claims.returnToDraft(t.ctx, claim!.id, 'ZZTEST change'), () => t.claims.voidClaim(t.ctx, claim!.id, 'ZZTEST drop'), () => t.act(t.approver, 'set_claim_way', { claim_id: claim!.id, way: 'paper', reason: 'ZZTEST paper' }),
      () => t.claims.recordManualSubmission(t.approver, claim!.id, { route: 'portal', confirmation: 'ZZTEST 1' }),
    ]) await expect(run()).rejects.toThrow(`in batch ${batch.number}, which can still be sent`);
    expect(await state(batch.id)).toMatchObject({ waiting: 1, can_send: true, can_cancel: true, refused: false });
    // The rest stands in the way in every state a batch can still be sent from.
    for (const status of ['failed', 'stopped']) { await t.sql('update o_billing_batch set status = $2 where id = $1', [batch.id, status]); expect(await work.waitingBatch(t.ctx, claim!.id)).toBe(batch.number); }
    await expect(t.act(t.approver, 'cancel_batch', { batch_id: batch.id, reason: '' })).rejects.toThrow('Reason is required');
    expect(await t.act(t.approver, 'cancel_batch', { batch_id: batch.id, reason: 'ZZTEST wrong units' })).toMatchObject({ claims: 1, batch: { status: 'cancelled' } });
    expect(await t.read('claim', claim!.id)).toMatchObject({ status: 'approved', batch_id: null });
    await expect(t.claims.transmitBatch(t.approver, batch.id)).rejects.toThrow('was canceled'); await expect(t.act(t.approver, 'cancel_batch', { batch_id: batch.id, reason: 'ZZTEST twice' })).rejects.toThrow('already canceled');
    // Free again: it can be corrected and go in a new batch.
    await t.claims.returnToDraft(t.ctx, claim!.id, 'ZZTEST change'); await t.claims.approveClaim(t.approver, claim!.id, again); const next = await t.claims.createBatch(t.approver, { claimIds: [claim!.id] }); expect(next.id).not.toBe(batch.id);
    expect((await t.claims.transmitBatch(t.approver, next.id)).batch.status).toBe('transmitted'); expect(await state(next.id)).toMatchObject({ waiting: 0, can_send: false, can_cancel: false });
    await expect(t.act(t.approver, 'cancel_batch', { batch_id: next.id, reason: 'ZZTEST late' })).rejects.toThrow('Nothing in this batch is waiting');
  });

  it('never sends a claim that changed after the file was made', async () => {
    const { claims: [claim], batch } = await make(1); await t.sql(`update o_claim set status = 'draft' where id = $1`, [claim!.id]);
    await expect(t.claims.transmitBatch(t.approver, batch.id)).rejects.toThrow('its file is out of date'); expect(await t.read('claim', claim!.id)).toMatchObject({ status: 'draft', submitted_at: null });
  });

  it('is sent by one person at a time, and one claim never stands in two batches', async () => {
    const { batch } = await make(1); const sends = await Promise.allSettled([t.claims.transmitBatch(t.approver, batch.id), t.claims.transmitBatch(t.approver, batch.id)]);
    expect(sends.filter((s) => s.status === 'fulfilled')).toHaveLength(1); expect((await t.read('billing_batch', batch.id)).sending_since).toBeNull();
    const { claim } = await t.approvedClaim(); const made = await Promise.allSettled(['ZZTEST-key-a', 'ZZTEST-key-b'].map((idempotencyKey) => t.claims.createBatch(t.approver, { claimIds: [claim.id], idempotencyKey })));
    expect(made.filter((m) => m.status === 'fulfilled')).toHaveLength(1);
  });

  it('sends the rest when only part of a batch left, or takes the rest out', async () => {
    const { registerTransport } = await import('../../src/modules/billing/transports.js'); let fail = new Set<string>();
    registerTransport({ key: 'download', label: 'ZZTEST upload', ready: () => ({ ok: true, message: '' }), send: async (f) => (f.claimNumbers.some((n) => fail.has(n)) ? { ok: false, reference: null, message: 'ZZTEST no answer' } : { ok: true, reference: 'ZZREF', message: 'ZZTEST taken' }) });
    const partly = async () => {
      const { claims: list, batch } = await make(2); const [a, b] = list;
      // Two files in one batch, as a clearinghouse takes them.
      await t.sql(`update o_claim_submission set file_sha256 = 'zz-' || id, file_name = number || '.edi' where batch_record_id = $1`, [batch.id]); fail = new Set([String(b!.number)]);
      expect((await t.claims.transmitBatch(t.approver, batch.id)).batch).toMatchObject({ status: 'transmitted', error: 'ZZTEST no answer' }); expect(await state(batch.id)).toMatchObject({ waiting: 1, can_send: true, can_cancel: true }); return { a: a!, b: b!, batch };
    };
    const one = await partly(); const firstSent = (await t.read('claim', one.a.id)).submitted_at; fail = new Set();
    const rest = await t.claims.transmitBatch(t.approver, one.batch.id); expect(rest.results).toHaveLength(1); expect(rest.batch).toMatchObject({ status: 'transmitted', error: null }); expect(await t.read('claim', one.b.id)).toMatchObject({ status: 'submitted' }); expect((await t.read('claim', one.a.id)).submitted_at).toEqual(firstSent);
    const two = await partly(); await t.act(t.approver, 'cancel_batch', { batch_id: two.batch.id, reason: 'ZZTEST by paper' }); expect(await t.read('billing_batch', two.batch.id)).toMatchObject({ status: 'transmitted', error: null });
    expect(await t.read('claim', two.a.id)).toMatchObject({ status: 'submitted' }); expect(await t.read('claim', two.b.id)).toMatchObject({ status: 'approved', batch_id: null });
  });

  it('is not sent again after the payer refused its file', async () => {
    const { claims: [claim], batch } = await make(1); await t.claims.transmitBatch(t.approver, batch.id); const { importEdi } = await import('../../src/modules/billing/inbound.js');
    const icn = String(batch.interchange_control).padStart(9, '0'); const text = `ISA*00*          *00*          *ZZ*953865941      *ZZ*ZZTESTSENDER   *261210*1200*^*00501*000000091*0*P*:~TA1*${icn}*261210*1200*R*006~IEA*0*000000091~`;
    const { file } = await importEdi(t.ctx, text, { fileName: 'zztest-ta1.txt' }); expect(file.batch_ids).toEqual([batch.id]); expect(await state(batch.id)).toMatchObject({ waiting: 0, can_send: false, can_cancel: false, refused: true });
    await expect(t.claims.transmitBatch(t.approver, batch.id)).rejects.toThrow('The payer refused the file'); expect(await t.read('claim', claim!.id)).toMatchObject({ status: 'approved', submitted_at: null }); expect(await t.read('billing_batch', batch.id)).toMatchObject({ status: 'rejected' });
    // Both files stand under the batch, and each can be read as it was.
    const { files, total } = await t.act(t.approver, 'list_payer_files', { batch_id: batch.id }); expect(total).toBe(2); expect(files.map((f: any) => [f.kind, f.direction, f.about_id])).toEqual([['ta1', 'in', batch.id], ['837', 'out', batch.id]]); expect(files[0]).toMatchObject({ name: 'zztest-ta1.txt', payer: 'ZZPlan', attention: 1, who: 'Avery Admin' });
    expect((await work.payerFile(t.approver, 'answer', file.id)).text).toBe(text); expect((await work.payerFile(t.approver, 'batch', batch.id)).text).toBe(batch.file_content);
    await expect(work.payerFile({ ...t.approver, can: () => false }, 'batch', batch.id)).rejects.toThrow('does not include payer files');
  });

  it('goes another way as a new batch, and only one that is set up', async () => {
    const { claims: [claim], batch } = await make(1, 'stedi'); await expect(t.act(t.approver, 'send_batch_another_way', { batch_id: batch.id, transport: 'stedi' })).rejects.toThrow('already uses that submission method'); await expect(t.act(t.approver, 'send_batch_another_way', { batch_id: batch.id, transport: 'partner' })).rejects.toThrow('isn\'t set up');
    expect(await t.read('billing_batch', batch.id)).toMatchObject({ status: 'prepared' });
    const { batch: next } = await t.act(t.approver, 'send_batch_another_way', { batch_id: batch.id, transport: 'download' }); expect(next).toMatchObject({ status: 'prepared', transport: 'download', claim_count: 1 }); expect(await t.read('billing_batch', batch.id)).toMatchObject({ status: 'cancelled' }); expect((await t.read('claim', claim!.id)).batch_id).toBe(next.number);
  });

  it('lists claim status and eligibility files too, and filters them', async () => {
    const { inquireStatus } = await import('../../src/modules/billing/status-inquiry.js'); const { claims: [claim], batch } = await make(1); await t.claims.transmitBatch(t.approver, batch.id); await inquireStatus(t.approver, [claim!.id]);
    const of = async (input: Record<string, unknown>) => (await t.act(t.approver, 'list_payer_files', input)).files as any[];
    const status = await of({ kind: '277' }); expect(status).toHaveLength(1); expect(status[0]).toMatchObject({ direction: 'in', about: 'claim', about_id: claim!.id }); expect(status[0].result).toMatch(/^Simulated\. /);
    expect((await work.payerFile(t.approver, 'status_out', status[0].id)).text).toContain('ST*276*'); expect((await of({ direction: 'in' })).every((f) => f.direction === 'in')).toBe(true); expect((await of({ attention: true })).map((f) => f.kind)).toEqual(['ta1']); expect((await of({ q: 'ZZTEST-TA1' })).length).toBe(1);
    expect(await of({ from: '2020-01-01', to: '2020-01-02' })).toEqual([]); expect((await t.act(t.approver, 'list_payer_files', { page_size: 2 })).files).toHaveLength(2);
  });
});
