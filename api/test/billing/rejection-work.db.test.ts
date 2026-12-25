// Rejected claims by reason with one correction for all alike, the automatic status check and the field a denial names.
// Runs only against a throwaway database; everything is fictional.
import { counted } from './samples.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { billingAgency } from './agency.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('rejections by reason', () => {
  let t: Awaited<ReturnType<typeof billingAgency>>; let inbound: typeof import('../../src/modules/billing/inbound.js'); let file = 700;
  beforeAll(async () => { t = await billingAgency(url!); inbound = await import('../../src/modules/billing/inbound.js'); await import('../../src/modules/billing/rejection-work.js'); }, 180_000);
  afterAll(async () => { await t?.end(); });

  const sent = async () => { const made = await t.approvedClaim(); const batch = await t.claims.createBatch(t.approver, { claimIds: [made.claim.id] }); await t.claims.transmitBatch(t.approver, batch.id); return { ...made, claim: await t.read('claim', made.claim.id) }; };
  /** The payer's 277CA for one claim. */
  const answer = async (number: unknown, status: string) => { const c = String(++file).padStart(9, '0'); await inbound.importEdi(t.ctx, counted([`ISA*00*          *00*          *ZZ*953865941      *ZZ*ZZTESTSENDER   *261218*0900*^*00501*${c}*0*T*:`, `GS*HN*953865941*ZZTESTSENDER*20261218*0900*${file}*X*005010X214`, 'ST*277*0001*005010X214', 'BHT*0085*08*ZZ1*20261218*0900*TH',
    'HL*1**20*1', 'NM1*PR*2*ZZTEST HEALTH PLAN*****PI*95386', 'HL*2*1*21*1', 'NM1*41*2*ZZTEST COMMUNITY CARE*****46*ZZTESTSENDER', 'HL*3*2*19*1', 'NM1*85*2*ZZTEST COMMUNITY CARE*****XX*1234567893', 'HL*4*3*PT', 'NM1*QC*1*ZZTEST*ALMA****MI*90000001A', `TRN*2*${String(number)}`, `STC*${status}*20261218*U*75`, 'SE*14*0001', `GE*1*${file}`, `IEA*1*${c}`, ''].join('~'))); };

  it('puts claims with the same payer and reasons in one group, counts each once, and corrects them together', async () => {
    const [a, b, c] = [await sent(), await sent(), await sent()]; await answer(a.claim.number, 'A7:249'); await answer(b.claim.number, 'A7:249'); await answer(c.claim.number, 'A7:562:85');
    const list = await t.act(t.ctx, 'list_rejections', {}); expect(list.claims).toBe(3); expect(list.groups).toHaveLength(2);
    expect(list.amount).toBe(list.groups.reduce((s: number, g: any) => s + g.amount, 0));
    const [place, npi] = list.groups; expect(place).toMatchObject({ field: { key: 'place_of_service', label: 'Place of service' }, record: null, payer: 'ZZTEST Health Plan' }); expect(place.claims.map((x: any) => x.id).sort()).toEqual([a.claim.id, b.claim.id].sort());
    expect(place.claims[0]).toMatchObject({ sent_by: 'Blake Biller', item: { number: expect.stringMatching(/^WI-/) } }); expect(place.claims[0].first_sent_at).toBeTruthy();
    expect(npi).toMatchObject({ field: null, record: { object: 'billing_provider', id: t.provider.id, field: 'npi' } });
    await expect(t.act(t.approver, 'correct_rejected_claims', { claim_ids: [a.claim.id], reason: 'ZZTEST wrong place', field: 'place_of_service', value: 'home' })).rejects.toThrow('not a valid place of service');
    const before = await t.sql('select id from o_claim_submission where claim_id = $1', [a.claim.id]);
    const done = await t.act(t.approver, 'correct_rejected_claims', { claim_ids: [a.claim.id, b.claim.id], reason: 'ZZTEST: the visits were in the office', field: 'place_of_service', value: '11' });
    expect(done.results.map((r: any) => [r.number, r.ok, r.message])).toEqual([a, b].map((x) => [x.claim.number, true, 'Passed the checks']));
    const after = await t.read('claim', a.claim.id); expect(after).toMatchObject({ number: a.claim.number, status: 'draft', rebilled: true, frequency: '1', approved_at: null }); expect((await t.read('service_line', a.line.id)).place_of_service).toBe('11');
    expect(await t.sql('select id from o_claim_submission where claim_id = $1', [a.claim.id])).toEqual(before);
    expect((await t.act(t.ctx, 'list_rejections', {})).claims).toBe(1);
    // What is no longer rejected is said, and stops nothing else.
    const again = await t.act(t.approver, 'correct_rejected_claims', { claim_ids: [a.claim.id, c.claim.id], reason: 'ZZTEST: the NPI was corrected' });
    expect(again.results).toMatchObject([{ ok: false, message: 'This claim is no longer rejected.' }, { ok: true }]);
  });

  it('asks about old claims by itself only when switched on, once a week, and closes what an answer settles', async () => {
    const { runStatusChecks } = await import('../../src/modules/billing/status-inquiry.js'); const { saveBillingSettings } = await import('../../src/modules/billing/store.js');
    const old = await sent(); const fresh = await sent(); await t.sql(`update o_claim set submitted_at = submitted_at - interval '20 days' where id = $1`, [old.claim.id]);
    expect(await runStatusChecks(t.ctx)).toEqual({ asked: 0, leftOut: 0 }); await saveBillingSettings(t.ctx, { statusCheckAfterDays: 14 });
    const { openWorkItem } = await import('../../src/modules/billing/posting.js'); const item = await openWorkItem(t.ctx, { type: 'no_response', claim: old.claim, lineId: null, remittanceLineId: null, codes: 'A4:35', text: 'ZZTEST not found', rootCause: 'other', suggestion: '', amount: 75, receivedOn: '2026-11-20', deadlineDays: null });
    expect((await t.read('work_item', item.id))).toMatchObject({ staff_ids: [old.line.rendering_user_id], program_ids: [t.program.id] });
    const first = await runStatusChecks(t.ctx); expect(first.leftOut).toBe(0); expect(first.asked).toBeGreaterThan(0);
    const asked = async (id: unknown) => (await t.sql('select id from o_claim_status_inquiry where claim_id = $1', [id])).length; expect(await asked(old.claim.id)).toBe(1); expect(await asked(fresh.claim.id)).toBe(0);
    expect(await t.read('work_item', item.id)).toMatchObject({ status: 'resolved', outcome_code: 'answered' });
    expect(await runStatusChecks(t.ctx)).toEqual({ asked: 0, leftOut: 0 }); expect(await asked(old.claim.id)).toBe(1); await saveBillingSettings(t.ctx, { statusCheckAfterDays: null });
  });

  it('leads a denial to the field its codes name, and finds the agency’s letter for the payer and reason', async () => {
    const denials = await import('../../src/modules/billing/denials.js'); const made = await sent(); const item = (codes: string, type = 'denial') => ({ id: made.claim.id, type, claim_id: made.claim.id, service_line_id: made.line.id, member_id: made.member.id, payer_reason_codes: codes });
    expect(await denials.faultyField(t.ctx, item('CO-4'))).toMatchObject({ object: 'service_line', id: made.line.id, field: 'modifier_1', code: '4' });
    // The remark says more than the reason: "lacks information" with "missing patient identifier" is the member ID.
    expect(await denials.faultyField(t.ctx, item('CO-16 | N382'))).toMatchObject({ object: 'coverage', id: made.coverage.id, field: 'member_number_text', code: 'N382' });
    expect(await denials.faultyField(t.ctx, item('CO-29'))).toBeNull(); expect(await denials.faultyField(t.ctx, item('A3:4', 'rejection'))).toBeNull();
    await t.make('denial_playbook', { reason_code: '4', action: 'ZZTEST any payer', letter_kind: 'appeal', letter: 'ZZTEST general' }); await t.make('denial_playbook', { reason_code: '4', payer_id: t.payer.id, action: 'ZZTEST own', letter_kind: 'dispute', letter: 'ZZTEST own letter' });
    expect((await denials.lettersFor(t.ctx, String(t.payer.id), 'CO-4')).map((l) => [l.text, l.kind, l.payerSpecific])).toEqual([['ZZTEST own letter', 'dispute', true], ['ZZTEST general', 'appeal', false]]);
    expect((await denials.lettersFor(t.ctx, String(t.payer2.id), 'CO-4')).map((l) => l.text)).toEqual(['ZZTEST general']);
  });
});
