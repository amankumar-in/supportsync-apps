// A claim that was sent from the prior system is corrected from here only by a person, with the payer's own number, by the way the agency confirmed for the payer (MIGR-057).
// Every person, number and amount is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('corrections of claims from a prior system', () => {
  let t: Awaited<ReturnType<typeof import('./agency.js')['billingAgency']>>; let staff = '';
  const act = (name: string, input: unknown) => t.act(t.ctx, name, input as Record<string, unknown>);
  const prior = async (memberId: string, number: string, over: Record<string, unknown> = {}) => t.make('legacy_claim', { member_id: memberId, payer_id: t.payer.id, claim_number: `OLD-${number}`, payer_claim_number: `PCN${number}`, status: 'denied', service_date: '2026-10-06', service_code: 'G9008', modifiers: ['U1'], units: 2, billed: 200, paid: 0, balance: 200, rendering_name: 'ZZTEST Riley', source_system: 'ZZTEST OldEHR', external_id: `CL-${number}`, ...over });
  const person = async () => { const { member, coverage } = await t.member(); await t.sql(`update o_coverage set last_verified_on = '2026-10-06' where id = $1`, [coverage.id]); return member; };
  const row = (c: any, over: Record<string, unknown> = {}) => ({ prior_claim_id: c.id, service_date: '2026-10-06', service_code: 'G9008', modifiers: ['U1'], units: 1, charge: 100, rendering_user_id: staff, ...over });
  const start = (c: any, over: Record<string, unknown> = {}) => act('correct_prior_claim', { claim_id: c.id, kind: 'replace', payer_claim_number: c.payer_claim_number, reason: 'ZZTEST wrong units', diagnoses: ['Z59.00'], program_id: t.program.id, place_of_service: '12', services: [row(c)], ...over });

  beforeAll(async () => { const { billingAgency } = await import('./agency.js'); t = await billingAgency(url!); staff = t.clinicianId; }, 180_000);
  afterAll(async () => { await t?.db.pool.end().catch(() => undefined); });

  it('starts nothing by itself, and nothing at all while the way of the payer is not confirmed', async () => {
    const member = await person(); const c = await prior(member.id, '100'); expect(await t.sql(`select 1 from o_claim where member_id = $1 union all select 1 from o_service_line where member_id = $1`, [member.id])).toHaveLength(0);
    await t.sql(`update o_payer set correction_method = 'not_confirmed' where id = $1`, [t.payer.id]); expect((await act('get_prior_claim_correction', { claim_id: c.id })).stop).toContain('not confirmed'); await expect(start(c)).rejects.toThrow('not confirmed');
    await t.sql(`update o_payer set correction_method = 'electronic_replacement' where id = $1`, [t.payer.id]); await expect(start(c, { payer_claim_number: ' ' })).rejects.toThrow('Payer claim number is required'); await expect(start(c, { services: [] })).rejects.toThrow();
    expect(await t.sql(`select 1 from o_service_line where member_id = $1`, [member.id])).toHaveLength(0);
  });

  it('replaces a claim of two services with one that cites the number of the payer', async () => {
    const member = await person(); const a = await prior(member.id, '200'); const b = await prior(member.id, '200', { service_date: '2026-10-08', external_id: 'CL-200b' }); const open = await t.make('legacy_open_item', { type: 'denial', status: 'open', member_id: member.id, payer_id: t.payer.id, legacy_claim_id: a.id, reference: 'OLD-200' });
    const seen = await act('get_prior_claim_correction', { claim_id: b.id }); expect(seen).toMatchObject({ payer_claim_number: 'PCN200', stop: null, correction: null }); expect(seen.services).toHaveLength(2);
    await expect(start(a)).rejects.toThrow('every service'); const r = await start(a, { services: [row(a), row(b, { service_date: '2026-10-08' })] }); expect(r.waiting, JSON.stringify(r)).toEqual([]);
    const claim = await t.read('claim', r.claim_id); expect(claim).toMatchObject({ frequency: '7', status: 'draft', prior_payer_claim_number: 'PCN200', line_count: 2 }); expect(Number(claim.total_charge)).toBe(200); expect(await t.claims.buildClaimDoc(t.ctx, claim)).toMatchObject({ frequency: '7', originalPayerClaimNumber: 'PCN200' });
    expect((await t.read('legacy_open_item', open.id)).status).toBe('in_progress'); await expect(start(b, { services: [row(a), row(b)] })).rejects.toThrow('already corrected');
  });

  it('keeps all services of one claim together', async () => {
    const member = await person(); const a = await prior(member.id, '300'); const b = await prior(member.id, '300', { service_date: '2026-09-08', external_id: 'CL-300b' });
    const r = await start(a, { services: [row(a), row(b, { service_date: '2026-09-08' })] }); expect(r.claim_id).toBeNull(); expect(r.waiting.length, JSON.stringify(r)).toBe(1); expect(r.waiting[0]).toContain('September 2026'); expect(await t.sql(`select 1 from o_claim where member_id = $1`, [member.id])).toHaveLength(0);
  });

  it('voids a paid claim: a draft with frequency 8 and an overpayment, both gone again when it is discarded', async () => {
    const member = await person(); const c = await prior(member.id, '400', { status: 'paid', paid: 150, balance: 0 }); await expect(start(c, { kind: 'void', services: [row(c, { charge: undefined })] })).rejects.toThrow('Enter each charge');
    const r = await start(c, { kind: 'void', services: [row(c, { units: 2, charge: 200 })] }); const claim = await t.read('claim', r.claim_id); expect(claim).toMatchObject({ frequency: '8', status: 'draft', prior_payer_claim_number: 'PCN400' }); expect(await t.claims.buildClaimDoc(t.ctx, claim)).toMatchObject({ frequency: '8', originalPayerClaimNumber: 'PCN400' });
    const [line] = await t.sql(`select status, balance, auth_counted from o_service_line where claim_id = $1`, [claim.id]); expect(line).toMatchObject({ status: 'non_billable', auth_counted: false }); expect(Number(line!.balance)).toBe(0);
    const over = async () => (await t.sql(`select status, amount from o_overpayment_case where claim_id = $1`, [claim.id])).map((x: any) => [x.status, Number(x.amount)]); expect(await over()).toEqual([['open', 150]]);
    await t.claims.voidClaim(t.ctx, claim.id, 'ZZTEST started by mistake'); expect(await over()).toEqual([['closed', 150]]); expect((await act('get_prior_claim_correction', { claim_id: c.id })).correction).toBeNull();
  });
});
