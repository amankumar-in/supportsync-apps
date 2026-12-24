// Claims people send themselves, from approval to the payer's answer: the website, paper, a claim returned unprocessed, one recorded by mistake,
// and a payer that changes to electronic while claims are on their way. Runs only against a throwaway database; everything is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { billingAgency } from './agency.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('claims sent by hand', () => {
  let t: Awaited<ReturnType<typeof billingAgency>>;
  /** The day a claim was sent, in the agency's time zone. */
  const sentOn = async (id: string) => String((await t.sql(`select to_char(submitted_at at time zone 'America/Los_Angeles', 'YYYY-MM-DD') as d from o_claim where id = $1`, [id]))[0]!.d);
  beforeAll(async () => { t = await billingAgency(url!); }, 180_000);
  afterAll(async () => { await t?.end(); });
  const way = async (id: string) => (await t.claims.claimDetail(t.ctx, id)).way;

  it('takes a paper claim from the mail to the payment', async () => {
    await t.useRoute(t.payer.id, 'paper'); const { claim, line } = await t.approvedClaim(); expect(await way(claim.id)).toEqual({ way: 'paper', because: null });
    await expect(t.claims.createBatch(t.approver, { claimIds: [claim.id] })).rejects.toThrow(/on paper|doesn’t cover/);
    await expect(t.act(t.approver, 'record_payer_answer', { claim_id: claim.id, answer: 'accepted', on: '2026-12-10', payer_claim_number: 'ZZ1' })).rejects.toThrow('Only a claim that was sent');
    await t.claims.recordManualSubmission(t.approver, claim.id, { route: 'paper', confirmation: 'ZZTEST certified mail 1' });
    const on = await sentOn(claim.id);
    await expect(t.act(t.approver, 'record_payer_answer', { claim_id: claim.id, answer: 'accepted', on: '2026-01-01', payer_claim_number: 'ZZ1' })).rejects.toThrow('The claim was sent on');
    await expect(t.act(t.approver, 'record_payer_answer', { claim_id: claim.id, answer: 'accepted', on })).rejects.toThrow('Payer claim number is required');
    expect((await t.act(t.approver, 'record_payer_answer', { claim_id: claim.id, answer: 'accepted', on, payer_claim_number: 'ZZTEST900' })).claim).toMatchObject({ status: 'accepted', payer_claim_number: 'ZZTEST900' });
    const paid = await t.posting.createManualRemittance(t.ctx, { payerId: t.payer.id, paymentDate: on, paymentReference: 'ZZTEST CHECK 1', paymentMethod: 'check', totalPaid: Number(line.charge), lines: [{ claimId: claim.id, paid: Number(line.charge) }] });
    expect(paid.problems).toEqual([]); if (paid.remittance.status !== 'posted') await t.posting.postRemittance(t.ctx, paid.remittance.id, {}); expect(await t.read('claim', claim.id)).toMatchObject({ status: 'closed', balance: 0 });
  });

  it('opens follow-up for a claim the payer returned, and sends it again the way the payer takes claims by then', async () => {
    await t.useRoute(t.payer.id, 'portal'); const { claim } = await t.approvedClaim(); await t.claims.recordManualSubmission(t.approver, claim.id, { route: 'portal', confirmation: 'ZZTEST receipt 1' });
    const day = await sentOn(claim.id);
    await expect(t.act(t.approver, 'record_payer_answer', { claim_id: claim.id, answer: 'returned', on: day })).rejects.toThrow('Reason is required');
    const back = await t.act(t.approver, 'record_payer_answer', { claim_id: claim.id, answer: 'returned', on: day, reason: 'Provider not found.' });
    expect(back.claim.status).toBe('rejected'); expect(back.work_item).toMatchObject({ type: 'rejection', claim_id: claim.id, status: 'open' });
    // Sent again by hand, the follow-up stays open until the payer accepts the claim, and then it closes.
    await t.claims.returnToDraft(t.ctx, claim.id, 'ZZTEST again'); await t.claims.approveClaim(t.approver, claim.id, { acknowledgeWarnings: true, reason: 'ZZTEST checked', payerFixed: 'ZZTEST provider added by the payer' }); await t.claims.recordManualSubmission(t.approver, claim.id, { route: 'portal', confirmation: 'ZZTEST receipt 2' });
    expect(await t.read('work_item', back.work_item.id)).toMatchObject({ status: 'open' }); const second = await t.act(t.approver, 'record_payer_answer', { claim_id: claim.id, answer: 'accepted', on: day, payer_claim_number: 'ZZTEST901' });
    expect(second.claim.status).toBe('accepted'); expect(await t.read('work_item', back.work_item.id)).toMatchObject({ status: 'resolved', outcome_code: 'accepted' });
    const again = await t.act(t.approver, 'record_payer_answer', { claim_id: claim.id, answer: 'returned', on: day, reason: 'Provider not found.' }); expect(again.claim.status).toBe('rejected');
    await t.useRoute(t.payer.id, 'direct_edi'); await t.claims.returnToDraft(t.ctx, claim.id, 'ZZTEST fixing'); expect(await way(claim.id)).toEqual({ way: 'edi_837p', because: null });
    await expect(t.claims.approveClaim(t.approver, claim.id, { acknowledgeWarnings: true, reason: 'ZZTEST checked' })).rejects.toThrow('Nothing on this claim changed');
    await t.claims.approveClaim(t.approver, claim.id, { acknowledgeWarnings: true, reason: 'ZZTEST checked', payerFixed: 'ZZTEST provider added by the payer' });
    expect((await t.claims.createBatch(t.approver, { claimIds: [claim.id] })).claim_count).toBe(1);
  });

  it('finishes by hand what was approved by hand before the payer changed to electronic', async () => {
    await t.useRoute(t.payer.id, 'portal'); const typed = await t.approvedClaim(); const sent = await t.approvedClaim(); await t.claims.recordManualSubmission(t.approver, sent.claim.id, { route: 'portal', payerClaimNumber: 'ZZTEST777' });
    await t.useRoute(t.payer.id, 'direct_edi'); const next = await t.approvedClaim();
    expect(await way(next.claim.id)).toEqual({ way: 'edi_837p', because: null }); expect(await way(typed.claim.id)).toMatchObject({ way: 'portal', because: expect.stringContaining('Approved before') });
    // Neither can go a second time in a file, and what was typed in can still be recorded.
    await expect(t.claims.createBatch(t.approver, { claimIds: [typed.claim.id, next.claim.id] })).rejects.toThrow('goes through the payer’s website'); await expect(t.claims.createBatch(t.approver, { claimIds: [sent.claim.id] })).rejects.toThrow('not approved');
    expect((await t.claims.recordManualSubmission(t.approver, typed.claim.id, { route: 'portal', payerClaimNumber: 'ZZTEST778' })).claim.status).toBe('submitted');
    // A Medi-Cal plan has its own 30 and 90 days to pay, counted from when it has the claim.
    const timing = (await t.claims.claimDetail(t.ctx, typed.claim.id)).plan_payment!;
    expect((Date.parse(timing.mostly_by) - Date.parse(timing.received_on)) / 86400000).toBe(30); expect((Date.parse(timing.nearly_all_by) - Date.parse(timing.received_on)) / 86400000).toBe(90);
    await expect(t.claims.recordManualSubmission(t.approver, next.claim.id, { route: 'paper', confirmation: 'ZZTEST' })).rejects.toThrow('doesn’t cover this submission method');
    // The one already sent is answered by hand, and its correction goes the new way with the payer's number.
    const day = await sentOn(sent.claim.id);
    await t.act(t.approver, 'record_payer_answer', { claim_id: sent.claim.id, answer: 'accepted', on: day }); const fix = await t.claims.replaceClaim(t.ctx, sent.claim.id, 'ZZTEST units'); expect(await way(fix.id)).toEqual({ way: 'edi_837p', because: null });
    await t.claims.approveClaim(t.approver, fix.id, { acknowledgeWarnings: true, reason: 'ZZTEST checked' }); const batch = await t.claims.createBatch(t.approver, { claimIds: [fix.id] }); expect(String(batch.file_content)).toContain('REF*F8*ZZTEST777');
  });

  it('sends a correction by hand when the payer takes corrections that way, although its claims go electronically', async () => {
    await t.useRoute(t.payer2.id, 'direct_edi'); await t.useRoute(t.payer.id, 'direct_edi'); const { claim } = await t.approvedClaim(); await t.act(t.approver, 'set_claim_way', { claim_id: claim.id, way: 'paper', reason: 'ZZTEST file service down' }); expect(await way(claim.id)).toEqual({ way: 'paper', because: 'Chosen for this claim' });
    await t.act(t.approver, 'set_claim_way', { claim_id: claim.id, way: 'usual', reason: 'ZZTEST file service back' }); expect((await way(claim.id)).way).toBe('edi_837p');
    await t.useRoute(t.payer.id, 'portal'); await t.claims.recordManualSubmission(t.approver, claim.id, { route: 'portal', payerClaimNumber: 'ZZTEST800' }); await t.useRoute(t.payer.id, 'direct_edi');
    await t.sql(`update o_payer set correction_method = 'paper_form' where id = $1`, [t.payer.id]); const fix = await t.claims.replaceClaim(t.ctx, claim.id, 'ZZTEST wrong units'); expect(await way(fix.id)).toEqual({ way: 'paper', because: 'The payer takes corrections this way' });
    await t.claims.approveClaim(t.approver, fix.id, { acknowledgeWarnings: true, reason: 'ZZTEST checked' }); expect((await t.claims.recordManualSubmission(t.approver, fix.id, { route: 'paper', confirmation: 'ZZTEST mailed' })).claim.status).toBe('submitted');
    await t.sql(`update o_payer set correction_method = 'electronic_replacement' where id = $1`, [t.payer.id]);
  });

  it('records one claim that a person chose to send another way, and names a payer without an approved route', async () => {
    await t.useRoute(t.payer.id, 'direct_edi'); const { claim } = await t.approvedClaim(); await t.act(t.approver, 'set_claim_way', { claim_id: claim.id, way: 'portal', reason: 'ZZTEST file service down' });
    const missing = async () => (await t.claims.claimDetail(t.ctx, claim.id)).route_missing; expect(await missing()).toBeNull();
    await expect(t.claims.recordManualSubmission(t.approver, claim.id, { route: 'paper', confirmation: 'ZZTEST' })).rejects.toThrow('doesn’t cover');
    await t.sql(`update o_billing_route set status = 'draft' where payer_id = $1 and transaction = 'claims_out'`, [t.payer.id]); expect(await missing()).toBeTruthy(); const { refuseWithoutRoute } = await import('../../src/modules/billing/claim-hand.js');
    await expect(refuseWithoutRoute(t.ctx, await t.read('claim', claim.id))).rejects.toThrow('There’s no approved route');
    await t.useRoute(t.payer.id, 'direct_edi'); const { submission } = await t.claims.recordManualSubmission(t.approver, claim.id, { route: 'portal', payerClaimNumber: 'ZZTEST950' });
    expect(submission).toMatchObject({ transport: 'manual', route: 'portal' }); expect(await missing()).toBeNull();
  });

  it('takes back a submission recorded by mistake, until the payer answers', async () => {
    await t.useRoute(t.payer.id, 'portal'); const { claim } = await t.approvedClaim(); await t.claims.recordManualSubmission(t.approver, claim.id, { route: 'portal', payerClaimNumber: 'ZZTEST900A' });
    const back = await t.act(t.approver, 'undo_hand_submission', { claim_id: claim.id, reason: 'ZZTEST wrong claim' }); expect(back.claim).toMatchObject({ status: 'approved', submitted_at: null, payer_claim_number: null });
    await t.claims.recordManualSubmission(t.approver, claim.id, { route: 'portal', payerClaimNumber: 'ZZTEST901' }); const day = await sentOn(claim.id);
    await t.act(t.approver, 'record_payer_answer', { claim_id: claim.id, answer: 'accepted', on: day }); await expect(t.act(t.approver, 'undo_hand_submission', { claim_id: claim.id, reason: 'ZZTEST' })).rejects.toThrow('no payer response');
  });
});
